import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AccountKind, EvaluationDataset, ProjectAccount } from '../../../web/src/types/evaluation';
import { recordSha256 } from './enrichment';
import { sha256 } from './national-integration';

export const ACCOUNT_REVIEW_DATE = '2026-12-19T16:57:46Z';
type Sheets = Record<string, Record<string, [id: string, page: number, label: string][]>>;
interface Chitose {
  statement: { sourceUrl: string; sha256: string };
  evaluationSha256: string;
  matches: { id: string; name: string; page: number; label: string; yen: number }[];
}
export interface AccountReview {
  schemaVersion: 1;
  kind: 'account_review';
  generatedAt: string;
  municipalityCode: string;
  enrichments: { targetId: string; targetRecordSha256: string; account: ProjectAccount }[];
}

// 市の会計別決算書の区分。事業名の「特別会計繰出金」等では判定しない。
// 地方財政状況調査上の普通会計は組み替え後の純計なので、一般会計を普通会計扱いしない。
function classify(code: string, label: string): AccountKind {
  if (label === '一般会計') return 'general';
  if (code === '08205') {
    if (['水道事業特別会計', '下水道事業会計', '農業集落排水事業会計'].includes(label)) return 'enterprise';
    if (['国民健康保険会計', '介護サービス事業会計', '介護保険会計', '後期高齢者医療会計', '霊園事業会計', '駐車場会計'].includes(label)) return 'special';
  }
  if (code === '20202' && ['水道事業会計', '下水道事業会計', '病院事業会計', '上高地観光施設事業会計'].includes(label)) return 'enterprise';
  if (code === '14100' && [
    '介護保険事業費会計', '中央卸売市場費会計', '中央と畜場費会計', '港湾整備事業費会計', '市街地開発事業費会計',
    'みどり保全創造事業費会計', '国民健康保険事業費会計', '新墓園事業費会計', '公共事業用地費会計',
    '公害被害者救済事業費会計', '母子父子寡婦福祉資金会計', '自動車駐車場事業費会計', '後期高齢者医療事業費会計',
    '勤労者福祉共済事業費会計', '風力発電事業費会計',
  ].includes(label)) return 'special';
  if (['01224', '11243', '20202'].includes(code) && /特別会計(?:（.+）)?$/.test(label)) return 'special';
  throw new Error('Unreviewed account: ' + code + '/' + label);
}

async function snapshot<T>(root: string, filename: string, digest: string): Promise<T> {
  const bytes = await readFile(join(root, 'data/evaluations', filename));
  assert.equal(sha256(bytes), digest, filename + ' changed');
  return JSON.parse(bytes.toString());
}

export async function buildAccountReview(root: string, code: string, dataset: EvaluationDataset): Promise<AccountReview> {
  const projects = new Map(dataset.projects.map(p => [p.id, p]));
  const enrichments: AccountReview['enrichments'] = [];
  function add(id: string, digest: string, page: number, label: string, statement?: { url: string; name: string; yen: number }) {
    const p = projects.get(id);
    assert(p && p.municipalityCode === code && !p.account && p.evidence[0].sha256 === digest);
    const actual = p.amounts.find(a => a.fiscalYear === 2025 && a.kind === 'actual');
    assert(actual && actual.amountYen !== null);
    if (statement) {
      assert.equal(statement.name, p.projectName);
      assert.equal(Math.ceil(statement.yen / 1000) * 1000, actual.amountYen);
    } else if (p.evidence[0].page !== null) {
      assert.equal(p.evidence[0].page, page);
    }
    enrichments.push({ targetId: id, targetRecordSha256: recordSha256(p),
      account: { kind: classify(code, label), label, page, sourceUrl: statement?.url ?? p.evidence[0].sourceUrl } });
  }
  if (code === '01224') {
    const { statement, matches, evaluationSha256 } = await snapshot<Chitose>(root, 'chitose-accounts-2025.json',
      '174e032fca0aef33fb564700d35b59ca8a3372607f49449af9d2a677d37ddc9c');
    assert.equal(statement.sha256, '4a0d8e88937551f61c107945cadbd495cbc89d0ce0b71b25873d5b0bc62bcf04');
    for (const m of matches) add(m.id, evaluationSha256, m.page, m.label, { name: m.name, yen: m.yen, url: statement.sourceUrl });
  } else {
    const sheets = await snapshot<Sheets>(root, 'account-sheets-2025.json',
      'c4b3f938df7b56a18fb45731ef1e868c98ddfd5e7c6f4566f0ac90aa26470c4a');
    for (const [digest, rows] of Object.entries(sheets[code])) {
      assert.equal(new Set(rows.map(r => r[1])).size, rows.length);
      for (const [id, page, label] of rows) add(id, digest, page, label);
    }
  }
  return { schemaVersion: 1, kind: 'account_review', generatedAt: ACCOUNT_REVIEW_DATE, municipalityCode: code, enrichments };
}

/** Post-process after all pre-existing enrichments. No changes to amounts, original evidence or stable IDs. */
export function applyAccountReview(dataset: EvaluationDataset, input: AccountReview): EvaluationDataset {
  assert.equal(input.schemaVersion, 1);
  assert.equal(input.generatedAt, ACCOUNT_REVIEW_DATE);
  const targets = new Map(input.enrichments.map(r => [r.targetId, r]));
  assert(targets.size > 0 && targets.size === input.enrichments.length, 'Duplicate account target');
  const projects = dataset.projects.map(p => {
    const row = targets.get(p.id);
    if (!row) return p;
    targets.delete(p.id);
    const { account } = row;
    assert(p.municipalityCode === input.municipalityCode && recordSha256(p) === row.targetRecordSha256 && !p.account);
    assert.equal(classify(p.municipalityCode, account.label), account.kind);
    assert(Number.isInteger(account.page) && account.page > 0);
    if (p.municipalityCode === '01224') {
      assert.equal(account.sourceUrl, 'https://www.city.chitose.lg.jp/_res/projects/default_project/_page_/001/007/019/r7_____.pdf');
    } else {
      assert.equal(account.sourceUrl, p.evidence[0].sourceUrl);
    }
    let department = p.department;
    if (p.municipalityCode === '14100' && department?.includes('歳出予算科目')) {
      const [name, label] = department.split('歳出予算科目');
      assert(name.trim() && label.trim() === account.label, 'Yokohama account differs from the department suffix');
      department = name.trim();
    }
    const summary = p.municipalityCode === '08205' && p.projectName.endsWith('（総括）');
    return { ...p, department, account, ...(summary ? { accountSummary: true } : {}) };
  });
  assert.equal(targets.size, 0, 'Missing account targets');
  return { ...dataset, generatedAt: input.generatedAt, projects };
}
