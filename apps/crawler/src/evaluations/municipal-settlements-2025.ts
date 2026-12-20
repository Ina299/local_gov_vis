import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AccountKind, EvaluationAmount, EvaluationDataset, EvaluationEvidence, ProjectEvaluation } from '../../../web/src/types/evaluation';
import { sha256 } from './national-integration';

type SourceDocument = {
  title: string; sourceUrl: string; sha256: string; fetchedAt: string; bytes: number; projects: number;
  reference?: boolean; sourcePageUrl?: string; archive?: string;
};
type Totals = { count: number; zero: number; yen: number };
interface Municipality {
  code: string;
  name: string;
  sourcePageUrl: string;
  evaluationYear: number | null;
  scope: string;
  note: string;
  documents: SourceDocument[];
  expected: { sheets: number; actual: Totals; budget: Totals; fullCost: Totals };
  rowsSha256: string;
  datasetSha256: string;
}
export interface SettlementPlan {
  schemaVersion: 1;
  fiscalYear: 2025;
  generatedAt: string;
  municipalities: Municipality[];
}
const units = { '円': 1, '千円': 1000, '万円': 10000, '百万円': 1000000 };
type Quote = [text: string, field: string, page?: number];
type Detail = 'purpose' | 'activities' | 'outcomes';
type Cost = 'actual' | 'budget' | 'fullCost';
type Cells = {
  page: number; name: string; code?: string; department?: string; amountDetail?: string;
  label: string; unit?: keyof typeof units; account?: [AccountKind, string];
  listing?: [document: number, page: number];
  /** 事業名・主管課・決算額も一致する、別冊の施策報告書。 */
  report?: [document: number, page: number];
  extra?: Quote; repeated?: Quote[]; note?: string;
  /** 決算欄に列記された内訳。合計と突合し、出典には元の欄をそのまま残す。 */
  actualBreakdown?: string;
  ratings?: [label: string, value: string | null, page?: number][];
  indicators?: [name: string, unit: string | null, target: string | null, actual: string | null][];
} & Partial<Record<Cost | Detail, string>> & Partial<Record<`${Cost | Detail}_page`, number>>;
type Row = [document: number, cells: Cells];

const headings = [['actual', 2025, '決算'], ['budget', 2026, '予算'], ['fullCost', 2025, '総コスト']] as const;
const details = [['purpose', '目的'], ['activities', '事業内容'], ['outcomes', '実績・課題']] as const;

function makeProject(city: Municipality, [index, row]: Row, ordinal: number): ProjectEvaluation {
  const doc = city.documents[index];
  const page = row.page;
  function evidence(rawText: string, cell: string, at = page, other?: [number, number]): EvaluationEvidence {
    const [source, location] = other ?? [index, at];
    const { sourceUrl, sha256, fetchedAt, sourcePageUrl = city.sourcePageUrl } = city.documents[source];
    assert(Number.isInteger(location) && location > 0);
    return { sourcePageUrl, sourceUrl, sha256, fetchedAt, format: 'pdf',
      rawText, page: location, sheet: null, cell };
  }
  const amounts: EvaluationAmount[] = [];
  for (const [kind, fiscalYear, title] of headings) {
    const rawValue = row[kind];
    if (rawValue === undefined) continue;
    assert(row.unit, 'Missing unit on amount');
    const value = rawValue.normalize('NFKC').replace(/\s+/g, '');
    assert.match(value, /^(?:\d+|\d{1,3}(?:,\d{3})+)$/);
    const amountYen = Number(value.replace(/,/g, '')) * units[row.unit];
    assert(Number.isSafeInteger(amountYen));
    const label = `令和${fiscalYear - 2018}年度${title} ／ ${row.label}（${row.unit}）`;
    const breakdown = kind === 'actual' && row.actualBreakdown;
    if (breakdown) {
      const parts = breakdown.normalize('NFKC').replace(/\s+/g, '').match(/[\d,]+/g) ?? [];
      assert(parts.length >= 2 && parts.every(p => /^\d{1,3}(?:,\d{3})*$/.test(p)));
      assert.equal(parts.reduce((total, n) => total + Number(n.replace(/,/g, '')), 0) * units[row.unit], amountYen);
    }
    const original = breakdown || rawValue;
    amounts.push({ kind, fiscalYear, amountYen, rawValue: original, rawUnit: row.unit,
      evidence: evidence(original, breakdown ? label + 'の内訳合計' : label, row[`${kind}_page`]) });
  }
  const quotes = [evidence(row.name, '事業名')];
  if (row.department) quotes.push(evidence(row.department, '担当部署', page, row.listing));
  if (row.report) {
    assert(city.documents[row.report[0]].reference && row.actual && row.department);
    quotes.push(evidence([row.name, row.department, row.actual].join('\n'),
      '主要な施策の報告書 ／ 事業名・主管課／班名・決算額（円）', page, row.report));
  }
  for (const [key, label] of details) {
    const text = row[key];
    if (text) quotes.push(evidence(text, row.report ? label + '（施策報告書より抜粋）' : label,
      row[`${key}_page`], row.report));
  }
  if (row.extra) quotes.push(evidence(...row.extra));
  for (const item of row.repeated ?? []) quotes.push(evidence(...item));

  const ratings: ProjectEvaluation['ratings'] = [];
  for (const [label, value, location] of row.ratings ?? []) {
    if (!value || /^[-―—ー‐–−]$/.test(value.normalize('NFKC').trim())) continue;
    ratings.push({ kind: 'self', label, value, scale: null, evidence: evidence(value, label, location, row.listing) });
  }
  const indicators: ProjectEvaluation['indicators'] = [];
  for (const [name, unit, target, actual] of row.indicators ?? []) {
    if (!name || (!target && !actual)) continue;
    const text = [name, unit, target, actual].filter(Boolean).join('\n');
    indicators.push({ name, unit, fiscalYear: 2025, target, actual,
      evidence: evidence(text, '令和7年度 ／ 指標・単位・目標・実績（記載分）') });
  }

  const result: ProjectEvaluation = {
    id: `fy2025-${city.code}-${doc.sha256.slice(0, 12)}-${page}-${ordinal}`,
    municipalityCode: city.code, municipalityName: city.name, projectCode: row.code ?? null,
    projectName: row.name, department: row.department ?? null, evaluationYear: city.evaluationYear,
    evaluatedFiscalYear: 2025, purpose: row.purpose ?? null, activities: row.activities ?? null, outcomes: row.outcomes ?? null,
    amounts, indicators, ratings, evidence: quotes, extractionStatus: 'partial',
    warnings: [city.note, row.note].filter((s): s is string => !!s),
  };
  if (row.amountDetail) {
    assert(quotes.some(q => q.rawText.includes(row.amountDetail!)), '内訳の名称を原典で確認できません');
    result.amountDetail = row.amountDetail;
  }
  if (row.account) {
    const [document, at] = row.report ?? [index, page];
    result.account = { kind: row.account[0], label: row.account[1], page: at, sourceUrl: city.documents[document].sourceUrl };
  }
  return result;
}

