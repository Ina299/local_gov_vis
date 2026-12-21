import { describe, expect, it } from 'vitest';
import {
  COVERAGE_COLORS, COVERAGE_LEVELS, RATE_BANDS, comparableRate, coverageLabel, evaluationEntryHref,
  matchesAvailability, municipalityCounts, rateBand, annualRate, previewFlow,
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

  it('keeps missing and incomparable amounts out of rankings without discarding confirmed zeroes', () => {
    expect(metricDef('evaluationTransparency').label).toBe('事業別決算額の収録率');
    expect(metricDef('evaluationTransparency').yearIndependent).toBeFalsy();
    expect(formatMetricValue(0.000001, 'evaluationTransparency')).toBe('0.1%未満');
    const coverage = (rate: number | null) => ({ level: 0, rates: { 2024: rate }, transparencyYear: 2024 });
    expect([0, 0.000001, 0.009999, 0.01, 0.1, 0.3, 1].map(rate => rateBand(coverage(rate))))
      .toEqual([3, 3, 3, 2, 1, 0, 0]);
    expect(annualRate(0, 1000)).toBe(0);
    expect(comparableRate(coverage(0))).toBe(0);
    expect(formatMetricValue(0, 'evaluationTransparency')).toBe('0.0%');
    expect(RATE_BANDS[rateBand(coverage(null))].label).toContain('比較不可');
    expect(RATE_BANDS[rateBand({ level: 1 })].label).toContain('未確認');
    for (const entry of [coverage(null), { level: 1 }, { ...coverage(0.31), transparencyYear: 2025 }]) {
      const budget = { code: '27140', evaluationCoverage: entry } as LocalGovBudget;
      expect(metricValue(budget, 'evaluationTransparency', 'total')).toBeNull();
    }
  });

  it('uses the chosen fiscal year even when another year has a higher rate or the only available flow', () => {
    expect(annualRate(100, 2000)).toBe(0.05);
    expect(annualRate(5000, 1000)).toBeNull();
    expect(annualRate(100, 0)).toBeNull();
    expect(annualRate(100, undefined)).toBeNull();
    const entry = { level: 0, rates: { 2023: 0.9, 2024: 0.25 }, transparencyYear: 2024 };
    const budget: LocalGovBudget = { code: '27140', name: '堺市', prefecture: '大阪府', fiscalYear: 2024,
      totalRevenue: 2000, totalExpenditure: 2000, revenues: [], expenditures: [], evaluationCoverage: entry };
    expect(metricValue(budget, 'evaluationTransparency', 'total')).toBe(0.25);
    expect(comparableRate({ ...entry, transparencyYear: 2025 })).toBeNull();
    const preview = { status: 'official_fallback_only' as const, texts: 0, otherTexts: 0, pages: 0, records: 1,
      flow: { kind: 'actual' as const, fiscalYear: 2023, count: 1, total: 900, initial: false, top: [] } };
    expect(previewFlow(preview, entry, true)).toBeUndefined();
    expect(previewFlow(preview, { ...entry, transparencyYear: 2025 }, true)).toBeUndefined();
    expect(previewFlow(preview, entry, false)).toBe(preview.flow);
  });
});
