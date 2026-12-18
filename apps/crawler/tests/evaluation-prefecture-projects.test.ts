import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { MunicipalityEvidence } from '../../web/src/types/evaluationEvidence';
import type { CachedInput } from '../src/evaluations/expansion/shared';
import { entries as aichi } from '../src/prefectures/extractors/p-aichi';
import { entries as miyagi } from '../src/prefectures/extractors/p-miyagi';

const root = new URL('../../web/public/evaluation-evidence-prefectures/', import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));

/** Published, hash-checked evidence. Use the same order of continuation pages as the offline build. */
function pdfs(code: string): CachedInput[] {
  const file: MunicipalityEvidence = read('prefectures/' + code + '.json');
  return file.sources.filter(s => s.text.status === 'available' && s.format === 'pdf').map(s => ({
    municipalityCode: code, municipalityName: file.municipality.municipalityName, sourceId: s.id,
    sourceUrl: s.url, sourcePageUrl: s.navigationReview?.evidenceUrl ?? s.url,
    sourceSha256: s.acquisition.sourceSha256!, fetchedAt: s.acquisition.fetchedAt!, format: 'pdf', truncated: false,
    text: [s.text, ...(s.text.continuations ?? [])].map(t => read(t.assetPath!).text).join(''),
  }));
}

test('愛知県の調書は事業費(b)を列の年度ごとに1回だけ集計し、明記された0円とページを保持する', () => {
  const inputs = pdfs('23000');
  const rows = inputs.flatMap(input => aichi['23000'].extract(input, inputs));
  assert.deepEqual([2024, 2025, 2026].map(y => rows.filter(p => p.evaluationYear === y).length), [298, 296, 298]);
  assert.ok(rows.every(p => p.department && p.purpose && p.activities && p.amounts.every(a => a.evidence.page === p.evidence[0].page)));
  const amounts = rows.flatMap(p => p.amounts.filter(a => a.kind === 'actual' && a.fiscalYear === 2025));
  assert.equal(amounts.length, 298);
  assert.equal(amounts.filter(a => a.amountYen === 0).length, 7);
  assert.equal(amounts.reduce((sum, a) => sum + a.amountYen!, 0), 2_637_813_153_000);
  const sameName = rows.filter(p => p.evaluationYear === 2026 && p.projectName === '国民健康保険事業');
  assert.deepEqual(sameName.map(p => p.projectCode).sort(), ['3040', '9027']);
  assert.equal(sameName.find(p => p.projectCode === '9027')?.evidence[0].page, 25);
  assert.equal(rows.find(p => p.evaluationYear === 2025 && p.projectCode === '4570')?.department,
    '都市・交通局都市基盤部都市整備課、建設局道路維持課、建設局道路建設課');
  const badColumn = rows.find(p => p.evaluationYear === 2025 && p.projectCode === '1150')!;
  assert.deepEqual(badColumn.amounts.map(a => a.kind), ['budget']);
  assert.match(badColumn.warnings.join(''), /2024年度決算.*一致しない/);
  const revised = rows.filter(p => p.projectCode === '3220');
  const actual = revised.flatMap(p => p.amounts.filter(a => a.kind === 'actual' && a.fiscalYear === 2024));
  assert.deepEqual(actual.map(a => a.amountYen), [17_252_175_000]);
  assert.ok(revised.some(p => p.warnings.some(w => w.includes('再掲額'))));
});

test('宮城県の担当課室を実施計画から補い、決算の出典・合計・件数を変えない', () => {
  const inputs = pdfs('04000');
  const extract = (docs: CachedInput[]) => docs.flatMap(i => miyagi['04000'].extract(i, docs));
  const rows = extract(inputs);
  const base = extract(inputs.filter(i => !i.sourceUrl.endsWith('/jisshikeikaku2r7.pdf')));
  assert.equal(rows.length, 162);
  assert.ok(rows.every(p => p.department));
  assert.deepEqual(rows.map(p => [p.id, p.amounts]), base.map(p => [p.id, p.amounts]));
  assert.equal(rows.reduce((s, p) => s + p.amounts[0].amountYen!, 0), 182_706_535_000);
  const loan = rows.find(p => p.projectName === '中小企業経営安定資金等貸付金')!;
  assert.equal(loan.department, '商工金融課');
  assert.equal(loan.evidence.find(e => e.sourceUrl.endsWith('/jisshikeikaku2r7.pdf'))?.page, 33);
  assert.equal(rows.find(p => p.projectName === '特殊詐欺対策事業')?.department, '生活安全企画課、組織犯罪対策第一課');
  assert.equal(rows.find(p => p.projectName === '入学者選抜出願システム構築事業')?.department, '高校教育課');
});
