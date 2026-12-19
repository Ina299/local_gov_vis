import { describe, expect, it } from 'vitest';
import { amountBand } from './projectAmounts';
import { formatFigure, parsePopulations, perPerson, populationBasis, projectFigure } from './projectUnits';

const populations = { 2024: { '01': 800, '01100': 100 }, 2025: { '01': 810, '01100': 95 } };
const unit = { scale: 'perCapita', populations } as const;
const total = { year: 2025, yen: 1300 };

describe('project amounts per resident', () => {
  it('uses the population of the monetary fiscal year and normalizes prefectural shard codes', () => {
    const figure = projectFigure(total, '01100', unit);
    expect(figure.value).toBe(1300 / 95);
    expect(formatFigure(figure)).toBe('13.68円/人');
    expect(projectFigure(total, '01', unit).value).toBe(1300 / 810);
    expect(projectFigure(total, '01000', unit)).toEqual(projectFigure(total, '01', unit));
    expect(populationBasis(2025, 1000)).toBe('2026年1月1日 人口 1,000人');
    expect(formatFigure(projectFigure(total, '01100', { scale: 'total' }))).toBe('1,300円');
  });

  it('keeps zero, tiny amounts and missing data distinct without carrying a population forward', () => {
    expect(projectFigure({ year: 2026, yen: 1 }, '01100', unit).value).toBeNull();
    expect(projectFigure({ ...total, yen: null }, '01100', unit).value).toBeNull();
    expect(projectFigure(undefined, '01100', unit).value).toBeNull();
    expect(formatFigure(projectFigure(total, '01202', unit))).toBe('人口未収録');
    expect(formatFigure(projectFigure(total, '01100', { scale: 'perCapita' }))).toBe('—');
    expect(formatFigure(projectFigure({ ...total, yen: 0 }, '01100', unit))).toBe('0円/人');
    expect(perPerson(1 / 1000)).toBe('0.01円/人未満');
    expect(perPerson(0.01)).toBe('0.01円/人');
    expect([null, 0, 0.001, 99.9999, 100, 300, 500, 1000, 10000].map((v) => amountBand(v, 'perCapita').short))
      .toEqual(['算出不可', '0円', '100円未満', '100円未満', '100〜300円', '300〜500円', '500〜千円', '千〜1万円', '1万円以上']);
  });

  it('validates version, fiscal year, codes and positive integral counts before any division', () => {
    expect(parsePopulations({ schemaVersion: 1, years: populations })).toEqual(populations);
    expect(() => parsePopulations({ schemaVersion: 2, years: populations })).toThrow();
    for (const years of [undefined, {}, [], { abc: populations[2024] }, { 2024: [] }, { 2024: {} },
      { 2025: { '00': 90 } }, { 2025: { '011': 1 } }, { 2025: { '01': '95' } },
      { 2025: { '01': 0 } }, { 2025: { '01': 0.5 } }, { 2025: { '01': -1 } }]) {
      expect(() => parsePopulations({ schemaVersion: 1, years })).toThrow();
    }
  });
});
