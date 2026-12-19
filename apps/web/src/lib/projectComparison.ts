import type { EvaluationRating, ProjectEvaluation } from '@/types/evaluation';
import { EMPTY_EVALUATION_FILTERS, filterEvaluations } from './evaluations';
import { amountOptions, prepareProjectAmounts, totalFor, type ProjectAmountItem, type ProjectTotal } from './projectAmounts';
import type { FlowKind } from './projectCostFlow';
import { includesTerms, normalizeSearch, searchTerms } from './projectNameSearch';

const topics = ['空き家', '学校給食', '子育て', '移住', '防災', '子ども', '障害', '高齢者', 'ごみ', '観光', '保育', '図書館', '公園', '道路', '健診', '交通', '教育', '農業', '福祉'];

/** 同じ年度・区分の金額を比較できる自治体が多いテーマを優先する。 */
export function sharedTopics(groups: ProjectEvaluation[][], measure = groups.map(ps => prepareProjectAmounts(ps))) {
  const names = groups.map((group) => group.map((p) => normalizeSearch(p.projectName)));
  return topics.flatMap((topic) => {
    const terms = searchTerms(topic);
    const matches = groups.map((ps, i) => ps.filter((_, j) => includesTerms(names[i][j], terms)));
    const count = matches.filter((ps) => ps.length).length;
    if (count < 2) return [];
    const totals = matches.map((ps, i) => measure[i](ps).totals);
    const { kind, year } = amountOptions(totals);
    const amounts = totals.map((ts, i) => ({
      matched: matches[i].length > 0, total: totalFor(ts, { year, kind }),
    }));
    const comparable = amounts.filter((a) => a.total?.yen != null).length;
    return [{ topic, amounts, kind, year, comparable, count }];
  }).sort((a, b) => b.comparable - a.comparable || b.count - a.count).slice(0, 6);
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

export function comparisonAmounts(project: ProjectEvaluation, kind: FlowKind, year: number | null) {
  return project.amounts.filter((a) => a.kind === kind && a.fiscalYear === year && a.amountYen !== null);
}

/** 原文の見出しで配置だけを決める。評価値から達成度や今後の判断を推定しない。 */
export function ratingSection(rating: EvaluationRating) {
  const label = rating.label.normalize('NFKC').replace(/\s/g, '');
  if (/方向性|改善方向|事業の方向|方針|今後の進め方|次年度の見通し|今後の取組|継続の可否/.test(label)) return 'direction';
  if (/達成|進捗状況|進捗度/.test(label)) return 'achievement';
  return 'other';
}

export interface CostSegment {
  label: string;
  yen: number;
  share: number;
  project?: ProjectEvaluation;
}

/** 内訳と同じ金額順。表示単位で丸めた値から構成比を逆算しない。 */
export function costSegments(items: ProjectAmountItem[], total: number): CostSegment[] {
  if (total <= 0) return [];
  const major = items.slice(0, 3).filter(item => item.yen > 0);
  const parts: CostSegment[] = major.map(({ project, yen, label }) =>
    ({ project, label: label ?? project.projectName, yen, share: yen / total }));
  const rest = total - parts.reduce((sum, part) => sum + part.yen, 0);
  if (rest > 0) parts.push({ label: `その他 ${items.length - major.length}事業`, yen: rest, share: rest / total });
  return parts;
}

/** 明示された金額年度は金額が未確認でも保つ。共通年度がなければ年度ごとに分けて表示する。 */
export function comparisonYears(groups: ProjectTotal[][], selected?: number | 'all', kind?: FlowKind,
  comparable?: (total: ProjectTotal, index: number) => boolean) {
  const years = new Set(groups.flatMap((totals) => totals.map((t) => t.year)));
  if (typeof selected === 'number') years.add(selected);
  const options = Array.from(years).sort((a, b) => b - a);
  const period = amountOptions(groups, { kind }, comparable);
  const overlap = period.year && period.byKind[period.kind].get(period.year);
  const year = selected ?? (overlap && overlap > 1 ? period.year : 'all');
  return { options, year, kind: period.kind };
}