export function readSettlementPlans(root: string): SettlementPlan[] {
  return ['municipal', 'education', 'nagato', 'additional', 'policy'].map(name => {
    const file = join(root, 'data/evaluations', name + '-settlements-2025.json');
    const plan: SettlementPlan = JSON.parse(readFileSync(file, 'utf8'));
    assert(plan.schemaVersion === 1 && plan.fiscalYear === 2025);
    return plan;
  });
}

/** PDFの取得なしで、年度・出典ページ・金額を照合したセルから補充分を再現する。 */
export function extractSettlement2025(root: string, plan: SettlementPlan, code: string): EvaluationDataset {
  assert.match(code, /^\d{5}$/);
  const city = plan.municipalities.find(m => m.code === code);
  assert(city, 'Unknown municipality ' + code);
  const bytes = readFileSync(join(root, 'data/evaluations/settlement-rows-2025', code + '.json'));
  assert.equal(sha256(bytes), city.rowsSha256, 'Source cells changed for ' + code);
  const rows: Row[] = JSON.parse(bytes.toString());
  const docs = city.documents;
  const counts = docs.map(() => 0);
  const byPage = new Map<string, number>();
  const projects = rows.map(row => {
    const [index, { page }] = row;
    assert(docs[index] && !docs[index].reference);
    counts[index]++;
    const key = index + '/' + page;
    const ordinal = (byPage.get(key) ?? 0) + 1;
    byPage.set(key, ordinal);
    return makeProject(city, row, ordinal);
  });
  assert.equal(new Set(projects.map(p => p.id)).size, projects.length);
  assert.equal(projects.length, city.expected.sheets);
  assert.deepEqual(counts, docs.map(d => d.projects));
  for (const [kind] of headings) {
    const totals = { count: 0, zero: 0, yen: 0 };
    for (const { amounts } of projects) {
      for (const a of amounts) {
        if (a.kind !== kind) continue;
        assert(a.amountYen !== null);
        totals.count++;
        if (a.amountYen === 0) totals.zero++;
        totals.yen += a.amountYen;
      }
    }
    assert.deepEqual(totals, city.expected[kind], code + '/' + kind);
  }
  const last = docs.map(d => d.fetchedAt).sort().at(-1)!;
  const result: EvaluationDataset = { schemaVersion: 1, generatedAt: plan.generatedAt, projects, sources: [{
    id: 'fy2025-' + code, municipalityCode: code, municipalityName: city.name,
    sourcePageUrl: city.sourcePageUrl, evaluationYear: city.evaluationYear, status: 'partial',
    discoveredDocuments: docs.length, fetchedDocuments: docs.length, extractedProjects: projects.length,
    scope: city.scope, message: '令和7年度実施分。出典で確認できた評価票と項目を収録。',
    lastAttemptAt: last, lastSuccessAt: last,
    documents: docs.map(d => ({ url: d.sourceUrl, format: 'pdf', status: 'partial', sha256: d.sha256,
      fetchedAt: d.fetchedAt, projectCount: d.projects, message: d.title })),
  }] };
  assert.equal(sha256(Buffer.from(JSON.stringify(result) + '\n')), city.datasetSha256, 'Dataset changed for ' + code);
  return result;
}
