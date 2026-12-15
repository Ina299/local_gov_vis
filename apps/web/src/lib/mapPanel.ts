import type { FlowKind } from './projectCostFlow';
import type { CoverageEntry } from './evaluationCoverage';
import { COST_FLOW_ANCHOR } from './evaluationCoverage';

export interface ProjectComparison {
  codes: string[];
  open: boolean;
  query: string;
  year?: number | 'all';
  records: Record<string, string>;
}

/** 比較中も地図の検索語（project）を保ち、比較画面の条件は別に持つ。 */
export function readProjectComparison(params: URLSearchParams, municipal: boolean, prefCode?: string | null): ProjectComparison | null {
  const raw = params.get('pick');
  if (raw === null || raw.length > 17) return null;
  const codes = raw ? raw.split(',') : [];
  if (codes.length > 3 || new Set(codes).size !== codes.length || codes.some((code) =>
    !/^(0[1-9]|[1-3]\d|4[0-7])(?:\d{3})?$/.test(code) || code.endsWith('000') ||
    code.length !== (municipal ? 5 : 2) || (prefCode && !code.startsWith(prefCode)))) return null;
  const records: Record<string, string> = {};
  for (const code of codes) {
    const id = params.get(`sheet.${code}`);
    if (id && id.length <= 256) records[code] = id;
  }
  const year = params.get('fy') ?? '';
  return {
    codes, open: codes.length >= 2 && params.get('panel') === 'compare',
    query: (params.get('theme') ?? params.get('project') ?? '').trim().slice(0, 100),
    year: year === 'all' ? 'all' : /^\d{4}$/.test(year) ? Number(year) : undefined,
    records,
  };
}

export function writeProjectComparison(params: URLSearchParams, comparison: ProjectComparison) {
  const { codes, open, query, year, records } = comparison;
  params.set('pick', codes.join(','));
  if (open) params.set('panel', 'compare');
  if (query !== (params.get('project') ?? '')) params.set('theme', query);
  if (year) params.set('fy', String(year));
  for (const code of codes) if (records[code]) params.set(`sheet.${code}`, records[code]);
}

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
