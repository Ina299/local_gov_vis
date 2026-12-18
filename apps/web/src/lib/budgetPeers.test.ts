import { describe, expect, it } from 'vitest';
import type { LocalGovBudget } from '@/types/budget';
import { fiscalSelection, peerDifferences, peerGroup, peerStat, readBudgetMatch, writeBudgetMatch } from './budgetPeers';

const town = (code: string, population: number, amount = 0, suffix = '市', fiscalYear = 2025) => ({
  code, population, fiscalYear, prefecture: code.startsWith('20') ? '長野県' : '他県', name: code + suffix,
  expenditures: [{ name: '教育費', amount, category: 'education' }], revenues: [], totalExpenditure: amount, totalRevenue: 0,
}) as LocalGovBudget;

describe('決算の比較範囲', () => {
  const city = town('20202', 200000, 600000);
  const all = [city, town('04201', 299999), town('20201', 300000), town('20203', 199999),
    town('20204', 250000, 0, '町'), town('20205', 250000, 0, '市', 2024), town('20', 240000)];
  it('同規模は同じ年度と団体種別に限定し、上端の人口を次の帯に入れる', () => {
    expect(peerGroup(city, all, 'similar').members.map(b => b.code)).toEqual(['20202', '04201']);
    expect(peerGroup(city, all, 'prefecture').members.map(b => b.code)).toEqual(['20202','20201','20203','20204']);
    expect(peerGroup(city, all, 'national').members).toHaveLength(5);
    expect(peerGroup(all[6], all, 'similar').members).toEqual([all[6]]);
    expect(peerGroup(town('20111', 0), all, 'similar').members).toEqual([]);
  });
  it('一人当たりに換算してから中央値と同順位を判定し、欠損と単独の比較を除く', () => {
    const members = [city, town('20201', 100, 300), town('20203', 0), town('20204', 100, 100), town('20206', 100, 800)];
    expect(peerStat(city, members, 'expenditureEducation', 'perCapita'))
      .toEqual({ count: 4, median: 3, difference: 0, current: 3, rank: 2 });
    expect(peerStat(city, [city], 'expenditure', 'total')).toBeNull();
    expect(peerDifferences(city, members, 'expenditure', 'total')[0].name).toBe('教育費');
    expect(fiscalSelection('revenueLocalTax')).toEqual({ side: 'revenues', item: '地方税' });
    expect(fiscalSelection('roadFunding')).toBeNull();
  });
  it('共有した比較の相手・区分・単位を再現し、階層違いや自分自身は選択しない', () => {
    const p = new URLSearchParams();
    const match = { target: '04100', side: 'revenue', scale: 'total' } as const;
    writeBudgetMatch(p, match);
    expect(readBudgetMatch(p, city.code)).toEqual(match);
    expect(readBudgetMatch(p, null)).toBeNull();
    expect(readBudgetMatch(p, '04')?.target).toBeUndefined();
    expect(readBudgetMatch(p, '04100')?.target).toBeUndefined();
  });
});
