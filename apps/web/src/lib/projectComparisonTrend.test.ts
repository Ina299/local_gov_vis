import { describe, expect, it } from 'vitest';
import type { EvaluationRating, ProjectEvaluation } from '@/types/evaluation';
import { prepareProjectAmounts } from './projectAmounts';
import { comparisonTrend, trendAxis, trendLine } from './projectComparisonTrend';
import { ratingSection, comparisonYears } from './projectComparison';

const project = (projectName: string, years: [number, number, string?][], department = '総務課') => ({
  projectName, department, evaluationYear: 2026, municipalityCode: '01100',
  amounts: years.map(([fiscalYear, amountYen, kind = 'actual']) => ({ fiscalYear, amountYen, kind })),
} as ProjectEvaluation);
function summary(...projects: ProjectEvaluation[]) {
  return prepareProjectAmounts(projects)(projects);
}

describe('テーマ別の自治体比較', () => {
  const a = summary(
    project('設備', [[2022, 20], [2024, 0], [2025, 40], [2025, 400, 'budget']]),
    project('設備', [[2025, 40]]),
    project('改修', [[2024, 90]]), project('点検', [[2025, 60]]),
    { ...project('会計総括', [[2025, 300]]), accountSummary: true },
    project('不一致', [[2025, 90], [2025, 110]]),
  );
  const b = summary(project('対策', [[2023, 10], [2024, 0], [2025, 2]]));
  const codes = ['01100', '01202'];
  const unit = { scale: 'total' } as const;

  it('同件数でも対象が入れ替わった年を検出し、再掲・総括・金額不一致を数えない', () => {
    const { years, series, selected, max } = comparisonTrend([a, b], codes, unit, 'actual', 'all');
    expect(years).toEqual([2022, 2023, 2024, 2025]);
    expect(selected).toBe(2025);
    expect(max).toBe(100);
    const [first, second] = series;
    expect(first.points.map(p => p.figure.value)).toEqual([20, null, 90, 100]);
    expect(first.points[3].change).toEqual({ added: ['点検'], removed: ['改修'] });
    expect(first.points[2].change).toBeUndefined();
    expect(second.points[2].change).toEqual({ added: [], removed: [] });
    expect(second.points.map(p => p.figure.value)).toEqual([null, 10, 0, 2]);
    expect(trendLine(first.points, v => v, v => v).trim().split(/\s+/))
      .toEqual(['M2022', '20', 'M2024', '90', 'L2025', '100']);
    const plan = comparisonTrend([a, b], codes, unit, 'budget', 2024);
    expect(plan.years).toEqual([2024, 2025]);
    expect(plan.selected).toBe(2024);
    expect(plan.series[0].points.map(p => p.figure.value)).toEqual([null, 400]);
  });

  it('人口のない年度は線を切り、人口を確認できる共通年度を選ぶ', () => {
    const { series, selected } = comparisonTrend([a, b], codes, { scale: 'perCapita', populations: {
      2022: { '01100': 100 }, 2024: { '01100': 20, '01202': 10 }, 2025: { '01202': 2 },
    } }, 'actual', 'all');
    expect(selected).toBe(2024);
    expect(comparisonYears([a.totals, b.totals], undefined, 'actual', t => t.year === 2024).year).toBe(2024);
    expect(comparisonYears([a.totals, b.totals], 2025, 'actual', t => t.year === 2024).year).toBe(2025);
    expect(series[0].points.map(p => p.figure.value)).toEqual([0.2, null, 4.5, null]);
    expect(series[1].points.map(p => p.figure.value)).toEqual([null, null, 0, 1]);
    const single = comparisonTrend([a], ['01100'], unit, 'actual', 'all');
    expect(trendLine(single.series[0].points, n => n, n => n)).toBe('M2022 20 M2024 90 L2025 100');
  });

  it('すべて0円でも軸を保ち、小額から兆円まで同じ目盛に丸めない', () => {
    for (const max of [0, 0.0000001, 0.008, 4, 1234567, 12e11]) {
      const { ceiling, ticks } = trendAxis(max, max < 1);
      expect(ceiling).toBeGreaterThan(0);
      expect(ceiling).toBeGreaterThanOrEqual(max);
      expect(new Set(ticks).size).toBe(ticks.length);
      expect(ticks.at(-1)).toBe('0');
    }
    expect(trendAxis(3e8, false).suffix).toBe('億円');
  });

  it('評価の見出しで行を分け、同じ値でも共通ランクや達成判定に置換しない', () => {
    const section = (label: string) => ratingSection({ label, value: '継続' } as EvaluationRating);
    expect(section('今後の事業の方向性')).toBe('direction');
    expect(section('次年度の対応方針')).toBe('direction');
    expect(section('指標の達成状況')).toBe('achievement');
    expect(section('事務事業達成度')).toBe('achievement');
    expect(section('総合評価')).toBe('other');
    expect(section('効率性・その他改善点')).toBe('other');
  });
});
