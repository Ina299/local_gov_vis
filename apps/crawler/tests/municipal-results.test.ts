import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildReviewedDataset, extractRelief, readReliefPlan, reliefCostYen } from '../src/evaluations/price-relief';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const plan = readReliefPlan(root, 'municipal-results');
const data = (code: string) => extractRelief(root, plan, code);

test('未収録だった35都道府県85市町村の事業票・金額・出典を再現する', () => {
  const prior = new Set([readReliefPlan(root), readReliefPlan(root, 'municipal-reports')]
    .flatMap(p => p.municipalities.map(m => m.code)));
  assert.equal(plan.municipalities.length, 85);
  assert.equal(new Set(plan.municipalities.map(m => m.code.slice(0, 2))).size, 35);
  const datasets = plan.municipalities.map(m => {
    assert(!prior.has(m.code) && m.records > 0);
    const result = data(m.code);
    for (const p of result.projects) {
      assert.equal(p.municipalityCode, m.code);
      assert(p.outcomes || p.amounts.length);
      assert(p.amounts.length <= 1);
      const references = [...p.evidence, ...p.amounts.map(a => a.evidence), ...p.ratings.map(r => r.evidence)];
      assert(references.every(e => result.sources.some(s =>
        s.documents.some(d => d.url === e.sourceUrl && d.format === e.format &&
          d.sha256 === e.sha256 && d.hashBasis === e.hashBasis))));
    }
    return result;
  });
  const projects = datasets.flatMap(d => d.projects);
  assert.equal(projects.length, 208);
  assert.equal(new Set(projects.map(p => p.id)).size, 208);
  assert.equal(projects.filter(p => p.sourceScope === 'price-relief').length, 25);
  const docs = datasets.flatMap(d => d.sources.flatMap(s => s.documents));
  assert.equal(docs.length, 88);
  assert.equal(docs.filter(d => d.format === 'xlsx').length, 8);
  const captures = docs.filter(d => d.hashBasis === 'document-text');
  assert.equal(captures.length, 9);
  assert.equal(captures.filter(d => d.format === 'pdf').length, 6);
  assert.equal(new Set(projects.filter(p => p.amounts.length).map(p => p.municipalityCode)).size, 47);
  for (const [year, cities, count, amounts, total] of [[2024, 80, 190, 114, 1_860_968_603], [2025, 8, 18, 6, 10_479_000]]) {
    const group = projects.filter(p => p.evaluatedFiscalYear === year);
    const costs = group.flatMap(p => p.amounts);
    assert.equal(new Set(group.map(p => p.municipalityCode)).size, cities);
    assert.equal(group.length, count);
    assert.equal(costs.length, amounts);
    assert.equal(costs.reduce((s, a) => s + a.amountYen!, 0), total);
    assert(costs.every(a => a.kind === 'actual' && a.fiscalYear === year));
  }
});

test('青森県の実績額と翌年度見込、森林環境譲与税の充当分と総額を区別する', () => {
  for (const [code, page, yen] of [['02362', 19, 11_421_000], ['02367', 20, 31_051_000], ['02424', 32, 12_558_000]] as const) {
    const p = data(code).projects[0];
    assert.equal(p.projectName, '学校給食費無償化事業');
    assert.equal(p.evidence[0].page, page);
    assert.equal(p.amounts[0].amountYen, yen);
    assert.equal(p.evaluatedFiscalYear, 2024);
  }
  assert.equal(data('13202').projects.find(p => p.evaluatedFiscalYear === 2025)?.amounts[0].amountYen, 1_117_000);
  assert(data('25213').projects.every(p => !p.amounts.length));
  assert.throws(() => reliefCostYen({ heading: [1, 2, 'うち森林環境譲与税（千円）'], value: [1, 3, '847'], unit: '千円' }));
});

test('介護予防事業では実施フラグと開催回数を区別し、他の自治体の行を拒否する', () => {
  const village = data('20307').projects.find(p => p.projectName === '介護予防普及啓発事業')!;
  assert.match(village.outcomes!, /講演会や相談会の開催（2回）/);
  assert.match(village.outcomes!, /介護予防教室等の開催（68回）/);
  assert.equal(village.amounts.length, 0);
  assert(village.evidence.some(e => e.sheet === '市町村Ⅱ' && e.cell?.startsWith('V860（')));
  const original = JSON.parse(readFileSync(join(root, 'data/evaluations/municipal-results/20307.json'), 'utf8'));
  for (const [address, replacement] of [['V860', 'V875'], ['V860', 'X860'], ['C860', 'C839']]) {
    const copy = structuredClone(original);
    const cell = copy.projects[1].results.find((r: unknown[]) => r[1] === address);
    cell[1] = replacement;
    assert.throws(() => buildReviewedDataset(copy, plan.generatedAt));
  }
  original.projects[1].results.find((r: unknown[]) => r[1] === 'O860')[2] = '0';
  assert.throws(() => buildReviewedDataset(original, plan.generatedAt));
});
