/**
 * 事業コストの流れ（収録できた事業の決算額または予算額 → 部局 → 事業）の集計とレイアウト。
 * 評価の事業別金額は決算書の款・項・目と結びつかないため、収支図とは独立した図にする。
 * 合計は「収録できた事業の決算額（予算額）」であり、歳出総額ではない。決算額と予算額は別の図として切り替える（混ぜない）。
 */
import type { AccountScope } from './projectAccounts';
import { historyKey } from './projectHistory';
import { needsAmountReview, type ExpenditureLimits } from './projectReview';
import type { ProjectEvaluation } from '@/types/evaluation';
import { indexedProjectName, projectAmountIndex, projectKeys, recordOrder, type FlowKind } from './projectAmountIndex';

export type { FlowKind } from './projectAmountIndex';
export const FLOW_KIND_LABEL: Record<FlowKind, string> = { actual: '決算額', budget: '予算額' };

export interface FlowProject {
  account?: AccountScope;
  key: string;
  name: string;
  department: string;
  group: string;
  amount: number;
  records: number;
  /** 集計で実際に使った事業票（同額の再掲を含む）。事業名の部分一致で開かない。 */
  recordIds: string[];
}
export interface CostFlowYear {
  kind: FlowKind;
  fiscalYear: number;
  projects: FlowProject[];
  total: number;
  /** 同じ事業の再掲で金額が食い違い、集計から外した事業数 */
  conflicting: number;
  summaries?: number;
  /** 同年度の歳出総額を単独で上回り、確認まで合計に含めない事業。 */
  review?: FlowProject[];
  /** 1 つの記録に同じ年度・同じ区分の金額が複数あり、どれか決められず外した記録数 */
  ambiguous: number;
}

/** 表示した金額の原票と、同一事業の別の票を区別する。 */
export function flowRecords(projects: ProjectEvaluation[], project: FlowProject, fiscalYear: number, keys = projectKeys(projects)) {
  const ids = new Set(project.recordIds);
  const records = projects.filter(p => ids.has(p.id)).sort(recordOrder(fiscalYear));
  const selected = records[0] && historyKey(records[0], project.key);
  const related = projects.filter((p, i) => !ids.has(p.id) && historyKey(p, keys[i]) === selected)
    .sort((a, b) => (b.evaluatedFiscalYear ?? b.evaluationYear ?? 0) - (a.evaluatedFiscalYear ?? a.evaluationYear ?? 0));
  return { records, related };
}

/** 所管名の最上位の単位（局・部・委員会など）。区切りのない名称はそのまま、所管なしは「所管不明」 */
export function departmentGroup(department: string | null): string {
  const d = department?.normalize('NFKC').trim();
  if (!d) return '所管不明';
  // 「・」は局名の一部（例: 脱炭素・GREEN×EXPO推進局）なので区切りにしない
  const first = d.split(/[\s　/／]+/).filter(Boolean)[0] ?? d;
  const m = first.match(/^(.+?(?:局|部|委員会))(?=.)/);
  return m ? m[1] : first;
}

/** 検索と同じ金額索引から、図に幅を持てる正の金額だけを取り出す。 */
export function costFlowYears(projects: ProjectEvaluation[], minimumProjects = 5, kind: FlowKind = 'actual',
  limits?: ExpenditureLimits, index = projectAmountIndex(projects)): CostFlowYear[] {
  const byYear = new Map<number, CostFlowYear>();
  const { rows, keys } = index;
  for (const [fiscalYear, type, amount, copies, scope, includedIn] of rows) {
    if (type !== kind || amount === 0 || includedIn) continue;
    let year = byYear.get(fiscalYear);
    if (!year) {
      year = { fiscalYear, kind, total: 0, projects: [], conflicting: 0, ambiguous: 0, review: [] };
      byYear.set(fiscalYear, year);
    }
    if (scope === 'summary') {
      year.summaries = (year.summaries ?? 0) + 1;
      continue;
    }
    if (amount === null) {
      if (copies.length === 1) year.ambiguous++;
      else year.conflicting++;
      continue;
    }
    const records = copies.map(i => projects[i]);
    const order = recordOrder(fiscalYear);
    const source = copies.reduce((best, i) => order(projects[i], projects[best]) < 0 ? i : best);
    const p = projects[source];
    const department = p.department?.trim() || '所管不明';
    const item: FlowProject = {
      key: keys[source], name: indexedProjectName(p, keys[source]), department,
      group: p.initialBudget ? `${p.initialBudget.category}（款）` : departmentGroup(department),
      ...(scope && { account: scope }), amount, records: records.length, recordIds: records.map(r => r.id),
    };
    if (needsAmountReview(p.municipalityCode, kind, fiscalYear, amount, limits)) {
      year.review!.push(item);
    } else {
      year.projects.push(item);
      year.total += amount;
    }
  }
  const years = Array.from(byYear.values()).filter(y => y.projects.length >= minimumProjects && y.total > 0);
  for (const year of years) year.projects.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ja'));
  return years.sort((a, b) => b.fiscalYear - a.fiscalYear);
}

