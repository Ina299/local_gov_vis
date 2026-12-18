import type { BudgetItem, LocalGovBudget, MapScale } from '@/types/budget';

export type BudgetSide = 'expenditures' | 'revenues';

export interface TrendOptions {
  side?: BudgetSide;
  unit?: MapScale;
  item?: string;
  from?: number;
  to?: number;
}

export interface YearChangeRow {
  name: string;
  current: number | null;
  previous: number | null;
  difference: number | null;
  rate: number | null;
}

export function yearChange(name: string, current: number | null, previous: number | null): YearChangeRow {
  const difference = current === null || previous === null ? null : current - previous;
  return { name, current, previous, difference,
    rate: difference === null || previous === null || previous === 0 ? null : difference / Math.abs(previous) * 100 };
}

export interface TrendRow extends YearChangeRow {
  values: (number | null)[];
  total: boolean;
}

function amounts(items: BudgetItem[]) {
  const map = new Map<string, number>();
  for (const item of items) {
    if (Number.isFinite(item.amount)) map.set(item.name, (map.get(item.name) ?? 0) + item.amount);
  }
  return map;
}

/** 財政地図と同じく、その決算年度の人口で割る。丸めるのは表示時だけ。 */
function value(yen: number | undefined, population: number | undefined, unit: MapScale) {
  if (yen == null || !Number.isFinite(yen)) return null;
  if (unit === 'total') return yen;
  return population && population > 0 && Number.isFinite(population) ? yen / population : null;
}

/** 収録年度が飛んだ箇所は空欄にし、費目も同じ団体の同名の款だけをつなぐ。 */
export function budgetTrends(budget: LocalGovBudget, history: LocalGovBudget[], options: TrendOptions = {}) {
  const { side = 'expenditures', unit = 'total' } = options;
  const records = new Map(history.filter(b => b.code === budget.code).map(b => [b.fiscalYear, b]));
  records.set(budget.fiscalYear, budget);
  const available = Array.from(records.keys()).sort((a, b) => a - b);
  const years = Array.from({ length: available[available.length - 1] - available[0] + 1 }, (_, i) => available[0] + i);
  // 最古年度を地図で選んでいても、続く年度との増減を表示できる。
  const requested = options.to && records.has(options.to) ? options.to : budget.fiscalYear;
  const to = requested === available[0] && available.length > 1 ? available[1] : requested;
  const earlier = available.filter(y => y < to);
  const from = options.from && earlier.includes(options.from) ? options.from : earlier.at(-1);
  const names = new Set<string>();
  const columns = years.map(year => {
    const record = records.get(year);
    if (!record) return null;
    const items = amounts(record[side]);
    items.forEach((_, name) => names.add(name));
    return {
      items, population: record.population,
      total: side === 'expenditures' ? record.totalExpenditure : record.totalRevenue,
    };
  });
  function row(name: string, total = false): TrendRow {
    const values = columns.map(c => c && value(total ? c.total : c.items.get(name), c.population, unit));
    const current = values[to - years[0]];
    const previous = from === undefined ? null : values[from - years[0]];
    return { ...yearChange(name, current, previous), values, total };
  }
  const total = row(side === 'expenditures' ? '歳出合計' : '歳入合計', true);
  const items = Array.from(names, name => row(name)).sort((a, b) =>
    (b.difference === null ? -1 : Math.abs(b.difference)) - (a.difference === null ? -1 : Math.abs(a.difference))
    || a.name.localeCompare(b.name, 'ja'));
  return {
    years, available, from, to, rows: [total, ...items],
    selected: items.find(item => item.name === options.item) ?? total,
  };
}

/** 2年度を直接渡す場合も推移表と同じ集計を使う。 */
export function budgetYearChanges(current: LocalGovBudget, previous: LocalGovBudget, side: BudgetSide): YearChangeRow[] {
  if (current.code !== previous.code || current.fiscalYear <= previous.fiscalYear) return [];
  return budgetTrends(current, [previous], { side }).rows.slice(1)
    .filter(row => row.current !== null || row.previous !== null)
    .map(({ name, current, previous, difference, rate }) => ({ name, current, previous, difference, rate }));
}
