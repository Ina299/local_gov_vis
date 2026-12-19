'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ProjectEvaluation } from '@/types/evaluation';
import type { CostPanel, EvaluationPanel } from '@/lib/mapPanel';
import { projectAmountIndex, type ProjectAmountIndex } from '@/lib/projectAmountIndex';
import { prepareHistory } from '@/lib/projectHistory';
import { ProjectCostHistory } from './ProjectCostHistory';
import { formatAmount, formatCoverageRate, formatShare } from '@/lib/format';
import { ACCOUNT_LABELS } from '@/lib/projectAccounts';
import { annualExpenditure } from '@/lib/projectReview';
import { COST_FLOW_ANCHOR } from '@/lib/evaluationCoverage';
import {
  FLOW_KIND_LABEL, canCompareExpenditure, costScopes, scopedFlow, scopeOf, budgetContext, costFlowLayout, costFlowYears, defaultFlowYear, preferredFlow, flowRecords,
  type FlowScope, type CostFlowYear, type ExpenditureShare, type FlowFilter, type FlowProject,
} from '@/lib/projectCostFlow';
import { CostFlowDiagram } from './CostFlowDiagram';
import { ProjectCard } from './NormalizedEvaluationDetails';

import { useMediaQuery } from './useMediaQuery';

function scopeLabel(year: CostFlowYear) {
  const scope = scopeOf(year);
  return scope === 'all' ? '全会計' : ACCOUNT_LABELS[scope];
}

function BudgetContext({ year, total, context, list, comparable }: {
  year: CostFlowYear; total?: number; comparable: boolean; context: ExpenditureShare | null; list: boolean;
}) {
  return <div className="cost-context">
    <div>
      <span>{scopeLabel(year)} · 収録した{year.projects.length.toLocaleString()}事業の{FLOW_KIND_LABEL[year.kind]}</span>
      <strong>{formatAmount(year.total)}</strong>
    </div>
    <div className="cost-comparison">
      {context ? <>
        <span>{year.fiscalYear}年度の普通会計歳出総額（決算）{formatAmount(context.total)}に対し
          <b>{formatCoverageRate(context.ratio)}</b>{context.approximate && '（参考比率）'}</span>
        {list && <div className="cost-meter"><i style={{ width: `${100 * context.ratio}%` }} /></div>}
      </> : <span>{!comparable ? '会計範囲が異なるため、普通会計の歳出に対する割合は表示していません。' : !total ? `${year.fiscalYear}年度の歳出総額（決算）は未収録です。`
            : '収録合計が同年度の歳出総額を上回るため、割合は表示していません。'}</span>}
    </div>
  </div>;
}

function CostList({ year, groups, group, groupLabel, onGroup, onSelect }: {
  year: CostFlowYear;
  groups: FlowFilter[];
  group?: FlowFilter;
  groupLabel: string;
  onGroup: (node?: FlowFilter) => void;
  onSelect: (project: FlowProject, button: HTMLButtonElement) => void;
}) {
  const [limit, setLimit] = useState(30);
  const rows = group?.members ?? year.projects;
  const amount = group?.amount ?? year.total;
  return <section className="cost-list" aria-label="金額順の事業一覧">
    <div className="cost-list-heading">
      {groups.length ? <label>{groupLabel}
        <select value={group?.key ?? ''} onChange={(e) => { onGroup(groups.find((n) => n.key === e.target.value)); setLimit(30); }}>
          <option value="">すべての{groupLabel}</option>
          {group && !groups.some(g => g.key === group.key) && <option value={group.key}>{group.label}</option>}
          {groups.map((n) => <option value={n.key} key={n.key}>{n.label}（{n.count.toLocaleString()}事業）</option>)}
        </select>
      </label> : group ? <button type="button" className="text-button" onClick={() => { onGroup(); setLimit(30); }}>
        ← 全事業に戻る
      </button> : <b>収録事業</b>}
      <span>{rows.length.toLocaleString()}事業 · {formatAmount(amount)}{group && `（収録合計の${formatShare(amount / year.total)}）`}</span>
    </div>
    <div className="cost-list-rows">
      {rows.slice(0, limit).map((p) => (
        <button key={p.key} type="button" onClick={(e) => onSelect(p, e.currentTarget)}>
          <span>{p.name}<small>{p.key.startsWith('initial:') ? p.group : p.department}</small></span>
          <b>{formatAmount(p.amount)}<small>{formatShare(p.amount / year.total)}</small></b>
          <span aria-hidden="true">›</span>
          <i aria-hidden="true" style={{ width: `${100 * p.amount / rows[0].amount}%` }} />
        </button>
      ))}
    </div>
    {rows.length > limit && <button type="button" className="evaluation-button evaluation-more" onClick={() => setLimit(limit + 30)}>
      次の{Math.min(30, rows.length - limit)}事業を表示
    </button>}
  </section>;
}

