/** Reviewed cells from municipalities' price relief grant implementation and impact reports. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EvaluationAmount, EvaluationDataset, EvaluationEvidence, ProjectEvaluation } from '../../../web/src/types/evaluation';
import { sha256 } from './national-integration';

// One-based PDF page + zero-based ruled.table() index, or one-based worksheet + A1 address.
type Cell = [pageOrSheet: number, index: number | string, text: string];
type Report = {
  title: string; sourceUrl: string; sourcePageUrl: string; archive: string;
  sha256: string; fetchedAt: string; bytes: number; heading?: string;
  sheets?: Record<string, string>;
  reportYear?: number; yearEvidence?: [number | 'title' | 'heading', string];
};
type Cost = {
  value: Cell; heading: Cell; unit: '円' | '千円';
  unitEvidence?: [page: number, excerpt: string];
  phase?: Cell;
};
type Reference = { source: number; name: Cell; results: Cell[] };
type Item = Reference & {
  year: number; completed?: true; department?: Cell; number?: Cell; detail?: string;
  otherName?: Cell; dates?: Cell[]; overview?: Cell[];
  // Only for reviewed tables combining the title with an office or a project description.
  departmentInName?: true; overviewAfterLine?: number;
  cost?: Cost; allocation?: Cell; omitted?: string;
  shared?: true; related?: (Reference & { repeatedAmount?: Cell })[];
};
type Municipality = { code: string; name: string; documents: Report[]; projects: Item[] };
export interface ReliefPlan {
  schemaVersion: 1; generatedAt: string;
  municipalities: {
    code: string; rowsSha256: string; datasetSha256: string; records: number; actual: number; yen: number;
  }[];
}

const normalize = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
const display = (s: string) => s.replace(/\s*\n\s*/g, '').trim();
const impact = '物価高騰対応重点支援地方創生臨時交付金';
const scope = impact + 'を活用した事業のうち、自治体が実績や効果を公表したものを収録。';
const method = '実績資料で年度、単位、事業全体の支出額を確認できる場合のみ決算額に集計。交付金の充当額は加算しません。';

export function readReliefPlan(root: string): ReliefPlan {
  const plan: ReliefPlan = JSON.parse(readFileSync(join(root, 'data/evaluations/price-relief.json'), 'utf8'));
  assert.equal(plan.schemaVersion, 1);
  assert(Number.isFinite(Date.parse(plan.generatedAt)));
  assert.equal(new Set(plan.municipalities.map(m => m.code)).size, plan.municipalities.length);
  return plan;
}

function text(cell: Cell) {
  const [page, index, raw] = cell;
  assert(Number.isSafeInteger(page) && page > 0);
  if (typeof index === 'number') assert(Number.isSafeInteger(index) && index >= 0);
  else assert.match(index, /^[A-Z]{1,3}[1-9]\d{0,6}$/);
  assert(raw.trim());
  return raw;
}

function checkReport(report: Report, at: string) {
  assert.match(report.sha256, /^[a-f0-9]{64}$/);
  assert(report.bytes > 0 && report.title.trim());
  assert(Date.parse(report.fetchedAt) <= Date.parse(at));
  const page = new URL(report.sourcePageUrl);
  assert.equal(page.protocol, 'https:');
  assert.equal(new URL(report.sourceUrl).origin, page.origin);
  if (report.reportYear === undefined) return;
  assert([2024, 2025].includes(report.reportYear) && report.yearEvidence);
  const [atPage, excerpt] = report.yearEvidence;
  if (atPage === 'title' || atPage === 'heading') assert(normalize(report[atPage] ?? '').includes(excerpt));
  else assert(Number.isSafeInteger(atPage) && atPage > 0);
  const reiwa = String(report.reportYear - 2018);
  assert(new RegExp('(?:令和|[Rr])0?' + reiwa + '(?![0-9])|' + report.reportYear + '年|(?<![0-9])' + reiwa + '年度').test(excerpt));
}

