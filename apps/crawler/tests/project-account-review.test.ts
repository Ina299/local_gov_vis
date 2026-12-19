import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { extractNishinomiya, type NishinomiyaSnapshot } from '../src/evaluations/nishinomiya-2026';
import { applyAccountReview, type AccountReview } from '../src/evaluations/account-review';
import type { EvaluationDataset } from '../../web/src/types/evaluation';

const read = (path: string) => JSON.parse(readFileSync(new URL('../../../' + path, import.meta.url), 'utf8'));
const snapshot = (): NishinomiyaSnapshot => read('data/evaluations/nishinomiya-2026.json');

test('西宮市は再掲の施策総括、正規職員人件費、予算の欠測と決算の0円を区別する', () => {
  const data = extractNishinomiya(snapshot());
  assert.equal(data.projects.length, 455);
  assert.equal(data.projects.filter(p => p.amounts.some(a => a.kind === 'actual' && a.amountYen === 0)).length, 17);
  assert.equal(data.projects.filter(p => !p.amounts.some(a => a.kind === 'budget')).length, 18);
  assert.equal(data.projects.filter(p => p.account?.kind === 'special').length, 27);
  assert.equal(data.projects.filter(p => !p.account).length, 1);
  const first = data.projects[0];
  assert.equal(first.projectName, '開発指導関係事務');
  assert.equal(first.evaluatedFiscalYear, 2025);
  assert.equal(first.evaluationYear, 2026);
  assert.deepEqual(first.amounts.map(a => [a.kind, a.fiscalYear, a.amountYen, a.evidence.page]),
    [['actual', 2025, 4_229_000, 5], ['budget', 2026, 5_504_000, 5]]);
  assert.equal(first.indicators[0].targetYear, '毎年度');
  assert.match(first.activities!, /届出の受付及び協議を実施した/);
  assert(data.projects.every(p => p.activities && p.evidence.some(e =>
    e.cell === '令和７年度実施事業' && e.rawText === p.activities)));
  assert(data.projects.some(p => p.activities === '実施実績なし。'));
  assert(data.projects.some(p => p.indicators[0].targetYear === '令和10年度'));
  assert.equal(data.projects.filter(p => p.indicators[0].actual === null).length, 3);
  assert.equal(data.projects.filter(p => p.indicators[0].target === null).length, 36);
});

test('西宮市の原表で金額の対応が崩れた場合や二重登録は拒否する', () => {
  for (const column of [1, 3, 9]) {
    const s = snapshot();
    s.documents[0].sheets[0].actualCosts[column] = '999';
    assert.throws(() => extractNishinomiya(s), /不一致/);
  }
  const s = snapshot();
  s.documents[0].sheets[1].code = s.documents[0].sheets[0].code;
  assert.throws(() => extractNishinomiya(s), /重複/);
});

test('会計の補強は担当名に混じった横浜市の予算科目を分け、石岡市の総括と千歳市の繰出金を区別する', () => {
  const entries = read('apps/web/public/evaluations-index.json').municipalities as { municipalityCode: string; datasetPath: string }[];
  const records = (code: string): EvaluationDataset =>
    read('apps/web/public/' + entries.find(e => e.municipalityCode === code)!.datasetPath);
  const yokohama = records('14100');
  assert.equal(yokohama.projects.filter(p => p.account).length, 2304);
  assert(!yokohama.projects.some(p => p.department?.includes('歳出予算科目')));
  assert.equal(records('08205').projects.filter(p => p.accountSummary).length, 8);
  assert.equal(records('11243').projects.filter(p => p.account?.kind === 'special').length, 38);
  assert.equal(records('20202').projects.filter(p => p.account?.kind === 'enterprise').length, 13);
  const chitose = records('01224').projects;
  const current = chitose.filter(p => p.evaluatedFiscalYear === 2025);
  assert.equal(current.length, 841);
  assert.deepEqual(['general', 'special', 'enterprise'].map(kind => current.filter(p => p.account?.kind === kind).length),
    [700, 79, 8]);
  assert.equal(current.filter(p => !p.account).length, 54);
  const differences = current.filter(p => p.warnings.some(w => w.includes('決算説明書の事業費は')));
  assert.equal(differences.length, 6);
  const club = differences.find(p => p.projectName === '学童クラブ事業費')!;
  assert.equal(club.amounts.find(a => a.kind === 'actual')?.amountYen, 247_301_000);
  assert(club.warnings.some(w => w.includes('246,672,566円')));
  const included = current.flatMap(p => p.amounts.filter(a => a.includedInProjectId));
  assert.equal(included.length, 1);
  assert.equal(included[0].amountYen, 6_553_000);
  const exchange = current.find(p => p.id === included[0].includedInProjectId)!;
  assert.equal(exchange.projectName, '国際交流事業費');
  assert.equal(exchange.amounts.find(a => a.kind === 'actual')?.amountYen, 16_708_000);
  assert.equal(chitose.find(p => p.projectName === '国民健康保険特別会計繰出金' && p.evaluationYear === 2026)?.account?.kind, 'general');
  assert.equal(chitose.find(p => p.projectName === '療養諸費' && p.evaluationYear === 2026)?.account?.kind, 'special');
  const input = { schemaVersion: 1, kind: 'account_review', municipalityCode: '14100', generatedAt: '2026-12-19T16:57:46Z',
    enrichments: [{ targetId: yokohama.projects[0].id, targetRecordSha256: '0'.repeat(64), account: yokohama.projects[0].account! }] } satisfies AccountReview;
  assert.throws(() => applyAccountReview(yokohama, input));
});
