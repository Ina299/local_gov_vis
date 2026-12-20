/**
 * 事務事業評価の整備状況（地図の層・収支図からの遷移先の判定用）を自治体ごとに 1 段階へまとめる。
 *   npm run -w @local-gov/crawler build:evaluation-coverage
 * 入力: apps/web/public/evaluation-evidence/index.json（資料・テキスト）と evaluations-index.json＋整理済み事業票（構造化）。
 * 出力: apps/web/public/evaluation-coverage.json。評価資料・事業票を更新したら再実行する。
 * evaluation-map.json は地図の件数・代表年度の上位事業・決算額の比較用。
 * evaluation-search/names.json は全国検索用の事業名と年度別金額。本文は自治体の個票から読む。
 * evaluation-search/areas.json は全国の市区町村表示用。財政指標などは含めない。
 * あわせて evaluation-budget-totals.json（年度別の歳出総額＝決算。事業コストの流れで「全体」として並べる）も作る。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LocalGovBudget } from '../../web/src/types/budget';
import type { EvaluationDataset } from '../../web/src/types/evaluation';
import type { EvidenceIndex } from '../../web/src/types/evaluationEvidence';
import type { EvaluationIndex } from '../../web/src/lib/evaluationLoader';
import * as flowLib from '../../web/src/lib/projectCostFlow';
import * as amountLib from '../../web/src/lib/projectAmountIndex';
import * as coverageLib from '../../web/src/lib/evaluationCoverage';
import type { BudgetTotalsFile, CoverageEntry, EvaluationAreaIndex, EvaluationCoverageFile, EvaluationPreviews } from '../../web/src/lib/evaluationCoverage';
import { readdir } from 'node:fs/promises';

// web 側は CommonJS として読み込まれるため、名前付き export は default 経由になることがある
const interop = <T,>(m: T) => ((m as { default?: unknown }).default ?? m) as T;
const { costFlowYears, preferredFlow, scopedFlow, scopeOf, canCompareExpenditure } = interop(flowLib);
const { projectAmountIndex } = interop(amountLib);
const { COVERAGE_LEVELS, transparencyOf, projectScope } = interop(coverageLib);

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const publicDir = join(root, 'apps/web/public');
const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8')) as T;

const evidence = await readJson<EvidenceIndex>(join(publicDir, 'evaluation-evidence/index.json'));
const structured = await readJson<EvaluationIndex>(join(publicDir, 'evaluations-index.json'));
const datasets = new Map(structured.municipalities.filter((m) => m.dataStatus === 'primary_available' && m.datasetPath).map((m) => [m.municipalityCode, m.datasetPath!]));

// 歳出総額（決算）: 都道府県は budgets.json、市区町村は municipal-all/{年度}.json
const totals: BudgetTotalsFile['totals'] = {};
const areas: EvaluationAreaIndex = {};
const add = (b: LocalGovBudget) => { (totals[b.code] ??= {})[String(b.fiscalYear)] = b.totalExpenditure; };
(await readJson<LocalGovBudget[]>(join(publicDir, 'budgets.json'))).forEach(add);
for (const file of (await readdir(join(publicDir, 'budgets/municipal-all'))).filter((f) => /^\d{4}\.json$/.test(f)).sort()) {
  for (const b of await readJson<LocalGovBudget[]>(join(publicDir, 'budgets/municipal-all', file))) {
    add(b);
    const area = areas[b.code] ??= { name: b.name, prefecture: b.prefecture, totals: {} };
    area.totals[b.fiscalYear] = [b.totalRevenue, b.totalExpenditure];
  }
}
function flowPreview(year: flowLib.CostFlowYear, initial = false): NonNullable<EvaluationPreviews[string]['flow']> {
  return {
    ...(scopeOf(year) !== 'unknown' && { scope: scopeOf(year) }),
    kind: year.kind, fiscalYear: year.fiscalYear, total: year.total, count: year.projects.length, initial,
    top: year.projects.slice(0, 5).map(p => ({ name: p.name, amount: p.amount, id: p.recordIds[0] })),
  };
}

// 収録率の年度は事業数で絞らない。通常のプレビューと異なるときだけ、その決算の上位事業も配信する。
const withTransparency = (entry: CoverageEntry, actual: flowLib.CostFlowYear[],
  totalsKey: string, preview: EvaluationPreviews[string]): CoverageEntry => {
  const recorded = Object.fromEntries(actual.filter(canCompareExpenditure).map(y => [String(y.fiscalYear), y.total]));
  const verified = new Set(actual.filter(y => scopeOf(y) === 'ordinary' || scopeOf(y) === 'general').map(y => y.fiscalYear));
  const t = transparencyOf(recorded, totals[totalsKey], verified);
  if (t === 0) return { ...entry, transparency: 0 };
  if (t) {
    const scope = scopeOf(actual.find(y => y.fiscalYear === t.year)!);
    preview.comparison = { recorded: recorded[t.year], total: totals[totalsKey][t.totalYear],
      ...(scope !== 'unknown' && { scope }) };
    if (preview.flow?.kind !== 'actual' || preview.flow.fiscalYear !== t.year) {
      preview.comparison.flow = flowPreview(actual.find(y => y.fiscalYear === t.year)!);
    }
  }
  return t ? { ...entry, transparency: Math.round(t.ratio * 1e6) / 1e6, transparencyYear: t.year, transparencyTotalYear: t.totalYear } : entry;
};

const municipalities: EvaluationCoverageFile['municipalities'] = {};
const previews: EvaluationPreviews = {};
const names: Record<string, string[]> = {};
const amounts: Record<string, amountLib.AmountRow[]> = {};
const addRegion = async (entry: EvidenceIndex['municipalities'][number], code: string, datasetPath?: string) => {
  let level: number;
  let flowYear: number | undefined;
  let scope: CoverageEntry['projectScope'];
  let actual: flowLib.CostFlowYear[] = [];
  const preview: EvaluationPreviews[string] = previews[code] = {
    status: entry.evidenceStatus,
    texts: entry.substantiveTextDocumentCount,
    otherTexts: Math.max(0, entry.textDocumentCount - entry.substantiveTextDocumentCount),
    pages: entry.evaluationPageCount,
    records: 0,
  };
  if (datasetPath) {
    const projects = (await readJson<EvaluationDataset>(join(publicDir, datasetPath))).projects;
    preview.records = projects.length;
    scope = projectScope(projects);
    // 同名の別年度分なども残し、自治体の検索結果と事業票の件数をそろえる。
    const index = projectAmountIndex(projects);
    if (projects.length) {
      names[code] = projects.map(p => p.projectName);
      amounts[code] = index.rows;
    }
    actual = costFlowYears(projects, 1, 'actual', totals, index).map(y => scopedFlow(y));
    const budget = costFlowYears(projects, 1, 'budget', totals, index);
    const year = preferredFlow(actual, budget);
    flowYear = year?.fiscalYear;
    if (year) {
      const initial = year.kind === 'budget' && projects.some(p => p.initialBudget?.fiscalYear === year.fiscalYear);
      preview.flow = flowPreview(year, initial);
    }
    level = year ? 0 : 1;
  } else if (entry.substantiveTextDocumentCount > 0) level = 2;
  else if (entry.textDocumentCount > 0) level = 3;
  else if (entry.evaluationPageCount > 0) level = 4;
  else level = 5;
  municipalities[code] = withTransparency({ level, flowYear, projectScope: scope }, actual, code, preview);
  return level;
};

const counts = new Array<number>(COVERAGE_LEVELS.length).fill(0);
for (const entry of [...evidence.municipalities].sort((a, b) => a.municipalityCode.localeCompare(b.municipalityCode))) {
  const code = entry.municipalityCode;
  counts[await addRegion(entry, code, datasets.get(code))]++;
}

// 都道府県（地図の都道府県表示は 2 桁コード）。資料・テキストは evaluation-evidence-prefectures、事業票は evaluations-prefectures
const prefectureIndex = await readJson<EvidenceIndex>(join(publicDir, 'evaluation-evidence-prefectures/index.json')).catch(() => null);
const prefectureCounts = new Array<number>(COVERAGE_LEVELS.length).fill(0);
const prefectureStructured = await readJson<EvaluationIndex>(join(publicDir, 'evaluations-prefectures-index.json')).catch(() => null);
for (const entry of prefectureIndex?.municipalities ?? []) {
  const row = prefectureStructured?.municipalities.find((m) => m.municipalityCode === entry.municipalityCode && m.dataStatus === 'primary_available');
  prefectureCounts[await addRegion(entry, entry.prefectureCode, row?.datasetPath ?? undefined)]++;
}
console.log('prefectures', JSON.stringify(Object.fromEntries(COVERAGE_LEVELS.map((label, i) => [label, prefectureCounts[i]]))));

const out: EvaluationCoverageFile = { schemaVersion: 1, evidenceSnapshotAt: evidence.snapshotAt, structuredGeneratedAt: structured.generatedAt, levels: [...COVERAGE_LEVELS], municipalities };
await writeFile(join(publicDir, 'evaluation-coverage.json'), JSON.stringify(out) + '\n');
await writeFile(join(publicDir, 'evaluation-map.json'), JSON.stringify(previews) + '\n');
await mkdir(join(publicDir, 'evaluation-search'), { recursive: true });
await writeFile(join(publicDir, 'evaluation-search/names.json'), JSON.stringify({ schemaVersion: 1, names, amounts }) + '\n');
await writeFile(join(publicDir, 'evaluation-search/areas.json'), JSON.stringify(areas) + '\n');
console.log(JSON.stringify(Object.fromEntries(COVERAGE_LEVELS.map((label, i) => [label, counts[i]])), null, 1));

const sortedTotals = Object.fromEntries(Object.keys(totals).sort().map((code) => [code, totals[code]]));
await writeFile(join(publicDir, 'evaluation-budget-totals.json'), JSON.stringify({ schemaVersion: 1, source: '総務省「地方財政状況調査」決算収支の状況（表02）の歳出総額', totals: sortedTotals } satisfies BudgetTotalsFile) + '\n');
console.log(`budget totals: ${Object.keys(totals).length}団体`);
const measured = Object.values(municipalities).filter((e) => e.transparency);
console.log(`事業別決算額の収録率: ${measured.length}団体（年度違いの参考値: ${measured.filter((e) => e.transparencyYear !== e.transparencyTotalYear).length}）`);
