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

/** 率を計算できる地域と、資料の収録段階を区別する。地図・凡例・絞り込みで同じ区分を使う。 */
export const RATE_BANDS = [
  { label: '30%以上', color: '#064e70' },
  { label: '10%以上〜30%未満', color: '#137da3' },
  { label: '1%以上〜10%未満', color: '#37a7c2' },
  { label: '1%未満', color: '#85d3e0' },
  { label: '参考値（年度違い）', color: '#d39b36' },
  { label: '歳出総額と比較不可', color: '#897a9e' },
  { label: '決算額を未確認', color: '#899bae' },
  { label: '事業票が未整理', color: '#b5c2ce' },
  { label: '評価本文を未取得', color: '#dce2e8' },
] as const;

export function isReferenceRate(c: CoverageEntry): boolean {
  return c.transparencyYear !== undefined && c.transparencyTotalYear !== undefined
    && c.transparencyYear !== c.transparencyTotalYear;
}

/** 0 は決算額を抽出できていないことを示す旧データの符号。割合・順位に使わない。 */
export function comparableRate(c?: CoverageEntry): number | null {
  return c?.transparency && !isReferenceRate(c) ? c.transparency : null;
}

export function rateBand(c: CoverageEntry): number {
  if (c.transparency === undefined) return 5;
  if (c.transparency === 0) return c.level <= 1 ? 6 : c.level === 2 ? 7 : 8;
  if (isReferenceRate(c)) return 4;
  return c.transparency >= 0.3 ? 0 : c.transparency >= 0.1 ? 1 : c.transparency >= 0.01 ? 2 : 3;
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
  /**
   * 事業別決算額の収録率: 評価資料から事業別に読み取れた決算額の合計 ÷ 歳出総額（決算）。同年度・会計確認済みの順に優先し、同条件では最も高い割合。
   * 0 は読み取れた決算額がない。省略は比べられない（決算額はあるが歳出総額の収録年度と重ならない等）
   */
  transparency?: number;
  transparencyYear?: number;
  /** 割った歳出総額の年度（transparencyYear の決算が未公表のときは直近の年度） */
  transparencyTotalYear?: number;
}

/**
 * 事業別決算額の収録率を計算する: 年度ごとの「読み取れた決算額の合計」を歳出総額（決算）で割り、同年度、会計確認済み、割合の順で選ぶ。
 * その年度の歳出総額が未収録（決算の公表待ち）なら、2 年以内の直近の年度の歳出総額で代える（totalYear に残す）。
 * 0 は読み取れた決算額がない。null は比べられない（歳出総額がない・収録額が歳出総額を上回る）
 */
export function transparencyOf(recordedByYear: Record<string, number>, totalsByYear: Record<string, number> | undefined,
  verified?: ReadonlySet<number>): { ratio: number; year: number; totalYear: number } | null | 0 {
  const years = Object.keys(recordedByYear).filter((y) => recordedByYear[y] > 0);
  if (!years.length) return 0;
  let best: { ratio: number; year: number; totalYear: number } | null = null;
  for (const y of years) {
    const totalYear = [0, 1, 2].map((d) => Number(y) - d).find((t) => (totalsByYear?.[String(t)] ?? 0) > 0);
    if (totalYear === undefined) continue;
    const total = totalsByYear![String(totalYear)];
    // 収録額が歳出総額を上回る年度は、年度の対応がずれている可能性があるため比べない
    if (recordedByYear[y] > total) continue;
    const ratio = recordedByYear[y] / total;
    // 同年度の比較を優先し、次に会計を確認できた年度を選ぶ。
    const rank = (c: { year: number; totalYear: number }) =>
      Number(c.totalYear === c.year) * 2 + Number(verified?.has(c.year) ?? false);
    const cand = { ratio, year: Number(y), totalYear };
    if (!best || rank(cand) > rank(best) || (rank(cand) === rank(best) &&
      (ratio > best.ratio || (ratio === best.ratio && cand.year > best.year)))) best = cand;
  }
  return best;
}
export interface EvaluationCoverageFile {
  schemaVersion: 1;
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
  pending ??= fetchJson<EvaluationCoverageFile>(dataUrl('/evaluation-coverage.json')).catch((error) => {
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
  comparison?: { recorded: number; total: number; scope?: import('./projectCostFlow').FlowScope; flow?: EvaluationPreview['flow'] };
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
  if (!transparency || !coverage?.transparencyYear) return preview?.flow;
  const flow = preview?.comparison?.flow ?? preview?.flow;
  return flow?.kind === 'actual' && flow.fiscalYear === coverage.transparencyYear ? flow : undefined;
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
