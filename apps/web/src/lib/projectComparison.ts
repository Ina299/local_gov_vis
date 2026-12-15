import type { ProjectEvaluation } from '@/types/evaluation';
import { EMPTY_EVALUATION_FILTERS, filterEvaluations } from './evaluations';
import { includesTerms, normalizeSearch, searchTerms } from './projectNameSearch';

const topics = ['空き家', '学校給食', '子育て', '移住', '防災', '子ども', '障害', '高齢者', 'ごみ', '観光', '保育', '図書館', '公園', '道路', '健診', '交通', '教育', '農業', '福祉'];

/** 候補は実際に複数の自治体で読めるテーマだけ。全団体にあるものを優先する。 */
export function sharedTopics(groups: ProjectEvaluation[][]) {
  const names = groups.map((group) => group.map((p) => normalizeSearch(p.projectName)));
  return topics.map((topic) => {
    const terms = searchTerms(topic);
    const counts = names.map((titles) => titles.reduce((n, title) => includesTerms(title, terms) ? n + 1 : n, 0));
    return { topic, counts, count: counts.filter(Boolean).length };
  }).filter(({ count }) => count >= 2).sort((a, b) => b.count - a.count).slice(0, 6);
}

function latestYear(project: ProjectEvaluation) {
  return project.evaluationYear ?? project.initialBudget?.fiscalYear ?? project.evaluatedFiscalYear
    ?? Math.max(0, ...project.amounts.map((a) => a.fiscalYear ?? 0));
}

/** 同名の別年度や再掲をまとめず、自治体ごとに読む事業票を1件選ぶ。 */
export function comparisonProjects(projects: ProjectEvaluation[], query: string) {
  if (!query.trim()) return [];
  return filterEvaluations(projects, { ...EMPTY_EVALUATION_FILTERS, query, nameOnly: true })
    .sort((a, b) => latestYear(b) - latestYear(a));
}

type AmountKind = 'actual' | 'budget';

export function comparisonAmounts(project: ProjectEvaluation, kind: AmountKind, year: number | null) {
  return project.amounts.filter((a) => a.kind === kind && a.fiscalYear === year && a.amountYen !== null);
}

/** 各票で決算額を確認できる年度の重なりを優先し、同数なら新しいほうを選ぶ。 */
export function comparisonYears(selected: (ProjectEvaluation | undefined)[]) {
  const years = new Set<number>();
  for (const project of selected) {
    for (const a of project?.amounts ?? []) {
      if ((a.kind === 'actual' || a.kind === 'budget') && a.amountYen !== null && a.fiscalYear !== null) years.add(a.fiscalYear);
    }
  }
  const options = Array.from(years).sort((a, b) => b - a);
  let preferred: number | 'all' = 'all';
  let overlap = 1;
  for (const kind of ['actual', 'budget'] as const) {
    for (const year of options) {
      const count = selected.filter((p) => p && comparisonAmounts(p, kind, year).length > 0).length;
      if (count > overlap) {
        preferred = year;
        overlap = count;
      }
    }
    if (preferred !== 'all') break;
  }
  return { options, preferred };
}
