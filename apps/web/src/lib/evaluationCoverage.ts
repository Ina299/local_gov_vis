/**
 * 事務事業評価の整備状況（evaluation-coverage.json、crawler の build:evaluation-coverage が生成）。
 * 地図の「事務事業評価」層の区分と、収支図からの遷移先（事業コストの流れ／資料一覧）の判定に使う。
 * 段階は「このアプリでどこまで読めるか」であり、自治体の評価の実施・公開状況ではない。
 */
import type { ProjectEvaluation } from '../types/evaluation';
import type { EvidenceStatus } from '../types/evaluationEvidence';
import type { LocalGovBudget } from '../types/budget';
import { fetchBoundedBytes } from './boundedFetch';
import type { FlowKind } from './projectCostFlow';
import { fetchJson } from './fetchJson';
import { dataUrl } from './paths';

/** 進んでいる順。添字が evaluation-coverage.json の level */
export const COVERAGE_LEVELS = [
  '事業コストの流れまで',
  '整理済み事業票あり',
  '評価資料の本文あり',
  'その他の公式テキストあり',
  '評価の案内ページのみ',
  '資料を未確認',
] as const;
export type CoverageLabel = (typeof COVERAGE_LEVELS)[number];

/** 一色の濃淡（濃い＝整備が進んでいる）。未確認は欠損（データなし）と区別した薄い灰 */
export const COVERAGE_COLORS: Record<CoverageLabel, string> = {
  事業コストの流れまで: '#123f20',
  整理済み事業票あり: '#2c7241',
  評価資料の本文あり: '#4fa763',
  その他の公式テキストあり: '#96d1a0',
  評価の案内ページのみ: '#d3ecd6',
  資料を未確認: '#d9dde3',
};

// 収録した市区町村で同年度の歳出総額と比較できる団体が最も多い年度。
export const DEFAULT_RATE_YEAR = 2024;

export const RATE_BANDS = [
  { label: '30%以上', color: '#064e70' },
  { label: '10%以上〜30%未満', color: '#137da3' },
  { label: '1%以上〜10%未満', color: '#37a7c2' },
  { label: '1%未満', color: '#85d3e0' },
  { label: '歳出総額と比較不可', color: '#897a9e' },
  { label: '決算額を未確認', color: '#c7d0d9' },
] as const;

export function comparableRate(c?: CoverageEntry): number | null {
  return c?.rates?.[c.transparencyYear ?? DEFAULT_RATE_YEAR] ?? null;
}

export function rateBand(c: CoverageEntry): number {
  const rate = c.rates?.[c.transparencyYear ?? DEFAULT_RATE_YEAR];
  if (rate === undefined) return 5;
  if (rate === null) return 4;
  return rate >= 0.3 ? 0 : rate >= 0.1 ? 1 : rate >= 0.01 ? 2 : 3;
}

/** 事業別の決算額を同年度の普通会計歳出で割る。金額が明記された0円は有効。 */
export function annualRate(recorded: number, total?: number): number | null {
  if (!total || total <= 0 || recorded < 0 || recorded > total) return null;
  return recorded / total;
}

export type MunicipalityFilter = 'costs' | 'projects';
export function matchesAvailability(c: CoverageEntry | undefined, filter: MunicipalityFilter) {
  return !!c && (c.level === 0 || (filter === 'projects' && c.level === 1));
}

/** 都道府県庁（2桁）の収録状況を、域内の市区町村（5桁）の集計に混ぜない。 */
export function municipalityCounts(coverage: Record<string, CoverageEntry>, prefCode: string) {
  let total = 0, costs = 0, projects = 0;
  for (const [code, c] of Object.entries(coverage)) {
    if (code.length !== 5 || !code.startsWith(prefCode)) continue;
    total++;
    if (matchesAvailability(c, 'costs')) costs++;
    if (matchesAvailability(c, 'projects')) projects++;
  }
  return { total, costs, projects };
}

/** 資料・本文の有無とは独立した、整理済み事業票の対象範囲。 */
export function projectScope(projects: readonly ProjectEvaluation[]) {
  return projects.length && projects.every(p => p.sourceScope === 'price-relief') ? 'price-relief' as const : undefined;
}

export interface CoverageEntry {
  level: number;
  projectScope?: ProjectEvaluation['sourceScope'];
  flowYear?: number;
  /** 年度のキーなしは決算額未確認、null は比較不可、数値は同年度の収録率。 */
  rates?: Record<number, number | null>;
  /** 地図・順位表で選択した年度。配信ファイルには持たせない。 */
  transparencyYear?: number;
}

export interface EvaluationCoverageFile {
  schemaVersion: 2;
  evidenceSnapshotAt: string;
  structuredGeneratedAt: string;
  levels: string[];
  municipalities: Record<string, CoverageEntry>;
}

export function coverageLabel(entry: CoverageEntry | undefined): CoverageLabel | null {
  return entry ? (COVERAGE_LEVELS[entry.level] ?? null) : null;
}

