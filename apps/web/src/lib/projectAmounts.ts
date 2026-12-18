import { needsAmountReview } from './projectReview';
import type { MapScale } from '@/types/budget';
import type { ProjectEvaluation } from '@/types/evaluation';
import { flowProjectKey, type FlowKind } from './projectCostFlow';

/** 索引では事業名の配列の位置を使う。末尾には同じ金額を掲載した票の位置が続く。 */
export type AmountRow = [year: number, kind: FlowKind, yen: number | null, records: number[]];

export interface ProjectTotal {
  year: number;
  kind: FlowKind;
  yen: number | null;
  projects: number;
  excluded: number;
  review?: number;
  title: string;
}

export interface AmountFilter {
  kind?: FlowKind;
  year?: number;
}

/** 一自治体分。評価年度と金額の年度は異なる。明記された0円も比較対象にする。 */
export function indexProjectAmounts(projects: ProjectEvaluation[]): AmountRow[] {
  const groups = new Map<string, AmountRow>();
  const keys = projects.map(flowProjectKey);
  // 事業番号は年度をまたいで振り直される。同じ資料年度に別番号が併存した場合だけ区別する。
  const codes = new Map<string, string>();
  const split = new Set<string>();
  projects.forEach((project, i) => {
    const cycle = project.evaluationYear ?? project.evaluatedFiscalYear ?? project.initialBudget?.fiscalYear;
    if (!project.projectCode || cycle == null) return;
    const id = cycle + ':' + keys[i];
    const code = codes.get(id);
    if (code && code !== project.projectCode) split.add(keys[i]);
    codes.set(id, project.projectCode);
  });
  projects.forEach((project, i) => {
    const key = split.has(keys[i]) ? keys[i] + '\u0000' + (project.projectCode ?? '') : keys[i];
    for (const { kind, fiscalYear, amountYen } of project.amounts) {
      if ((kind !== 'actual' && kind !== 'budget') || fiscalYear === null || amountYen === null) continue;
      if (!Number.isSafeInteger(amountYen) || amountYen < 0 || !Number.isInteger(fiscalYear) || fiscalYear < 1000 || fiscalYear > 9999) continue;
      const id = [fiscalYear, kind, key].join(':');
      const row = groups.get(id);
      if (!row) {
        groups.set(id, [fiscalYear, kind, amountYen, [i]]);
      } else {
        // 同じ事業の金額が食い違う場合は、どちらを採用するか判断できない。
        if (row[2] !== amountYen) row[2] = null;
        if (row[3][row[3].length - 1] !== i) row[3].push(i);
      }
    }
  });

  // 所管の改称後に別の評価年度の票へ同名・同額の過年度実績が再掲される場合がある。
  // 同じ評価年度の別所管の票、会計・款・項を区別する当初予算はここではまとめない。
  const result: AmountRow[] = [];
  const previous = new Map<string, AmountRow[]>();
  for (const row of Array.from(groups.values())) {
    const [year, kind, yen, copies] = row;
    const project = projects[copies[0]];
    if (!project.initialBudget && yen !== null && project.evaluationYear != null) {
      const name = project.projectName.normalize('NFKC').replace(/\s+/g, '');
      const key = [year, kind, yen, name].join(':');
      const candidates = previous.get(key) ?? [];
      const cycles = new Set(copies.map((i) => projects[i].evaluationYear));
      const earlier = !cycles.has(null) && candidates.find((candidate) => candidate[3].every((i) =>
        projects[i].evaluationYear != null && !cycles.has(projects[i].evaluationYear)));
      if (earlier) {
        earlier[3].push(...copies);
        continue;
      }
      candidates.push(row);
      previous.set(key, candidates);
    }
    result.push(row);
  }
  return result;
}

/** 一つの金額をどの再掲票で見つけても一度だけ数える。 */
export function matchingAmounts(rows: AmountRow[], matches: ReadonlySet<number>): AmountRow[] {
  const selected: AmountRow[] = [];
  for (const row of rows) {
    const [year, kind, yen, indices] = row;
    if (indices.length === 1) {
      if (matches.has(indices[0])) selected.push(row);
    } else {
      // 表示名と内訳の代表票も検索条件を満たすものに限る。
      const included = indices.filter((index) => matches.has(index));
      if (included.length) selected.push([year, kind, yen, included]);
    }
  }
  return selected;
}

/** 一致した事業の金額を年度・決算／予算別に集計。異なる年度を合算しない。 */
export function projectTotals(rows: AmountRow[], names: string[], code: string): ProjectTotal[] {
  const totals = new Map<string, ProjectTotal>();
  const largest = new Map<string, number>();
  for (const [year, kind, yen, [index]] of rows) {
    const key = year + kind;
    let total = totals.get(key);
    if (!total) {
      total = { year, kind, yen: null, projects: 0, excluded: 0, title: names[index] };
      totals.set(key, total);
    }
    if (yen === null) {
      total.excluded++;
      continue;
    }
    if (needsAmountReview(code, kind, year, yen)) {
      total.review = (total.review ?? 0) + 1;
      continue;
    }
    if (yen > (largest.get(key) ?? -1)) {
      largest.set(key, yen);
      total.title = names[index];
    }
    total.yen = (total.yen ?? 0) + yen;
    total.projects++;
  }
  return Array.from(totals.values());
}