function SelectedProject({ year, project, projects, index, onBack }: {
  index: ProjectAmountIndex;
  year: CostFlowYear; project: FlowProject; projects: ProjectEvaluation[]; onBack: () => void;
}) {
  const { records, related } = useMemo(() => flowRecords(projects, project, year.fiscalYear, index.keys), [projects, project, year, index]);
  const history = useMemo(() => prepareHistory(projects, index)(records[0]), [projects, index, records]);
  const cost = { kind: year.kind, fiscalYear: year.fiscalYear, amountYen: project.amount };
  return <section className="cost-selected" aria-labelledby="cost-flow-selected-title">
    <div className="cost-selected-head">
      <button type="button" onClick={onBack} className="text-button">← 事業コストに戻る</button>
      <h3 id="cost-flow-selected-title" tabIndex={-1}>{year.fiscalYear}年度の{FLOW_KIND_LABEL[year.kind]} · {formatAmount(project.amount)}</h3>
    </div>
    <ProjectCard project={records[0]} defaultOpen selectedCost={cost}>
      <ProjectCostHistory history={history} defaultOpen initialYear={year.fiscalYear} />
    </ProjectCard>
    {records.length > 1 && <details className="evaluation-disclosure">
      <summary>同じ金額を掲載した他の資料（{records.length - 1}件）</summary>
      {records.slice(1).map((p) => <ProjectCard key={p.id} project={p} selectedCost={cost} />)}
    </details>}
    {related.length > 0 && <details className="evaluation-disclosure">
      <summary>同じ事業の別の記録（{related.length}件）</summary>
      {related.map((p) => <ProjectCard key={p.id} project={p} />)}
    </details>}
  </section>;
}

