import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { extractRelief, readReliefPlan, reliefCostYen } from '../src/evaluations/price-relief';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const plan = readReliefPlan(root);
const projects = (code: string) => extractRelief(root, plan, code).projects;

test('効果検証の対象と実績額を確認できる範囲を区別し、全件の出典を照合する', () => {
  assert.equal(plan.municipalities.length, 869);
  assert.equal(plan.municipalities.filter(m => m.actual > 0).length, 485);
  assert.equal(new Set(plan.municipalities.map(m => m.code.slice(0, 2))).size, 47);
  const data = plan.municipalities.map(m => extractRelief(root, plan, m.code));
  const documents = data.flatMap(d => d.sources.flatMap(s => s.documents));
  assert.equal(new Set(documents.map(d => d.sha256)).size, 1060);
  assert.equal(documents.filter(d => d.format === 'xlsx').length, 12);
  const rows = data.flatMap(d => d.projects);
  assert.equal(rows.length, 6653);
  assert.equal(new Set(rows.map(p => p.id)).size, rows.length);
  for (const project of rows) {
    assert(project.sourceScope === 'price-relief' && project.extractionStatus === 'partial');
    assert(project.outcomes && project.evidence.length >= 2);
    assert(project.amounts.length <= 1);
    const [actual] = project.amounts;
    if (!actual) {
      assert(project.warnings.some(note => note.includes('集計対象外')));
      continue;
    }
    assert.equal(actual.kind, 'actual');
    assert.equal(actual.fiscalYear, project.evaluatedFiscalYear);
    assert.equal(actual.rawValue, actual.evidence.rawText);
    assert.equal(actual.evidence.sha256, project.evidence[0].sha256);
    assert(actual.amountYen && actual.amountYen > 0);
  }
  for (const [year, n, count, yen] of [[2024, 4324, 2141, 260_770_388_300], [2025, 2329, 977, 48_116_214_471]]) {
    const group = rows.filter(p => p.evaluatedFiscalYear === year);
    assert.equal(group.length, n);
    const amounts = group.flatMap(p => p.amounts);
    assert.equal(amounts.length, count);
    assert.equal(amounts.reduce((s, a) => s + a.amountYen!, 0), yen);
  }
  assert.throws(() => extractRelief(root, plan, '../01'));
  const changed = structuredClone(plan);
  changed.municipalities[0].rowsSha256 = '0'.repeat(64);
  assert.throws(() => extractRelief(root, changed, changed.municipalities[0].code), /Source cells changed/);
});

test('予算、充当分、単位未確認・混在、金額列から外れた値を受け入れない', () => {
  const cost = (title: string, value = '5,322', unit: '円' | '千円' = '円') =>
    reliefCostYen({ heading: [1, 3, title], value: [1, 7, value], unit });
  assert.equal(cost('総事業費（千円）', '５，３２２', '千円'), 5_322_000);
  assert.equal(cost('総事業費（決算）', '5,322円'), 5322);
  for (const heading of ['総事業費', '総事業費（実施計画）', '予算額', '総事業費うち国庫補助金',
    '事業費（見込）', '交付金充当額', '臨時交付金対象事業費', '事業費（予定）', '対象事業費（百万円）', '収入済額（千円）', '総事業費補助対象分']) {
    assert.throws(() => cost(heading, heading === '総事業費' ? '1234' : '1234円'));
  }
  const previous = { heading: [1, 3, '事業費（R6決算）'], value: [1, 7, '1234円'], unit: '円' } as const;
  const forYear = (year: number) => reliefCostYen({
    heading: [...previous.heading], value: [...previous.value], unit: previous.unit,
  }, year);
  assert.equal(forYear(2024), 1234);
  assert.throws(() => forYear(2025), /year mismatch/);
  assert.throws(() => cost('総事業費（円）', '896千円'));
  assert.throws(() => cost('決算額（千円）', '3,50', '千円'));
  assert.throws(() => cost('支出済額（円）', '99999999999999999'));
  assert.throws(() => reliefCostYen({ heading: [1, 'G3', '総事業費（円）'], value: [1, 'J9', '1234'], unit: '円' }));
});

