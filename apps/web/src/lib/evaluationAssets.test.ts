import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseEvaluationIndex, validateEvaluationShard } from './evaluationLoader';
import { costFlowYears, preferredFlow, scopedFlow, scopeOf, canCompareExpenditure } from './projectCostFlow';
import {
  evaluationAreas, municipalityCounts, previewFlow, projectScope, type BudgetTotalsFile, type EvaluationAreaIndex,
  type EvaluationCoverageFile, type EvaluationPreviews,
} from './evaluationCoverage';
import type { LocalGovBudget } from '@/types/budget';
import type { EvaluationDataset } from '@/types/evaluation';
import { prepareNameSearch, type ProjectNameIndex } from './projectNameSearch';
import { prepareProjectAmounts, projectTotals } from './projectAmounts';
import { projectAmountIndex } from './projectAmountIndex';
import { parsePopulations } from './projectUnits';
import { formatCoverageRate } from './format';
import { formatMetricValue } from './metrics';
import { comparisonTrend } from './projectComparisonTrend';
import { prepareHistory } from './projectHistory';
import { comparisonProjects } from './projectComparison';

/** Exercise the same reader against every checked-in release asset, not only synthetic fixtures. */
describe('local evaluation asset contract', () => {
  it('keeps the small nationwide evaluation layer aligned with every fiscal year', () => {
    const root = new URL('../../public/', import.meta.url);
    const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, root), 'utf8'));
    const areas = read<EvaluationAreaIndex>('evaluation-search/areas.json');
    const prefectures = read<LocalGovBudget[]>('budgets.json');
    const years = new Set(prefectures.map((b) => b.fiscalYear));
    const populations = parsePopulations(read('evaluation-search/population.json'));
    const { totals } = read<BudgetTotalsFile>('evaluation-budget-totals.json');
    expect(years).toContain(2025);
    expect(Object.values(populations[2025])).toHaveLength(1788);
    expect(prefectures.filter((b) => b.fiscalYear === 2025).reduce((n, b) => n + b.population!, 0)).toBe(123_767_642);
    const summary = ({ code, name, prefecture, totalRevenue, totalExpenditure, fiscalYear }: LocalGovBudget) =>
      ({ code, name, prefecture, totalRevenue, totalExpenditure, fiscalYear });
    for (const year of Array.from(years)) {
      const source = read<LocalGovBudget[]>(`budgets/municipal-all/${year}.json`).sort((a, b) => a.code.localeCompare(b.code));
      expect(evaluationAreas(areas, year).map(summary), String(year)).toEqual(source.map(summary));
      const annual = [...source, ...prefectures.filter((b) => b.fiscalYear === year)];
      expect(Object.fromEntries(annual.map((b) => [b.code, b.population]))).toEqual(populations[year]);
      expect(annual.filter((b) => totals[b.code]?.[String(year)] !== b.totalExpenditure)).toEqual([]);
    }
    expect(() => evaluationAreas(areas, 0)).toThrow();
  }, 30_000);

  it('keeps map counts and top project links in sync with both prefecture and municipal records', () => {
    const root = new URL('../../public/', import.meta.url);
    const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, root), 'utf8'));
    const previews = read<EvaluationPreviews>('evaluation-map.json');
    const search = read<ProjectNameIndex>('evaluation-search/names.json');
    const find = prepareNameSearch(search);
    const coverage = read<EvaluationCoverageFile>('evaluation-coverage.json').municipalities;
    const entries = ['evaluations-index.json', 'evaluations-prefectures-index.json']
      .flatMap((file) => parseEvaluationIndex(read(file)).municipalities);
    const totals = read<BudgetTotalsFile>('evaluation-budget-totals.json').totals;
    const prefCounts = Object.keys(coverage).filter((code) => code.length === 2).map((code) => municipalityCounts(coverage, code));
    const cities = entries.filter((row) => !row.municipalityCode.endsWith('000'));
    expect(prefCounts.reduce((sum, part) => sum + part.total, 0)).toBe(cities.length);
    expect(prefCounts.reduce((sum, part) => sum + part.projects, 0)).toBe(cities.filter((row) => row.primaryEvaluationRecords > 0).length);
    expect(Object.keys(previews).sort()).toEqual(Object.keys(coverage).sort());
    expect(Object.keys(previews)).toHaveLength(entries.length);
    expect(Object.keys(search.names)).toHaveLength(entries.filter((e) => e.primaryEvaluationRecords > 0).length);
    expect(Object.keys(find('給食費 無償化')).length).toBeGreaterThan(1);
    expect(Object.keys(search.amounts ?? {}).sort()).toEqual(Object.keys(search.names).sort());
    const actual = (query: string, code: string, year = 2025) =>
      find(query)[code].totals!.find(t => t.kind === 'actual' && t.year === year);
    expect(actual('国際交流事業費', '01224')).toMatchObject({ projects: 1, yen: 16_708_000 });
    expect(actual('アイヌ文化国際交流', '01224')).toMatchObject({ projects: 1, yen: 6_553_000 });
    // 同名の幼稚園・保育園の2件に加え、部分一致する心身障がい児支援の給付事業も含む。
    expect(actual('障がい児支援事業', '24210', 2024)).toMatchObject({ projects: 3, yen: 81_950_000 });
    expect(actual('シブヤ未来科', '13113', 2024)).toMatchObject({ projects: 1, yen: 24_971_000 });
    expect(actual('物価高騰対応農業継続支援事業', '01647', 2024)).toMatchObject({ projects: 1, yen: 41_000_000 });
    expect(actual('公共施設一括LED化事業', '37206')).toMatchObject({ projects: 3, yen: 183_748_000 });
    expect(actual('母子健康情報アプリ', '32206', 2024)?.yen).toBe(2_453_000);
    expect(actual('母子健康情報アプリ', '32206')?.yen).toBe(1_848_000);
    expect(actual('小学校統廃合事業', '35211')).toMatchObject({ accounts: { general: 5_915_071 } });
    expect(actual('西袋上馬場土地区画整理事業', '11234')).toMatchObject({ accounts: { special: 806_821_172 } });
    expect(actual('西袋上馬場土地区画整理促進事業', '11234')).toMatchObject({ accounts: { general: 489_920_000 } });
    expect(actual('介護保険運営事業', '11234')?.yen).toBe(6_222_322_869);
    expect(actual('介護保険運営事業', '11234')?.accounts).toBeUndefined();
    expect(actual('競輪事業管理経費', '35206')).toMatchObject({ accounts: { special: 1_447_674_000 } });
    const houses = find('空き家対策');
    expect(houses).toEqual(find('空家対策'));
    for (const entry of entries) {
      const code = entry.municipalityCode.replace(/000$/, '');
      const preview = previews[code];
      expect(preview.records, code).toBe(entry.primaryEvaluationRecords);
      expect(!!preview.flow, code).toBe(coverage[code].level === 0);
      const c = coverage[code];
      expect(Object.keys(preview.comparisons ?? {}), code).toEqual(
        Object.entries(c.rates ?? {}).filter(([, rate]) => rate !== null).map(([year]) => year));
      if (!preview.records) continue;
      const { projects } = read<EvaluationDataset>(entry.datasetPath!);
      expect(c.projectScope, code).toBe(projectScope(projects));
      if (c.projectScope === 'price-relief') {
        expect(projects.every(p => p.sourceScope === 'price-relief' && p.extractionStatus === 'partial'), code).toBe(true);
        expect(projects.some(p => p.amounts.length), code).toBe(c.level === 0);
        expect(projects.every(p => p.amounts.every(a => a.kind === 'actual' && a.fiscalYear === p.evaluatedFiscalYear)), code).toBe(true);
      }
      expect(search.names[code], code).toEqual(projects.map((p) => p.projectName));
      const index = projectAmountIndex(projects);
      expect(search.amounts?.[code], code).toEqual(index.rows);
      // 同じ名称の別事業・財源別の再掲を整理したあとに、地図の集約で決算額が消えないこと。
      if (c.projectScope === 'price-relief' || ['21521', '24205', '26344', '32207'].includes(code)) {
        const map = index.rows.filter(([, kind]) => kind === 'actual').map(([, , yen]) => yen);
        const source = projects.flatMap(p => p.amounts.filter(a => a.kind === 'actual').map(a => a.amountYen));
        expect(map.sort(), code).toEqual(source.sort());
      }
      const all = projectTotals(index.rows, search.names[code], code);
      const flows = (['actual', 'budget'] as const).flatMap(kind => costFlowYears(projects, 1, kind, totals, index));
      for (const t of all) {
        const year = flows.find(y => y.kind === t.kind && y.fiscalYear === t.year);
        expect(year?.total ?? 0, `${code} ${t.year} ${t.kind}`).toBe(t.yen ?? 0);
      }
      const matches = projects.filter((p) => /空き?家対策/.test(p.projectName));
      expect(houses[code]?.count ?? 0, code).toBe(matches.length);
      expect(comparisonProjects(projects, '空き家対策').map((p) => p.id).sort(), code)
        .toEqual(matches.map((p) => p.id).sort());
      if (matches.length) {
        const summary = prepareProjectAmounts(projects)(matches);
        expect(houses[code].totals, code).toEqual(summary.totals);
        for (const total of summary.totals) {
          const items = summary.breakdown(total);
          expect(items, code).toHaveLength(total.projects);
          expect(items.reduce((sum, item) => sum + item.yen, 0), code).toBe(total.yen ?? 0);
        }
      }
      if (code === '28204') {
        const matches = comparisonProjects(projects, '防災');
        const summary = prepareProjectAmounts(projects, index)(matches);
        const result = comparisonTrend([summary], [code], { scale: 'total' }, 'actual', 2025);
        const point = result.series[0].points.find(p => p.year === 2025)!;
        expect(point.change).toEqual({ added: ['防災施設等整備事業'], removed: [] });
        const awareness = matches.find(p => p.id === 'nishinomiya-2026-560101')!;
        expect(prepareHistory(projects, index)(awareness).years.map(y => y.year)).toEqual([2021, 2022, 2023, 2024, 2025, 2026]);
      }
      const preferred = flows.map(y => scopedFlow(y));
      for (const actual of preferred.filter(y => y.kind === 'actual')) {
        const year = actual.fiscalYear;
        const total = totals[code][year];
        const eligible = canCompareExpenditure(actual) && total > 0 && actual.total <= total;
        expect(c.rates?.[year], code).toBe(eligible ? actual.total / total : null);
        if (!eligible) continue;
        const comparison = preview.comparisons![year];
        expect(comparison.total, code).toBe(total);
        expect(comparison.recorded, code).toBe(actual.total);
        expect(comparison.scope ?? 'unknown', code).toBe(scopeOf(actual));
        const linked = previewFlow(preview, { ...c, transparencyYear: year }, true);
        expect(linked, code).toMatchObject({ kind: 'actual', fiscalYear: year, total: actual.total,
          count: actual.projects.length, top: actual.projects.slice(0, 5).map(p => ({ name: p.name, amount: p.amount, id: p.recordIds[0] })) });
        expect(formatCoverageRate(actual.total / total), code).toBe(formatMetricValue(c.rates![year]!, 'evaluationTransparency'));
      }
      if (!preview.flow) continue;
      const flow = preview.flow;
      expect(flow.fiscalYear, code).toBe(coverage[code].flowYear);
      const year = preferredFlow(flows.filter(y => y.kind === 'actual'), flows.filter(y => y.kind === 'budget'))!;
      expect(flow.kind, code).toBe(year.kind);
      expect(flow.scope ?? 'unknown', code).toBe(scopeOf(year));
      expect(flow.fiscalYear, code).toBe(year.fiscalYear);
      expect(flow.total, code).toBe(year.total);
      expect(flow.count, code).toBe(year.projects.length);
      expect(flow.top, code).toEqual(year.projects.slice(0, 5).map((p) => ({
        id: p.recordIds[0], name: p.name, amount: p.amount,
      })));
    }
  }, 60_000);

  it('accepts the index and verifies each referenced municipality shard without changing the PR1 parser', async () => {
    const root = new URL('../../public/', import.meta.url);
    const index = parseEvaluationIndex(JSON.parse(readFileSync(new URL('evaluations-index.json', root), 'utf8')));
    let records = 0;
    let municipalities = 0;
    for (const entry of index.municipalities) {
      if (!entry.datasetPath) continue;
      const raw = readFileSync(new URL(entry.datasetPath, root));
      const bytes = new Uint8Array(raw).buffer;
      const result = await validateEvaluationShard(bytes, entry, new AbortController().signal, webcrypto.subtle as unknown as SubtleCrypto);
      expect(result.integrity).toBe('sha256_verified');
      records += result.dataset.projects.length;
      municipalities += 1;
    }
    expect(records).toBe(index.primaryEvaluationRecords);
    expect(municipalities).toBe(index.primaryMunicipalities);
  }, 60_000);
});
