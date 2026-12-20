import type {
  AcquisitionStatus,
  EvaluationDataset,
  EvaluationEvidence,
  EvaluationSourceStatus,
  ProjectEvaluation,
} from '@/types/evaluation';
import { projectDepartment } from './projectAmountIndex';
import { includesTerms, normalizeSearch, searchTerms } from './projectNameSearch';

export const EVALUATION_STATUS_LABELS: Record<AcquisitionStatus, string> = {
  ok: '取得済み',
  partial: '一部取得',
  failed: '取得失敗',
  unsupported: '未対応',
  pending: '未取得',
};

export interface EvaluationFilters {
  municipality: string;
  evaluationYear: string;
  fiscalYear: string;
  query: string;
  nameOnly?: boolean;
}

export const EMPTY_EVALUATION_FILTERS: EvaluationFilters = {
  municipality: '', evaluationYear: '', fiscalYear: '', query: '',
};

export function matchesEvaluationYear(year: number | null, filter: string): boolean {
  return filter === '' || (filter === 'unknown' ? year === null : String(year) === filter);
}

// ローダーは更新ごとに新しい事業票を返す。同じ票の検索用テキストは入力のたびに作り直さない。
const searchTexts = new WeakMap<ProjectEvaluation, string>();

/** Official assessment-cycle and assessed fiscal years are deliberately independent. */
export function filterEvaluations(
  projects: ProjectEvaluation[], filters: EvaluationFilters,
): ProjectEvaluation[] {
  const terms = searchTerms(filters.query);
  return projects.filter((project) => {
    if (filters.municipality && project.municipalityCode !== filters.municipality) return false;
    if (!matchesEvaluationYear(project.evaluationYear, filters.evaluationYear)) return false;
    if (!matchesEvaluationYear(project.initialBudget?.fiscalYear ?? project.evaluatedFiscalYear, filters.fiscalYear)) return false;
    if (!terms.length) return true;
    if (filters.nameOnly) return includesTerms(normalizeSearch(project.projectName), terms);
    let text = searchTexts.get(project);
    if (text === undefined) {
      text = normalizeSearch([
        project.projectName, project.projectCode, project.amountDetail, project.municipalityName, projectDepartment(project), project.account?.label,
        project.initialBudget?.category, project.initialBudget?.item, project.initialBudget?.account,
        project.purpose, project.activities, project.outcomes,
        ...project.indicators.flatMap((indicator) => [indicator.name, indicator.target, indicator.actual]),
        ...project.ratings.flatMap((rating) => [rating.label, rating.value]),
      ].filter(Boolean).join(' '));
      searchTexts.set(project, text);
    }
    return includesTerms(text, terms);
  });
}

/** Keep current acquisition warnings visible for retained records from older assessment years. */
export function filterEvaluationSources(
  sources: EvaluationSourceStatus[], filters: EvaluationFilters,
): EvaluationSourceStatus[] {
  return sources.filter((source) => !filters.municipality || source.municipalityCode === filters.municipality);
}

export function evaluationMunicipalities(dataset: EvaluationDataset): { code: string; name: string }[] {
  const names = new Map<string, string>();
  for (const entry of [...dataset.sources, ...dataset.projects]) {
    names.set(entry.municipalityCode, entry.municipalityName);
  }
  return Array.from(names, ([code, name]) => ({ code, name }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

export function evaluationYearOptions(values: (number | null)[]): string[] {
  const years = Array.from(new Set(values.filter((value): value is number => value !== null)))
    .sort((a, b) => b - a).map(String);
  return values.includes(null) ? [...years, 'unknown'] : years;
}

export function formatEvaluationYear(year: number | null): string {
  return year === null ? '年度不明' : `${year}年度`;
}

const yen = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 20 });
const jst = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit',
});

/** Preserve zero. Do not estimate absent cost categories or round away source precision. */
export function formatEvaluationAmount(amountYen: number | null): string {
  return amountYen === null || !Number.isFinite(amountYen)
    ? '金額未取得'
    : `${yen.format(amountYen)}円`;
}

export function formatEvaluationTimestamp(value: string | null): string {
  if (!value) return '記録なし';
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return '日時不明';
  return `${jst.format(timestamp)}（日本時間）`;
}

/** Treat source links as untrusted data, even when rendered from a local static file. */
/** 既存のページ指定やビューア固有のフラグメントを保ち、PDFで原典ページが確定した場合だけ移動する。 */
export function evaluationDocumentUrl({ sourceUrl, format, page }: Pick<EvaluationEvidence, 'format' | 'sourceUrl' | 'page'>) {
  return format === 'pdf' && page != null && Number.isSafeInteger(page) && page > 0 && !sourceUrl.includes('#')
    ? sourceUrl + '#page=' + page : sourceUrl;
}

export function safeEvaluationUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isNullableString = (value: unknown) => value === null || isString(value);
const isNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
const isNullableNumber = (value: unknown) => value === null || isNumber(value);
const isArrayOf = (value: unknown, check: (entry: unknown) => boolean) =>
  Array.isArray(value) && value.every(check);
