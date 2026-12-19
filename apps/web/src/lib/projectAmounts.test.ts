import { describe, expect, it } from 'vitest';
import type { EvaluationAmount, ProjectEvaluation } from '@/types/evaluation';
import { amountBand, amountOptions, indexProjectAmounts, prepareProjectAmounts, totalFor } from './projectAmounts';
import { costFlowYears } from './projectCostFlow';
import { prepareNameSearch } from './projectNameSearch';

const actual = { year: 2024, kind: 'actual' } as const;
const amount = (amountYen: number | null, fiscalYear: number | null = 2024, kind: EvaluationAmount['kind'] = 'actual') =>
  ({ kind, fiscalYear, amountYen }) as EvaluationAmount;
const ticket = (projectName: string, amounts: EvaluationAmount[], extra: Partial<ProjectEvaluation> = {}) =>
  ({ projectName, amounts, evaluationYear: 2025, evaluatedFiscalYear: 2024, department: '地域課', ...extra }) as ProjectEvaluation;
function summarize(...projects: ProjectEvaluation[]) {
  return prepareProjectAmounts(projects)(projects);
}

describe('annual project amounts', () => {
  it('uses confirmed yen by monetary year and type, preserving explicit zero but never summing personnel or full costs', () => {
    const a = ticket('空家除却', [amount(0), amount(70, 2024, 'budget'), amount(9, 2023), amount(20, null),
      amount(null), amount(50, 2024, 'personnel'), amount(100, 2024, 'fullCost')]);
    const b = ticket('空き家利活用', [amount(31), amount(31)]);
    const { totals, breakdown } = summarize(a, b);
    expect(totals).toHaveLength(3);
    expect(totalFor(totals, actual)).toMatchObject({ yen: 31, projects: 2, title: b.projectName });
    expect(totalFor(totals, { year: 2024, kind: 'budget' })?.yen).toBe(70);
    expect(totalFor(totals, { ...actual, year: 2023 })?.yen).toBe(9);
    expect(breakdown(actual)).toEqual([{ project: b, yen: 31 }, { project: a, yen: 0 }]);
    expect(indexProjectAmounts([ticket('未確認', [amount(null), amount(-1), amount(1.2), amount(Number.MAX_SAFE_INTEGER + 1)])])).toEqual([]);
  });

  it('counts a reprint once despite reassignment and picks the record for the correct target year', () => {
    const source = ticket('空家 対策', [amount(100)], { projectCode: 'A' });
    const reprint = ticket('空家対策', [amount(100)], {
      department: '地域振興課', evaluationYear: 2026, evaluatedFiscalYear: 2025, projectCode: 'B',
    });
    const measure = prepareProjectAmounts([reprint, source]);
    for (const matches of [[source, reprint], [source]]) {
      expect(measure(matches).breakdown(actual)).toEqual([{ project: source, yen: 100 }]);
      expect(totalFor(measure(matches).totals, actual)).toMatchObject({ yen: 100, projects: 1 });
    }
    expect(measure([source]).totals[0].title).toBe(source.projectName);
    expect(measure([reprint]).breakdown(actual)[0].project).toBe(reprint);
    expect(measure([]).totals).toEqual([]);
  });

  it('separates distinct departments, explicit project numbers in one cycle and initial-budget accounts', () => {
    const a = ticket('設備整備', [amount(10)], { projectCode: 'A' });
    const b = ticket('設備整備', [amount(12)], { projectCode: 'B' });
    const c = ticket('設備整備', [amount(10)], { department: '防災課' });
    const initial = (account: string) => ticket('設備整備', [amount(20, 2024, 'budget')], {
      initialBudget: { fiscalYear: 2024, account, category: '総務費', item: '総務管理費' },
    });
    const { totals } = summarize(a, b, c, initial('一般会計'), initial('特別会計'));
    expect(totalFor(totals, actual)).toMatchObject({ yen: 32, projects: 3 });
    expect(totalFor(totals, { year: 2024, kind: 'budget' })).toMatchObject({ yen: 40, projects: 2 });
  });

  it('excludes contradictory figures on one or several sheets without turning them into zero', () => {
    const a = ticket('道路', [amount(100), amount(120)]);
    const b = ticket('公園', [amount(30)]);
    const c = ticket('公園', [amount(32)], { evaluationYear: 2026 });
    expect(summarize(a, b, c).totals[0]).toMatchObject({ yen: null, excluded: 2, projects: 0 });
    const result = summarize(a, b, c, ticket('図書館', [amount(0)]));
    expect(result.totals[0]).toMatchObject({ yen: 0, excluded: 2, projects: 1 });
    expect(result.breakdown(actual)).toHaveLength(1);
  });

  it('prefers a common actual year, then a comparable budget, without overriding an explicit choice', () => {
    const a = summarize(ticket('事業', [amount(1, 2025), amount(0), amount(5, 2025, 'budget')])).totals;
    const b = summarize(ticket('事業', [amount(1), amount(3, 2025, 'budget')])).totals;
    const c = summarize(ticket('事業', [amount(3, 2025, 'budget')])).totals;
    expect(amountOptions([a, b, c])).toMatchObject({ year: 2024, kind: 'actual' });
    expect(amountOptions([a, c])).toMatchObject({ year: 2025, kind: 'budget' });
    expect(amountOptions([a, c], actual)).toMatchObject(actual);
    expect(amountOptions([[], []]).year).toBeUndefined();
  });

  it('separates known accounts, retains unconfirmed amounts and leaves summaries out of every view', () => {
    const account = { kind: 'general' as const, label: '一般会計', page: 1, sourceUrl: 'https://example.org/a.pdf' };
    const general = ticket('庶務費', [amount(70)], { account });
    const special = ticket('庶務費', [amount(30)], { account: { ...account, kind: 'special', label: '介護保険' } });
    const summary = ticket('会計総括', [amount(300)], { accountSummary: true });
    const unclear = ticket('繰出金', [amount(10)]);
    for (const group of [[general, special, summary, unclear], [unclear, summary, general, special]]) {
      const result = summarize(...group);
      expect(result.totals[0]).toMatchObject({ yen: 110, projects: 3, summaries: 1, accounts: { general: 70, special: 30, unknown: 10 } });
      expect(result.breakdown(actual).map(item => item.yen)).toEqual([70, 30, 10]);
      expect(result.membership('actual').get(2024)?.size).toBe(3);
    }
    expect(summarize(summary).totals[0]).toMatchObject({ yen: null, summaries: 1, projects: 0 });
  });

  it('retains separately reviewed lines for the same department, project name and fiscal year', () => {
    const a = ticket('講習会', [amount(80)], { id: 'a', amountDetail: '学校' });
    const b = ticket('講習会', [amount(20)], { id: 'b', amountDetail: '施設' });
    expect(summarize(a, b).totals[0]).toMatchObject({ yen: 100, projects: 2, excluded: 0 });
    expect(summarize(a, b).breakdown(actual).map(x => x.label)).toEqual(['講習会（学校）', '講習会（施設）']);
    expect(costFlowYears([a, b], 1)[0].total).toBe(100);
    expect(summarize(a, { ...a, amounts: b.amounts }).totals[0].excluded).toBe(1);
  });

  it('counts a documented component on its own and does not add it to the parent again', () => {
    const account = { kind: 'general' as const, label: '一般会計', page: 1, sourceUrl: 'https://example.org/a.pdf' };
    const parent = ticket('交流費', [amount(70)], { id: 'parent', account });
    const part = ticket('交流費（文化分）', [
      { ...amount(30), includedInProjectId: parent.id }, amount(10, 2023),
    ], { id: 'part', account });
    for (const projects of [[parent, part], [part, parent]]) {
      const sum = prepareProjectAmounts(projects);
      expect(sum(projects).breakdown(actual).map(i => i.yen)).toEqual([70]);
      expect(sum([part]).breakdown(actual).map(i => i.yen)).toEqual([30]);
      expect(sum(projects).membership('actual').get(2024)?.size).toBe(1);
      expect(costFlowYears(projects, 1).map(y => y.total)).toEqual([70, 10]);
      const search = prepareNameSearch({ schemaVersion: 1, names: { '01224': projects.map(p => p.projectName) },
        amounts: { '01224': indexProjectAmounts(projects) } });
      expect(totalFor(search('文化分')['01224'].totals!, actual)?.yen).toBe(30);
      expect(totalFor(search('交流費')['01224'].totals!, actual)?.yen).toBe(70);
    }
    expect(costFlowYears([part], 1)[0].total).toBe(30);
    expect(() => prepareNameSearch({ schemaVersion: 1, names: { '01224': ['交流費'] },
      amounts: { '01224': [[2024, 'actual', 30, [0], 'general', [0]]] } })).toThrow();
  });

  it('limits the matching account to the verified fiscal year and cost type', () => {
    const account = { kind: 'general' as const, label: '一般会計', page: 1, sourceUrl: 'https://example.org/a.pdf', settlementYear: 2024 };
    const item = ticket('就学支援事業', [amount(62), amount(30, 2023), amount(12, 2024, 'budget'), amount(14, 2025, 'budget')], { account });
    expect(indexProjectAmounts([item]).map(row => row[4])).toEqual(['general', undefined, undefined, undefined]);
  });

  it('requires an in-scope parent in the same fiscal year before omitting a component', () => {
    const invalid = (year: number, kind: 'actual' | 'budget', yen: number, account: 'general' | 'special') =>
      () => prepareNameSearch({ schemaVersion: 1, names: { '01224': ['交流費', '交流費（文化分）'] },
        amounts: { '01224': [[year, kind, yen, [0], account], [2024, 'actual', 30, [1], 'general', [0]]] } });
    expect(invalid(2023, 'actual', 70, 'general')).toThrow();
    expect(invalid(2024, 'budget', 70, 'general')).toThrow();
    expect(invalid(2024, 'actual', 70, 'special')).toThrow();
    expect(invalid(2024, 'actual', 20, 'general')).toThrow();
    expect(() => prepareNameSearch({ schemaVersion: 1, names: { '01224': ['交流費', '交流費（文化分）'] },
      amounts: { '01224': [[2024, 'actual', 30, [1], 'general', [0]]] } })).toThrow();
  });

  it('uses stable color bands including distinct zero and missing data', () => {
    const colors = [null, 0, 1, 1e6, 1e7, 3e7, 5e7, 1e8, 1e9].map((n) => amountBand(n).color);
    expect(new Set(colors).size).toBe(9);
    expect(amountBand(undefined)).toBe(amountBand(null));
    expect(amountBand(999_999)).toBe(amountBand(1));
  });
});
