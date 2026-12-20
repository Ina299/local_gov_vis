import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { EvaluationDataset } from '../../web/src/types/evaluation';
import { readSettlementPlans, extractSettlement2025 } from '../src/evaluations/municipal-settlements-2025';
import { buildSettlementReview } from '../src/evaluations/settlement-review';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const plans = readSettlementPlans(root);
const planFor = (code: string) => plans.find(plan => plan.municipalities.some(m => m.code === code))!;
const added = (code: string) => extractSettlement2025(root, planFor(code), code).projects;

function published(code: string): EvaluationDataset {
  const read = (file: string) => JSON.parse(readFileSync(join(root, 'apps/web/public', file), 'utf8'));
  const entry = read('evaluations-index.json').municipalities.find((m: { municipalityCode: string }) => m.municipalityCode === code);
  return read(entry.datasetPath);
}

test('令和7年度の決算、翌年度予算、人件費込みの総コストを別々に再現する', () => {
  const codes = plans.flatMap(plan => plan.municipalities.map(m => m.code));
  assert.equal(codes.length, 41);
  assert.equal(new Set(codes).size, codes.length);
  const rows = codes.flatMap(added);
  assert.equal(rows.length, 8252);
  assert(rows.every(p => p.evaluatedFiscalYear === 2025 && p.evidence[0].page && p.projectName === p.evidence[0].rawText));
  const amounts = rows.flatMap(p => p.amounts);
  for (const [kind, year, n, zero, sum] of [
    ['actual', 2025, 7455, 374, 813_112_254_947],
    ['budget', 2026, 2797, 150, 491_426_266_500],
    ['fullCost', 2025, 47, 0, 1_677_026_000],
  ] as const) {
    const group = amounts.filter(a => a.kind === kind);
    assert.equal(group.length, n);
    assert(group.every(a => a.fiscalYear === year && a.evidence.page && a.evidence.rawText === a.rawValue));
    assert.equal(group.filter(a => a.amountYen === 0).length, zero);
    assert.equal(group.reduce((s, a) => s + a.amountYen!, 0), sum);
  }
  assert(added('04207').every(p => p.amounts.length === 1 && p.amounts[0].kind === 'fullCost'));
  assert.throws(() => extractSettlement2025(root, plans[0], '../01'));
  const changed = structuredClone(planFor('01100'));
  changed.municipalities.find(c => c.code === '01100')!.rowsSha256 = '0'.repeat(64);
  assert.throws(() => extractSettlement2025(root, changed, '01100'), /Source cells changed/);
});

test('新規収録の主要施策は年度・決算欄・掲載ページと再掲の扱いを固定する', () => {
  const honjo = added('11211');
  assert.deepEqual(['general', 'special'].map(kind => honjo.filter(p => p.account?.kind === kind).length), [316, 31]);
  assert.equal(added('01555').length, 265);
  assert.equal(added('01235')[0].amounts[0].amountYen, 17_921_000);
  assert.equal(added('08542').filter(p => p.evidence[0].page === 46).length, 3);
  const noshiro = added('05202')[0];
  assert.equal(noshiro.amounts[0].evidence.page, 18);
  assert.equal(noshiro.evidence.find(e => e.rawText === noshiro.activities)?.page, 19);
  const traffic = added('11342').filter(p => p.projectName === '交通安全施策推進事業');
  assert.equal(traffic.length, 1);
  assert.deepEqual(traffic[0].amounts, []);
  assert.deepEqual([...new Set(traffic[0].evidence.map(e => e.page))], [11, 73]);
  assert.equal(added('10421').filter(p => !p.amounts.length).length, 2);
});

test('弘前市は同一事業に付いた施策ごとの総括と掲載ページを保つ', () => {
  const rows = added('02202');
  assert.equal(rows.length, 410);
  assert(rows.every(p => p.evaluationYear === 2026 && !p.amounts.length));
  const loans = rows.filter(p => p.projectName === '奨学貸付金');
  assert.equal(loans.length, 1);
  assert.deepEqual(loans[0].ratings.map(r => [r.value, r.evidence.page]), [['○', 87], ['◎', 428]]);
});

