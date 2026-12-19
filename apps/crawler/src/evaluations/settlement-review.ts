import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import type { EvaluationDataset, ProjectAccount, ProjectEvaluation } from '../../../web/src/types/evaluation';
import { recordSha256 } from './enrichment';
import { sha256 } from './national-integration';
import { settlementAccounts } from './settlement-accounts-2025';
import { yasugiSettlement } from './yasugi-settlement-2025';

export const SETTLEMENT_REVIEW_DATE = '2026-12-19T19:55:10Z';
const snapshotSha256 = '16c8bae2eacc9692fa24f203cd9a4901a82b2293f27822bb2022a7f1868cb577';

interface Match {
  id: string;
  sourceSha256: string;
  page: number;
  projectName: string;
  actualYen: number;
  reason: string;
}
type Line = Match & ({ detail: string } | {
  account: string;
  document: 'statement' | 'audit' | 'evaluation';
  at: number;
  statementName?: string;
  statementYen?: number;
  includedIn?: string;
});
interface Snapshot {
  documents: Record<'statement' | 'audit', { sourceUrl: string; sha256: string }>;
  municipalities: Record<string, Line[]>;
}
export interface SettlementReview {
  schemaVersion: 1;
  kind: 'settlement_review';
  generatedAt: string;
  municipalityCode: string;
  enrichments: { targetId: string; targetRecordSha256: string }[];
  snapshotSha256: string;
}

// このバッチだけに適用する照合表。最新の原本に置き換わっても過去の判定を変えない。
function snapshot(): Snapshot {
  const bytes = readFileSync(new URL('../../../../data/evaluations/statement-review-2025.json', import.meta.url));
  assert.equal(sha256(bytes), snapshotSha256, 'Reviewed source locations changed');
  return JSON.parse(bytes.toString());
}

function actual(p: ProjectEvaluation) {
  const amounts = p.amounts.filter(a => a.kind === 'actual' && a.fiscalYear === 2025);
  assert.equal(amounts.length, 1);
  assert(amounts[0].amountYen !== null);
  return amounts[0];
}

function additionalReview(code: string, dataset: EvaluationDataset) {
  if (code === '32206') return yasugiSettlement(dataset);
  if (code === '11234' || code === '35206') return settlementAccounts(code, dataset);
  return null;
}

export function buildSettlementReview(code: string, dataset: EvaluationDataset): SettlementReview {
  const reviewed = additionalReview(code, dataset);
  if (reviewed) return reviewed.input;
  const rows = snapshot().municipalities[code];
  assert(rows?.length && new Set(rows.map(r => r.id)).size === rows.length);
  const projects = new Map(dataset.projects.map(p => [p.id, p]));
  const enrichments = rows.map(row => {
    const p = projects.get(row.id);
    assert(p && p.municipalityCode === code && p.projectName === row.projectName);
    assert.equal(p.evidence[0].sha256, row.sourceSha256);
    assert.equal(p.evidence[0].page, row.page);
    assert.equal(actual(p).amountYen, row.actualYen);
    return { targetId: p.id, targetRecordSha256: recordSha256(p) };
  });
  return { schemaVersion: 1, kind: 'settlement_review', generatedAt: SETTLEMENT_REVIEW_DATE,
    municipalityCode: code, enrichments, snapshotSha256 };
}

/** 会計・支出の内数、未収録の決算欄を既存の票に加える。既存の金額・評価は維持する。 */
export function applySettlementReview(dataset: EvaluationDataset, input: SettlementReview): EvaluationDataset {
  const reviewed = additionalReview(input.municipalityCode, dataset);
  if (reviewed) {
    assert.deepEqual(input, reviewed.input, 'Settlement review does not match the records');
    return reviewed.dataset;
  }
  assert.deepEqual(input, buildSettlementReview(input.municipalityCode, dataset), 'Settlement review does not match the records');
  const { documents, municipalities } = snapshot();
  const matches = new Map(municipalities[input.municipalityCode].map(row => [row.id, row]));
  const projects = dataset.projects.map((p): ProjectEvaluation => {
    const row = matches.get(p.id);
    if (!row) return p;
    const warnings = [...p.warnings];
    if ('detail' in row) {
      assert(!p.amountDetail && row.detail);
      warnings.push(row.reason);
      return { ...p, amountDetail: row.detail, warnings };
    }
    assert(p.municipalityCode === '01224' && !p.account);
    const label = row.account;
    const kind = label === '一般会計' ? 'general' : label.endsWith('特別会計') ? 'special' : 'enterprise';
    if (kind === 'enterprise') assert(['水道事業会計', '下水道事業会計', '病院事業会計'].includes(label));
    const source = row.document === 'evaluation' ? p.evidence[0] : documents[row.document];
    const account: ProjectAccount = { kind, label, page: row.at, sourceUrl: source.sourceUrl };
    let amounts = p.amounts;
    if (row.includedIn) {
      const parent = dataset.projects.find(item => item.id === row.includedIn);
      assert(parent && parent.id !== p.id && parent.account?.label === label && parent.account.page === row.at);
      assert(row.statementYen && Math.ceil(row.statementYen / 1000) * 1000 === actual(parent).amountYen);
      const part = actual(p);
      assert(!part.includedInProjectId && row.actualYen <= row.statementYen);
      amounts = amounts.map(a => a === part ? { ...a, includedInProjectId: parent.id } : a);
    } else if (row.statementYen !== undefined && Math.ceil(row.statementYen / 1000) * 1000 !== row.actualYen) {
      warnings.push(`評価票の決算額は${row.actualYen.toLocaleString('ja-JP')}円です。決算説明書の事業費は${row.statementYen.toLocaleString('ja-JP')}円で、集計には評価票の額を使います。`);
    }
    if (row.statementName) warnings.push(`決算説明書の表記は「${row.statementName}」です。`);
    warnings.push(row.reason);
    return { ...p, account, amounts, warnings };
  });
  return { ...dataset, generatedAt: input.generatedAt, projects };
}
