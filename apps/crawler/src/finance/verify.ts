import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BudgetItem, LocalGovBudget } from '../types/budget.js';

function checkSum(items: BudgetItem[], total: number, path: string) {
  let sum = 0;
  for (const item of items) {
    assert(Number.isSafeInteger(item.amount) && item.amount >= 0, path + '/' + item.name);
    if (item.children) checkSum(item.children, item.amount, path + '/' + item.name);
    sum += item.amount;
  }
  assert.equal(sum, total, path);
}

export function verifyAccount(b: LocalGovBudget) {
  const key = b.code + '/' + b.fiscalYear;
  assert(b.population && b.population > 0, key);
  assert.equal(b.perCapitaExpenditure, Math.round(b.totalExpenditure / b.population), key + ' 1人当たり');
  assert(b.totalExpenditure > 0 && b.totalRevenue > 0, key);
  checkSum(b.revenues, b.totalRevenue, key + ' 歳入');
  checkSum(b.expenditures, b.totalExpenditure, key + ' 目的別');
  checkSum(b.expendituresByNature ?? [], b.totalExpenditure, key + ' 性質別');
  for (const { name, amount, generalFunds } of b.expenditures) {
    assert(generalFunds != null && generalFunds >= 0 && generalFunds <= amount, key + ' ' + name + ' 一般財源');
  }
}

/** 配信用の複数ファイルに別年度・旧版が混ざると、地図と詳細の数字が変わってしまう。 */
export function verifyFinanceFiles(publicDir: string) {
  const read = <T>(file: string): T => JSON.parse(readFileSync(join(publicDir, file), 'utf8'));
  const prefectures = read<LocalGovBudget[]>('budgets.json');
  const { years: populations } = read<{ years: Record<number, Record<string, number>> }>('evaluation-search/population.json');
  const { totals } = read<{ totals: Record<string, Record<number, number>> }>('evaluation-budget-totals.json');
  const areas = read<Record<string, { totals: Record<number, [number, number]> }>>('evaluation-search/areas.json');
  const years = new Set(prefectures.map((b) => b.fiscalYear));
  const compact = new Map<string, LocalGovBudget>();
  const wards = new Map<number, number>();
  const seen = new Set<string>();

  for (const year of years) {
    const rows = read<LocalGovBudget[]>(`budgets/municipal-all/${year}.json`);
    assert.equal(rows.length, 1741, `${year}年度 市区町村数`);
    for (const row of rows) {
      assert.equal(row.fiscalYear, year);
      compact.set(row.code + ':' + year, row);
    }
  }
  assert.equal(compact.size, 1741 * years.size);
  function verify(b: LocalGovBudget) {
    const { code, fiscalYear: year } = b;
    const key = code + ':' + year;
    assert(!seen.has(key), key + ' 重複');
    seen.add(key);
    verifyAccount(b);
    assert.equal(b.population, populations[year]?.[code], key + ' 住基人口');
    assert.equal(b.totalExpenditure, totals[code]?.[year], key + ' 事業評価の歳出総額');
    if (code.length === 2) return;
    const area = areas[code]?.totals[year];
    assert.deepEqual(area, [b.totalRevenue, b.totalExpenditure], key + ' 事業評価の全国地図');
    const row = compact.get(key);
    assert(row && row.population === b.population && row.totalRevenue === b.totalRevenue &&
      row.totalExpenditure === b.totalExpenditure, key + ' 全国地図');
    for (const field of ['revenues', 'expenditures'] as const) {
      for (const item of row[field]) {
        assert.equal(item.amount, b[field].find((e) => e.name === item.name)?.amount, key + ' ' + item.name);
      }
    }
    assert(row.expenditures.some((e) => e.name === '商工費'), key + ' 商工費');
    const grant = b.revenues.find((r) => r.name === '特別区財政調整交付金');
    if (grant) wards.set(year, (wards.get(year) ?? 0) + grant.amount);
  }
  prefectures.forEach(verify);
  assert.equal(prefectures.length, 47 * years.size);
  for (const code of new Set(prefectures.map((b) => b.code))) {
    const rows = read<LocalGovBudget[]>(`budgets/municipal/${code}.json`);
    rows.forEach(verify);
  }
  assert.equal(seen.size, 1788 * years.size);
  for (const tokyo of prefectures.filter((b) => b.code === '13')) {
    const grant = tokyo.expenditures.flatMap((item) => item.children ?? [])
      .find((e) => e.name === '特別区財政調整交付金');
    assert(grant && grant.amount === wards.get(tokyo.fiscalYear), `${tokyo.fiscalYear}年度 都区の調整交付金`);
  }
  return seen.size;
}