test('豊田市の同名事業を目別に区別し、愛荘町は繰越分と現年分の決算を円で収録する', () => {
  const toyota = added('23211');
  const giga = toyota.filter(p => p.projectName.normalize('NFKC') === 'GIGAスクール構想推進事業費');
  assert.equal(new Set(giga.map(p => p.amountDetail)).size, 4);
  assert.deepEqual(giga.map(p => p.amounts[0].amountYen), [1_554_343_780, 844_707_468, 5_473_391, 734_194_890]);
  const aisho = added('25425');
  assert.equal(aisho.length, 363);
  assert(aisho.every(p => p.amounts[0].rawUnit === '円' && p.evidence.some(e => e.cell === '決算の財源内訳')));
  assert.deepEqual(aisho.filter(p => p.projectCode === '5176').map(p => [p.projectName, p.amounts[0].amountYen]), [
    ['幼小中施設改修事業【R6→R7繰越明許】', 220_619_729],
    ['幼小中施設改修事業【現年・R7→R8繰越明許】', 26_102_112],
  ]);
});

test('四日市市は決算内訳を合算し、別事業を含む金額と明記された0円を区別する', () => {
  const rows = added('24202');
  assert.equal(rows.length, 254);
  const amounts = (code: string) => rows.find(p => p.projectCode === code)!.amounts;
  for (const [code, yen] of [['65', 1_116_299_000], ['234', 7_615_000]] as const) {
    const [actual] = amounts(code);
    assert.equal(actual.amountYen, yen);
    assert(actual.evidence.cell?.endsWith('内訳合計'));
    assert.equal(actual.rawUnit, '千円');
  }
  assert.equal(amounts('218')[0].amountYen, 0);
  assert.deepEqual(amounts('36'), []);
  assert.deepEqual(amounts('43'), []);
});

test('空欄や会計不明は推計せず、重複した分冊と共有の評価を識別する', () => {
  const city = added('01213');
  assert.equal(city.filter(p => p.warnings.some(w => w.includes('暫定版'))).length, 25);
  assert.deepEqual(['general', 'special', 'enterprise'].map(k => city.filter(p => p.account?.kind === k).length), [367, 10, 11]);
  assert.equal(added('08210').filter(p => !p.account).length, 43);
  assert.equal(added('21221').filter(p => !p.ratings.length).length, 47);
  assert.equal(added('11234').filter(p => !p.amounts.some(a => a.kind === 'actual')).length, 18);
  assert.equal(added('28203').filter(p => !p.amounts.some(a => a.kind === 'budget')).length, 19);
});

test('長門市は令和8年度評価と令和7年度決算を区別し、逆順の学校事業も同じ名称・決算額に対応する', () => {
  const rows = added('35211');
  assert.equal(rows.length, 165);
  assert.equal(rows.filter(p => p.account?.kind === 'general').length, 158);
  assert.equal(rows.filter(p => p.account?.kind === 'special').length, 7);
  assert.equal(rows.filter(p => p.ratings[0].value === '完了').length, 26);
  assert.equal(rows.filter(p => p.ratings[0].value.startsWith('見直し')).length, 9);
  assert(rows.every(p => p.evaluationYear === 2026 && p.amounts[0].rawUnit === '円' &&
    p.evidence.some(e => e.sourceUrl === p.account?.sourceUrl && e.page === p.account.page &&
      e.rawText === [p.projectName, p.department, p.amounts[0].rawValue].join('\n'))));
  assert.deepEqual(rows.filter(p => [159, 160].includes(p.evidence[0].page!))
    .map(p => [p.projectName, p.account?.page, p.amounts[0].amountYen]), [
    ['小学校統廃合事業', 177, 5_915_071], ['小中学校情報機器等整備事業', 176, 95_425_000],
  ]);
});

