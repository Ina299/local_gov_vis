import { expect, it } from 'vitest';
import type { LocalGovBudget } from '@/types/budget';
import { budgetTrends, budgetYearChanges, yearChange } from '../budgetYearChanges';

const budget = (year: number, entries: Array<[string, number]>): LocalGovBudget => ({
  code: '20208', name: '小諸市', prefecture: '長野県', fiscalYear: year,
  totalRevenue: 0, totalExpenditure: 0, revenues: [],
  expenditures: entries.map(([name, amount]) => ({ name, amount, category: 'other' })),
});

it('aligns labels, sums repeated labels, and orders by the target year amount', () => {
  const result = budgetYearChanges(budget(2024, [['教育費', 20], ['民生費', 150], ['教育費', 10]]), budget(2023, [['民生費', 100], ['教育費', 100]]), 'expenditures');
  expect(result.map(r => r.name)).toEqual(['民生費', '教育費']);
  expect(result[0].rate).toBe(50);
  expect(result[1]).toMatchObject({current:30, previous:100, difference:-70, rate:-70});
});

it('pins the total and reorders items only when the target year changes, with missing amounts last', () => {
  const history = [
    budget(2023, [['教育費', 400], ['民生費', 100], ['旧費目', 1000]]),
    budget(2024, [['教育費', 300], ['民生費', 50], ['旧費目', 20]]),
    budget(2025, [['教育費', 80], ['民生費', 110], ['新費目', 0]]),
  ];
  const names = (from: number, to: number) =>
    budgetTrends(history[2], history, { from, to }).rows.map(row => row.name);
  expect(names(2023, 2025)).toEqual(['歳出合計', '民生費', '教育費', '新費目', '旧費目']);
  expect(names(2024, 2025)).toEqual(names(2023, 2025));
  expect(names(2023, 2024)).toEqual(['歳出合計', '教育費', '民生費', '旧費目', '新費目']);
});

it('distinguishes missing categories and zero denominators', () => {
  expect(yearChange('零', 20, 0)).toMatchObject({difference:20, rate:null});
  expect(yearChange('零', 0, 0)).toMatchObject({difference:0, rate:null});
  const rows = budgetYearChanges(budget(2024, [['新項目', 20]]), budget(2023, [['旧項目', 10]]), 'expenditures');
  expect(rows.every(r => r.difference === null && r.rate === null)).toBe(true);
  expect(rows.find(r => r.name === '旧項目')?.current).toBeNull();
});

it('does not compare different municipalities or reverse the selected years', () => {
  const current = budget(2024, [['費用', 20]]), previous = budget(2023, [['費用', 10]]);
  expect(budgetYearChanges(current, {...previous, code:'20209'}, 'expenditures')).toEqual([]);
  expect(budgetYearChanges(previous, current, 'expenditures')).toEqual([]);
});

it('uses the selected government and its latest data for each year, keeping gaps and entries only present mid-series', () => {
  const current = { ...budget(2025, [['教育費', 0]]), totalExpenditure: 140 };
  const history = [
    budget(2025, [['教育費', 50]]),
    { ...budget(2019, [['民生費', 10]]), code: '20209' },
    { ...budget(2022, [['教育費', 20], ['教育費', 5]]), totalExpenditure: 100 },
    { ...budget(2024, [['旧費目', 33]]), totalExpenditure: 120 },
  ];
  const model = budgetTrends(current, history, { item: '教育費', from: 2022 });
  expect(model.years).toEqual([2022, 2023, 2024, 2025]);
  expect(model.available).toEqual([2022, 2024, 2025]);
  expect(model.rows.map(r => r.name)).toEqual(['歳出合計', '教育費', '旧費目']);
  expect(model.rows[0]).toMatchObject({ total: true, values: [100, null, 120, 140], rate: 40 });
  expect(model.selected).toMatchObject({ values: [25, null, null, 0], difference: -25, rate: -100 });
  expect(model.rows[2]).toMatchObject({ values: [null, null, 33, null], difference: null });
});

it('uses each fiscal year’s own population before calculating changes, without treating unavailable population as zero', () => {
  const revenue = (year: number, amount: number, population?: number): LocalGovBudget => ({
    ...budget(year, [['別費目', 1]]), population, totalRevenue: amount,
    revenues: [{ name: '地方税', category: 'other', amount }],
  });
  const history = [revenue(2021, 100), revenue(2022, 1, 0), revenue(2023, 5, 3), revenue(2024, 0, 9)];
  const current = revenue(2025, 9, 4);
  const model = budgetTrends(current, history, { side: 'revenues', unit: 'perCapita', from: 2023, item: '地方税' });
  expect(model.rows.map(r => r.name)).toEqual(['歳入合計', '地方税']);
  expect(model.rows[0].values).toEqual([null, null, 5 / 3, 0, 9 / 4]);
  expect(model.selected.values).toEqual(model.rows[0].values);
  expect(model.selected.difference).toBeCloseTo(7 / 12);
  expect(model.selected.rate).toBeCloseTo(35);
  expect(budgetTrends(current, history, { side: 'revenues', from: 2024 }).rows[0].rate).toBeNull();
});

it('keeps the full trend when comparing a pair, including when the map opens on the earliest year', () => {
  const years = [2020, 2021, 2022, 2023, 2024, 2025];
  const all = years.map(y => budget(y, [['教育費', y]]));
  expect(budgetTrends(all[0], all)).toMatchObject({ years, from: 2020, to: 2021 });
  const pair = budgetTrends(all[5], all, { from: 2020, to: 2023, item: '教育費' });
  expect(pair).toMatchObject({ years, from: 2020, to: 2023, selected: { difference: 3, values: years } });
  const invalid = budgetTrends(all[5], all, { from: 2024, to: 2022, item: '不明' });
  expect(invalid).toMatchObject({ years, from: 2021, to: 2022, selected: { total: true } });
  expect(budgetTrends(all[5], [], { to: 1990 })).toMatchObject({ years: [2025], from: undefined, to: 2025 });
});
