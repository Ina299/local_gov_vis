import { describe, expect, it } from 'vitest';
import {
  evaluationPanel, legacyMapCode, readMapPanel, writeMapPanel, readProjectComparison, writeProjectComparison,
  readAmountFilter, writeAmountFilter, type MapPanel,
} from './mapPanel';
import { evaluationEntryHref } from './evaluationCoverage';
import { evidenceHref } from './evaluationEvidence';

describe('project comparisons on the map', () => {
  it('preserves the map query, explicit records, fiscal year and selection order', () => {
    const params = new URLSearchParams({ project: '空家対策' });
    const comparison = { codes: ['27140', '01543', '14402'], open: true, query: '空き家', year: 2024, records: { '01543': 'ticket-1' } };
    writeProjectComparison(params, comparison);
    expect(params.get('project')).toBe('空家対策');
    expect(readProjectComparison(params, true)).toEqual(comparison);
    params.delete('panel');
    expect(readProjectComparison(params, true)?.open).toBe(false);
    params.set('theme', '');
    expect(readProjectComparison(params, true)?.query).toBe('');
  });

  it('keeps the map amount filter independent of the comparison and the target year of an individual sheet', () => {
    const params = new URLSearchParams({ project: '空き家対策' });
    writeAmountFilter(params, { kind: 'budget', year: 2025 });
    writeProjectComparison(params, {
      codes: ['01543', '14100'], query: '防災', open: true, kind: 'actual', year: 2024, records: {},
    });
    expect(readProjectComparison(params, true)).toMatchObject({ query: '防災', year: 2024, kind: 'actual' });
    expect(readAmountFilter(params)).toEqual({ year: 2025, kind: 'budget' });
    expect(readAmountFilter(new URLSearchParams('amountYear=20&amountKind=fullCost'))).toEqual({});
    const sheet = new URLSearchParams();
    writeMapPanel(sheet, { tab: 'projects', fiscalYear: '2022' });
    writeAmountFilter(sheet, { kind: 'budget', year: 2025, confirmedOnly: true });
    expect(readAmountFilter(sheet)).toEqual({ kind: 'budget', year: 2025, confirmedOnly: true });
    writeAmountFilter(sheet, { kind: 'actual', year: 2024 });
    expect(readMapPanel(sheet)).toMatchObject({ tab: 'projects', fiscalYear: '2022' });
    expect(readAmountFilter(sheet)).toEqual({ kind: 'actual', year: 2024 });
  });

  it('rejects invalid, duplicate, mixed, out-of-scope and excessive selections', () => {
    for (const pick of ['01,02', '13101,13101', '13,13101', '01100,13101,14100,14205', '14000,14100', 'xy', '48100', '../a']) {
      expect(readProjectComparison(new URLSearchParams({ pick }), true)).toBeNull();
    }
    expect(readProjectComparison(new URLSearchParams('pick=13101,14100'), true, '14')).toBeNull();
    expect(readProjectComparison(new URLSearchParams('pick=13&panel=compare'), false)?.open).toBe(false);
    expect(readProjectComparison(new URLSearchParams('pick=13,14&panel=compare'), false)?.open).toBe(true);
  });
});

describe('evaluation links on the map', () => {
  const legacy = (href: string) => {
    const { searchParams, hash } = new URL(href, 'https://example.com');
    return { code: legacyMapCode(searchParams), panel: readMapPanel(searchParams, hash) };
  };

  it('maps the old entry point to an unselected map and validates the region before looking up data', () => {
    for (const url of ['/evaluations/', '?municipality=00000', '?municipality=49000', '?municipality=../11000']) {
      expect(legacy(url)).toEqual({ code: null, panel: null });
    }
  });

  it('keeps existing prefecture, municipality, source, cost and search links working', () => {
    expect(legacy(evaluationEntryHref('11', { level: 0 }))).toEqual({ code: '11', panel: { tab: 'costs' } });
    expect(legacy(evidenceHref('01100', 'doc_1'))).toEqual({ code: '01100', panel: { tab: 'sources', source: 'doc_1' } });
    expect(legacy(evidenceHref('13000', '', 'normalized'))).toEqual({ code: '13', panel: { tab: 'projects' } });
    expect(legacy('?municipality=03203&view=normalized&q=介護#evaluation-cost-flow'))
      .toEqual({ code: '03203', panel: { tab: 'projects', query: '介護' } });
  });

  it('opens the most detailed available entry for each coverage level', () => {
    expect([0, 1, 2, 3, 4, 5].map((level) => evaluationPanel({ level }).tab))
      .toEqual(['costs', 'projects', 'sources', 'sources', 'sources', 'sources']);
    const partial = { level: 1, rates: { 2023: 0.3 }, transparencyYear: 2023 };
    expect(evaluationPanel(partial, undefined, true)).toEqual({ tab: 'costs', kind: 'actual', fiscalYear: 2023 });
    expect(evaluationPanel({ ...partial, level: 0, transparencyYear: 2024 }, undefined, true)).toEqual({ tab: 'projects' });
    expect(evaluationPanel(partial)).toEqual({ tab: 'projects' });
    expect(evaluationPanel()).toEqual({ tab: 'sources' });
    expect(evaluationPanel(undefined, { records: 3 })).toEqual({ tab: 'projects' });
    expect(evaluationPanel(undefined, { records: 0 })).toEqual({ tab: 'sources' });
  });

  it('keeps the map year and scale independent of the multi-year comparison', () => {
    const params = new URLSearchParams('sel=04&y=2025&s=total');
    writeMapPanel(params, { tab: 'changes', item: '教育費', unit: 'perCapita', from: 2020, to: 2023 });
    expect(params.get('y')).toBe('2025');
    expect(params.get('s')).toBe('total');
    expect(readMapPanel(params)).toMatchObject({ tab: 'changes', item: '教育費', unit: 'perCapita', from: 2020, to: 2023 });
    expect(readMapPanel(new URLSearchParams('panel=changes&from=bad&to=202&unit=bad&side=bad'))).toEqual({ tab: 'changes' });
  });

  it('round-trips the map panel without dropping the selected municipality or layer', () => {
    const cases: MapPanel[] = [
      { tab: 'flow' }, { tab: 'changes' }, { tab: 'sources', source: '市資料+#&' },
      { tab: 'changes', side: 'revenues', item: '地方税', unit: 'perCapita', from: 2020, to: 2025 },
      { tab: 'projects', query: '学校 予算', evaluationYear: '2024', fiscalYear: 'unknown' },
      { tab: 'projects', query: '給食費 無償化', nameOnly: true },
      { tab: 'costs', kind: 'actual', fiscalYear: 2019, recordId: 'source-2019' },
      { tab: 'costs', kind: 'actual', fiscalYear: 2025, account: 'special' },
    ];
    for (const panel of cases) {
      const params = new URLSearchParams('v=03&sel=03203&m=evaluationCoverage');
      writeMapPanel(params, panel);
      expect(readMapPanel(new URLSearchParams(params.toString()))).toEqual(panel);
      expect(params.get('sel')).toBe('03203');
      expect(params.get('v')).toBe('03');
      expect(params.get('m')).toBe('evaluationCoverage');
    }
  });
});
