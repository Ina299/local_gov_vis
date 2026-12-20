import { describe, expect, it } from 'vitest';
import type { EvaluationEvidence, ProjectEvaluation } from '@/types/evaluation';
import { prepareProjectAmounts } from './projectAmounts';
import { budgetContext, costFlowLayout, costFlowYears, defaultFlowKind, defaultFlowYear, departmentGroup, FLOW, flowRecords, preferredFlow } from './projectCostFlow';

const ev: EvaluationEvidence = { sourceUrl: 'https://example.lg.jp/a.pdf', sourcePageUrl: 'https://example.lg.jp/a.pdf', format: 'pdf', fetchedAt: '2026-10-01T00:00:00Z',
  sha256: 'a'.repeat(64), rawText: 'x', page: null, sheet: null, cell: null };
let n = 0;
const record = (name: string, department: string | null, amounts: Array<[ 'actual' | 'budget', number, number ]>): ProjectEvaluation => ({
  id: `r${n++}`, municipalityCode: '27140', municipalityName: '堺市', projectCode: null, projectName: name, department, evaluationYear: 2026, evaluatedFiscalYear: null,
  purpose: null, activities: null, outcomes: null, ratings: [], indicators: [], evidence: [ev], extractionStatus: 'partial', warnings: [],
  amounts: amounts.map(([kind, fiscalYear, amountYen]) => ({ kind, fiscalYear, amountYen, rawValue: String(amountYen), rawUnit: '円', evidence: ev })),
});

