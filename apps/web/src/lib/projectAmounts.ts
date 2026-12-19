import { projectAccountLabel, type AccountTotals } from './projectAccounts';
import { needsAmountReview } from './projectReview';
import type { MapScale } from '@/types/budget';
import type { ProjectEvaluation } from '@/types/evaluation';
import { indexedProjectName, projectDepartment, projectAmountIndex, recordOrder, type AmountRow, type FlowKind } from './projectAmountIndex';

export { indexProjectAmounts, type AmountRow } from './projectAmountIndex';

export interface ProjectTotal {
  year: number;
  kind: FlowKind;
  yen: number | null;
  projects: number;
  excluded: number;
  review?: number;
  summaries?: number;
  accounts?: AccountTotals;
  title: string;
}

export interface AmountFilter {
  kind?: FlowKind;
  year?: number;
  confirmedOnly?: boolean;
}

/** 一つの金額をどの再掲票で見つけても一度だけ数える。 */
export function matchingAmounts(rows: AmountRow[], matches: ReadonlySet<number>): AmountRow[] {
  const selected: AmountRow[] = [];
  for (const row of rows) {
    const [year, kind, yen, indices, scope, includedIn] = row;
    // 親事業も該当した場合だけ内数を除く。内訳名だけの検索ではその金額を残す。
    if (includedIn?.some(i => matches.has(i))) continue;
    if (indices.length === 1) {
      if (matches.has(indices[0])) selected.push(includedIn ? [year, kind, yen, indices, scope] : row);
    } else {
      // 表示名と内訳の代表票も検索条件を満たすものに限る。
      const included = indices.filter((index) => matches.has(index));
      if (included.length) selected.push(row[4] ? [year, kind, yen, included, row[4]] : [year, kind, yen, included]);
    }
  }
  return selected;
}

