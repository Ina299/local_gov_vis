/**
 * Builds (and optionally imports) additive enrichments of published records from detailed sheets of the same businesses.
 *   node --import tsx apps/crawler/src/enrich-evaluations.ts --output-dir <dir> --generated-at <ISO> --codes <c,...>
 *   node --import tsx apps/crawler/src/enrich-evaluations.ts --import <dir> --generated-at <ISO>
 * Sheets come from the later-batch extractors of each municipality, run without excluding published businesses; the
 * published state is recomposed from everything generated before --generated-at, so a replay yields the same bytes.
 */
import { mkdir, readFile, readdir, writeFile, rename, rm, mkdtemp } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EvaluationDataset, EvaluationEvidence, EvaluationSourceStatus, ProjectEvaluation } from '../../web/src/types/evaluation';
import type { DocumentText, MunicipalityEvidence } from '../../web/src/types/evaluationEvidence';
import { sha256, verifyCoreIntegratedEvaluations } from './evaluations/national-integration';
import { ENRICHMENT_INPUTS, SUPPLEMENTAL_MANIFEST, composeSupplemental, loadBatches, loadEnrichmentBatches, loadManifest, verifySupplementalDecisionProofs, verifySupplementalEvaluations } from './evaluations/supplemental-integration';
import { SETTLEMENT_ACCOUNTS_DATE } from './evaluations/settlement-accounts-2025';
import { YASUGI_DATE } from './evaluations/yasugi-settlement-2025';
import { SETTLEMENT_REVIEW_DATE, buildSettlementReview } from './evaluations/settlement-review';
import { ACCOUNT_REVIEW_DATE, buildAccountReview } from './evaluations/account-review';
import { buildEnrichments, type EnrichmentInput } from './evaluations/enrichment';
import { laterExtractors } from './evaluations/expansion/later-registries';
import { enrichmentExtractors } from './evaluations/expansion/enrich/registry';
import { pathToFileURL } from 'node:url';
import { FULLTEXT_SINCE, fullText } from './evaluations/expansion/fulltext';
import { setPriorRecords } from './evaluations/expansion/run-context';
import type { CachedInput } from './evaluations/expansion/shared';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const generatedAt = arg('--generated-at');
if (!generatedAt || !Number.isFinite(Date.parse(generatedAt))) throw new Error('--generated-at <ISO timestamp> is required');
const json = (x: unknown) => Buffer.from(JSON.stringify(x) + '\n');
/** この日時以降に生成する補強は、空欄の目的・事業内容・成果も埋める（それより前の補強はバイト一致で再現する） */
const NARRATIVES_SINCE = '2026-11-01T00:00:00.000Z';
/** この日時以降に生成する補強は、両方とも年度の記載がない事業票を、同じ資料から作ったものに限って突き合わせる */
const YEARLESS_SINCE = '2026-11-04T00:00:00.000Z';
/** この日時以降に生成する補強は、年度の記載がない事業票どうしを、同じ公式ページに掲載された資料から作ったものも突き合わせる */
const SAME_PAGE_SINCE = '2026-11-06T00:00:00.000Z';
const sourcePages: { entries: { municipalityCode: string; sourceId: string; pageSourceId: string; recordedAt: string; section: string; label: string }[] } =
  JSON.parse(await readFile(join(root, 'data/evaluations/source-pages.json'), 'utf8'));

async function publishedBefore(): Promise<Map<string, Buffer>> {
  const manifest = await loadManifest(root);
  if (!manifest) return (await verifyCoreIntegratedEvaluations(root)).shards;
  const base = await verifyCoreIntegratedEvaluations(root, json(manifest.originalIndex));
  const earlier = (b: { generatedAt: string }) => Date.parse(b.generatedAt) < Date.parse(generatedAt!);
  const batches = (await loadBatches(root, manifest)).filter(earlier);
  const context = await verifySupplementalDecisionProofs(root, batches.flatMap(b => b.distinctDecisions ?? []));
  return composeSupplemental(base, batches, context, (await loadEnrichmentBatches(root, manifest)).filter(earlier)).assets.shards;
}