const isFormat = (value: unknown) => ['html', 'xlsx', 'pdf'].includes(String(value));
const isStatus = (value: unknown) => isString(value)
  && Object.prototype.hasOwnProperty.call(EVALUATION_STATUS_LABELS, value);

function hasValidHashBasis(value: Record<string, unknown>) {
  return value.hashBasis === undefined || (value.hashBasis === 'document-text'
    && (value.format === 'pdf' || value.format === 'html')
    && isString(value.sha256) && /^[a-f0-9]{64}$/.test(value.sha256));
}

function isEvidence(value: unknown): boolean {
  return isRecord(value)
    && ['sourceUrl', 'sourcePageUrl', 'fetchedAt', 'sha256', 'rawText'].every((key) => isString(value[key]))
    && isFormat(value.format) && hasValidHashBasis(value) && isNullableNumber(value.page)
    && isNullableString(value.sheet) && isNullableString(value.cell);
}

function isInitialBudget(value: unknown): boolean {
  return value === undefined || (isRecord(value) && Number.isInteger(value.fiscalYear)
    && ['account', 'category', 'item'].every(key => isString(value[key])));
}

/** Fail visibly on malformed assets rather than silently displaying incomplete/zero totals. */
export function parseEvaluationDataset(value: unknown): EvaluationDataset {
  const valid = isRecord(value) && value.schemaVersion === 1 && isString(value.generatedAt)
    && isArrayOf(value.sources, (source) => isRecord(source)
      && ['id', 'municipalityCode', 'municipalityName', 'sourcePageUrl', 'scope', 'message'].every((key) => isString(source[key]))
      && isNullableNumber(source.evaluationYear) && isStatus(source.status)
      && ['discoveredDocuments', 'fetchedDocuments', 'extractedProjects'].every((key) => isNumber(source[key]))
      && isNullableString(source.lastAttemptAt) && isNullableString(source.lastSuccessAt)
      && isArrayOf(source.documents, (document) => isRecord(document)
        && isString(document.url) && isFormat(document.format) && isStatus(document.status)
        && hasValidHashBasis(document) && isNullableString(document.sha256) && isNullableString(document.fetchedAt)
        && isNumber(document.projectCount) && isString(document.message)))
    && isArrayOf(value.projects, (project) => isRecord(project)
      && (project.sourceScope === undefined || project.sourceScope === 'price-relief')
      && (project.amountDetail === undefined || isString(project.amountDetail) && !!project.amountDetail.trim())
      && isInitialBudget(project.initialBudget)
      && (project.account === undefined || (isRecord(project.account)
        && (project.account.settlementYear === undefined || (Number.isInteger(project.account.settlementYear)
          && Number(project.account.settlementYear) >= 1000 && Number(project.account.settlementYear) <= 9999))
        && isString(project.account.kind) && ['ordinary', 'general', 'special', 'enterprise'].includes(project.account.kind)
        && isString(project.account.label) && !!project.account.label.trim() && isString(project.account.sourceUrl)
        && !!safeEvaluationUrl(project.account.sourceUrl) && Number.isInteger(project.account.page) && Number(project.account.page) > 0))
      && (project.accountSummary === undefined || typeof project.accountSummary === 'boolean')
      && ['id', 'municipalityCode', 'municipalityName', 'projectName'].every((key) => isString(project[key]))
      && ['projectCode', 'department', 'purpose', 'activities', 'outcomes'].every((key) => isNullableString(project[key]))
      && isNullableNumber(project.evaluationYear) && isNullableNumber(project.evaluatedFiscalYear)
      && ['extracted', 'partial'].includes(String(project.extractionStatus))
      && isArrayOf(project.warnings, isString) && isArrayOf(project.evidence, isEvidence)
      && isArrayOf(project.amounts, (amount) => isRecord(amount)
        && ['budget', 'actual', 'personnel', 'fullCost'].includes(String(amount.kind))
        && (amount.includedInProjectId === undefined || isString(amount.includedInProjectId) && !!amount.includedInProjectId.trim())
        && isNullableNumber(amount.fiscalYear) && isNullableNumber(amount.amountYen)
        && isString(amount.rawValue) && isString(amount.rawUnit) && isEvidence(amount.evidence))
      && isArrayOf(project.indicators, (indicator) => isRecord(indicator)
        && isString(indicator.name) && isNullableNumber(indicator.fiscalYear)
        && ['target', 'actual', 'unit'].every((key) => isNullableString(indicator[key]))
        && (indicator.targetYear === undefined || isString(indicator.targetYear))
        && isEvidence(indicator.evidence))
      && isArrayOf(project.ratings, (rating) => isRecord(rating)
        && ['self', 'external'].includes(String(rating.kind))
        && isString(rating.label) && isString(rating.value)
        && isNullableString(rating.scale) && isEvidence(rating.evidence)));
  if (!valid) throw new Error('事務事業評価データの形式を確認できませんでした。');
  return value as unknown as EvaluationDataset;
}
