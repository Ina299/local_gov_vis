import { strict as assert } from 'node:assert';
import type { EvaluationDataset, EvaluationEvidence, ProjectEvaluation } from '../../../web/src/types/evaluation';

interface Sheet {
  page: number;
  code: string;
  name: string;
  department: string;
  account: string;
  purpose: string;
  activities: string;
  results: string;
  indicator: string;
  unit: string;
  actual: string;
  target: string;
  targetYear: string;
  rate: string;
  status: string;
  policy: string;
  actualCosts: string[];
  budgetCosts: string[];
}
export interface NishinomiyaSnapshot {
  sourcePageUrl: string;
  documents: { sourceUrl: string; sha256: string; fetchedAt: string; sheets: Sheet[] }[];
}

const base = 'https://www.nishi.or.jp/shisei/gyoseikeiei/gyoseihyoka/hyokakekka';
const municipality = { municipalityCode: '28204', municipalityName: '西宮市' };
const sources = [
  ['d5e2be3c451320a7006b13fb242ef103d3a8ee071a6e0aae83e13c25bc1b5665', 116],
  ['e0668070a9ef3d5a6f0c41994a94c48e351fec27669effe432e97510f007f35c', 157],
  ['06534e6cebecf374f4abae48252d07cdc2fda0237d33cbda77fe8d11b8d0f320', 182],
] as const;
const accounts: Record<string, string> = {
  '01': '一般会計', '02': '国民健康保険', '03': '食肉センター',
  '16': '介護保険', '18': '後期高齢者医療', '19': '母子父子寡婦福祉資金貸付',
};

function businessCost(column: string[]) {
  assert.equal(column.length, 10);
  if (column.every(x => x === '－')) return null;
  const [a, temporary, other, staff, , total, grants, bonds, income, general] = column.map((s, index) => {
    if (index === 4) return null; // 正規職員従事者数（人）
    assert.match(s, /^\d{1,3}(?:,\d{3})*$/);
    const value = Number(s.replaceAll(',', ''));
    assert(Number.isSafeInteger(value * 1000));
    return value;
  });
  assert.equal(a, temporary! + other!, '事業費Aの内訳不一致');
  assert.equal(total, a! + staff!, '合計CとA＋Bの不一致');
  assert.equal(total, grants! + bonds! + income! + general!, '合計Cと財源内訳の不一致');
  return a! * 1000;
}