test('学校給食の事業全体の金額を一度だけ使い、出典に交付金額を残す', () => {
  const lunch = projects('01430').find(p => p.evaluatedFiscalYear === 2025 && p.projectName.includes('小中学校給食'))!;
  assert.deepEqual(lunch.amounts.map(a => a.amountYen), [5_322_000]);
  assert(lunch.evidence.some(e => e.cell?.includes('交付金充当') && e.rawText === '4,080'));
  assert(projects('03484').every(p => !p.amounts.length && p.warnings.some(w => w.includes('単位'))));
  const niimi = projects('33210').find(p => p.projectName === '調整給付不足額給付事業')!;
  assert.equal(niimi.amounts[0].amountYen, 73_504_000);
  assert.deepEqual([...new Set(niimi.evidence.map(e => e.page))], [3, 4]);
});

test('別財源への振替と再掲を重複計上せず、対象が異なる同名事業は残す', () => {
  const kiso = projects('20432');
  const amounts = kiso.flatMap(p => p.amounts.map(a => a.amountYen));
  assert(amounts.includes(34_280_000) && !amounts.includes(5_710_000));
  assert.deepEqual(kiso.filter(p => p.projectName.includes('商品券配布事業')).map(p => p.amounts[0].amountYen), [28_002_401]);
  const yoshimi = projects('11347').filter(p => p.evaluatedFiscalYear === 2024);
  assert.equal(new Set(yoshimi.map(p => p.projectName)).size, 1);
  assert.equal(new Set(yoshimi.map(p => p.amountDetail)).size, 6);
  assert.deepEqual(yoshimi.flatMap(p => p.amounts.map(a => a.amountYen)), [14_588_000, 12_700_000, 130_534_000]);
});

test('Excelの計画額や充当額を使わず決算列を参照し、跨年度や同一工事は保留する', () => {
  const iwaki = projects('07204');
  assert.equal(iwaki.length, 22);
  assert.equal(iwaki.reduce((s, p) => s + p.amounts[0].amountYen!, 0), 4_867_385_478);
  const nursery = iwaki.find(p => p.projectName.includes('私立保育所'))!;
  const amount = nursery.amounts[0];
  assert.equal(amount.amountYen, 15_304_500);
  assert.equal(amount.evidence.format, 'xlsx');
  assert.equal(amount.evidence.sheet, '令和６年度実施計画');
  assert.match(amount.evidence.cell!, /^G9.*決算/);
  assert(nursery.evidence.some(e => e.cell?.startsWith('J9') && e.rawText === '12883200'));
  const voucher = projects('17205').find(p => p.projectName.includes('商品券'))!;
  assert.equal(voucher.evaluatedFiscalYear, 2025);
  assert.equal(voucher.amounts.length, 0);
  const lighting = projects('40342').filter(p => p.projectName.includes('LED'));
  assert.equal(lighting.length, 1);
  assert.equal(lighting[0].amounts.length, 0);
  assert(lighting[0].evidence.some(e => e.cell?.startsWith('B9')));
});

test('執行額と実績表の単位を確認し、予算列や翌年度分を混ぜない', () => {
  const voucher = projects('04214').find(p => p.projectName.includes('商品券'))!;
  assert.deepEqual(voucher.amounts.map(a => a.amountYen), [68_841_461]);
  assert(voucher.evidence.some(e => e.rawText.includes('最終執行額')));
  const takikawa = projects('01225').find(p => p.projectName.includes('給食'))!;
  assert.equal(takikawa.amounts[0].amountYen, 21_480_000);
  assert(projects('01225').filter(p => p.projectName.includes('繰越')).every(p => !p.amounts.length));
  const ot = projects('03461').find(p => p.projectName.includes('R6非課税化世帯'))!;
  assert.equal(ot.department, '健康福祉課');
  assert(!ot.projectName.includes('健康福祉課'));
  assert.equal(ot.amounts[0].amountYen, 14_544_849);
  const water = projects('01578').find(p => p.projectName.includes('水道事業'))!;
  assert.equal(water.projectName, '水道事業会計繰出金（交付金事業）');
  assert(water.activities?.includes('水道利用者'));
  assert.equal(water.amounts.length, 0);
});

