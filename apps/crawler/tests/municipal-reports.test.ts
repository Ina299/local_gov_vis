import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { extractRelief, readReliefPlan, reliefCostYen } from '../src/evaluations/price-relief';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const plan = readReliefPlan(root, 'municipal-reports');
const projects = (code: string) => extractRelief(root, plan, code).projects;

test('追加した自治体の原票から事業名・出典・金額と年度を再現する', () => {
  const old = new Set(readReliefPlan(root).municipalities.map(m => m.code));
  assert.equal(plan.municipalities.length, 204);
  assert(plan.municipalities.every(m => !old.has(m.code)));
  const data = plan.municipalities.map(m => extractRelief(root, plan, m.code));
  const docs = data.flatMap(d => d.sources.flatMap(s => s.documents));
  assert.equal(docs.length, 252);
  assert.equal(docs.filter(d => d.hashBasis === 'document-text').length, 71);
  assert.equal(docs.filter(d => d.format === 'html').length, 6);
  const rows = data.flatMap(d => d.projects);
  assert.equal(rows.length, 3678);
  assert.equal(new Set(rows.map(p => p.id)).size, rows.length);
  assert.equal(rows.filter(p => p.ratings.length).length, 797);
  assert.equal(rows.filter(p => p.sourceScope === 'price-relief').length, 1074);
  for (const d of data) {
    const byUrl = new Map(d.sources.flatMap(s => s.documents.map(doc => [doc.url, doc] as const)));
    for (const p of d.projects) {
      assert(p.outcomes || p.amounts.length);
      const references = [...p.evidence, ...p.ratings.map(r => r.evidence), ...p.amounts.map(a => a.evidence)];
      for (const e of references) {
        const doc = byUrl.get(e.sourceUrl);
        assert(doc);
        assert.equal(e.hashBasis, doc.hashBasis);
        assert.equal(e.sha256, doc.sha256);
        assert.equal(e.format === 'html', e.page === null);
      }
      assert(p.amounts.length <= 1);
      for (const a of p.amounts) {
        assert.equal(a.kind, 'actual');
        assert.equal(a.fiscalYear, p.evaluatedFiscalYear);
      }
    }
  }
  for (const [year, count, actual, total] of [[2024, 2706, 1829, 155_522_286_334], [2025, 972, 687, 96_958_907_271]]) {
    const group = rows.filter(p => p.evaluatedFiscalYear === year);
    const amounts = group.flatMap(p => p.amounts);
    assert.equal(group.length, count);
    assert.equal(amounts.length, actual);
    assert.equal(amounts.reduce((sum, a) => sum + a.amountYen!, 0), total);
  }
});

test('公表本文のハッシュとPDF原本のハッシュを区別する', () => {
  const data = extractRelief(root, plan, '12229');
  const e = data.projects[0].evidence[0];
  assert.equal(e.format, 'html');
  assert.equal(e.hashBasis, 'document-text');
  assert.equal(e.page, null);
  assert.equal(projects('03303')[0].evidence[0].hashBasis, undefined);
});

test('渋谷区の複数ページにわたる表では対象年度の決算欄だけを採用する', () => {
  const p = projects('13113').find(p => p.projectName.includes('シブヤ未来科'))!;
  assert.equal(p.evidence[0].page, 20);
  assert.equal(p.amounts[0].evidence.page, 21);
  assert.equal(p.amounts[0].amountYen, 24_971_000);
  const row = (year: number, pos: number, value: string) => reliefCostYen({
    annualRow: [21, 512, '６ 27,185 24,971'], heading: [21, 470, '決算額（千円）'],
    value: [21, pos, value], unit: '千円',
  }, year);
  assert.equal(row(2024, 519, '24,971'), 24_971_000);
  assert.throws(() => row(2024, 513, '27,185'));
  assert.throws(() => row(2025, 519, '24,971'));
  assert.throws(() => row(2024, 513, '24,971'));
});

test('同一セル内の決算額、同名の別施設、交付金の内数と年度をまたぐ事業を区別する', () => {
  const iwate = projects('03303').find(p => p.projectName === '中学生国内英語研修派遣事業')!;
  assert.equal(iwate.amounts[0].amountYen, 1_791_000);
  assert.throws(() => reliefCostYen({ heading: [1, 24, '決算額', 58], value: [1, 24, '1,791千円', 74], unit: '千円' }));
  const support = projects('24210').filter(p => p.projectName === '障がい児支援事業');
  assert.deepEqual(support.map(p => p.amounts[0].amountYen), [7_433_000, 63_484_000]);
  assert.equal(new Set(support.map(p => p.amountDetail)).size, 2);
  const grant = projects('01647').find(p => p.projectName.includes('農業継続'))!;
  assert(grant.evidence.some(e => e.rawText === '31,880,000'));
  assert.equal(grant.amounts[0].amountYen, 41_000_000);
  const spanning = projects('03322').find(p => p.projectName.startsWith('運輸事業者'))!;
  assert.equal(spanning.amounts.length, 0);
  assert(spanning.warnings.some(w => w.includes('年度別内訳')));
});
