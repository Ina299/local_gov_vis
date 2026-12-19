import { describe, expect, it } from 'vitest';
import {
  COVERAGE_COLORS, COVERAGE_LEVELS, RATE_BANDS, comparableRate, coverageLabel, evaluationEntryHref,
  matchesAvailability, municipalityCounts, rateBand, transparencyOf,
} from './evaluationCoverage';
import { categoryKeys, formatMetricValue, metricDef, metricLabelValue, metricValue } from './metrics';
import { categoryColor, categoryOrder } from './parties';
import type { LocalGovBudget } from '@/types/budget';

describe('evaluation coverage', () => {
  it('links to the cost flow only when the municipality has one, otherwise to its sources', () => {
    expect(evaluationEntryHref('27140', { level: 0, flowYear: 2024 })).toBe('/evaluations/?municipality=27140&view=normalized#evaluation-cost-flow');
    expect(evaluationEntryHref('27140', { level: 1 })).toBe('/evaluations/?municipality=27140');
    expect(evaluationEntryHref('27140', undefined)).toBe('/evaluations/?municipality=27140');
    expect(evaluationEntryHref('27', { level: 2 })).toBe('/evaluations/?municipality=27000');
    expect(evaluationEntryHref('', undefined)).toBe('/evaluations/');
  });

  it('is a categorical layer with ordered, colored levels', () => {
    expect(categoryKeys('evaluation')).toEqual(['evaluationCoverage', 'evaluationTransparency']);
    expect(metricDef('evaluationCoverage').kind).toBe('category');
    const budget = { code: '27140', evaluationCoverage: { level: 2 } } as LocalGovBudget;
    expect(metricLabelValue(budget, 'evaluationCoverage')).toBe('評価資料の本文あり');
    expect(metricLabelValue({ code: '27140' } as LocalGovBudget, 'evaluationCoverage')).toBeNull();
    expect(coverageLabel({ level: 99 })).toBeNull();
    expect(categoryOrder('evaluationCoverage')).toEqual(COVERAGE_LEVELS);
    for (const label of COVERAGE_LEVELS) expect(categoryColor('evaluationCoverage', label)).toBe(COVERAGE_COLORS[label]);
  });

  it('counts only municipalities in the target prefecture and includes cost flows in project coverage', () => {
    const items = { '14': { level: 0 }, '14100': { level: 0 }, '14201': { level: 1 }, '14202': { level: 5 }, '13101': { level: 0 } };
    expect(municipalityCounts(items, '14')).toEqual({ total: 3, projects: 2, costs: 1 });
    expect(municipalityCounts(items, '01')).toEqual({ total: 0, projects: 0, costs: 0 });
    expect(matchesAvailability(items['14100'], 'costs')).toBe(true);
    expect(matchesAvailability(items['14201'], 'costs')).toBe(false);
    expect(matchesAvailability(items['14201'], 'projects')).toBe(true);
    expect(matchesAvailability(items['14202'], 'projects')).toBe(false);
    expect(matchesAvailability(undefined, 'costs')).toBe(false);
  });

  it('uses numeric bands only for comparable rates and separates missing stages from estimates', () => {
    expect(metricDef('evaluationTransparency').label).toBe('事業別決算額の収録率');
    expect(formatMetricValue(0.000001, 'evaluationTransparency')).toBe('0.1%未満');
    expect([0.000001, 0.009999, 0.01, 0.1, 0.3, 1].map(transparency => rateBand({ level: 0, transparency })))
      .toEqual([3, 3, 2, 1, 0, 0]);
    const estimate = { level: 0, transparency: 0.32, transparencyYear: 2025, transparencyTotalYear: 2024 };
    expect(RATE_BANDS[rateBand(estimate)].label).toContain('参考値');
    expect(comparableRate(estimate)).toBeNull();
    expect(comparableRate({ ...estimate, transparencyYear: 2024 })).toBe(0.32);
    expect(rateBand({ level: 1 })).toBe(5);
    expect([0, 1, 2, 3, 4, 5].map(level => rateBand({ level, transparency: 0 }))).toEqual([6, 6, 7, 8, 8, 8]);
    for (const entry of [estimate, { level: 2, transparency: 0 }, { level: 0 }]) {
      const budget = { code: '27140', evaluationCoverage: entry } as LocalGovBudget;
      expect(metricValue(budget, 'evaluationTransparency', 'total')).toBeNull();
    }
  });

  it('transparency: the best comparable year, preferring same-year totals, 0 when nothing was read', () => {
    const totals = { '2023': 1000, '2024': 2000 };
    expect(transparencyOf({}, totals)).toBe(0);
    expect(transparencyOf({ '2023': 100, '2024': 100 }, totals)).toEqual({ ratio: 0.1, year: 2023, totalYear: 2023 });
    expect(transparencyOf({ '2023': 900, '2024': 100 }, totals, new Set([2024]))).toEqual({ ratio: 0.05, year: 2024, totalYear: 2024 });
    expect(transparencyOf({ '2024': 100, '2025': 900 }, totals, new Set([2025]))).toEqual({ ratio: 0.05, year: 2024, totalYear: 2024 });
    // 2025 has no total yet: use 2024 only when no same-year comparison exists
    expect(transparencyOf({ '2024': 100, '2025': 1000 }, totals)).toEqual({ ratio: 0.05, year: 2024, totalYear: 2024 });
    expect(transparencyOf({ '2025': 500 }, totals)).toEqual({ ratio: 0.25, year: 2025, totalYear: 2024 });
    expect(transparencyOf({ '2023': 5000 }, totals)).toBeNull(); // recorded exceeds the whole expenditure
    expect(transparencyOf({ '2010': 5 }, totals)).toBeNull();
    const budget = { code: '27140', evaluationCoverage: { level: 0, transparency: 0.25 } } as LocalGovBudget;
    expect(metricValue(budget, 'evaluationTransparency', 'total')).toBe(0.25);
    expect(metricValue({ code: '27140' } as LocalGovBudget, 'evaluationTransparency', 'total')).toBeNull();
    expect(metricDef('evaluationTransparency').kind).toBe('ratio');
  });
});
