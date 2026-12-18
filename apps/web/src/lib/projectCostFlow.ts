/**
 * 事業コストの流れ（収録できた事業の決算額または予算額 → 部局 → 事業）の集計とレイアウト。
 * 評価の事業別金額は決算書の款・項・目と結びつかないため、収支図とは独立した図にする。
 * 合計は「収録できた事業の決算額（予算額）」であり、歳出総額ではない。決算額と予算額は別の図として切り替える（混ぜない）。
 */
import { needsAmountReview, type ExpenditureLimits } from './projectReview';
import type { ProjectEvaluation } from '@/types/evaluation';

/** 図にする金額の区分。決算額を正とし、予算額は計画として別に見る */
export type FlowKind = 'actual' | 'budget';
export const FLOW_KIND_LABEL: Record<FlowKind, string> = { actual: '決算額', budget: '予算額' };

export interface FlowProject {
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
  /** 同年度の歳出総額を単独で上回り、確認まで合計に含めない事業。 */
  review?: FlowProject[];
  /** 1 つの記録に同じ年度・同じ区分の金額が複数あり、どれか決められず外した記録数 */
  ambiguous: number;
}

const norm = (v: string) => v.normalize('NFKC').replace(/\s+/g, '');

export function flowProjectKey(p: ProjectEvaluation): string {
  return p.initialBudget
    ? `initial:${p.initialBudget.account}:${p.initialBudget.category}:${p.initialBudget.item}:${norm(p.projectName)}`
    : `${norm(p.projectName)}\u0000${norm(p.department ?? '')}`;
}