/** 一致した事業の金額を年度・決算／予算別に集計。異なる年度を合算しない。 */
export function projectTotals(rows: AmountRow[], names: string[], code: string): ProjectTotal[] {
  const totals = new Map<string, ProjectTotal>();
  const largest = new Map<string, number>();
  for (const [year, kind, yen, [index], scope, includedIn] of rows) {
    if (includedIn) continue;
    const key = year + kind;
    let total = totals.get(key);
    if (!total) {
      total = { year, kind, yen: null, projects: 0, excluded: 0, title: names[index] };
      totals.set(key, total);
    }
    if (scope === 'summary') {
      total.summaries = (total.summaries ?? 0) + 1;
      continue;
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
    if (scope || total.accounts) {
      const accounts = total.accounts ??= total.projects ? { unknown: total.yen! } : {};
      const key = scope ?? 'unknown';
      accounts[key] = (accounts[key] ?? 0) + yen;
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
      for (const [fy, type, yen, records, scope] of selected) {
        if (scope === 'summary' || fy !== year || type !== kind || yen === null || needsAmountReview(code, type, fy, yen)) continue;
        const copies = records.map((i) => projects[i]);
        const [project] = copies.sort(recordOrder(year));
        const name = indexedProjectName(project, keys[positions.get(project)!]);
        values.push(name === project.projectName ? { project, yen } : { project, yen, label: name });
      }
      return values.sort((a, b) => b.yen - a.yen);
    };
    /** 内訳と同じ照合キーで、前年と収録件数が同じまま事業が入れ替わる場合も検出する。 */
    const membership = (kind: FlowKind) => {
      const years = new Map<number, Map<string, { name: string; detail: string }>>();
      for (const [year, type, yen, records, scope] of selected) {
        if (scope === 'summary' || type !== kind || yen === null || needsAmountReview(code, type, year, yen)) continue;
        if (!years.has(year)) years.set(year, new Map());
        const project = records.map(i => projects[i]).sort(recordOrder(year))[0];
        const key = keys[positions.get(project)!];
        const name = indexedProjectName(project, key);
        const detail = [projectDepartment(project), project.projectCode, projectAccountLabel(project, { year, kind })]
          .filter(Boolean).join('・');
        years.get(year)!.set(key, { name, detail });
      }
      return years;
    };
    return { totals, breakdown, membership };
  };
}

/** 団体間で金額がそろう年度を優先。同数なら新しい年度を選ぶ。 */
export function amountOptions(groups: ProjectTotal[][], filter: AmountFilter = {},
  comparable?: (total: ProjectTotal, index: number) => boolean) {
  const byKind = { actual: new Map<number, number>(), budget: new Map<number, number>() };
  groups.forEach((totals, index) => {
    for (const total of totals) {
      const { year, kind, yen, review, summaries } = total;
      // 除外だけの年度も原票を確認できるよう選択肢に残す。確認済み件数は増やさない。
      if ((review || summaries) && !byKind[kind].has(year)) byKind[kind].set(year, 0);
      if (yen !== null) {
        const count = comparable && !comparable(total, index) ? 0 : 1;
        byKind[kind].set(year, (byKind[kind].get(year) ?? 0) + count);
      }
    }
  });
  // 決算額がそろう年度がなければ、予算額で2団体以上を比べられるか確認する。
  const actual = Math.max(0, ...Array.from(byKind.actual.values()));
  const budget = Math.max(0, ...Array.from(byKind.budget.values()));
  const kind = filter.kind ?? (actual < 2 && budget > actual ? 'budget' : 'actual');
  const years = Array.from(byKind[kind].keys()).sort((a, b) => b - a);
  const preferred = [...years].sort((a, b) => byKind[kind].get(b)! - byKind[kind].get(a)!)[0];
  const year = filter.year ?? preferred;
  return { kind, year, byKind, years };
}

export type AmountOptions = ReturnType<typeof amountOptions> & { scale?: MapScale; confirmedOnly?: boolean };

export function totalFor(totals: ProjectTotal[] | undefined, filter: AmountFilter) {
  return totals?.find((t) => t.year === filter.year && t.kind === filter.kind);
}

/** 収録額がある自治体を大きい順に並べ、未確認は0円よりも後にする。 */
export function byAmount(a: number | undefined | null, b: number | undefined | null) {
  return (b ?? -1) - (a ?? -1);
}

/** 検索語や年度が変わっても同じ色が同じ金額帯を指す。境界は表示時の丸めより前に検査。 */
const palette = ['#0b326a', '#145699', '#1a77b2', '#2994c3', '#58b0d3', '#86cce6', '#b5e1f2'];
function bands(ranges: [number, string, string][], missing: string, short: string) {
  return [
    ...ranges.map(([min, label, short], i) => ({ min, label, short, color: palette[i] })),
    { min: 0, color: '#efb735', label: '0円', short: '0円' },
    { min: -1, color: '#909aaa', label: missing, short },
  ];
}

export const AMOUNT_BANDS = bands([
  [1e9, '10億円以上', '10億以上'],
  [1e8, '1億〜10億円未満', '1億〜10億'],
  [5e7, '5,000万〜1億円未満', '5千万〜1億'],
  [3e7, '3,000万〜5,000万円未満', '3千万〜5千万'],
  [1e7, '1,000万〜3,000万円未満', '1千万〜3千万'],
  [1e6, '100万〜1,000万円未満', '100万〜1千万'],
  [0, '0円超〜100万円未満', '100万円未満'],
], '金額未確認', '金額未確認');

const PER_PERSON_BANDS = bands([
  [1e4, '1万円以上', '1万円以上'],
  [1e3, '1,000〜1万円未満', '千〜1万円'],
  [500, '500〜1,000円未満', '500〜千円'],
  [300, '300〜500円未満', '300〜500円'],
  [100, '100〜300円未満', '100〜300円'],
  [0, '0円超〜100円未満', '100円未満'],
], '金額・人口未確認', '算出不可');

export function amountBands(scale: MapScale = 'total') {
  return scale === 'perCapita' ? PER_PERSON_BANDS : AMOUNT_BANDS;
}

export function amountBand(value: number | null | undefined, scale: MapScale = 'total') {
  const choices = amountBands(scale);
  if (value == null) return choices[choices.length - 1];
  if (value === 0) return choices[choices.length - 2];
  return choices.find(b => value >= b.min)!;
}