/** 収支図などからの遷移先。事業コストの流れ（サンキー）があればそこへ、なければ自治体の資料一覧へ */
// 地図の画面に評価ローダー一式を読み込ませないよう、evaluationLoader の evaluationMunicipalityHref と同じ形をここで組む
// 都道府県（地図では 2 桁）は評価データでは 13000 の形
export function evaluationEntryHref(code: string, entry: CoverageEntry | undefined): string {
  const target = code.length === 2 ? `${code}000` : code;
  if (target.length !== 5) return '/evaluations/';
  if (entry?.level === 0) return `/evaluations/?${new URLSearchParams({ municipality: target, view: 'normalized' })}#${COST_FLOW_ANCHOR}`;
  return `/evaluations/?${new URLSearchParams({ municipality: target })}`;
}
export const COST_FLOW_ANCHOR = 'evaluation-cost-flow';

let pending: Promise<EvaluationCoverageFile> | null = null;
/** 一度だけ取得して使い回す（失敗したら次回に再試行） */
export function loadEvaluationCoverage(): Promise<EvaluationCoverageFile> {
  pending ??= fetchJson<EvaluationCoverageFile>(dataUrl('/evaluation-coverage.json')).then(file => {
    if (file.schemaVersion !== 2) throw new Error('年度別の収録率を読み込めませんでした');
    return file;
  }).catch((error) => {
    pending = null;
    throw error;
  });
  return pending;
}

/** 地図で自治体を切り替えるたびに全事業票をダウンロードせず、代表年度の上位だけを表示する。 */
export interface EvaluationPreview {
  status: EvidenceStatus;
  texts: number;
  otherTexts: number;
  pages: number;
  records: number;
  comparisons?: Record<number, { recorded: number; total: number; scope?: import('./projectCostFlow').FlowScope; flow?: EvaluationPreview['flow'] }>;
  flow?: {
    kind: FlowKind;
    scope?: import('./projectCostFlow').FlowScope;
    fiscalYear: number;
    total: number;
    count: number;
    initial: boolean;
    top: Array<{ name: string; amount: number; id: string }>;
  };
}

/** 収録率から開くときは、同じ分子を構成する事業のみを案内する。 */
export function previewFlow(preview: EvaluationPreview | null | undefined, coverage: CoverageEntry | undefined, transparency: boolean) {
  if (!transparency) return preview?.flow;
  const year = coverage?.transparencyYear ?? DEFAULT_RATE_YEAR;
  if (!comparableRate(coverage)) return undefined;
  const flow = preview?.comparisons?.[year]?.flow ?? preview?.flow;
  return flow?.kind === 'actual' && flow.fiscalYear === year ? flow : undefined;
}

export type EvaluationPreviews = Record<string, EvaluationPreview>;
let previews: Promise<EvaluationPreviews> | null = null;
export function loadEvaluationPreviews() {
  previews ??= fetchJson<EvaluationPreviews>(dataUrl('/evaluation-map.json')).catch((error) => {
    previews = null;
    throw error;
  });
  return previews;
}

/** 全国の評価地図では、ほかの指標や財政内訳を読む前に市区町村を選べるようにする。 */
export type EvaluationAreaIndex = Record<string, {
  name: string;
  prefecture: string;
  totals: Record<string, [revenue: number, expenditure: number]>;
}>;

export function evaluationAreas(index: EvaluationAreaIndex, fiscalYear: number): LocalGovBudget[] {
  const budgets: LocalGovBudget[] = [];
  for (const [code, area] of Object.entries(index)) {
    const pair = area.totals[fiscalYear];
    if (!pair) continue;
    budgets.push({
      code, name: area.name, prefecture: area.prefecture, fiscalYear,
      totalRevenue: pair[0], totalExpenditure: pair[1], revenues: [], expenditures: [],
    });
  }
  if (!budgets.length) throw new Error('市区町村の索引に該当年度がありません。');
  return budgets.sort((a, b) => a.code.localeCompare(b.code));
}

export async function loadEvaluationAreas(year: number) {
  const bytes = await fetchBoundedBytes('evaluation-search/areas.json', new AbortController().signal, 4 * 1024 * 1024, fetch);
  return evaluationAreas(JSON.parse(new TextDecoder().decode(bytes)), year);
}

/** 年度別の歳出総額（決算）。事業コストと比較する。 */
export interface BudgetTotalsFile {
  schemaVersion: 1;
  source: string;
  /** 自治体コード（都道府県は 2 桁）→ 年度 → 歳出総額（円） */
  totals: Record<string, Record<string, number>>;
}
let pendingTotals: Promise<BudgetTotalsFile> | null = null;
export function loadBudgetTotals(): Promise<BudgetTotalsFile> {
  pendingTotals ??= fetchJson<BudgetTotalsFile>(dataUrl('/evaluation-budget-totals.json')).catch((error) => {
    pendingTotals = null;
    throw error;
  });
  return pendingTotals;
}