/** 地図の索引と同じ順序・重複判定を使い、合計の根拠になった事業票までたどれるようにする。 */
export function prepareProjectAmounts(projects: ProjectEvaluation[]) {
  const code = projects[0]?.municipalityCode;
  const rows = indexProjectAmounts(projects);
  const names = projects.map((p) => p.projectName);
  const positions = new Map(projects.map((p, i) => [p, i]));
  return (matches: ProjectEvaluation[]) => {
    const included = new Set(matches.map((p) => positions.get(p)!));
    const selected = matchingAmounts(rows, included);
    const totals = projectTotals(selected, names, code);
    const breakdown = ({ year, kind }: AmountFilter) => {
      const values: { project: ProjectEvaluation; yen: number }[] = [];
      for (const [fy, type, yen, records] of selected) {
        if (fy !== year || type !== kind || yen === null || needsAmountReview(code, type, fy, yen)) continue;
        // 代表票は金額と対象年度が一致するもの、次に評価年度の新しいものから選ぶ。
        const copies = records.map((i) => projects[i]);
        const [project] = copies.sort((a, b) =>
          Number(b.evaluatedFiscalYear === year) - Number(a.evaluatedFiscalYear === year)
          || (b.evaluationYear ?? 0) - (a.evaluationYear ?? 0));
        values.push({ project, yen });
      }
      return values.sort((a, b) => b.yen - a.yen);
    };
    return { totals, breakdown };
  };
}

/** 団体間で金額がそろう年度を優先。同数なら新しい年度を選ぶ。 */
export function amountOptions(groups: ProjectTotal[][], filter: AmountFilter = {}) {
  const byKind = { actual: new Map<number, number>(), budget: new Map<number, number>() };
  for (const totals of groups) {
    for (const { year, kind, yen, review } of totals) {
      // 除外だけの年度も原票を確認できるよう選択肢に残す。確認済み件数は増やさない。
      if (review && !byKind[kind].has(year)) byKind[kind].set(year, 0);
      if (yen !== null) byKind[kind].set(year, (byKind[kind].get(year) ?? 0) + 1);
    }
  }
  // 決算額がそろう年度がなければ、予算額で2団体以上を比べられるか確認する。
  const actual = Math.max(0, ...Array.from(byKind.actual.values()));
  const budget = Math.max(0, ...Array.from(byKind.budget.values()));
  const kind = filter.kind ?? (actual < 2 && budget > actual ? 'budget' : 'actual');
  const years = Array.from(byKind[kind].keys()).sort((a, b) => b - a);
  const preferred = [...years].sort((a, b) => byKind[kind].get(b)! - byKind[kind].get(a)!)[0];
  const year = filter.year ?? preferred;
  return { kind, year, byKind, years };
}

export type AmountOptions = ReturnType<typeof amountOptions> & { scale?: MapScale };

export function totalFor(totals: ProjectTotal[] | undefined, filter: AmountFilter) {
  return totals?.find((t) => t.year === filter.year && t.kind === filter.kind);
}

/** 収録額がある自治体を大きい順に並べ、未確認は0円よりも後にする。 */
export function byAmount(a: number | undefined | null, b: number | undefined | null) {
  return (b ?? -1) - (a ?? -1);
}

/** 検索条件や年度を変えても同じ色が同じ金額帯を指す。 */
export const AMOUNT_BANDS = [
  { color: '#103b79', label: '1億円以上', short: '1億円以上' },
  { color: '#186fc0', label: '1,000万〜1億円未満', short: '1千万〜1億' },
  { color: '#319bd8', label: '100万〜1,000万円未満', short: '100万〜1千万' },
  { color: '#81ccef', label: '0円超〜100万円未満', short: '100万円未満' },
  { color: '#efb735', label: '0円', short: '0円' },
  { color: '#909aaa', label: '金額未確認', short: '金額未確認' },
] as const;

const PER_PERSON_BANDS = [
  { ...AMOUNT_BANDS[0], label: '1万円以上', short: '1万円以上' },
  { ...AMOUNT_BANDS[1], label: '1,000〜1万円未満', short: '千〜1万円' },
  { ...AMOUNT_BANDS[2], label: '100〜1,000円未満', short: '百〜千円' },
  { ...AMOUNT_BANDS[3], label: '0円超〜100円未満', short: '100円未満' },
  AMOUNT_BANDS[4],
  { ...AMOUNT_BANDS[5], label: '金額・人口未確認', short: '算出不可' },
] as const;

export function amountBands(scale: MapScale = 'total') {
  return scale === 'perCapita' ? PER_PERSON_BANDS : AMOUNT_BANDS;
}

export function amountBand(value: number | null | undefined, scale: MapScale = 'total') {
  const low = scale === 'perCapita' ? 100 : 1e6;
  const index = value == null ? 5 : value === 0 ? 4 : value < low ? 3 : value < low * 10 ? 2 : value < low * 100 ? 1 : 0;
  return amountBands(scale)[index];
}