// Allow only whole-project costs from reviewed results columns. 採択額, 予算額 and 交付金充当額
// are ineligible even when their value happens to equal the reported expense.
function expenseHeading(heading: Cell) {
  const raw = text(heading);
  // 静岡市では罫線がなく、列見出しと最初の数値が同一セルになる。
  const lines = raw.split('\n');
  if (typeof heading[1] === 'number' && lines.length === 2 &&
      normalize(lines[0]) === '総事業費(円)' && /^\d{1,3}(?:,\d{3})+$/.test(lines[1])) return lines[0];
  return raw;
}

// Keep table-specific wording intact. Strip only the printed unit for this comparison,
// then check its value separately against both the amount and the reviewed unit.
const expenseColumns = new Set([
  '決算額', '決算額合計', '歳出決算額', '最終執行額', '支出額', '支出済額', '実績額', '事業実績額',
  '事業費', '事業費決算額', '事業費総額', '事業費合計', '事業費実績', '実績事業費', '総事業額',
  '事業費(実績)', '事業費(実績額)', '事業費【実績額】', '事業費(決算額)', '事業費(A)', 'a事業費',
  '交付金事業に要した経費', '全体事業費', '全体事業費(決算)',
  '総事業費', '総事業費(決算)', '総事業費(決算額)', '総事業費(千円)(決算額)', '総事業費(実績)',
  '総事業費【実績】', '総事業費(実績額)', '総事業費(実績額:円)', '総事業費実績額', '総事業費(実績報告額)',
  '総事業費(事業実績額)', '総事業費(年度内遂行実績額)', '総事業費※年度内執行',
  'A総事業費', 'A総事業費(実績額)', '総事業費(A)', '総事業費(D)',
  'R6事業費', 'R7事業費', '事業費(R6決算)', '総事業費(R6決算額)',
  'R6年度総事業費', '令和6年度決算額', '令和6年度事業費(決算額)',
]);

export function reliefCostYen(cost: Cost, fiscalYear?: number): number {
  const label = normalize(expenseHeading(cost.heading));
  const value = normalize(text(cost.value));
  const column = label.replace(/(?:\((?:単位[:/])?千?円\)C?|\[(?:単位:)?千?円\]|【千?円】|(?:単位:)?千?円)$/, '');
  assert(expenseColumns.has(column), 'Unreviewed expense column ' + label);
  const year = label.match(/(?:R|令和)([67])/);
  if (year) assert.equal(fiscalYear, 2018 + Number(year[1]), 'Expense column year mismatch');
  assert(cost.heading[0] <= cost.value[0] && (cost.heading[0] !== cost.value[0] || cost.heading[1] !== cost.value[1]));
  if (cost.phase) {
    assert.equal(normalize(text(cost.phase)), '実績');
    assert.equal(cost.phase[0], cost.value[0]);
    assert(typeof cost.phase[1] === 'string' && typeof cost.value[1] === 'string');
    assert.notEqual(cost.phase[1], cost.value[1]);
    assert.equal(cost.phase[1].replace(/^\D+/, ''), cost.value[1].replace(/^\D+/, ''), 'Mismatched actual row');
  }
  if (typeof cost.value[1] === 'string') {
    assert(typeof cost.heading[1] === 'string' && cost.heading[0] === cost.value[0]);
    const [a, b] = [cost.heading[1], cost.value[1]].map(cell => cell.match(/^([A-Z]+)(\d+)$/)!);
    assert(a[1] === b[1] && Number(a[2]) < Number(b[2]), 'Expense is outside the reviewed column');
  }
  const match = value.match(/^¥?(\d{1,3}(?:,\d{3})+|\d+)(千円|円)?$/);
  assert(match && (cost.unit === '円' || cost.unit === '千円'), 'Invalid amount or unit');
  const printed = [...label.matchAll(/(?:百万円|万円|千円|円)/g)].map(m => m[0]);
  if (match[2]) printed.push(match[2]);
  if (value.startsWith('¥')) printed.push('円');
  if (printed.length) assert(printed.every(u => u === cost.unit), 'Conflicting units');
  else {
    assert(cost.unitEvidence, 'Missing printed unit');
    const [page, excerpt] = cost.unitEvidence;
    assert(page > 0 && page <= cost.value[0]);
    assert(cost.unit === '千円' ? /千円/.test(excerpt) : /(?<![千万億])円/.test(excerpt), 'Missing unit on source page');
  }
  const amount = Number(match[1].replace(/,/g, '')) * (cost.unit === '千円' ? 1000 : 1);
  assert(Number.isSafeInteger(amount) && amount > 0, 'Invalid amount in yen');
  return amount;
}

