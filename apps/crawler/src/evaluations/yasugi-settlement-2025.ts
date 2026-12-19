import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import type { EvaluationDataset, ProjectEvaluation } from '../../../web/src/types/evaluation';
import { recordSha256 } from './enrichment';
import { sha256 } from './national-integration';
import type { SettlementReview } from './settlement-review';

export const YASUGI_DATE = '2026-12-19T20:20:19Z';
const snapshotSha256 = '2a44c2fd1566dea207e4f901fdf83fe8e1bc05c69f5e348dd64e7a96524b2137';

interface Cells {
  page: number;
  name: string;
  department: string;
  purpose: string;
  plan: string;
  costs: [string, string, string, string, string];
  previous: string;
  priorPublication: string;
  internal: string;
  external: string;
  scale: string[];
}
type Document = { sourceUrl: string; sha256: string; fetchedAt: string };

function readCells() {
  const bytes = readFileSync(new URL('../../../../data/evaluations/yasugi-settlement-2025.json', import.meta.url));
  assert.equal(sha256(bytes), snapshotSha256, 'Reviewed Yasugi cells changed');
  return JSON.parse(bytes.toString()) as { documents: [Document, Document]; rows: Cells[] };
}

function yen(raw: string) {
  assert.match(raw, /^(?:\d+|\d{1,3}(?:,\d{3})+)$/);
  return Number(raw.replace(/,/g, '')) * 1000;
}

/** 既存の同一PDF・同一ページの33票だけを補完。前年度版も照合し、後の資料で過去額を改訂しない。 */
export function yasugiSettlement(dataset: EvaluationDataset) {
  const { documents: [source, past], rows } = readCells();
  const byPage = new Map(rows.map(r => [r.page, r]));
  const enrichments: SettlementReview['enrichments'] = [];
  const projects = dataset.projects.map((p): ProjectEvaluation => {
    const first = p.evidence[0];
    if (first.sha256 !== source.sha256) return p;
    const row = byPage.get(first.page!);
    assert(row && first.sourceUrl === source.sourceUrl && p.projectName === row.name && p.municipalityCode === '32206');
    assert(!p.department && !p.activities && !p.amounts.length && !p.ratings.length && p.evaluatedFiscalYear === null);
    assert(!p.purpose || p.purpose.normalize('NFKC').replace(/\s/g, '') === row.purpose.normalize('NFKC').replace(/\s/g, ''));
    byPage.delete(row.page);
    enrichments.push({ targetId: p.id, targetRecordSha256: recordSha256(p) });

    const [rawValue, ...funding] = row.costs;
    const amountYen = yen(rawValue);
    assert.equal(funding.filter(Boolean).reduce((s, x) => s + yen(x), 0), amountYen);
    const prior = dataset.projects.filter(q => q.projectName === row.name && q.evaluatedFiscalYear === 2024)
      .flatMap(q => q.amounts.filter(a => a.kind === 'actual' && a.fiscalYear === 2024 && a.evidence.sha256 === past.sha256));
    assert.equal(prior.length, 1);
    assert.equal(prior[0].amountYen, yen(row.priorPublication));
    const quote = (rawText: string, cell: string) => ({ ...first, fetchedAt: source.fetchedAt, rawText, cell });
    const warnings = [...p.warnings];
    const evidence = [...p.evidence, quote(row.department, '担当課'), quote(row.plan, '手段（Plan）'),
      quote(row.costs.join('\n'), 'Ｒ７ ／ 総事業費・国県・地方債・その他・一般財源（千円）')];
    if (!p.purpose) evidence.push(quote(row.purpose, '目的'));
    if (yen(row.previous) !== yen(row.priorPublication)) {
      warnings.push(`令和6年度の総事業費は本票の前年欄で${row.previous}千円、令和6年度版で${row.priorPublication}千円です。年度比較には各年度版の決算額を使います。`);
      evidence.push(quote(row.previous, '令和7年度版 ／ Ｒ６総事業費（千円）'),
        { ...quote(row.priorPublication, '令和6年度版 ／ Ｒ６総事業費（千円）'),
          sourceUrl: past.sourceUrl, sha256: past.sha256, fetchedAt: past.fetchedAt });
    }
    const scale = row.scale.join('\n');
    return { ...p, department: row.department, purpose: p.purpose ?? row.purpose, activities: row.plan, evaluatedFiscalYear: 2025,
      amounts: [{ kind: 'actual', fiscalYear: 2025, amountYen, rawValue, rawUnit: '千円',
        evidence: quote(rawValue, '決算額 ／ Ｒ７総事業費（千円）') }],
      ratings: [
        { kind: 'self', label: '内部評価', value: row.internal, scale, evidence: quote(row.internal, 'R7 内部評価（Check）') },
        { kind: 'external', label: '外部評価', value: row.external, scale, evidence: quote(row.external, 'R7 外部評価（Check）') },
      ], evidence, warnings };
  });
  assert(byPage.size === 0 && enrichments.length === 33);
  const input: SettlementReview = { schemaVersion: 1, kind: 'settlement_review', generatedAt: YASUGI_DATE,
    municipalityCode: '32206', enrichments, snapshotSha256 };
  return { input, dataset: { ...dataset, projects, generatedAt: input.generatedAt } };
}
