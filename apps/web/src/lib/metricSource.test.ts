import { expect, it } from 'vitest';
import { metricSource } from './metricSource';

it('年度に依存しない調査と決算、人口、選挙の時点を区別する', () => {
  const source = (key: Parameters<typeof metricSource>[0]) => metricSource(key, 2025, 'perCapita', 2021);
  expect(source('industryMedical')).toMatchObject({ annual: false, label: '2020年' });
  expect(source('avgIncome')).toMatchObject({ annual: false, label: '2024年中の所得' });
  expect(source('expenditureEducation')).toMatchObject({ annual: true, label: '2025年度決算' });
  expect(source('electionWinnerMargin').label).toBe('2021年');
  expect(source('population').label).toBe('2026年1月1日');
  expect(source('roadFunding').label).toContain('人口は2026年1月1日');
  expect(metricSource('roadFunding', 2023, 'total').annual).toBe(false);
});
