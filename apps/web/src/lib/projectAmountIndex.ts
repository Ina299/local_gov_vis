import type { ProjectEvaluation } from '@/types/evaluation';
import { projectAccount, type AmountScope } from './projectAccounts';

export type FlowKind = 'actual' | 'budget';
/** 索引では事業名の配列の位置を使う。末尾には同じ金額を掲載した票の位置が続く。 */
export type AmountRow = [year: number, kind: FlowKind, yen: number | null, records: number[], scope?: AmountScope];

const norm = (v: string) => v.normalize('NFKC').replace(/\s+/g, '');

/** 局名で集計した資料も、独立した担当部署欄があれば課名まで表示する。 */
export function projectDepartment(p: ProjectEvaluation) {
  if (!p.department || !p.projectCode) return p.department;
  const full = p.evidence?.find(e => e.cell === '担当部署')?.rawText.trim();
  return full && full.split(/\s/)[0] === p.department ? full.replace(/\s+/g, ' ') : p.department;
}

function flowProjectKey(p: ProjectEvaluation, department = p.department): string {
  return p.initialBudget
    ? `initial:${p.initialBudget.account}:${p.initialBudget.category}:${p.initialBudget.item}:${norm(p.projectName)}`
    : `${norm(p.projectName)}\u0000${norm(department ?? '')}`;
}

/** 同じ自治体の全票で一度判定する。検索語・表示年度で絞ってから別事業をまとめ直さない。 */
export function projectKeys(projects: ProjectEvaluation[]): string[] {
  const keys = projects.map(p => flowProjectKey(p));
  // 前年が課名まで収録されている場合、同一番号・同一名称・担当部署の全文一致で照合する。
  // 局名の前方一致だけで課の異なる票をまとめない。
  const numbered = new Set(keys.map((key, i) => projects[i].projectCode + '\u0000' + key));
  projects.forEach((p, i) => {
    const department = projectDepartment(p);
    if (department === p.department || !p.projectCode) return;
    const full = flowProjectKey(p, department);
    if (numbered.has(p.projectCode + '\u0000' + full)) keys[i] = full;
  });
  // 同じ名称・所管でも別の会計として並ぶ事業は合算前に識別する。
  // 過年度の票には会計情報がない場合があるため、全事業に会計を付け足して履歴を切らない。
  const labels = new Map<string, string>();
  const separate = new Set<string>();
  projects.forEach((p, i) => {
    if (!p.account) return;
    const previous = labels.get(keys[i]);
    if (previous && previous !== p.account.label) separate.add(keys[i]);
    labels.set(keys[i], p.account.label);
  });
  keys.forEach((key, i) => {
    if (separate.has(key)) keys[i] += '\u0000' + (projects[i].account?.label ?? '');
  });
  // 事業番号は年度をまたいで振り直される。同じ資料年度に別番号が併存した場合だけ区別する。
  const codes = new Map<string, string>();
  const split = new Set<string>();
  projects.forEach((project, i) => {
    const cycle = project.evaluationYear ?? project.evaluatedFiscalYear ?? project.initialBudget?.fiscalYear;
    if (!project.projectCode || cycle == null) return;
    const id = cycle + ':' + keys[i];
    const code = codes.get(id);
    if (code && code !== project.projectCode) split.add(keys[i]);
    codes.set(id, project.projectCode);
  });
  return projects.map((project, i) => split.has(keys[i]) ? keys[i] + '\u0000' + (project.projectCode ?? '') : keys[i]);
}

/** 同名・同所管の票を番号で区別した場合だけ、画面にもその違いを出す。 */
export function indexedProjectName(project: ProjectEvaluation, key: string) {
  return project.projectCode && key.endsWith('\u0000' + project.projectCode) && key !== flowProjectKey(project)
    ? `${project.projectName}（${project.projectCode}）` : project.projectName;
}

/** 代表票は金額の年度に一致するもの、次に評価年度が新しいもの。 */
export function recordOrder(year: number) {
  const target = (p: ProjectEvaluation) => p.initialBudget?.fiscalYear ?? p.evaluatedFiscalYear;
  return (a: ProjectEvaluation, b: ProjectEvaluation) =>
    Number(target(b) === year) - Number(target(a) === year)
    || (b.evaluationYear ?? 0) - (a.evaluationYear ?? 0);
}

/** 同じ一覧から決算・予算や推移を読む間は、重複判定を共有する。 */
export function projectAmountIndex(projects: ProjectEvaluation[]) {
  const keys = projectKeys(projects);
  return { keys, rows: indexProjectAmounts(projects, keys) };
}

export type ProjectAmountIndex = ReturnType<typeof projectAmountIndex>;

/** 一自治体分。評価年度と金額の年度は異なる。明記された0円も比較対象にする。 */
export function indexProjectAmounts(projects: ProjectEvaluation[], keys = projectKeys(projects)): AmountRow[] {
  const groups = new Map<string, AmountRow>();
  projects.forEach((project, i) => {
    const key = keys[i];
    for (const { kind, fiscalYear, amountYen } of project.amounts) {
      if ((kind !== 'actual' && kind !== 'budget') || fiscalYear === null || amountYen === null) continue;
      if (!Number.isSafeInteger(amountYen) || amountYen < 0 || !Number.isInteger(fiscalYear) || fiscalYear < 1000 || fiscalYear > 9999) continue;
      const id = [fiscalYear, kind, key].join(':');
      const row = groups.get(id);
      if (!row) {
        const row: AmountRow = [fiscalYear, kind, amountYen, [i]];
        const scope = projectAccount(project);
        if (scope) row.push(scope);
        groups.set(id, row);
      } else {
        // 同じ事業の金額が食い違う場合は、どちらを採用するか判断できない。
        if (row[2] !== amountYen) row[2] = null;
        if (row[3][row[3].length - 1] !== i) row[3].push(i);
      }
    }
  });

  // 所管の改称後に別の評価年度の票へ同名・同額の過年度実績が再掲される場合がある。
  // 同じ評価年度の別所管の票、会計・款・項を区別する当初予算はここではまとめない。
  const result: AmountRow[] = [];
  const previous = new Map<string, AmountRow[]>();
  for (const row of Array.from(groups.values())) {
    const [year, kind, yen, copies] = row;
    const project = projects[copies[0]];
    if (!project.initialBudget && yen !== null && project.evaluationYear != null) {
      const name = project.projectName.normalize('NFKC').replace(/\s+/g, '');
      const key = [year, kind, yen, name, row[4]].join(':');
      const candidates = previous.get(key) ?? [];
      const cycles = new Set(copies.map((i) => projects[i].evaluationYear));
      const earlier = !cycles.has(null) && candidates.find((candidate) => candidate[3].every((i) =>
        projects[i].evaluationYear != null && !cycles.has(projects[i].evaluationYear)));
      if (earlier) {
        earlier[3].push(...copies);
        continue;
      }
      candidates.push(row);
      previous.set(key, candidates);
    }
    result.push(row);
  }
  return result;
}
