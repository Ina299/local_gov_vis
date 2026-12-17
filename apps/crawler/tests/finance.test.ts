import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { addTable, amount, statFiles, type Accounts } from '../src/finance/tables.js';
import { buildFinance } from '../src/finance/accounts.js';
import { verifyAccount, verifyFinanceFiles } from '../src/finance/verify.js';
import type { LocalGovBudget } from '../src/types/budget.js';

const publicDir = new URL('../../web/public/', import.meta.url);
function budget(code: string, year: number) {
  const file = code.length === 2 ? 'budgets.json' : 'budgets/municipal/' + code.slice(0, 2) + '.json';
  const rows: LocalGovBudget[] = JSON.parse(readFileSync(new URL(file, publicDir), 'utf8'));
  const found = rows.find((b) => b.code === code && b.fiscalYear === year);
  assert(found);
  return found;
}

test('distinguishes municipal and prefectural schedules and the 2025 fiscal year from the survey year', () => {
  assert.equal(statFiles('municipal', 2025).find((s) => s.table === 2)?.id, '000040531845');
  assert.equal(statFiles('prefecture', 2025).find((s) => s.table === 2)?.id, '000040531975');
  const data: Accounts = new Map();
  const target = new Map([['01100', data]]);
  const fields = ['決算年度', '団体コード', '表番号', '行番号', '行名称', '列001', '列002'];
  const row = [2025, 11002, 2, 1, '収支', 12345, 0];
  addTable(target, [fields, row], 'municipal', 2025, 2);
  assert.equal(amount(data, 2, 1, 1), 12345);
  assert.equal(amount(data, 2, 1, 2), 0);
  assert.throws(() => addTable(target, [fields, row], 'municipal', 2025, 2), /重複/);
  assert.throws(() => addTable(target, [fields, [2026, ...row.slice(1)]], 'municipal', 2025, 2), /年度/);
  data.clear();
  addTable(target, [
    ['団体コード', '決算年度', '表番号', '行番号', '行名称', '001:歳入', '002:歳出'],
    ['011002', '2024', '02', '01', '収支', '12345', ''],
  ], 'municipal', 2024, 2);
  assert.equal(amount(data, 2, 1, 1), 12345);
  assert.throws(() => amount(data, 2, 1, 2), /金額が不正/);
});

test('札幌市の列ずれと二重集計を防ぎ、歳入・目的別・性質別の変更を検知する', () => {
  const city = budget('01100', 2024);
  assert.equal(city.totalRevenue, 1_239_448_780_000);
  assert.equal(city.totalExpenditure, 1_229_157_420_000);
  const purpose = (name: string) => city.expenditures.find((e) => e.name === name)!;
  assert.equal(purpose('農林水産業費').children!.find((e) => e.name === '林業費')!.amount, 7_260_000);
  assert.equal(purpose('商工費').amount, 96_187_732_000);
  assert.equal(purpose('消防費').amount, 19_754_263_000);
  assert.equal(purpose('教育費').amount, 174_961_868_000);
  assert.equal(purpose('教育費').generalFunds, 125_526_437_000);
  verifyAccount(city);
  for (const field of ['revenues', 'expenditures', 'expendituresByNature'] as const) {
    const altered = structuredClone(city);
    altered[field]![0].amount += 1000;
    assert.throws(() => verifyAccount(altered));
  }
});

test('歳出総額が変わらなくても、項の財源と性質の取り違えを検知する', () => {
  // 表07の「総務管理費」にだけ誤った内訳を入れ、親の総務費を含む他のセルはすべて0とする。
  const data: Accounts = new Map();
  for (const table of [2, 4, 6, 7, 8, 9, 10, 11, 12, 13]) {
    for (let row = 1; row <= 43; row++) data.set(table * 100 + row, Array(60).fill(0));
  }
  const build = () => buildFinance(data, 'municipal', 2021, '01100');
  assert.equal(build().totalExpenditure, 0);
  data.get(735)![3] = 1;
  assert.throws(build, /総務管理費の財源内訳/);
  data.get(735)![3] = 0;
  data.get(701)![3] = 1;
  assert.throws(build, /総務管理費の性質別内訳/);
  data.get(701)![3] = 0;
  data.get(1338)![2] = 1;
  assert.throws(build, /表13の財源内訳/);

  const city = budget('01100', 2021);
  assert.equal(city.expenditures.find((e) => e.name === '総務費')!.generalFunds, 50_616_568_000);
});

test('2025年度の収支と東京23区の調整交付金を区別する', () => {
  const city = budget('14100', 2025);
  assert.equal(city.totalExpenditure, 2_073_810_238_000);
  assert.equal(city.population, 3_753_315);
  const chiyoda = budget('13101', 2025);
  assert.equal(chiyoda.revenues.find((e) => e.name === '地方交付税')?.amount, 0);
  assert.equal(chiyoda.revenues.find((e) => e.name === '特別区財政調整交付金')?.amount, 7_149_689_000);
});

test('全団体・全年度で全国地図、明細、事業評価の人口・決算が一致する', () => {
  assert.equal(verifyFinanceFiles(fileURLToPath(publicDir)), 6 * (1741 + 47));
});