/** 同額の再掲があるときは、対象年度が金額の年度に合う票を先に開く。 */
export function flowRecords(projects: ProjectEvaluation[], project: FlowProject, fiscalYear: number) {
  const ids = new Set(project.recordIds);
  const records = projects.filter((p) => ids.has(p.id));
  const year = (p: ProjectEvaluation) => p.initialBudget?.fiscalYear ?? p.evaluatedFiscalYear;
  records.sort((a, b) => Number(year(b) === fiscalYear) - Number(year(a) === fiscalYear)
    || (b.evaluationYear ?? 0) - (a.evaluationYear ?? 0));
  const related = projects.filter((p) => !ids.has(p.id) && flowProjectKey(p) === project.key)
    .sort((a, b) => (year(b) ?? b.evaluationYear ?? 0) - (year(a) ?? a.evaluationYear ?? 0));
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

interface AccumulatedProject {
  name: string;
  department: string;
  group: string;
  amount: number | null;
  recordIds: string[];
}

/** 決算額（actual）または予算額（budget）が年度ごとに 1 つに決まる事業だけを、事業名＋所管で重複なく集計する */
export function costFlowYears(projects: ProjectEvaluation[], minimumProjects = 5, kind: FlowKind = 'actual',
  limits?: ExpenditureLimits): CostFlowYear[] {
  const byYear = new Map<number, Map<string, AccumulatedProject>>();
  const ambiguous = new Map<number, number>();
  // 1件の金額が多年度に載る。重複額の集合は持たず、金額が食い違ったら null のままにする。
  const perYear = new Map<number, number | null>();
  for (const p of projects) {
    perYear.clear();
    for (const a of p.amounts) {
      if (a.kind !== kind || a.fiscalYear === null || a.amountYen === null || a.amountYen <= 0) continue;
      const previous = perYear.get(a.fiscalYear);
      perYear.set(a.fiscalYear, previous === undefined || previous === a.amountYen ? a.amountYen : null);
    }
    if (!perYear.size) continue;
    const key = flowProjectKey(p);
    const department = p.department?.trim() || '';
    const group = p.initialBudget ? `${p.initialBudget.category}（款）` : departmentGroup(department || null);
    perYear.forEach((amount, year) => {
      if (amount === null) {
        ambiguous.set(year, (ambiguous.get(year) ?? 0) + 1);
        return;
      }
      let entries = byYear.get(year);
      if (!entries) {
        entries = new Map();
        byYear.set(year, entries);
      }
      const entry = entries.get(key);
      if (entry) {
        if (entry.amount !== amount) entry.amount = null;
        entry.recordIds.push(p.id);
      } else {
        entries.set(key, { name: p.projectName, department, group, amount, recordIds: [p.id] });
      }
    });
  }
  const years: CostFlowYear[] = [];
  for (const [fiscalYear, entries] of Array.from(byYear)) {
    const flow: FlowProject[] = [];
    const review: FlowProject[] = [];
    let conflicting = 0;
    for (const [key, e] of Array.from(entries)) {
      if (e.amount === null) { conflicting++; continue; }
      const target = needsAmountReview(projects[0].municipalityCode, kind, fiscalYear, e.amount, limits) ? review : flow;
      target.push({ key, name: e.name, department: e.department || '所管不明', group: e.group, amount: e.amount, records: e.recordIds.length, recordIds: e.recordIds });
    }
    if (flow.length < minimumProjects) continue;
    flow.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ja'));
    years.push({ kind, fiscalYear, projects: flow, review, total: flow.reduce((s, p) => s + p.amount, 0), conflicting, ambiguous: ambiguous.get(fiscalYear) ?? 0 });
  }
  return years.sort((a, b) => b.fiscalYear - a.fiscalYear);
}

/** 図を出せる区分（予算額を優先）。どちらもなければ null */
export function defaultFlowKind(projects: ProjectEvaluation[]): FlowKind | null {
  if (costFlowYears(projects, 5, 'budget').length) return 'budget';
  return costFlowYears(projects, 5, 'actual').length ? 'actual' : null;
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
export interface FlowLayout { nodes: FlowNode[]; ribbons: FlowRibbon[]; height: number }

/** 横方向は viewBox の比率、縦方向は CSS px。最小行高は棒・ラベル・操作領域で共通。 */
export const FLOW = { width: 1000, top: 4, row: 24, gap: 4, nodeW: 12, x: [12, 245, 586] as const };

export interface ExpenditureShare { total: number; ratio: number }

/** 歳出総額のうち収録できた事業の割合。比べられない（未収録・収録額が上回る）ときは null */
export function budgetContext(recordedTotal: number, totalExpenditure: number | undefined): ExpenditureShare | null {
  if (!totalExpenditure || totalExpenditure <= 0 || recordedTotal > totalExpenditure) return null;
  return { total: totalExpenditure, ratio: recordedTotal / totalExpenditure };
}

/** 上位の部局・事業だけを個別に出し、残りは「その他」にまとめた 3 列のサンキー配置 */
export function costFlowLayout(year: CostFlowYear, maxGroups = 10, maxProjects = 15, groupLabel = '部局'): FlowLayout {
  const groupTotals = new Map<string, { amount: number; count: number }>();
  for (const p of year.projects) {
    const g = groupTotals.get(p.group) ?? { amount: 0, count: 0 };
    g.amount += p.amount; g.count++; groupTotals.set(p.group, g);
  }
  const rankedGroups = Array.from(groupTotals).sort((a, b) => b[1].amount - a[1].amount || a[0].localeCompare(b[0], 'ja'));
  const shownGroups = new Set(rankedGroups.slice(0, maxGroups).map(([g]) => g));
  const other = `その他の${groupLabel}`;
  const shownProjects = new Set(year.projects.slice(0, maxProjects));
  const groups = new Map<string, { mid: FlowNode; children: FlowNode[]; rest?: FlowNode }>();
  for (const p of year.projects) {
    const group = shownGroups.has(p.group) ? p.group : other;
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
        row.rest = { key: `rest:${group}`, label: `${group}のその他の事業`, group, members: [], amount: 0, count: 0, column: 2, y: 0, h: 0 };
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
  const unit = Math.max(168, Math.min(390, 650 - (rights.length - 1) * FLOW.row)) / year.total;
  let y = FLOW.top;
  for (const { mid, children } of ordered) {
    const start = y;
    for (const node of children) {
      node.h = node.amount * unit;
      const rowHeight = Math.max(FLOW.row, node.h + FLOW.gap);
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
  connect(root, mids);
  for (const { mid, children } of ordered) connect(mid, children);
  return { nodes: [root, ...mids, ...rights], ribbons, height };
}
