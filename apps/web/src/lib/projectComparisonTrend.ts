import type { FlowKind } from './projectAmountIndex';
import { amountOptions, totalFor, type prepareProjectAmounts } from './projectAmounts';
import { projectFigure, type ProjectUnit } from './projectUnits';

export type ComparisonSummary = ReturnType<ReturnType<typeof prepareProjectAmounts>>;
type Members = Map<string, { name: string; detail: string }>;

function difference(a: Members, b: Members) {
  const names = new Set(Array.from(b.values(), p => p.name));
  return Array.from(a).filter(([key]) => !b.has(key)).map(([, { name, detail }]) =>
    detail && names.has(name) ? name + '（' + detail + '）' : name);
}

/** 0円を含め、内訳の根拠がある年同士だけを比べる。資料にない年を補間しない。 */
export function comparisonTrend(summaries: ComparisonSummary[], codes: string[], unit: ProjectUnit,
  kind: FlowKind, selection: number | 'all') {
  const groups = summaries.map(s => s.totals);
  const comparable = (total: Parameters<typeof projectFigure>[0], i: number) =>
    projectFigure(total, codes[i], unit).value != null;
  const { years: available, byKind, year: preferred } = amountOptions(groups, { kind }, comparable);
  const selected = selection === 'all' ? preferred : selection;
  const years = Array.from(new Set(selected ? [...available, selected] : available)).sort((a, b) => a - b);
  const series = summaries.map((summary, i) => {
    const members = summary.membership(kind);
    const points = years.map((year) => {
      const total = totalFor(summary.totals, { year, kind });
      const figure = projectFigure(total, codes[i], unit);
      const current = members.get(year);
      const previous = members.get(year - 1);
      const change = current && previous ? {
        added: difference(current, previous), removed: difference(previous, current),
      } : undefined;
      return { year, total, figure, change };
    });
    return { code: codes[i], points };
  });
  const max = Math.max(0, ...series.flatMap(s => s.points.map(p => p.figure.value ?? 0)));
  return { series, years, selected, byKind, max };
}

/** 端数は目盛の表示時だけ丸める。1人当たりが1円を下回るときもゼロと区別する。 */
export function trendAxis(max: number, perCapita: boolean) {
  const [unit, suffix] = perCapita ? [1, '円/人'] as const
    : max >= 1e12 ? [1e12, '兆円'] as const : max >= 1e8 ? [1e8, '億円'] as const
    : max >= 1e4 ? [1e4, '万円'] as const : [1, '円'] as const;
  const rough = (max || 4) / unit / 4;
  const base = 10 ** Math.floor(Math.log10(rough));
  const multiplier = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(m => m * base >= rough) ?? 10;
  const step = multiplier * base;
  const ticks = [4, 3, 2, 1, 0].map(n => (step * n).toLocaleString('ja-JP', { maximumSignificantDigits: 6 }));
  return { ceiling: step * 4 * unit, suffix, ticks };
}

export type TrendPoint = ReturnType<typeof comparisonTrend>['series'][number]['points'][number];

/** SVG の座標系は百分率。連続した年度間だけを線で結び、単年はマーカーを残す。 */
export function trendLine(points: TrendPoint[], x: (year: number) => number, y: (value: number) => number) {
  let previous: number | undefined;
  return points.map(({ year, figure }) => {
    if (figure.value == null) return '';
    const command = previous === year - 1 ? 'L' : 'M';
    previous = year;
    return command + x(year) + ' ' + y(figure.value);
  }).join(' ');
}