export type FlowScope = AccountScope | 'all';

export function costScopes(year: CostFlowYear) {
  const scopes = new Set(year.projects.map(p => p.account ?? 'unknown'));
  return (['ordinary', 'general', 'special', 'enterprise', 'unknown'] as const).filter(key => scopes.has(key));
}

export function scopeOf(year: CostFlowYear): FlowScope {
  const keys = costScopes(year);
  return keys.length === 1 ? keys[0] : 'all';
}

/** 普通会計決算との参考比較には一般会計の個票を優先し、他の会計や未確認分を足さない。 */
export function scopedFlow(year: CostFlowYear, selected?: FlowScope): CostFlowYear {
  const allowed = costScopes(year);
  if (allowed.length < 2 || selected === 'all') return year;
  const scope = selected && allowed.includes(selected) ? selected : allowed.find(k => k === 'ordinary' || k === 'general');
  if (!scope) return year;
  const projects = year.projects.filter(p => (p.account ?? 'unknown') === scope);
  return { ...year, projects, total: projects.reduce((sum, p) => sum + p.amount, 0) };
}

/** 会計欄を抽出できていない資料は「会計未確認」の参考比率とする。 */
export function canCompareExpenditure(year: CostFlowYear) {
  const scope = scopeOf(year);
  return scope === 'ordinary' || scope === 'general' || scope === 'unknown';
}

/** 地図のプレビューと開いた直後の図で、会計・区分・年度を一致させる。 */
export function preferredFlow(actual: CostFlowYear[], budget: CostFlowYear[]) {
  // 5件以上ある年度・区分を優先。少数の事業だけを公表した団体も内訳を開けるようにする。
  const settled = actual.map(y => scopedFlow(y));
  const planned = budget.map(y => scopedFlow(y));
  const minimum = [...settled, ...planned].some(y => y.projects.length >= 5) ? 5 : 1;
  const results = settled.filter(y => y.projects.length >= minimum);
  // 決算は会計を確認できた最新年度から。会計未確認の資料では従来どおり予算を優先する。
  const verified = results.find(y => scopeOf(y) === 'ordinary' || scopeOf(y) === 'general');
  if (verified) return verified;
  const plans = planned.filter(y => y.projects.length >= minimum);
  const years = plans.length ? plans : results;
  const year = defaultFlowYear(years);
  return years.find(y => y.fiscalYear === year);
}

export function defaultFlowKind(projects: ProjectEvaluation[]): FlowKind | null {
  const index = projectAmountIndex(projects);
  return preferredFlow(costFlowYears(projects, 1, 'actual', undefined, index),
    costFlowYears(projects, 1, 'budget', undefined, index))?.kind ?? null;
}

/** 区分をまたいで同じ年度が選べれば維持する。なければ事業数が最多の年度（同数なら新しい年度）。 */
export function defaultFlowYear(years: CostFlowYear[], preferred?: number): number | null {
  if (!years.length) return null;
  if (preferred !== undefined && years.some((y) => y.fiscalYear === preferred)) return preferred;
  return [...years].sort((a, b) => b.projects.length - a.projects.length || b.fiscalYear - a.fiscalYear)[0].fiscalYear;
}

export interface FlowNode {
  key: string;
  label: string;
  amount: number;
  count: number;
  column: 0 | 1 | 2;
  y: number;
  h: number;
  group?: string;
  members?: FlowProject[];
  project?: FlowProject;
  projectName?: string;
}
export interface FlowRibbon { key: string; from: string; to: string; amount: number; y0: number; y1: number; h: number }
export type FlowFilter = Pick<FlowNode, 'key' | 'label' | 'members' | 'amount' | 'count'>;
export interface FlowLayout { filters: FlowFilter[]; nodes: FlowNode[]; ribbons: FlowRibbon[]; height: number; direct: boolean; row: number }

/** 横方向は viewBox の比率、縦方向は CSS px。最小行高は棒・ラベル・操作領域で共通。 */
export const FLOW = { width: 1000, top: 4, row: 24, gap: 4, nodeW: 12, x: [12, 245, 586] as const };

export interface ExpenditureShare { total: number; ratio: number; approximate?: boolean }