test('安来市は33票を重複登録せず、令和6年度版と令和7年度版の額を個別に保持する', () => {
  const data = published('32206');
  const current = data.projects.filter(p => p.evaluatedFiscalYear === 2025);
  assert.equal(current.length, 33);
  assert.equal(current.reduce((s, p) => s + p.amounts[0].amountYen!, 0), 1_934_803_000);
  assert(current.every(p => p.department && p.activities && p.purpose && p.ratings[0].kind === 'self' && p.ratings[1].kind === 'external'));
  assert.equal(current.filter(p => p.ratings[0].value !== p.ratings[1].value).length, 3);
  const app = current.find(p => p.projectName.startsWith('母子健康情報アプリ'))!;
  assert.equal(app.amounts[0].amountYen, 1_848_000);
  assert.equal(data.projects.find(p => p.evaluatedFiscalYear === 2024 && p.projectName === app.projectName)?.amounts[0].amountYen,
    2_453_000);
  assert(app.warnings.some(w => w.includes('前年欄で759千円')));
  assert.throws(() => buildSettlementReview('32206', data));
});

test('中野区の同名6票とさぬき市のLED化3票は出典別の内訳を保つ', () => {
  const current = (code: string) => published(code).projects.filter(p => p.evaluatedFiscalYear === 2025 && p.amountDetail);
  assert.equal(current('13114').length, 6);
  const led = current('37206');
  assert.equal(led.length, 3);
  assert.equal(new Set(led.map(p => p.amountDetail)).size, 3);
  assert.equal(led.reduce((s, p) => s + p.amounts.find(a => a.kind === 'actual')!.amountYen!, 0), 183_748_000);
});

test('八潮市・防府市は照合した決算だけに会計を付け、空欄や一致しない額は補完しない', () => {
  for (const [code, general, special, unconfirmed, blank] of [
    ['11234', [294, 33_174_500_124], [10, 11_661_405_746], 51, 18],
    ['35206', [450, 42_431_962_000], [92, 62_453_951_000], 0, 33],
  ] as const) {
    const data = published(code);
    const rows = data.projects.filter(p => p.id.startsWith('fy2025-' + code + '-'));
    const actual = rows.flatMap(p => p.amounts.filter(a => a.kind === 'actual' && a.fiscalYear === 2025)
      .map(a => ({ account: p.account, yen: a.amountYen! })));
    assert.equal(rows.length - actual.length, blank);
    assert.equal(actual.filter(a => !a.account).length, unconfirmed);
    for (const [kind, expected] of [['general', general], ['special', special]] as const) {
      const group = actual.filter(a => a.account?.kind === kind);
      assert.deepEqual([group.length, group.reduce((s, a) => s + a.yen, 0)], expected);
    }
    for (const p of rows.filter(p => p.account)) {
      assert.equal(p.account!.settlementYear, 2025);
      assert(p.evidence.some(e => e.sourceUrl === p.account!.sourceUrl && e.page === p.account!.page));
    }
    assert.throws(() => buildSettlementReview(code, data));
    if (code === '35206') {
      const project = rows.find(p => p.projectCode === '122')!;
      const proof = project.evidence.filter(e => e.sourceUrl === project.account!.sourceUrl);
      assert.deepEqual(proof.map(e => e.rawText), ['45,540', '1,341,100', '161,064']);
      assert.equal(project.amounts.find(a => a.kind === 'actual')!.amountYen, 1_548_000);
      assert.equal(rows.find(p => p.projectCode === '158')!.department, '子育て推進課');
    } else {
      const byName = (name: string) => rows.find(p => p.projectName === name)!;
      assert.equal(byName('西袋上馬場土地区画整理促進事業').account?.kind, 'general');
      assert.equal(byName('西袋上馬場土地区画整理事業').account?.kind, 'special');
      assert(!byName('介護保険運営事業').account);
    }
  }
});