describe('project cost flow', () => {
  it('keeps a shared fiscal year when switching kind and falls back only to an available year', () => {
    const projects = [
      record('教育', '教育課', [['actual', 2023, 50], ['actual', 2024, 60], ['budget', 2025, 70]]),
      record('保育', '子育て課', [['actual', 2024, 90], ['budget', 2025, 100]]),
    ];
    const actual = costFlowYears(projects, 1);
    const budget = costFlowYears(projects, 1, 'budget');
    expect(defaultFlowYear(actual, 2023)).toBe(2023);
    expect(defaultFlowYear(actual, 2025)).toBe(2024);
    expect(defaultFlowYear(budget, 2024)).toBe(2025);
    expect(defaultFlowYear([], 2024)).toBeNull();
  });

  it('opens small disclosures while keeping the previous selection when five or more projects are available', () => {
    const small = [record('給食費支援', null, [['actual', 2025, 20]])];
    expect(defaultFlowKind(small)).toBe('actual');
    const actual = costFlowYears(small, 1);
    expect(preferredFlow(actual, [])).toMatchObject({ kind: 'actual', fiscalYear: 2025, total: 20 });
    expect(costFlowLayout(actual[0]).ribbons.length).toBeGreaterThan(0);
    const budget = costFlowYears([record('商品券', null, [['budget', 2026, 100]])], 1, 'budget');
    expect(preferredFlow([], budget)?.kind).toBe('budget');
    const larger = Array.from({ length: 5 }, (_, i) => record('別事業' + i, '企画課', [['actual', 2024, 10]]));
    expect(preferredFlow(costFlowYears([...small, ...larger], 1), budget)).toMatchObject({ fiscalYear: 2024, total: 50 });
    expect(defaultFlowKind([record('ゼロ円', null, [['actual', 2025, 0]])])).toBeNull();
  });

  it('groups departments by their top unit', () => {
    expect(departmentGroup('市民人権局 ダイバーシティ推進部 ダイバーシティ企画課')).toBe('市民人権局');
    expect(departmentGroup('健康福祉部高齢福祉課')).toBe('健康福祉部');
    expect(departmentGroup('教育委員会事務局学校管理課')).toBe('教育委員会');
    expect(departmentGroup('総務課')).toBe('総務課');
    expect(departmentGroup('脱炭素・GREEN×EXPO推進局 推進課')).toBe('脱炭素・GREEN×EXPO推進局');
    expect(departmentGroup('こども青少年局保育 対策課')).toBe('こども青少年局');
    expect(departmentGroup(null)).toBe('所管不明');
  });

  it('counts a reprinted business once, drops disagreeing reprints and ignores budgets', () => {
    const projects = [
      record('A事業', '総務部 総務課', [['actual', 2024, 100]]),
      record('A事業', '総務部 総務課', [['actual', 2024, 100], ['actual', 2023, 90]]),
      record('B事業', '総務部 総務課', [['actual', 2024, 50]]),
      record('B事業', '総務部 総務課', [['actual', 2024, 60]]),
      record('B事業', '総務部 総務課', [['actual', 2024, 50]]), // 再度同額が載っても不一致は解消しない
      record('C事業', '建設部', [['budget', 2024, 999], ['actual', 2024, 30]]),
      record('D事業', null, [['actual', 2024, 10], ['actual', 2024, 11], ['actual', 2024, 10]]),
      record('E事業', '建設部', [['actual', 2024, 5], ['actual', 2024, 5]]), record('F事業', '建設部', [['actual', 2024, 5]]), record('G事業', '建設部', [['actual', 2024, 5]]),
    ];
    const [y2024] = costFlowYears(projects);
    expect(y2024.fiscalYear).toBe(2024);
    expect(y2024.projects.map((p) => p.name)).toEqual(['A事業', 'C事業', 'E事業', 'F事業', 'G事業']);
    expect(y2024.projects[0].records).toBe(2);
    expect(y2024.total).toBe(145);
    expect(y2024.conflicting).toBe(1);
    expect(y2024.ambiguous).toBe(1);
    expect(costFlowYears(projects).some((y) => y.fiscalYear === 2023)).toBe(false); // fewer than 5 businesses
    expect(defaultFlowYear(costFlowYears(projects))).toBe(2024);
  });

  it('opens only the records behind the selected amount, keeping other departments and partial names apart', () => {
    const selected = { ...record('介護サービス事業', '福祉部', [['actual', 2019, 100]]), evaluatedFiscalYear: 2019, evaluationYear: 2020 };
    const reprint = { ...record('介護 サービス事業', '福祉部', [['actual', 2019, 100]]), evaluatedFiscalYear: 2020 };
    const older = record('介護サービス事業', '福祉部', [['actual', 2018, 80]]);
    const projects = [
      record('高額介護サービス事業', '福祉部', [['actual', 2019, 5]]),
      record('介護サービス事業', '保健部', [['actual', 2019, 90]]),
      reprint, selected, older,
    ];
    const [year] = costFlowYears(projects, 1);
    expect(year.projects[0].recordIds).toEqual([reprint.id, selected.id]);
    expect(flowRecords(projects, year.projects[0], 2019)).toEqual({ records: [selected, reprint], related: [older] });
    const differentCode = { ...older, projectCode: '202', id: 'another' };
    expect(flowRecords([...projects, differentCode], year.projects[0], 2019).related).toEqual([older]);
  });

  it('keeps separate project numbers in a cycle, but counts a renamed department reprint only once', () => {
    const a = { ...record('処理', '衛生課', [['actual', 2025, 100]]), projectCode: '84' };
    const b = { ...record('処理', '衛生課', [['actual', 2025, 80]]), projectCode: '85' };
    const c = { ...record('処理', '旧所管', [['actual', 2025, 100]]), evaluationYear: 2025 };
    const d = record('講師', null, [['actual', 2025, 0], ['actual', 2025, 200]]);
    const projects = [a, b, c, d];
    const [year] = costFlowYears(projects, 1);
    const summary = prepareProjectAmounts(projects)(projects);
    expect(year.total).toBe(180);
    expect(summary.totals[0].yen).toBe(year.total);
    expect(year.ambiguous).toBe(1);
    expect(year.projects.map(p => p.name)).toEqual(['処理（84）', '処理（85）']);
    expect(year.projects.map(p => p.key)).toEqual(Array.from(new Set(year.projects.map(p => p.key))));
    expect(summary.breakdown({ year: 2025, kind: 'actual' }).map(p => p.label)).toEqual(['処理（84）', '処理（85）']);
    expect(flowRecords(projects, year.projects[0], 2025)).toEqual({ records: [a, c], related: [] });
    expect(flowRecords(projects, year.projects[1], 2025)).toEqual({ records: [b], related: [] });
  });

  it('connects the total directly to ranked projects when half the amount has no department', () => {
    const projects = [record('A', null, [['actual', 2025, 100]]),
      record('B', '教育部', [['actual', 2025, 55]]), record('C', '子ども課', [['actual', 2025, 45]])];
    const [year] = costFlowYears(projects, 1);
    const { nodes, ribbons, direct } = costFlowLayout(year, 1, 1);
    expect(direct).toBe(true);
    expect(nodes.map(n => [n.column, n.amount])).toEqual([[0, 200], [2, 100], [2, 100]]);
    expect(nodes[2].members?.map(p => p.name)).toEqual(['B', 'C']);
    expect(ribbons.map(r => r.from)).toEqual(['root', 'root']);
    expect(ribbons.reduce((sum, r) => sum + r.h, 0)).toBeCloseTo(nodes[0].h);
    expect(costFlowLayout(year, 1, 1, '款').direct).toBe(false);
    const known = costFlowYears([...projects, record('D', '総務課', [['actual', 2025, 1]])], 1);
    expect(costFlowLayout(known[0]).direct).toBe(false);
  });

  it('uses the budget account and item for same-named initial budget rows', () => {
    const projects = ['公園費', '道路維持費'].map((item) => ({
      ...record('維持管理事業', null, [['budget', 2026, 20]]),
      initialBudget: { account: '一般会計', category: '土木費', item, fiscalYear: 2026 },
    }));
    const [year] = costFlowYears(projects, 1, 'budget');
    expect(year.projects).toHaveLength(2);
    expect(flowRecords(projects, year.projects[0], year.fiscalYear)).toEqual({ records: [projects[0]], related: [] });
  });

  it('builds the budget view separately and prefers budgets by default', () => {
    const budgets = Array.from({ length: 5 }, (_, i) => record(`予算${i}`, '総務部', [['budget', 2025, 100 + i], ['actual', 2025, 50]]));
    const [b2025] = costFlowYears(budgets, 5, 'budget');
    expect(b2025.kind).toBe('budget');
    expect(b2025.total).toBe(510);
    expect(costFlowLayout(b2025).nodes[0].label).toBe('収録できた事業の予算額');
    expect(defaultFlowKind(budgets)).toBe('budget');
    expect(defaultFlowKind(budgets.map((p) => ({ ...p, amounts: p.amounts.filter((a) => a.kind === 'actual') })))).toBe('actual');
    expect(defaultFlowKind([])).toBeNull();
  });

  it('reserves a separate hit row even for tiny amounts and aligns the ribbon to its bar', () => {
    const records = Array.from({ length: 55 }, (_, i) =>
      record(`長い事業名${i}`, `第${i % 14}部`, [['actual', 2024, i === 0 ? 1e10 : 100 - i]]));
    const [year] = costFlowYears(records);
    const { nodes, height, ribbons } = costFlowLayout(year);
    for (const column of [1, 2]) {
      let bottom = 0;
      for (const n of nodes.filter((node) => node.column === column)) {
        const center = n.y + n.h / 2;
        const hitHeight = Math.max(FLOW.row, n.h);
        expect(center - hitHeight / 2).toBeGreaterThanOrEqual(bottom - 1e-6);
        bottom = center + hitHeight / 2;
        expect(bottom).toBeLessThanOrEqual(height);
        const incoming = ribbons.filter((r) => r.to === n.key);
        expect(incoming).toHaveLength(1);
        expect(incoming[0].y1 + incoming[0].h / 2).toBeCloseTo(center);
        if (n.project) expect(n.project.amount).toBe(n.amount);
        else expect(n.members?.reduce((sum, p) => sum + p.amount, 0)).toBe(n.amount);
      }
    }
    expect(nodes.filter((n) => n.column === 2).flatMap((n) => n.members ?? [n.project!])
      .map((p) => p.key).sort()).toEqual(year.projects.map((p) => p.key).sort());
  });

  it('スマホの図で集約した部局も一覧で選べて、タップ領域は重ならない', () => {
    const projects = Array.from({ length: 32 }, (_, i) =>
      record(`項目${i}`, `第${i % 12}部`, [['actual', 2025, i === 0 ? 1e9 : 500 - i]]));
    const [year] = costFlowYears(projects);
    const { filters, nodes, row } = costFlowLayout(year, 5, 8, '部局', true);
    expect(row).toBeGreaterThanOrEqual(44);
    expect(filters).toHaveLength(12);
    expect(filters.reduce((sum, g) => sum + g.amount, 0)).toBe(year.total);
    expect(nodes.filter(n => n.column === 1)).toHaveLength(6);
    expect(nodes.filter(n => n.project)).toHaveLength(8);
    for (const column of [1, 2]) {
      let bottom = 0;
      for (const n of nodes.filter(node => node.column === column)) {
        const center = n.y + n.h / 2;
        const half = Math.max(row, n.h) / 2;
        expect(center - half).toBeGreaterThanOrEqual(bottom - 1e-6);
        bottom = center + half;
      }
    }
  });

  it('keeps every amount: root equals departments equals the right column, and ribbons conserve flow', () => {
    const projects = Array.from({ length: 40 }, (_, i) => record(`事業${i}`, `部${i % 13} 課`, [['actual', 2024, 1000 - i * 10]]));
    const [year] = costFlowYears(projects);
    const layout = costFlowLayout(year, 10, 15);
    const sum = (col: number) => layout.nodes.filter((x) => x.column === col).reduce((s, x) => s + x.amount, 0);
    expect(sum(0)).toBe(year.total); expect(sum(1)).toBe(year.total); expect(sum(2)).toBe(year.total);
    expect(layout.nodes.filter((x) => x.column === 1)).toHaveLength(11); // 10 departments + その他の部局
    expect(layout.nodes.filter((x) => x.column === 2 && x.projectName)).toHaveLength(15);
    for (const node of layout.nodes.filter((x) => x.column > 0)) {
      const inflow = layout.ribbons.filter((r) => r.to === node.key).reduce((s, r) => s + r.amount, 0);
      expect(inflow).toBe(node.amount);
    }
    const root = layout.nodes[0];
    const mids = layout.nodes.filter((x) => x.column === 1);
    expect(mids.reduce((s, x) => s + x.h, 0)).toBeCloseTo(root.h, 6); // one scale for all columns
  });
});

describe('budget context', () => {
  it('compares with the same-year total up to and including 100%', () => {
    expect(budgetContext(50, 1000)).toEqual({ total: 1000, ratio: 0.05 });
    expect(budgetContext(1000, 1000)).toEqual({ total: 1000, ratio: 1 });
    expect(budgetContext(1, 5000)?.ratio).toBe(0.0002);
    expect(budgetContext(50, 0)).toBeNull();
    expect(budgetContext(50, undefined)).toBeNull();
    expect(budgetContext(2000, 1000)).toBeNull();
  });
});