/** 歳出総額のうち収録できた事業の割合。比べられない（未収録・収録額が上回る）ときは null */
export function budgetContext(recordedTotal: number, totalExpenditure: number | undefined): ExpenditureShare | null {
  if (!totalExpenditure || totalExpenditure <= 0 || recordedTotal > totalExpenditure) return null;
  return { total: totalExpenditure, ratio: recordedTotal / totalExpenditure };
}

/** 所管不明が金額の半分以上なら、収録合計から事業へ直接つなぐ。款別の当初予算は独立。 */
export function costFlowLayout(year: CostFlowYear, maxGroups = 10, maxProjects = 15, groupLabel = '部局', compact = false): FlowLayout {
  const groupTotals = new Map<string, FlowFilter>();
  for (const p of year.projects) {
    const g = groupTotals.get(p.group) ?? { key: `g:${p.group}`, label: p.group, amount: 0, count: 0, members: [] };
    g.members!.push(p);
    g.amount += p.amount;
    g.count++;
    groupTotals.set(p.group, g);
  }
  const direct = groupLabel === '部局' && (groupTotals.get('所管不明')?.amount ?? 0) * 2 >= year.total;
  const rankedGroups = Array.from(groupTotals.values()).sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label, 'ja'));
  // 図でまとめた小さな部局も、一覧からは個別に絞り込める。
  const filters = direct && rankedGroups.length === 1 ? [] : rankedGroups;
  const shownGroups = new Set(rankedGroups.slice(0, maxGroups).map(g => g.label));
  const other = `その他の${groupLabel}`;
  const shownProjects = new Set(year.projects.slice(0, maxProjects));
  const groups = new Map<string, { mid: FlowNode; children: FlowNode[]; rest?: FlowNode }>();
  for (const p of year.projects) {
    const group = direct ? '全事業' : shownGroups.has(p.group) ? p.group : other;
    let row = groups.get(group);
    if (!row) {
      const mid: FlowNode = { key: `g:${group}`, label: group, group, members: [], amount: 0, count: 0, column: 1, y: 0, h: 0 };
      row = { mid, children: [] };
      groups.set(group, row);
    }
    row.mid.amount += p.amount;
    row.mid.count++;
    row.mid.members!.push(p);
    if (shownProjects.has(p)) {
      row.children.push({ key: `p:${p.key}`, label: p.name, group, amount: p.amount, count: 1,
        column: 2, y: 0, h: 0, project: p, projectName: p.name });
    } else {
      if (!row.rest) {
        row.rest = { key: `rest:${group}`, label: direct ? 'その他の事業' : `${group}のその他の事業`, group, members: [], amount: 0, count: 0, column: 2, y: 0, h: 0 };
        row.children.push(row.rest);
      }
      row.rest.amount += p.amount;
      row.rest.count++;
      row.rest.members!.push(p);
    }
  }

  const ordered = Array.from(groups.values()).sort((a, b) =>
    Number(a.mid.label === other) - Number(b.mid.label === other) || b.mid.amount - a.mid.amount);
  const mids = ordered.map(({ mid }) => mid);
  const rights = ordered.flatMap(({ children }) => children);
  // 金額の縮尺は全列で同じ。右列で必要な余白を先に確保し、部局はその子の範囲の中央に置く。
  const row = compact ? 54 : FLOW.row;
  const unit = Math.max(168, Math.min(390, 650 - (rights.length - 1) * row)) / year.total;
  let y = FLOW.top;
  for (const { mid, children } of ordered) {
    const start = y;
    for (const node of children) {
      node.h = node.amount * unit;
      const rowHeight = Math.max(row, node.h + FLOW.gap);
      node.y = y + (rowHeight - node.h) / 2;
      y += rowHeight;
    }
    mid.h = mid.amount * unit;
    mid.y = (start + y - mid.h) / 2;
  }
  const height = Math.ceil(y + FLOW.top);
  const root: FlowNode = { key: 'root', label: `収録できた事業の${FLOW_KIND_LABEL[year.kind]}`,
    amount: year.total, count: year.projects.length, column: 0,
    y: (height - year.total * unit) / 2, h: year.total * unit };
  const ribbons: FlowRibbon[] = [];
  const connect = (from: FlowNode, targets: FlowNode[]) => {
    let y0 = from.y;
    for (const to of targets) {
      ribbons.push({ key: `${from.key}>${to.key}`, from: from.key, to: to.key, amount: to.amount, y0, y1: to.y, h: to.h });
      y0 += to.h;
    }
  };
  if (direct) {
    connect(root, rights);
    return { filters, nodes: [root, ...rights], ribbons, height, direct, row };
  }
  connect(root, mids);
  for (const { mid, children } of ordered) connect(mid, children);
  return { filters, nodes: [root, ...mids, ...rights], ribbons, height, direct, row };
}