export function ProjectCostSankey({ projects, municipalityCode, municipalityName, panel, onPanelChange }: {
  projects: ProjectEvaluation[];
  municipalityCode: string;
  municipalityName: string;
  panel: CostPanel;
  onPanelChange: (panel: EvaluationPanel) => void;
}) {
  const index = useMemo(() => projectAmountIndex(projects), [projects]);
  // 通常の地図では5件以上ある区分を優先。収録率や個票から指定された少数事業の年度も開ける。
  const actual = useMemo(() => costFlowYears(projects, 1, 'actual', undefined, index), [projects, index]);
  const budget = useMemo(() => costFlowYears(projects, 1, 'budget', undefined, index), [projects, index]);
  const preferred = useMemo(() => preferredFlow(actual, budget), [actual, budget]);
  const preferActual = (panel.kind ?? preferred?.kind) === 'actual';
  const years = !budget.length || (preferActual && actual.length) ? actual : budget;
  const fiscalYear = defaultFlowYear(years, panel.fiscalYear ?? (years[0]?.kind === preferred?.kind ? preferred?.fiscalYear : undefined)) ?? undefined;
  const complete = years.find((y) => y.fiscalYear === fiscalYear);
  const scopes = useMemo(() => complete ? costScopes(complete) : [], [complete]);
  const year = useMemo(() => {
    if (!complete) return;
    const target = panel.recordId && complete.projects.find(p => p.recordIds.includes(panel.recordId!));
    const scope = target && panel.account !== 'all' ? target.account ?? 'unknown' : panel.account;
    return scopedFlow(complete, scope);
  }, [complete, panel.account, panel.recordId]);
  const initial = year?.kind === 'budget' && projects.some((p) => p.initialBudget?.fiscalYear === fiscalYear);
  const groupLabel = initial ? '款' : '部局';
  const narrow = useMediaQuery('(max-width: 879px)');
  const maxGroups = narrow ? 5 : 10;
  const maxProjects = narrow ? 8 : 15;
  const layout = useMemo(() => year && costFlowLayout(year, maxGroups, maxProjects, groupLabel, narrow),
    [year, maxGroups, maxProjects, groupLabel, narrow]);

  const [mode, setMode] = useState<'diagram' | 'list'>();
  const list = mode ? mode === 'list' : narrow;
  const [group, setGroup] = useState<FlowFilter>();
  const visibleGroup = group && (layout?.filters.includes(group) || layout?.nodes.some(n => n === group)) ? group : undefined;
  // 1枚の票に複数年度や両区分の数字がある。共有リンクの指定に合わない金額は開かない。
  const unavailable = (panel.kind !== undefined && panel.kind !== year?.kind)
    || (panel.fiscalYear !== undefined && panel.fiscalYear !== fiscalYear);
  const { recordId } = panel;
  const selected = !unavailable && recordId && year?.projects.find((p) => p.recordIds.includes(recordId));
  const section = useRef<HTMLElement>(null);
  const origin = useRef<{ button: HTMLButtonElement; scroll: number } | null>(null);
  useLayoutEffect(() => {
    const container = section.current?.closest('.sankey-body');
    if (!container) return;
    if (selected) {
      container.scrollTop = 0;
      section.current?.querySelector<HTMLElement>('#cost-flow-selected-title')?.focus({ preventScroll: true });
    } else if (origin.current) {
      container.scrollTop = origin.current.scroll;
      origin.current.button.focus({ preventScroll: true });
      origin.current = null;
    }
  }, [selected]);

  if (!year || !layout) return <div className="evaluation-state">
    <h3>図に表示できる事業費がありません</h3>
    <button type="button" className="text-button" onClick={() => onPanelChange({ tab: 'projects' })}>事業票を検索する</button>
  </div>;

  const { kind } = year;
  const total = annualExpenditure(municipalityCode, year.fiscalYear);
  const scope = scopeOf(year);
  const comparable = canCompareExpenditure(year) && (scope !== 'unknown' || scopes.length === 1);
  const share = comparable && budgetContext(year.total, total);
  const context = share ? { ...share, approximate: kind === 'budget' || scope !== 'ordinary' } : null;
  const account = scopes.length > 1 ? scope : undefined;
  if (unavailable) return <div className="evaluation-state" role="alert">
    <h3>{panel.fiscalYear ? panel.fiscalYear + '年度' : '指定年度'}の{panel.kind ? FLOW_KIND_LABEL[panel.kind] : '事業費'}は集計できません</h3>
    <button type="button" className="evaluation-button" onClick={() => onPanelChange({ tab: 'costs', kind, fiscalYear })}>
      {year.fiscalYear}年度の{FLOW_KIND_LABEL[kind]}を見る
    </button>
  </div>;
  const select = (p: FlowProject, button: HTMLButtonElement) => {
    origin.current = { button, scroll: button.closest('.sankey-body')?.scrollTop ?? 0 };
    onPanelChange({ tab: 'costs', kind, fiscalYear, account, recordId: p.recordIds[0] });
  };
  const switchMode = (view: 'diagram' | 'list', node?: FlowFilter) => {
    setMode(view);
    setGroup(node);
    if (node) {
      const container = section.current?.closest('.sankey-body');
      if (container) container.scrollTop = 0;
      requestAnimationFrame(() => section.current?.querySelector<HTMLElement>('.cost-list select')?.focus({ preventScroll: true }));
    }
  };
  return <section ref={section} id={COST_FLOW_ANCHOR} className="evaluation-cost-flow" aria-label={`${municipalityName}の事業コストの流れ`}>
    {selected && <SelectedProject key={selected.key} year={year} projects={projects} project={selected} index={index}
      onBack={() => onPanelChange({ tab: 'costs', kind, fiscalYear, account })} />}
    <div hidden={!!selected}>
      {recordId && !selected && <p role="alert">指定された事業はこの年度の集計にありません。</p>}
      <div className="cost-controls">
        <h3 id="evaluation-cost-flow-title">事業コストの流れ</h3>
        <label className="evaluation-cost-flow-year">
          <select aria-label="事業コストの年度" value={fiscalYear}
            onChange={(e) => onPanelChange({ tab: 'costs', kind, account, fiscalYear: Number(e.target.value) })}>
            {years.map((y) => <option key={y.fiscalYear} value={y.fiscalYear}>{y.fiscalYear}年度（{scopedFlow(y, account).projects.length.toLocaleString()}事業）</option>)}
          </select>
        </label>
        {complete && scopes.length > 1 && <select className="ev-account-select" aria-label="事業コストの会計範囲" value={scope}
          onChange={e => onPanelChange({ tab: 'costs', kind, fiscalYear, account: e.target.value as FlowScope })}>
          {scopes.map(key => <option key={key} value={key}>{ACCOUNT_LABELS[key]} · {formatAmount(scopedFlow(complete, key).total)}</option>)}
          <option value="all">全会計 · {formatAmount(complete.total)}</option>
        </select>}
        {actual.length > 0 && budget.length > 0 && <div className="comparison-segmented" role="group" aria-label="金額の区分">
          {(['actual', 'budget'] as const).map((k) => (
            <button key={k} type="button" className={kind === k ? 'active' : ''} aria-pressed={kind === k}
              onClick={() => onPanelChange({
                tab: 'costs', kind: k, account,
                fiscalYear: defaultFlowYear(k === 'actual' ? actual : budget, fiscalYear) ?? undefined,
              })}>{FLOW_KIND_LABEL[k]}</button>
          ))}
        </div>}
        <div className="comparison-segmented" role="group" aria-label="事業コストの表示">
          <button type="button" className={!list ? 'active' : ''} aria-pressed={!list} onClick={() => switchMode('diagram')}>図</button>
          <button type="button" className={list ? 'active' : ''} aria-pressed={list} onClick={() => switchMode('list')}>一覧</button>
        </div>
      </div>
      {!!year.review?.length && <details className="cost-review">
        <summary>要確認の決算額を{year.review.length}事業分、集計から除外しました</summary>
        <p>1事業で同年度の歳出総額を上回ります。資料の単位や会計の範囲を確認してください。</p>
        {year.review.map(p => <button key={p.key} className="text-button" type="button"
          onClick={() => onPanelChange({ tab: 'projects', query: projects.find(item => item.id === p.recordIds[0])?.projectName ?? p.name, nameOnly: true })}>
          {p.name}（原資料の表記から換算　{p.amount.toLocaleString('ja-JP')}円） ›
        </button>)}
      </details>}
      {!list && layout.direct && <p className="cost-brief">収録額の半分以上で所管を確認できないため、事業別に表示しています。</p>}
      {!list && <CostFlowDiagram key={`${kind}${fiscalYear}${scope}`} layout={layout} groupLabel={groupLabel}
        context={context} kind={kind} onSelect={(n, button) =>
          n.project ? select(n.project, button) : switchMode('list', n)} />}
      <BudgetContext year={year} total={total} context={context} list={list} comparable={comparable} />
      {!!year.summaries && <p className="cost-brief">会計全体の総括{year.summaries}票を除外しました。
        <button type="button" className="text-button" onClick={() => onPanelChange({ tab: 'projects', query: '総括', nameOnly: true })}>総括票を見る</button></p>}
      <details className="cost-notes">
        <summary>{initial ? '当初予算書（予備費を含む）' : '評価資料で金額を確認できた事業のみ'}
          {year.conflicting + year.ambiguous > 0 && ' · 集計からの除外あり'} <span>集計方法</span></summary>
        <p>{initial ? '款は予算の支出目的による分類です。' : '別建ての人件費等は含みません。収支図の款・項と自動で対応付けていません。'}
          {kind === 'budget' && '予算額は計画値で、資料により当初予算・最終予算などの違いがあります。'}
          同額の再掲は一度だけ数えます。事業票の会計区分や決算書で確認できた範囲を表示します。一般会計の額は普通会計に組み替える前の金額です。
          {scopes.length > 1 && '全会計では各会計の事業を合算し、会計間の繰出金などを相殺していません。'}
          {scope === 'unknown' && '会計未確認の事業には特別会計や公営企業会計が含まれる可能性があります。'}</p>
        {(year.conflicting > 0 || year.ambiguous > 0) && <p>再掲で金額が食い違う{year.conflicting}事業と、
          同年度の{FLOW_KIND_LABEL[kind]}が一つに決まらない{year.ambiguous}件を除いています。</p>}
        {context && <p>図の左端の棒全体は同年度の歳出総額（決算）です。色の付いた部分が収録事業の合計額で、右側ではその合計額を100%として内訳を示します。
          {kind === 'budget' && '予算額と決算額の比較は参考値です。'}</p>}
        <p>図と一覧は正の金額を対象にし、図では{!layout.direct && `${groupLabel}の上位${maxGroups}件と`}事業の上位{maxProjects}件を個別に表示します。
          一覧の棒は表示中の最大金額に対する比率、割合は収録合計に対する比率です。</p>
      </details>
      {list && <CostList key={`${kind}${fiscalYear}${scope}`} year={year} groups={layout.filters} group={visibleGroup}
        groupLabel={groupLabel} onGroup={setGroup} onSelect={select} />}
    </div>
  </section>;
}