function omittedReason(key: string) {
  if (['unit', 'scale', 'grant-bigger'].includes(key)) return '金額の単位や桁、財源との整合を確認できないため、金額は集計対象外です。';
  if (['spanning', 'mixed', 'rollover', 'year', 'period'].includes(key)) return '実施期間や繰越分を含む支出の年度別内訳を確認できないため、金額は集計対象外です。';
  if (['shared', 'several'].includes(key)) return '他の計上分との重複を排除できないため、金額は集計対象外です。';
  return '対象事業全体の支出実績を特定できないため、金額は集計対象外です。';
}

function projectIdentity(row: Item) {
  let projectName = display(text(row.name));
  let department = row.department ? display(text(row.department)) : null;
  let activities = row.overview?.map(c => text(c)).join('\n') || null;
  if (row.departmentInName) {
    assert(!department && !row.overviewAfterLine);
    const suffix = projectName.match(/(?:【[^【】]*(?:課|センター|係[）)])】)+$|[（(][^()（）]+課[）)]$/)?.[0];
    assert(suffix);
    department = suffix.slice(1, -1).replace(/】【/g, '・');
    projectName = projectName.slice(0, -suffix.length);
  }
  if (row.overviewAfterLine !== undefined) {
    const lines = text(row.name).split('\n');
    const n = row.overviewAfterLine;
    assert(!activities && Number.isSafeInteger(n) && n > 0 && n < lines.length);
    projectName = display(lines.slice(0, n).join('\n'));
    activities = lines.slice(n).join('\n').trim();
  }
  assert(projectName);
  return { projectName, department, activities };
}

function asProject(city: Municipality, row: Item): ProjectEvaluation {
  const report = city.documents[row.source];
  assert([2024, 2025].includes(row.year));
  if (row.completed) assert(row.dates?.length && row.year !== report.reportYear);
  else assert.equal(row.year, report.reportYear);
  assert(row.results.length && Boolean(row.cost) !== Boolean(row.omitted));
  assert(!row.allocation || row.cost && row.cost.value[1] !== row.allocation[1]);
  function quote(cell: Cell, label: string, source = row.source): EvaluationEvidence {
    const { sourceUrl, sourcePageUrl, fetchedAt, sha256, sheets } = city.documents[source];
    const common = { sourceUrl, sourcePageUrl, fetchedAt, sha256, rawText: text(cell) };
    if (sheets) {
      const sheet = sheets[cell[0]];
      assert(sheet?.trim() && typeof cell[1] === 'string');
      return { ...common, format: 'xlsx', page: null, sheet, cell: cell[1] + '（' + label + '）' };
    }
    assert(typeof cell[1] === 'number');
    return { ...common, format: 'pdf', page: cell[0], sheet: null, cell: label };
  }
  const evidence = [quote(row.name, '事業名')];
  if (row.otherName) evidence.push(quote(row.otherName, '予算事業名'));
  if (row.number) evidence.push(quote(row.number, '資料内の事業番号'));
  if (row.department) evidence.push(quote(row.department, '担当部署'));
  for (const period of row.dates ?? []) evidence.push(quote(period, '実施期間'));
  for (const item of row.overview ?? []) evidence.push(quote(item, '事業概要'));
  for (const item of row.results) evidence.push(quote(item, '実施状況・成果・効果検証'));

  const amounts: EvaluationAmount[] = [];
  if (row.cost) {
    const { value, unit, heading } = row.cost;
    assert.equal(row.name[0], value[0]);
    const amountYen = reliefCostYen(row.cost, row.year);
    const caption = display(expenseHeading(heading));
    amounts.push({
      kind: 'actual', fiscalYear: row.year, amountYen, rawValue: text(value), rawUnit: unit,
      evidence: quote(value, caption.includes('円') ? caption : caption + '（' + unit + '）'),
    });
    evidence.push(quote(heading, '事業費の列見出し'));
    if (row.cost.phase) evidence.push(quote(row.cost.phase, '計画・実績の区分'));
    if (row.allocation) evidence.push(quote(row.allocation, 'うち交付金充当分（別途加算しません）'));
  }
  if (row.detail) {
    // The review proof binds this row to its printed number / name / expense, not just a common project title.
    const parts = [row.number, row.name, row.cost?.value].filter((c): c is Cell => !!c);
    assert(parts.every(cell => cell[0] === row.name[0]));
    evidence.push({ ...quote(row.name, '同名事業の照合用（番号・事業名・事業費の記載分）'), rawText: parts.map(text).join('\n') });
  }
  for (const other of row.related ?? []) {
    evidence.push(quote(other.name, '同一年度の関連記載', other.source));
    for (const item of other.results) evidence.push(quote(item, '関連記載の実績・効果', other.source));
    if (other.repeatedAmount) {
      assert(row.cost && normalize(text(row.cost.value)) === normalize(text(other.repeatedAmount)));
      evidence.push(quote(other.repeatedAmount, '重複計上を除いた金額の別掲箇所', other.source));
    }
  }
  const warnings: string[] = [];
  if (row.completed) warnings.push('対象年度は資料に記載された事業終期の所属年度です。');
  if (row.omitted) warnings.push(omittedReason(row.omitted));
  if (row.shared) warnings.push('財源別の再掲や対象期間の重なる記載をまとめて表示しています。');
  else if (row.related?.length) warnings.push('同一年度・同一名称の関連記載をまとめて表示しています。金額と実績は代表行の記載分です。');
  const { projectName, department, activities } = projectIdentity(row);
  return {
    id: ['relief', city.code, report.sha256.slice(0, 12), row.name[0], row.name[1]].join('-'),
    sourceScope: 'price-relief', municipalityCode: city.code, municipalityName: city.name,
    projectCode: null, projectName, ...(row.detail && { amountDetail: row.detail }),
    department, evaluationYear: null, evaluatedFiscalYear: row.year,
    purpose: null, activities,
    outcomes: row.results.map(c => text(c)).join('\n'),
    amounts, indicators: [], ratings: [], evidence, extractionStatus: 'partial', warnings,
  };
}

