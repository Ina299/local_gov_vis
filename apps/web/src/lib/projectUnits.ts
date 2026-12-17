import type { MapScale } from '@/types/budget';
import { fetchBoundedBytes } from './boundedFetch';
import { formatEvaluationAmount } from './evaluations';
import type { ProjectTotal } from './projectAmounts';

export type Populations = Record<number, Record<string, number>>;
export interface ProjectUnit {
  scale: MapScale;
  populations?: Populations | null;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function parsePopulations(file: unknown): Populations {
  const error = new Error('年度別の人口データを読み取れませんでした。');
  if (!record(file) || file.schemaVersion !== 1 || !record(file.years) || !Object.keys(file.years).length) throw error;
  for (const [year, values] of Object.entries(file.years)) {
    if (!/^\d{4}$/.test(year) || !record(values) || !Object.keys(values).length) throw error;
    for (const [code, count] of Object.entries(values)) {
      if (!/^(0[1-9]|[1-3]\d|4[0-7])(?:\d{3})?$/.test(code) || typeof count !== 'number' ||
          !Number.isSafeInteger(count) || count <= 0) throw error;
    }
  }
  return file.years as Populations;
}

export async function loadProjectPopulations(signal: AbortSignal) {
  const bytes = await fetchBoundedBytes('evaluation-search/population.json', signal, 2 * 1024 * 1024, fetch);
  return parsePopulations(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
}

/** 金額の年度に属する1月1日現在の住民基本台帳人口。地図で表示中の財政年度は使わない。 */
export function projectFigure(total: Pick<ProjectTotal, 'year' | 'yen'> | undefined, code: string, unit: ProjectUnit) {
  const { scale, populations } = unit;
  const mapCode = code.endsWith('000') ? code.slice(0, 2) : code;
  const population = scale === 'perCapita' && total ? populations?.[total.year]?.[mapCode] : undefined;
  const yen = total?.yen ?? null;
  // 端数は表示するときだけ丸める。0円も合算・順位・階級の対象にする。
  const value = scale === 'total' ? yen : yen !== null && population && population > 0 ? yen / population : null;
  const waiting = scale === 'perCapita' && populations == null;
  return { value, population, scale, waiting };
}

export type ProjectFigure = ReturnType<typeof projectFigure>;

const formatter = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 });

export function perPerson(value: number) {
  if (value > 0 && value < 0.01) return '0.01円/人未満';
  return formatter.format(value) + '円/人';
}

export function formatFigure(figure: ProjectFigure) {
  if (figure.scale === 'total') return formatEvaluationAmount(figure.value);
  if (figure.waiting) return '—';
  return figure.value === null ? '人口未収録' : perPerson(figure.value);
}

export function populationBasis(year: number, population: number) {
  return `${year + 1}年1月1日 人口 ${population.toLocaleString('ja-JP')}人`;
}