let trial: Record<string, { extract: (i: CachedInput, all: CachedInput[]) => ProjectEvaluation[]; scope: string }> | undefined;
async function build(output: string, codes: string[]) {
  if (arg('--module')) trial = (await import(pathToFileURL(resolve(arg('--module')!)).href)).entries;
  const shards = await publishedBefore();
  if ([ACCOUNT_REVIEW_DATE, SETTLEMENT_REVIEW_DATE, YASUGI_DATE, SETTLEMENT_ACCOUNTS_DATE].includes(generatedAt!) && !trial) {
    await mkdir(output, { recursive: true });
    for (const code of codes) {
      const dataset: EvaluationDataset = JSON.parse(shards.get(code)!.toString());
      const review = generatedAt === ACCOUNT_REVIEW_DATE
        ? await buildAccountReview(root, code, dataset)
        : buildSettlementReview(code, dataset);
      if (review.generatedAt !== generatedAt) throw new Error('Review date does not match ' + code);
      await writeFile(join(output, code + '.json'), json(review));
    }
    return;
  }
  const evidenceDir = join(root, 'apps/web/public/evaluation-evidence');
  const index = JSON.parse(await readFile(join(evidenceDir, 'index.json'), 'utf8'));
  await mkdir(output, { recursive: true });
  const report = [];
  for (const code of codes) {
    // --module (dry runs while writing an extractor) replaces the registries for this municipality.
    const extractors = trial ? [trial[code]].filter(Boolean)
      : [...laterExtractors, ...enrichmentExtractors].filter(r => Date.parse(generatedAt!) >= Date.parse(r.since)).map(r => r.extractors[code]).filter(Boolean);
    if (!extractors.length) throw new Error(`No later-batch extractor for ${code}`);
    const row = index.municipalities.find((r: { municipalityCode: string }) => r.municipalityCode === code);
    const muni: MunicipalityEvidence = JSON.parse(await readFile(join(evidenceDir, row.shardPath), 'utf8'));
    const inputs: CachedInput[] = [];
    for (const source of muni.sources) {
      if (source.text.status !== 'available' || !['pdf', 'html'].includes(source.format)) continue;
      if (source.acquisition.fetchedAt && Date.parse(source.acquisition.fetchedAt) > Date.parse(generatedAt!)) continue;
      const doc: DocumentText = JSON.parse(await readFile(join(evidenceDir, source.text.assetPath!), 'utf8'));
      const whole = Date.parse(generatedAt!) >= Date.parse(FULLTEXT_SINCE) ? await fullText(evidenceDir, source, doc.text) : { text: doc.text, complete: !doc.truncated };
      inputs.push({ municipalityCode: code, municipalityName: row.municipalityName, sourceId: source.id, sourceUrl: source.url, sourcePageUrl: source.url,
        sourceSha256: doc.sourceSha256, fetchedAt: source.acquisition.fetchedAt!, format: source.format as 'pdf' | 'html', text: whole.text, truncated: !whole.complete });
    }
    inputs.sort((a, b) => a.sourceId.localeCompare(b.sourceId));
    // Sheets are wanted precisely because they describe published businesses, so nothing is excluded as already published.
    setPriorRecords(() => []);
    const sheets: ProjectEvaluation[] = inputs.flatMap(input => extractors.flatMap(e => e.extract(input, inputs)));
    const all = (p: ProjectEvaluation) => [...p.evidence, ...p.amounts.map(a => a.evidence), ...p.indicators.map(i => i.evidence), ...p.ratings.map(r => r.evidence)];
    for (const p of sheets) for (const e of all(p)) {
      const src = inputs.find(d => d.sourceUrl === e.sourceUrl && d.sourceSha256 === e.sha256);
      const pos = e.cell?.match(/^extracted-text:chars:(\d+)-(\d+)$/);
      if (!src || !pos || src.text.slice(Number(pos[1]), Number(pos[2])) !== e.rawText || !e.rawText.length) throw new Error(`Evidence mismatch: ${p.id}`);
    }
    const bytes = shards.get(code);
    const published: ProjectEvaluation[] = bytes ? (JSON.parse(bytes.toString()) as EvaluationDataset).projects : [];
    const publishedIds = new Set(published.map(p => p.id));
    // 掲載ページ: 収集時に資料へのリンクを確認した公式ページ。リンク名の年度が食い違う資料どうしは同じページでも突き合わせない。
    const listing = new Map(muni.sources.filter(s => s.verification?.status === 'verified' && s.verification.evidenceSourceId && s.acquisition.sourceSha256)
      .map(s => [`${s.url}
${s.acquisition.sourceSha256}`, { page: s.verification!.evidenceSourceId!,
        years: new Set((s.years ?? []).filter(y => y.basis === 'official_link_label').map(y => y.calendarYear)) }]));
    // 収集時に掲載ページが記録されなかった資料は、保存したページの本文で確かめて記録した掲載ページ（source-pages.json）を使う。ページ内の見出しまで同じ資料だけを同じページとみなす。
    for (const e of sourcePages.entries.filter(e => e.municipalityCode === code && Date.parse(generatedAt!) >= Date.parse(e.recordedAt))) {
      const s = muni.sources.find(x => x.id === e.sourceId), page = muni.sources.find(x => x.id === e.pageSourceId);
      if (!s?.acquisition.sourceSha256 || s.verification?.evidenceSourceId || page?.text.status !== 'available') throw new Error(`Source page record does not apply: ${e.sourceId}`);
      const text: string = JSON.parse(await readFile(join(evidenceDir, page.text.assetPath!), 'utf8')).text, at = text.indexOf(`
${e.section}
`);
      if (at < 0 || text.indexOf(`
${e.section}
`, at + 1) >= 0 || !text.slice(at).includes(`
${e.label}
(`) || !s.title?.startsWith(`${e.label} (`))
        throw new Error(`Source page record is not on the saved page: ${e.sourceId}`);
      listing.set(`${s.url}
${s.acquisition.sourceSha256}`, { page: `${e.pageSourceId}#${e.section}`, years: new Set() });
    }
    const samePage = (a: EvaluationEvidence, b: EvaluationEvidence) => {
      const x = listing.get(`${a.sourceUrl}
${a.sha256}`), y = listing.get(`${b.sourceUrl}
${b.sha256}`);
      return !!x && !!y && x.page === y.page && (!x.years.size || !y.years.size || [...x.years].some(v => y.years.has(v)));
    };
    const { enrichments, skipped } = buildEnrichments(published, sheets.filter(p => !publishedIds.has(p.id)), Date.parse(generatedAt!) >= Date.parse(NARRATIVES_SINCE),
      Date.parse(generatedAt!) >= Date.parse(YEARLESS_SINCE), Date.parse(generatedAt!) >= Date.parse(SAME_PAGE_SINCE) ? samePage : undefined);
    const referenced = [...new Set(enrichments.flatMap(e => [...e.add.evidence, ...e.add.amounts.map(a => a.evidence), ...e.add.indicators.map(i => i.evidence), ...e.add.ratings.map(r => r.evidence)])
      .map(e => JSON.stringify([e.sourceUrl, e.sha256])))].sort();
    const sources: EvaluationSourceStatus[] = referenced.map(k => {
      const [url, hash] = JSON.parse(k); const input = inputs.find(i => i.sourceUrl === url && i.sourceSha256 === hash)!;
      return { id: `enrichment-${code}-${input.sourceId}`, municipalityCode: code, municipalityName: row.municipalityName, sourcePageUrl: url, evaluationYear: null, status: 'partial',
        discoveredDocuments: 1, fetchedDocuments: 1, extractedProjects: 0, scope: '既存レコードの補強に使った評価シート。この資料からの新規レコードはない。',
        message: '公開済みレコードと同じ事業の評価シートから、金額・指標・評価・所管を追加。', lastAttemptAt: input.fetchedAt, lastSuccessAt: input.fetchedAt,
        documents: [{ url, format: input.format, status: 'partial', sha256: hash, fetchedAt: input.fetchedAt, projectCount: 0, message: '既存レコードの補強の根拠' }] };
    });
    const counts = skipped.reduce<Record<string, number>>((m, s) => (m[s.reason] = (m[s.reason] ?? 0) + 1, m), {});
    report.push({ code, sheets: sheets.length, enriched: enrichments.length, skipped: counts,
      added: { amounts: enrichments.reduce((n, e) => n + e.add.amounts.length, 0), indicators: enrichments.reduce((n, e) => n + e.add.indicators.length, 0),
        ratings: enrichments.reduce((n, e) => n + e.add.ratings.length, 0), departments: enrichments.filter(e => e.add.department).length,
        purposes: enrichments.filter(e => e.add.purpose).length, activities: enrichments.filter(e => e.add.activities).length, outcomes: enrichments.filter(e => e.add.outcomes).length } });
    if (!enrichments.length) continue;
    const input: EnrichmentInput = { schemaVersion: 1, kind: 'evaluation_enrichment', generatedAt: generatedAt!, municipalityCode: code, enrichments, sources };
    await writeFile(join(output, `${code}.json`), json(input));
  }
  await writeFile(join(output, '../enrichment-report.json'), JSON.stringify({ generatedAt, municipalities: report }, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 1));
}