test('同一事業への複数の充当は保留し、別掲の決算額は支出の内訳と照合する', () => {
  const toyama = projects('16201').filter(p => p.evaluatedFiscalYear === 2025 &&
    /こどもインフルエンザ予防接種費|こども医療費助成事業/.test(p.projectName));
  assert.equal(toyama.length, 2);
  assert(toyama.every(p => !p.amounts.length && p.evidence.some(e => e.cell === '同一年度の関連記載')));
  const total = (code: string, title: string) => projects(code)
    .filter(p => p.evaluatedFiscalYear === 2025 && p.projectName.startsWith(title))
    .reduce((s, p) => s + p.amounts[0].amountYen!, 0);
  assert.equal(total('20361', '水道料金負担軽減事業'), 17_980_751 + 297_711);
  assert.equal(total('21421', '学校運営応援事業'), 5_143_484);
  const lunch = projects('33606').find(p => p.projectName.includes('給食食材'))!;
  assert.equal(lunch.amounts[0].amountYen, 6_802_710);
  assert.deepEqual([...new Set(lunch.evidence.map(e => e.page))], [1, 5]);
});

test('自治体ごとの集計欄を読み分け、内訳と合計を同時に足さない', () => {
  const yokosuka = projects('14201');
  assert.equal(yokosuka.length, 25);
  assert.equal(yokosuka.reduce((s, p) => s + p.amounts[0].amountYen!, 0), 6_423_277_000);
  assert.deepEqual([...new Set(yokosuka.find(p => p.projectName === '指定管理事業者支援事業')!
    .evidence.map(e => e.page))].sort(), [8, 9]);
  const kani = projects('21214');
  assert.equal(kani.length, 8);
  assert.equal(kani.reduce((s, p) => s + p.amounts[0].amountYen!, 0), 73_329_810 + 61_200_000);
  const kyoto = projects('26100').find(p => p.projectName.includes('学校給食用食材費'))!;
  assert.equal(kyoto.amounts[0].amountYen, 389_027_000);
  assert.equal(kyoto.amounts[0].rawUnit, '千円');
  assert.equal(projects('28100').find(p => p.projectName.includes('学校給食の物価') &&
    p.evaluatedFiscalYear === 2025)!.amounts[0].amountYen, 1_762_288_560);
  for (const code of ['27100', '13104']) {
    const records = projects(code);
    assert(records.length && records.every(p => p.outcomes && p.amounts.length === 0));
  }
});

test('計画と実績が上下に並ぶ表で実績行を照合する', () => {
  const lunch = projects('01609').find(p => p.projectName.includes('学校給食'))!;
  assert.equal(lunch.amounts[0].amountYen, 4_183_000 + 265_000);
  assert(lunch.amounts[0].evidence.cell?.startsWith('CV75'));
  assert(lunch.evidence.some(e => e.cell?.startsWith('CA75') && e.rawText.includes('実')));
  const cost = { heading: [1, 'CV6', '事業費'], value: [1, 'CV75', '4448000円'], unit: '円' } as const;
  const check = (ref: string, label: string) => reliefCostYen({
    heading: [...cost.heading], value: [...cost.value], unit: cost.unit, phase: [1, ref, label],
  });
  assert.equal(check('CA75', '実績'), 4_448_000);
  assert.throws(() => check('CA75', '計画'));
  assert.throws(() => check('CA74', '実績'));
});
