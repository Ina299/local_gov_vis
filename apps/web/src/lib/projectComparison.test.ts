import { describe, expect, it } from 'vitest';
import type { EvaluationAmount, ProjectEvaluation } from '@/types/evaluation';
import { prepareProjectAmounts } from './projectAmounts';
import { comparisonAmounts, comparisonProjects, comparisonYears, costSegments, sharedTopics } from './projectComparison';

function amount(fiscalYear: number | null, amountYen: number | null, kind: EvaluationAmount['kind'] = 'actual') {
  return { kind, fiscalYear, amountYen } as EvaluationAmount;
}

function record(projectName: string, evaluationYear: number, ...amounts: EvaluationAmount[]) {
  return { projectName, evaluationYear, amounts } as ProjectEvaluation;
}

function totals(...ps: ProjectEvaluation[]) {
  return prepareProjectAmounts(ps)(ps).totals;
}

describe('事業費の構成', () => {
  const items = [650, 200, 75, 40, 35].map((yen, i) => ({ yen, project: record('防災' + i, 2026) }));
  it('上位3事業の金額とその他で全体を表し、個票への参照を保つ', () => {
    const parts = costSegments(items, 1000);
    expect(parts.map(s => s.yen)).toEqual([650, 200, 75, 75]);
    expect(parts[0]).toMatchObject({ project: items[0].project, label: '防災0', share: 0.65 });
    expect(parts[3]).toEqual({ label: 'その他 2事業', yen: 75, share: .075 });
    expect(parts.reduce((s, p) => s + p.share, 0)).toBeCloseTo(1);
  });
  it('0円だけのときに構成比を作らない', () => {
    const zero = { ...items[1], yen: 0 };
    expect(costSegments([zero], 0)).toEqual([]);
    expect(costSegments([items[0], zero], 650).map(p => p.share)).toEqual([1]);
  });
});

describe('comparing project costs and individual sheets', () => {
  const a = record('空家対策', 2025, amount(2024, 0), amount(2023, 5), amount(2024, 70, 'budget'));
  const b = record('空き家対策', 2026, amount(2024, 1), amount(2025, 2), amount(2025, 22));
  const c = record('空家対策', 2024, amount(2023, 3), amount(2024, null), amount(2024, 9, 'personnel'));

  it('uses the national name search without choosing unrelated records for a blank query', () => {
    expect(comparisonProjects([c, a, b], '空き家 対策')).toEqual([b, a, c]);
    expect(comparisonProjects([a, b], '　')).toEqual([]);
    const topics = sharedTopics([[a, record('学校給食費', 2022)], [b, record('学校給食', 2020)], [c]]);
    expect(topics.map(({ topic, count }) => [topic, count])).toEqual([['空き家', 3], ['学校給食', 2]]);
    expect(topics[0]).toMatchObject({ kind: 'actual', year: 2024, comparable: 2 });
    expect(topics[0].amounts.map(({ total }) => total?.yen)).toEqual([0, 1, undefined]);
    expect(topics[1].amounts.map(({ matched }) => matched)).toEqual([true, true, false]);
    expect(sharedTopics([[a], [record('防災', 2022)]])).toEqual([]);
  });

  it('counts distinct authorities and prefers the most recent shared actual year', () => {
    expect(comparisonYears([totals(a), totals(b), totals(c)])).toEqual({ options: [2025, 2024, 2023], year: 2024, kind: 'actual' });
    expect(comparisonYears([[], totals(b), totals(c)]).year).toBe('all');
    expect(comparisonYears([totals(a), totals(record('町', 2023, amount(2024, 5, 'budget')))]))
      .toMatchObject({ year: 2024, kind: 'budget' });
    expect(comparisonYears([totals(record('村', 2024, amount(null, 12)))]))
      .toEqual({ options: [], year: 'all', kind: 'actual' });
    expect(comparisonYears([totals(a), totals(b)], 2021, 'budget'))
      .toEqual({ options: [2025, 2024, 2023, 2021], year: 2021, kind: 'budget' });
  });

  it('keeps multiple figures, source years, actual zero and the budget distinct', () => {
    expect(comparisonAmounts(a, 'actual', 2024).map((value) => value.amountYen)).toEqual([0]);
    expect(comparisonAmounts(a, 'budget', 2024).map((value) => value.amountYen)).toEqual([70]);
    expect(comparisonAmounts(b, 'actual', 2025).map((value) => value.amountYen)).toEqual([2, 22]);
    expect(comparisonAmounts(c, 'actual', 2024)).toEqual([]);
  });
});
