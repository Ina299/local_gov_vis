import type { FlowKind } from './projectCostFlow';
import type { CoverageEntry } from './evaluationCoverage';
import { COST_FLOW_ANCHOR } from './evaluationCoverage';

/** The map owns the region. Only the detail being read is additional URL state. */
export type MapPanel =
  | { tab: 'flow' | 'changes' }
  | { tab: 'costs'; recordId?: string; kind?: FlowKind; fiscalYear?: number }
  | { tab: 'projects'; query?: string; nameOnly?: boolean; evaluationYear?: string; fiscalYear?: string }
  | { tab: 'sources'; source?: string };

export type EvaluationPanel = Exclude<MapPanel, { tab: 'flow' | 'changes' }>;

export function evaluationPanel(coverage?: CoverageEntry): EvaluationPanel {
  if (coverage?.level === 0) return { tab: 'costs' };
  if (coverage?.level === 1) return { tab: 'projects' };
  return { tab: 'sources' };
}

/** 評価資料では都道府県も 5 桁（例 13000）。地図のコードにそろえる。 */
export function legacyMapCode(params: URLSearchParams): string | null {
  const code = params.get('municipality');
  if (!code || !/^(0[1-9]|[1-3]\d|4[0-7])\d{3}$/.test(code)) return null;
  return code.endsWith('000') ? code.slice(0, 2) : code;
}

function readSearchYear(year: string | null) {
  return year && /^(?:\d{4}|unknown)$/.test(year) ? year : undefined;
}

export function readMapPanel(params: URLSearchParams, hash = ''): MapPanel | null {
  if (legacyMapCode(params)) {
    if (params.get('view') === 'normalized' || hash === '#' + COST_FLOW_ANCHOR) {
      if (params.get('q')) return { tab: 'projects', query: params.get('q')! };
      return { tab: hash === '#' + COST_FLOW_ANCHOR ? 'costs' : 'projects' };
    }
    return { tab: 'sources', source: params.get('source') || undefined };
  }
  switch (params.get('panel')) {
    case 'sources': return { tab: 'sources', source: params.get('source') || undefined };
    case 'projects': return {
      tab: 'projects', query: params.get('q') || undefined,
      nameOnly: params.get('field') === 'name' || undefined,
      evaluationYear: readSearchYear(params.get('ey')), fiscalYear: readSearchYear(params.get('fy')),
    };
    case 'costs': {
      const kind = params.get('kind');
      const year = params.get('fy') ?? '';
      return {
        tab: 'costs', recordId: params.get('record') || undefined,
        kind: kind === 'budget' || kind === 'actual' ? kind : undefined,
        fiscalYear: /^\d{4}$/.test(year) ? Number(year) : undefined,
      };
    }
    case 'changes': return { tab: 'changes' };
    default: return params.get('f') === '1' ? { tab: 'flow' } : null;
  }
}

export function writeMapPanel(params: URLSearchParams, panel: MapPanel) {
  if (panel.tab === 'flow') params.set('f', '1');
  else params.set('panel', panel.tab);
  if (panel.tab === 'sources' && panel.source) params.set('source', panel.source);
  if (panel.tab === 'projects') {
    if (panel.query) params.set('q', panel.query);
    if (panel.nameOnly) params.set('field', 'name');
    if (panel.evaluationYear) params.set('ey', panel.evaluationYear);
    if (panel.fiscalYear) params.set('fy', panel.fiscalYear);
  }
  if (panel.tab === 'costs') {
    if (panel.recordId) params.set('record', panel.recordId);
    if (panel.kind) params.set('kind', panel.kind);
    if (panel.fiscalYear) params.set('fy', String(panel.fiscalYear));
  }
}
