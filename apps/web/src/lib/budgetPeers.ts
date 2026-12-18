import type { LocalGovBudget, MapScale } from '@/types/budget';
import type { BudgetComparisonSide } from './budgetComparison';
import { METRICS, metricDef, metricValue, type MapMetricKey } from './metrics';

export type PeerScope = 'similar' | 'prefecture' | 'national';
export interface BudgetMatch {
  target?: string;
  side: BudgetComparisonSide;
  scale: MapScale;
}

export function fiscalSelection(key: MapMetricKey) {
  const item = metricDef(key).budgetItem;
  if (!item && key !== 'expenditure' && key !== 'revenue') return null;
  const side = key === 'revenue' || item?.list === 'revenues' ? 'revenues' : 'expenditures';
  return { side, item: item?.name } as const;
}

export function readBudgetMatch(params: URLSearchParams, code: string | null): BudgetMatch | null {
  if (!code || params.get('panel') !== 'budgets') return null;
  const target = params.get('with');
  return {
    target: target && target !== code && target.length === code.length && /^\d+$/.test(target) ? target : undefined,
    side: params.get('side') === 'revenue' ? 'revenue' : 'expenditure',
    scale: params.get('unit') === 'total' ? 'total' : 'perCapita',
  };
}

export function writeBudgetMatch(params: URLSearchParams, match: BudgetMatch) {
  params.set('panel', 'budgets');
  if (match.target) params.set('with', match.target);
  if (match.side === 'revenue') params.set('side', 'revenue');
  if (match.scale === 'total') params.set('unit', 'total');
}

// 国の類似団体区分とは異なる、画面上の比較用の人口帯。境界値は上の帯に入れる。
const bands = [0, 5000, 10000, 20000, 30000, 50000, 100000, 200000, 300000, 500000, 1000000, Infinity];
function kind(b: LocalGovBudget) {
  if (b.code.length === 2) return '都道府県';
  if (/^131\d{2}$/.test(b.code)) return '特別区';
  return b.name.slice(-1);
}

function threshold(value: number) {
  return value < 10000 ? value.toLocaleString('ja-JP') : value / 10000 + '万';
}

export function peerGroup(budget: LocalGovBudget, all: LocalGovBudget[], scope: PeerScope) {
  const pop = budget.population ?? 0;
  const upper = bands.findIndex(n => n > pop);
  const low = bands[upper - 1], high = bands[upper];
  const type = kind(budget);
  const sameYear = all.filter(b => b.fiscalYear === budget.fiscalYear && b.code.length === budget.code.length);
  if (type === '都道府県' || scope === 'national') {
    return { label: type === '都道府県' ? '全国の都道府県' : '全国の市区町村', members: sameYear };
  }
  if (scope === 'prefecture') {
    return { label: budget.prefecture + 'の市区町村',
      members: sameYear.filter(b => b.code.slice(0, 2) === budget.code.slice(0, 2)) };
  }
  if (!pop) return { label: '人口未収録', members: [] };
  const range = (low ? threshold(low) + '人以上' : '') + (Number.isFinite(high) ? threshold(high) + '人未満' : '');
  return {
    label: '全国の' + type + '・人口' + range,
    members: sameYear.filter(b => kind(b) === type && b.population && b.population >= low && b.population < high),
  };
}

export function peerStat(budget: LocalGovBudget, group: LocalGovBudget[], metric: MapMetricKey, scale: MapScale) {
  const current = metricValue(budget, metric, scale);
  if (current == null || !Number.isFinite(current)) return null;
  const values = group.map(b => metricValue(b, metric, scale))
    .filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
  const count = values.length;
  if (count < 2) return null;
  const median = (values[(count - 1) >> 1] + values[count >> 1]) / 2;
  return { count, median, current, difference: current - median, rank: 1 + values.filter(v => v > current).length };
}

/** 全国版に金額がある地図上の6費目／歳入3項目だけを、同一の母集団で並べる。 */
export function peerDifferences(budget: LocalGovBudget, group: LocalGovBudget[], key: MapMetricKey, scale: MapScale) {
  const list = fiscalSelection(key)?.side;
  return METRICS.flatMap(def => {
    if (!def.budgetItem || def.budgetItem.list !== list) return [];
    const stat = peerStat(budget, group, def.key, scale);
    return stat ? [{ ...stat, key: def.key, name: def.budgetItem.name }] : [];
  }).sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
}
