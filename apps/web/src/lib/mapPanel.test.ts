import { describe, expect, it } from 'vitest';
import { evaluationPanel, legacyMapCode, readMapPanel, writeMapPanel, type MapPanel } from './mapPanel';
import { evaluationEntryHref } from './evaluationCoverage';
import { evidenceHref } from './evaluationEvidence';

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
    expect(evaluationPanel()).toEqual({ tab: 'sources' });
  });

  it('round-trips the map panel without dropping the selected municipality or layer', () => {
    const cases: MapPanel[] = [
      { tab: 'flow' }, { tab: 'changes' }, { tab: 'sources', source: '市資料+#&' },
      { tab: 'projects', query: '学校 予算', evaluationYear: '2024', fiscalYear: 'unknown' },
      { tab: 'projects', query: '給食費 無償化', nameOnly: true },
      { tab: 'costs', kind: 'actual', fiscalYear: 2019, recordId: 'source-2019' },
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
