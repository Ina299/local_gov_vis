import { describe, expect, it } from 'vitest';
import type { EvaluationAmount, ProjectEvaluation } from '@/types/evaluation';
import { comparisonAmounts, comparisonProjects, comparisonYears, sharedTopics } from './projectComparison';

function amount(fiscalYear: number | null, amountYen: number | null, kind: EvaluationAmount['kind'] = 'actual') {
  return { kind, fiscalYear, amountYen } as EvaluationAmount;
}

function record(projectName: string, evaluationYear: number, ...amounts: EvaluationAmount[]) {
  return { projectName, evaluationYear, amounts } as ProjectEvaluation;
}

describe('comparing individual project sheets', () => {
  const a = record('空家対策', 2025, amount(2024, 0), amount(2023, 5), amount(2024, 70, 'budget'));
  const b = record('空き家対策', 2026, amount(2024, 1), amount(2025, 2), amount(2025, 22));
  const c = record('空家対策', 2024, amount(2023, 3), amount(2024, null), amount(2024, 9, 'personnel'));

  it('uses the national name search without choosing unrelated records for a blank query', () => {
    expect(comparisonProjects([c, a, b], '空き家 対策')).toEqual([b, a, c]);
    expect(comparisonProjects([a, b], '　')).toEqual([]);
    expect(sharedTopics([[a, record('学校給食費', 2022)], [b, record('学校給食', 2020)], [c]])).toEqual([
      { topic: '空き家', counts: [1, 1, 1], count: 3 },
      { topic: '学校給食', counts: [1, 1, 0], count: 2 },
    ]);
    expect(sharedTopics([[a], [record('防災', 2022)]])).toEqual([]);
  });

  it('counts distinct authorities and prefers the most recent shared actual year', () => {
    expect(comparisonYears([a, b, c])).toEqual({ options: [2025, 2024, 2023], preferred: 2024 });
    expect(comparisonYears([undefined, b, c]).preferred).toBe('all');
    expect(comparisonYears([a, record('町', 2023, amount(2024, 5, 'budget'))]).preferred).toBe(2024);
    expect(comparisonYears([record('村', 2024, amount(null, 12))])).toEqual({ options: [], preferred: 'all' });
  });

  it('keeps multiple figures, source years, actual zero and the budget distinct', () => {
    expect(comparisonAmounts(a, 'actual', 2024).map((value) => value.amountYen)).toEqual([0]);
    expect(comparisonAmounts(a, 'budget', 2024).map((value) => value.amountYen)).toEqual([70]);
    expect(comparisonAmounts(b, 'actual', 2025).map((value) => value.amountYen)).toEqual([2, 22]);
    expect(comparisonAmounts(c, 'actual', 2024)).toEqual([]);
  });
});
