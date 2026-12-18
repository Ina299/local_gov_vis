import { describe, expect, it } from 'vitest';
import type { ProjectEvaluation } from '@/types/evaluation';
import { prepareNameSearch } from './projectNameSearch';
import { amountOptions, prepareProjectAmounts, indexProjectAmounts } from './projectAmounts';
import { costFlowYears } from './projectCostFlow';
import { annualExpenditure, needsAmountReview } from './projectReview';

describe('1事業だけで歳出総額を超える決算額', () => {
  const code = '20202';
  const year = 2025;
  const amounts = [131_285_000_000, 250, 500];
  const projects = amounts.map((amountYen, i) => ({
    municipalityCode: code, id: 'id' + i, projectName: '改修' + i, department: '管財課',
    evaluatedFiscalYear: year, amounts: [{ kind: 'actual', fiscalYear: year, amountYen }],
  }) as ProjectEvaluation);
  const find = prepareNameSearch({ schemaVersion: 1, names: { [code]: projects.map(p => p.projectName) },
    amounts: { [code]: indexProjectAmounts(projects) } });

  it('同年度・同団体の決算額があり、超過したときだけ対象にする', () => {
    const limits = { '04': { 2024: 10 } };
    expect(annualExpenditure('04000', 2024, limits)).toBe(10);
    expect(needsAmountReview('04', 'actual', 2024, 11, limits)).toBe(true);
    expect(needsAmountReview('04', 'actual', 2024, 10, limits)).toBe(false);
    expect(needsAmountReview('04', 'budget', 2024, 11, limits)).toBe(false);
    expect(needsAmountReview('04', 'actual', 2025, 11, limits)).toBe(false);
    expect(needsAmountReview('04100', 'actual', 2024, 11, limits)).toBe(false);
  });

  it('事業名検索、比較の合計と内訳、流れ図で同じ事業を除外し、原票を残す', () => {
    const { totals, breakdown } = prepareProjectAmounts(projects)(projects);
    expect(find('改修')[code].totals).toEqual(totals);
    expect(totals[0]).toMatchObject({ projects: 2, yen: 750, review: 1, excluded: 0, title: '改修2' });
    expect(breakdown({ year, kind: 'actual' }).map(p => p.yen)).toEqual([500, 250]);
    const flow = costFlowYears(projects, 2)[0];
    expect(flow.total).toBe(750);
    expect(flow.review?.[0].amount).toBe(amounts[0]);
    expect(costFlowYears(projects, 3)).toEqual([]);
    expect(projects[0].amounts[0].amountYen).toBe(amounts[0]);
    expect(costFlowYears(projects, 3, 'actual', {})[0].total).toBe(amounts[0] + 750);
  });

  it('要確認だけの検索では未確認と0円を区別し、年度と元資料を探せるようにする', () => {
    const totals = find('改修0')[code].totals!;
    expect(totals[0]).toMatchObject({ projects: 0, yen: null, review: 1 });
    const options = amountOptions([totals]);
    expect(options.year).toBe(year);
    expect(options.byKind.actual.get(year)).toBe(0);
  });
});