/** 令和8年度の新様式。取組内容別総括と過年度の再掲列は取り込まない。 */
export function extractNishinomiya(snapshot: NishinomiyaSnapshot): EvaluationDataset {
  const { sourcePageUrl, documents } = snapshot;
  assert.equal(sourcePageUrl, base + '.html');
  assert.equal(documents.length, 3);
  const codes = new Set<string>();
  const projects = documents.flatMap(({ sourceUrl, sha256, fetchedAt, sheets }, i) => {
    assert.equal(sourceUrl, base + '.files/R8jimujigyou' + (i + 2) + '.pdf');
    assert.equal(sha256, sources[i][0]);
    assert.equal(sheets.length, sources[i][1]);
    assert(Number.isFinite(Date.parse(fetchedAt)));
    const pages = new Set<number>();
    return sheets.map((s): ProjectEvaluation => {
      assert.match(s.code, /^\d{6}$/);
      assert(!codes.has(s.code) && Number.isInteger(s.page) && s.page > 0 && !pages.has(s.page), '事業番号・ページ重複');
      codes.add(s.code);
      pages.add(s.page);
      assert(s.name && s.department && s.purpose && s.activities && s.results && s.status && s.policy && s.indicator);
      const evidence = (rawText: string, cell: string): EvaluationEvidence => ({
        sourceUrl, sourcePageUrl, format: 'pdf', fetchedAt, sha256, rawText, page: s.page, sheet: null, cell,
      });
      assert(!s.account || Object.hasOwn(accounts, s.account));
      const account = s.account && {
        kind: s.account === '01' ? 'general' as const : 'special' as const,
        label: (s.account === '01' ? accounts[s.account] : accounts[s.account] + '特別会計') + '（' + s.account + '）',
        sourceUrl, page: s.page,
      };
      const amounts: ProjectEvaluation['amounts'] = [];
      for (const [kind, fiscalYear, heading, column] of [
        ['actual', 2025, '令和７年度決算', s.actualCosts], ['budget', 2026, '令和８年度予算', s.budgetCosts],
      ] as const) {
        const amountYen = businessCost(column);
        if (amountYen !== null) amounts.push({ kind, fiscalYear, amountYen, rawValue: column[0], rawUnit: '千円',
          evidence: evidence(column[0], 'Ⅲ. 事業費の推移 ／ ' + heading + ' ／ 事業費Ａ（千円）') });
      }
      const ratings: ProjectEvaluation['ratings'] = [];
      for (const [label, value] of [['達成率', s.rate], ['指標の達成状況', s.status], ['今後の方針', s.policy]]) {
        if (value !== '－') ratings.push({ kind: 'self', label, value, scale: null, evidence: evidence(value, label) });
      }
      return {
        id: 'nishinomiya-2026-' + s.code, ...municipality, projectName: s.name, projectCode: s.code,
        // 集計用の局名と、課名まで含む担当部署の表示・照合用の原文を残す。
        department: s.department.split('　')[0], ...(account ? { account } : {}),
        evaluationYear: 2026, evaluatedFiscalYear: 2025, purpose: s.purpose, activities: s.activities, outcomes: s.results,
        amounts, indicators: [{
          name: s.indicator, fiscalYear: 2025, unit: s.unit === '－' ? null : s.unit,
          target: s.target === '－' ? null : s.target, actual: s.actual === '－' ? null : s.actual,
          ...(s.targetYear !== '－' ? { targetYear: s.targetYear } : {}),
          evidence: evidence([s.indicator, s.unit, s.target, s.actual, s.targetYear, s.rate].join('\n'),
            'Ⅳ. 活動実績を示す指標 ／ 単位 ／ 最終目標値 ／ 令和７年度実績 ／ 達成目標年度 ／ 達成率'),
        }], ratings, evidence: [
          evidence(s.name, '事務事業名'), evidence(s.department, '担当部署'),
          evidence(s.purpose, '目的・成果'), evidence(s.activities, '令和７年度実施事業'),
          evidence(s.results, '目標の達成状況及び明らかになった課題事項など'),
        ], extractionStatus: 'partial', warnings: [
          '西宮市の令和8年度事務事業シート。事業費Ａには会計年度任用職員の人件費を含み、正規職員人件費Ｂを含みません。金額は2025年度決算と2026年度予算の記載分です。',
          '指標は活動実績を示す指標です。目標値は原表の最終目標値で、達成率・達成状況は市の記載どおりです。',
        ],
      };
    });
  });
  const generatedAt = documents.map(d => d.fetchedAt).sort().at(-1)!;
  for (const [kind, count, total] of [['actual', 455, 211094126000], ['budget', 437, 226660789000]] as const) {
    const amounts = projects.flatMap(p => p.amounts.filter(a => a.kind === kind));
    assert.equal(amounts.length, count);
    assert.equal(amounts.reduce((sum, a) => sum + a.amountYen!, 0), total);
  }
  return { schemaVersion: 1, generatedAt, projects, sources: [{
    id: 'nishinomiya-evaluation-2026', ...municipality, sourcePageUrl, evaluationYear: 2026, status: 'partial',
    discoveredDocuments: 3, fetchedDocuments: 3, extractedProjects: projects.length,
    scope: '西宮市の令和8年度事務事業評価結果報告書のうち、事務事業シート（令和7年度実施事業）455件。取組内容別の総括は集計対象外。',
    message: '事業費Ａを内訳、人件費込みの合計、財源内訳と照合。所管は局等の単位で表示。',
    lastAttemptAt: generatedAt, lastSuccessAt: generatedAt,
    documents: documents.map(d => ({ url: d.sourceUrl, format: 'pdf', status: 'partial', sha256: d.sha256,
      fetchedAt: d.fetchedAt, projectCount: d.sheets.length, message: '個票の事業番号とPDF内のページで照合。' })),
  }] };
}
