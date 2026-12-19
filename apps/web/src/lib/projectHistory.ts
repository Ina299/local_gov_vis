import type { ProjectEvaluation } from '@/types/evaluation';
import { projectAmountIndex, recordOrder, type FlowKind, type ProjectAmountIndex } from './projectAmountIndex';
import { needsAmountReview } from './projectReview';
import { projectFigure, type ProjectUnit } from './projectUnits';

export interface HistoryAmount {
  project: ProjectEvaluation;
  kind: FlowKind;
  year: number;
  yen: number | null;
  excluded?: '金額不一致' | '要確認' | '会計総括';
}

export interface HistoryYear {
  year: number;
  actual?: HistoryAmount;
  budget?: HistoryAmount;
}

export interface ProjectHistory {
  years: HistoryYear[];
  records: ProjectEvaluation[];
}

// 集計では同額の再掲を一度だけ数える。推移はさらに保守的に、番号・所管の変わる票を自動で接続しない。
// 所管も番号もない場合は一枚の票内に明記された金額に限る。当初予算は会計・款・項を含むキー。
export function historyKey(p: ProjectEvaluation, key: string) {
  if (p.initialBudget) return key;
  return p.department || p.projectCode ? key + '\u0000' + (p.projectCode ?? '') : p.id;
}

/** 検索結果を絞る前の自治体全体の票で照合する。表示中の単位や並び順は集計に影響しない。 */
export function prepareHistory(projects: ProjectEvaluation[], index: ProjectAmountIndex = projectAmountIndex(projects)) {
  const groups = new Map<string, { records: ProjectEvaluation[]; byYear: Map<number, HistoryYear> }>();
  const membership = new Map<ProjectEvaluation, string>();
  const keys = projects.map((p, i) => {
    const key = historyKey(p, index.keys[i]);
    membership.set(p, key);
    if (!groups.has(key)) groups.set(key, { records: [], byYear: new Map() });
    groups.get(key)!.records.push(p);
    return key;
  });
  for (const [year, kind, yen, copies, scope] of index.rows) {
    const order = recordOrder(year);
    for (const i of copies) {
      const project = projects[i];
      const { byYear } = groups.get(keys[i])!;
      let row = byYear.get(year);
      if (!row) {
        row = { year };
        byYear.set(year, row);
      }
      const prev = row[kind];
      if (prev && order(prev.project, project) <= 0) continue;
      const excluded = scope === 'summary' ? '会計総括' : yen === null ? '金額不一致'
        : needsAmountReview(project.municipalityCode, kind, year, yen) ? '要確認' : undefined;
      row[kind] = { project, year, kind, yen: excluded ? null : yen, excluded };
    }
  }
  return (project: ProjectEvaluation): ProjectHistory => {
    const group = groups.get(membership.get(project)!);
    if (!group) return { years: [], records: [] };
    const years = Array.from(group.byYear.values()).sort((a, b) => a.year - b.year);
    return { years, records: group.records };
  };
}

export function historyRows(history: ProjectHistory, unit: ProjectUnit) {
  const figure = (a?: HistoryAmount) => a && { ...a, ...projectFigure(a, a.project.municipalityCode, unit) };
  const rows = history.years.map(row => ({ year: row.year, actual: figure(row.actual), budget: figure(row.budget) }));
  return rows.map((row, i) => {
    const previous = rows[i - 1];
    const before = previous?.actual?.value;
    const now = row.actual?.value;
    // 0円からの増加や、欠測をはさんだ変化を前年比にしない。
    const change = previous?.year === row.year - 1 && before != null && before > 0 && now != null
      ? (now - before) / before : null;
    return { ...row, change };
  });
}

/** 金額が途切れても新規・終了は推定しない。自治体が示す事業の方向性を、資料の年度・表現のまま返す。 */
export function historyDecisions(history: ProjectHistory) {
  return history.records.flatMap(project => project.ratings.flatMap(rating =>
    /新規|継続|廃止|終了|完了|休止/.test(rating.value.replace(/\s+/g, '')) && rating.value.length <= 40
      ? [{ project, rating, year: project.evaluationYear ?? project.evaluatedFiscalYear }] : [])
  ).sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
}
