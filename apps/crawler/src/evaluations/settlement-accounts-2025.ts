import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import type { EvaluationDataset, EvaluationEvidence, ProjectEvaluation } from '../../../web/src/types/evaluation';
import { recordSha256 } from './enrichment';
import { sha256 } from './national-integration';
import type { SettlementReview } from './settlement-review';

export const SETTLEMENT_ACCOUNTS_DATE = '2026-12-19T20:44:17Z';
const snapshotSha256 = '0e33985d52cd7a215c14a5f6156ae91d70b1681d33485026fea075c5d8a03b87';

interface Match {
  index: number;
  name: string;
  page: number;
  actual: string;
  department?: string;
  document: number;
  label: string;
  lines: [page: number, name: string, yen: string][];
}
interface Snapshot {
  documents: Record<string, { sourcePageUrl: string; sourceUrl: string; sha256: string; fetchedAt: string }[]>;
  municipalities: Record<string, { rowsSha256: string; matches: Match[] }>;
}

/** 収録順、原票のページ・金額、照合先の行を固定。同一の決算書行は再使用しない。 */
export function settlementAccounts(code: string, dataset: EvaluationDataset) {
  const dir = new URL('../../../../data/evaluations/', import.meta.url);
  const bytes = readFileSync(new URL('settlement-accounts-2025.json', dir));
  assert.equal(sha256(bytes), snapshotSha256);
  const snapshot: Snapshot = JSON.parse(bytes.toString());
  const snapshotCity = snapshot.municipalities[code];
  assert(snapshotCity && /^\d{5}$/.test(code));
  assert.equal(sha256(readFileSync(new URL('settlement-rows-2025/' + code + '.json', dir))), snapshotCity.rowsSha256);
  const added = dataset.projects.filter(p => p.id.startsWith('fy2025-' + code + '-'));
  const reviewed = new Map<string, ProjectEvaluation>();
  const used = new Set<string>();
  const enrichments: SettlementReview['enrichments'] = [];
  for (const row of snapshotCity.matches) {
    const p = added[row.index];
    assert(p && !p.account && !reviewed.has(p.id) && p.evaluatedFiscalYear === 2025);
    assert.equal(p.projectName, row.name);
    assert.equal(p.evidence[0].page, row.page);
    const [amount] = p.amounts.filter(a => a.kind === 'actual' && a.fiscalYear === 2025);
    assert(amount && amount.rawValue === row.actual && row.lines.length);
    const { sourcePageUrl, sourceUrl, fetchedAt, sha256: digest } = snapshot.documents[code][row.document];
    const { label, lines } = row;
    const kind = label === '一般会計' ? 'general' : 'special';
    assert(kind === 'general' || label.includes('特別会計'));
    let total = 0;
    const proof = lines.map(([page, heading, yen]): EvaluationEvidence => {
      const key = JSON.stringify([digest, page, heading, yen]);
      assert(!used.has(key));
      used.add(key);
      assert.match(yen, /^(?:\d+|\d{1,3}(?:,\d{3})+)$/);
      total += Number(yen.replace(/,/g, ''));
      return { sourcePageUrl, sourceUrl, sha256: digest, fetchedAt, format: 'pdf', page, sheet: null,
        rawText: yen, cell: `令和7年度決算 ／ ${label} ／ ${heading}（円）` };
    });
    assert(Number.isSafeInteger(total));
    assert.equal(amount.rawUnit, code === '35206' ? '千円' : '円');
    assert.equal(amount.amountYen, amount.rawUnit === '千円' ? Math.round(total / 1000) * 1000 : total);
    const warnings = [...p.warnings];
    if (lines.length > 1) warnings.push(`令和7年度決算は、${label}の${lines.length}行の合計と照合しました。各行の金額とページは出典に記録しています。`);
    else if (lines[0][1].normalize('NFKC') !== row.name.normalize('NFKC')) warnings.push(`決算資料での名称は「${lines[0][1]}」です。`);
    reviewed.set(p.id, { ...p, account: { kind, label, settlementYear: 2025, sourceUrl, page: lines[0][0] },
      department: row.department ?? p.department, evidence: [...p.evidence, ...proof], warnings });
    enrichments.push({ targetId: p.id, targetRecordSha256: recordSha256(p) });
  }
  const input: SettlementReview = { schemaVersion: 1, kind: 'settlement_review', municipalityCode: code,
    generatedAt: SETTLEMENT_ACCOUNTS_DATE, enrichments, snapshotSha256 };
  const projects = dataset.projects.map(p => reviewed.get(p.id) ?? p);
  return { input, dataset: { ...dataset, generatedAt: input.generatedAt, projects } };
}