export function extractRelief(root: string, plan: ReliefPlan, code: string): EvaluationDataset {
  assert.match(code, /^\d{5}$/);
  const expected = plan.municipalities.find(m => m.code === code);
  assert(expected, 'Missing relief municipality ' + code);
  const bytes = readFileSync(join(root, 'data/evaluations/price-relief', code + '.json'));
  assert.equal(sha256(bytes), expected.rowsSha256, 'Source cells changed for ' + code);
  const city: Municipality = JSON.parse(bytes.toString('utf8'));
  assert.equal(city.code, code);
  assert.equal(city.projects.length, expected.records);
  for (const report of city.documents) checkReport(report, plan.generatedAt);
  const projects = city.projects.map(row => asProject(city, row));
  const amounts = projects.flatMap(p => p.amounts);
  assert.equal(amounts.length, expected.actual);
  assert.equal(amounts.reduce((n, a) => n + a.amountYen!, 0), expected.yen);
  const sources = city.documents.map((doc, i) => {
    const count = city.projects.filter(p => p.source === i).length;
    return {
      id: 'relief-' + code + '-' + doc.sha256.slice(0, 12), municipalityCode: code, municipalityName: city.name,
      sourcePageUrl: doc.sourcePageUrl, evaluationYear: null, status: 'partial' as const,
      discoveredDocuments: 1, fetchedDocuments: 1, extractedProjects: count, scope, message: method,
      lastAttemptAt: doc.fetchedAt, lastSuccessAt: doc.fetchedAt,
      documents: [{ url: doc.sourceUrl, format: doc.sheets ? 'xlsx' as const : 'pdf' as const, status: 'partial' as const,
        sha256: doc.sha256, fetchedAt: doc.fetchedAt, projectCount: count, message: doc.title }],
    };
  });
  const result: EvaluationDataset = { schemaVersion: 1, generatedAt: plan.generatedAt, projects, sources };
  assert.equal(sha256(Buffer.from(JSON.stringify(result) + '\n')), expected.datasetSha256, 'Relief dataset changed for ' + code);
  return result;
}