async function importDir(dir: string) {
  const current = await verifySupplementalEvaluations(root);
  const manifest = (await loadManifest(root))!;
  const base = await verifyCoreIntegratedEvaluations(root, json(manifest.originalIndex));
  const batches = await loadBatches(root, manifest);
  const context = await verifySupplementalDecisionProofs(root, batches.flatMap(b => b.distinctDecisions ?? []));
  const enrichment = await loadEnrichmentBatches(root, manifest);
  if (enrichment.some(b => Date.parse(b.generatedAt) >= Date.parse(generatedAt!))) throw new Error('Enrichment batches must be imported in time order');
  const inputs = new Map<string, Buffer>();
  for (const file of (await readdir(dir)).sort()) { if (!/^\d{5}\.json$/.test(file)) throw new Error(`Unexpected file ${file}`); inputs.set(file.slice(0, 5), await readFile(join(dir, file))); }
  if (!inputs.size) throw new Error('No enrichment inputs');
  const result = composeSupplemental(base, batches, context, [...enrichment, { generatedAt: generatedAt!, inputs }]);
  if (!result.assets.index.municipalities.every((r, i) => r.primaryEvaluationRecords === current.index.municipalities[i].primaryEvaluationRecords)) throw new Error('Enrichment changed record counts');
  await mkdir(join(root, ENRICHMENT_INPUTS), { recursive: true });
  for (const bytes of inputs.values()) await writeFile(join(root, ENRICHMENT_INPUTS, `${sha256(bytes)}.json`), bytes);
  for (const [code, bytes] of result.composed) {
    const row = result.assets.index.municipalities.find(r => r.municipalityCode === code)!;
    await writeFile(join(root, 'apps/web/public', row.datasetPath!), bytes);
  }
  const stage = await mkdtemp(join(root, 'data/evaluations/.enrichment-'));
  try {
    await writeFile(join(stage, 'manifest.json'), json(result.manifest)); await writeFile(join(stage, 'index.json'), result.assets.indexBytes);
    await rename(join(stage, 'manifest.json'), join(root, SUPPLEMENTAL_MANIFEST)); await rename(join(stage, 'index.json'), join(root, 'apps/web/public/evaluations-index.json'));
  } finally { await rm(stage, { recursive: true, force: true }); }
  const verified = await verifySupplementalEvaluations(root);
  console.log(JSON.stringify({ verified: true, enrichedMunicipalities: inputs.size, primaryEvaluationRecords: verified.index.primaryEvaluationRecords }));
}

if (arg('--import')) await importDir(resolve(arg('--import')!));
else {
  const output = arg('--output-dir'), codes = arg('--codes')?.split(',');
  if (!output || !codes?.every(c => /^\d{5}$/.test(c))) throw new Error('Use --output-dir <dir> --generated-at <ISO> --codes <c,...> or --import <dir> --generated-at <ISO>');
  await build(resolve(output), codes);
}
