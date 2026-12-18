import { needsAmountReview } from './projectReview';
import type { MapScale } from '@/types/budget';
import type { ProjectEvaluation } from '@/types/evaluation';
import { indexedProjectName, projectAmountIndex, recordOrder, type AmountRow, type FlowKind } from './projectAmountIndex';

export { indexProjectAmounts, type AmountRow } from './projectAmountIndex';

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

export interface ProjectAmountItem {
  project: ProjectEvaluation;
  yen: number;
  label?: string;
}

/** 地図の索引と同じ順序・重複判定を使い、合計の根拠になった事業票までたどれるようにする。 */
export function prepareProjectAmounts(projects: ProjectEvaluation[], index = projectAmountIndex(projects)) {
  const code = projects[0]?.municipalityCode;
  const { rows, keys } = index;
  const names = projects.map((p) => p.projectName);
  const positions = new Map(projects.map((p, i) => [p, i]));
  return (matches: ProjectEvaluation[]) => {
    const included = new Set(matches.map((p) => positions.get(p)!));
    const selected = matchingAmounts(rows, included);
    const totals = projectTotals(selected, names, code);
    const breakdown = ({ year, kind }: AmountFilter) => {
      const values: ProjectAmountItem[] = [];
      for (const [fy, type, yen, records] of selected) {
        if (fy !== year || type !== kind || yen === null || needsAmountReview(code, type, fy, yen)) continue;
        const copies = records.map((i) => projects[i]);
        const [project] = copies.sort(recordOrder(year));
        const name = indexedProjectName(project, keys[positions.get(project)!]);
        values.push(name === project.projectName ? { project, yen } : { project, yen, label: name });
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
