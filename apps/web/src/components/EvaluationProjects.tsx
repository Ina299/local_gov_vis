'use client';

import { useContext, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { createEvaluationRequest, type EvaluationLoadState } from '@/lib/evaluationLoader';
import { evaluationYearOptions, filterEvaluations, formatEvaluationAmount, formatEvaluationTimestamp } from '@/lib/evaluations';
import { projectScope } from '@/lib/evaluationCoverage';
import { readSelectedProjects } from '@/lib/evaluationSelection';
import type { LoadedProjects } from '@/lib/loadProjectSheets';
import type { EvaluationPanel } from '@/lib/mapPanel';
import { accountSummary } from '@/lib/projectAccounts';
import { prepareProjectAmounts, totalFor } from '@/lib/projectAmounts';
import { FLOW_KIND_LABEL } from '@/lib/projectCostFlow';
import { ProjectBreakdown } from './ProjectBreakdown';
import { formatFigure, populationBasis, projectFigure } from '@/lib/projectUnits';
import { MapProjectPeriod, ProjectUnitContext } from './ProjectAmount';
import type { EvaluationDataset, ProjectEvaluation } from '@/types/evaluation';
import { CoverageSummary, ProjectCard } from './NormalizedEvaluationDetails';
import { ProjectCostSankey } from './ProjectCostSankey';
import { projectAmountIndex } from '@/lib/projectAmountIndex';
import { prepareHistory } from '@/lib/projectHistory';
import { ProjectCostHistory } from './ProjectCostHistory';

const PAGE_SIZE = 20;

function YearFilter({ label, value, years, onChange }: {
  label: string;
  value: string;
  years: string[];
  onChange: (value: string) => void;
}) {
  return <label>{label}
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">すべての年度</option>
      {years.map((year) => <option key={year} value={year}>
        {year === 'unknown' ? '年度不明' : `${year}年度`}
      </option>)}
    </select>
  </label>;
}

type ProjectPanel = Extract<EvaluationPanel, { tab: 'projects' }>;

function ProjectSearch({ dataset, code, name, search, active, onPanelChange, relief }: {
  dataset: EvaluationDataset;
  relief: boolean;
  code: string;
  name: string;
  search: ProjectPanel;
  active: boolean;
  onPanelChange: (panel: EvaluationPanel) => void;
}) {
  const [query, setQuery] = useState(search.query ?? '');
  const term = useDeferredValue(query);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const evaluationYears = useMemo(() => evaluationYearOptions([
    ...dataset.projects.map((project) => project.evaluationYear),
    ...dataset.sources.map((source) => source.evaluationYear),
  ]), [dataset]);
  const fiscalYears = useMemo(() => evaluationYearOptions(
    dataset.projects.map((project) => project.initialBudget?.fiscalYear ?? project.evaluatedFiscalYear)
  ), [dataset]);
  const evaluationYear = search.evaluationYear && evaluationYears.includes(search.evaluationYear) ? search.evaluationYear : '';
  const fiscalYear = search.fiscalYear && fiscalYears.includes(search.fiscalYear) ? search.fiscalYear : '';
  const matches = useMemo(() => filterEvaluations(dataset.projects, {
    municipality: code, evaluationYear, fiscalYear, query: term, nameOnly: search.nameOnly,
  }), [dataset, code, evaluationYear, fiscalYear, term, search.nameOnly]);

  const index = useMemo(() => projectAmountIndex(dataset.projects), [dataset.projects]);
  const historyFor = useMemo(() => prepareHistory(dataset.projects, index), [dataset.projects, index]);
  const mapPeriod = useContext(MapProjectPeriod);
  const [chosen, setChosen] = useState<ProjectEvaluation>();
  const summarize = !!mapPeriod && search.nameOnly;
  const measure = useMemo(() => summarize ? prepareProjectAmounts(dataset.projects, index) : null,
    [dataset.projects, index, summarize]);
  const { total, items } = useMemo(() => {
    if (!mapPeriod || !measure || !term.trim()) return { total: undefined, items: [] };
    const summary = measure(matches);
    return { total: totalFor(summary.totals, mapPeriod), items: summary.breakdown(mapPeriod) };
  }, [mapPeriod, measure, term, matches]);
  const unit = useContext(ProjectUnitContext);
  const figure = projectFigure(total, code, unit);
  const contributions = useMemo(() => new Map(total ? items.map(({ project, yen }) =>
    [project, { kind: total.kind, fiscalYear: total.year, amountYen: yen }] as const) : []), [items, total]);
  const projects = useMemo(() => {
    if (!items.length) return matches;
    const selected = chosen && contributions.has(chosen) ? chosen : items[0].project;
    return [selected, ...Array.from(contributions.keys()).filter((p) => p !== selected), ...matches.filter((p) => !contributions.has(p))];
  }, [items, contributions, matches, chosen]);

  // 地図の再描画と共有 URL の更新は、入力が落ち着いてから一度だけ行う。
  useEffect(() => { setQuery(search.query ?? ''); }, [search.query]);
  useEffect(() => {
    if (!active || query === (search.query ?? '')) return;
    const timer = window.setTimeout(() => onPanelChange({ ...search, query: query || undefined }), 300);
    return () => window.clearTimeout(timer);
  }, [query, search, active, onPanelChange]);

  const setYear = (key: 'evaluationYear' | 'fiscalYear', value: string) => {
    onPanelChange({ ...search, query: query || undefined, [key]: value || undefined });
    setVisibleCount(PAGE_SIZE);
  };
  const clearSearch = () => {
    setQuery('');
    onPanelChange({ tab: 'projects' });
    setVisibleCount(PAGE_SIZE);
  };
  const filtered = !!(term || evaluationYear || fiscalYear);

  return <>
    <form className="evaluation-filters evaluation-project-filters" data-relief={relief || undefined} role="search"
      aria-label="選択した自治体の事業を検索" onSubmit={(event) => event.preventDefault()}>
      <label className="evaluation-query">{name}の{search.nameOnly ? '事業名を検索' : '事業を検索'}
        <input type="search" value={query} placeholder={search.nameOnly ? '事業名' : relief ? '事業名、内容、実績、効果など' : '事業名、担当課、目的、成果など'}
          onChange={(event) => { setQuery(event.target.value); setVisibleCount(PAGE_SIZE); }} />
      </label>
      {!relief && <YearFilter label="評価年度（資料表記）" value={evaluationYear} years={evaluationYears}
        onChange={(value) => setYear('evaluationYear', value)} />}
      <YearFilter label="対象年度" value={fiscalYear} years={fiscalYears}
        onChange={(value) => setYear('fiscalYear', value)} />
    </form>
    {search.nameOnly && <div className="ev-name-only">
      事業名のみで絞り込み中
      <button className="text-button" type="button"
        onClick={() => { setVisibleCount(PAGE_SIZE); onPanelChange({ ...search, query, nameOnly: undefined }); }}>
        {relief ? '実績・効果なども含める' : '目的・成果なども含める'}
      </button>
    </div>}
    {mapPeriod?.year && search.nameOnly && term.trim() && <div className="ev-search-total">
      <span>{mapPeriod.year}年度 {FLOW_KIND_LABEL[mapPeriod.kind]}{unit.scale === 'total' ? '合計' : '・1人当たり'}</span>
      {total?.yen != null ? <>
        <strong>{formatFigure(figure)}</strong>
        <small>{accountSummary(total.accounts)}</small>
        {unit.scale === 'perCapita' && <small>総額 {formatEvaluationAmount(total.yen)}
          {figure.population && ' ／ ' + populationBasis(total.year, figure.population)}</small>}
        <ProjectBreakdown items={items} total={total} onChoose={(project) => {
          setChosen(project);
          requestAnimationFrame(() => document.getElementById('evaluation-results-title')?.focus());
        }} />
      </> : <strong>金額未確認</strong>}
      {!!total?.summaries && <small>会計総括{total.summaries}票を除外</small>}
      {!!total?.review && <small className="ev-review">歳出総額を超える{total.review}事業を除外</small>}
      {!!total?.excluded && <small>金額不一致の{total.excluded}事業を除外</small>}
    </div>}
    <CoverageSummary sources={dataset.sources} />
    <section aria-busy={query !== term} className="evaluation-results" aria-labelledby="evaluation-results-title">
      <div className="evaluation-section-heading">
        <h3 id="evaluation-results-title" tabIndex={-1}>{relief ? '事業の実績と効果' : '事業の年度別評価'}</h3>
        <p role="status">{projects.length.toLocaleString()}件{projects.length > visibleCount && `中 ${visibleCount}件を表示`}</p>
      </div>
      <p className="evaluation-muted">{items.length
        ? '合計に使った事業票を先に表示しています。同じ事業の同額の再掲は合計に一度だけ含めています。'
        : '取得資料から抽出した年度別の記録です。同じ事業・金額の再掲を含むため、単純合算はできません。'}</p>
      {projects.length === 0 ? <div className="evaluation-state">
        <h4>{filtered ? '条件に一致する事業がありません' : '抽出済みの事業がありません'}</h4>
        <p>未取得・取得失敗・未対応の資料は検索結果に含まれません。取得状況と自治体の原資料も確認してください。</p>
        {filtered && <button type="button" className="evaluation-button" onClick={clearSearch}>検索語・年度をリセット</button>}
      </div> : <div className="evaluation-project-list">
        {projects.slice(0, visibleCount).map(project =>
          <ProjectCard key={project.id} project={project} selectedCost={contributions.get(project)}>
            <ProjectCostHistory history={historyFor(project)} initialYear={mapPeriod?.year} />
          </ProjectCard>)}
      </div>}
      {projects.length > visibleCount && <button type="button" className="evaluation-button evaluation-more"
        onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
        次の{Math.min(PAGE_SIZE, projects.length - visibleCount)}件を表示
      </button>}
    </section>
  </>;
}

interface Props {
  code: string;
  name: string;
  costs?: Extract<EvaluationPanel, { tab: 'costs' }>;
  search?: ProjectPanel;
  active: EvaluationPanel['tab'] | null;
  onPanelChange: (panel: EvaluationPanel) => void;
}

export function MunicipalityEvaluations({ code, name, costs, search, active, onPanelChange }: Props) {
  const [load, setLoad] = useState<EvaluationLoadState<LoadedProjects>>({ status: 'loading' });
  const [retry, setRetry] = useState(0);
  useEffect(() => createEvaluationRequest<LoadedProjects>().run((signal) =>
    readSelectedProjects(code, signal, retry > 0), setLoad), [code, retry]);

  if (load.status === 'loading') return <div className="sankey-body" role="status">{name}の事業票を読み込んでいます…</div>;
  if (load.status === 'error') return <div className="sankey-body" role="alert">
    <h3>{name}の事業票を読み込めませんでした</h3>
    <p>{load.message}</p>
    <button type="button" className="evaluation-button" onClick={() => setRetry(retry + 1)}>収録状況と事業票を再読み込み</button>
  </div>;
  const { shard, historical } = load.value;
  if (!shard) return <div className="sankey-body">
    <h3>この自治体の整理済み事業票は未収録です</h3>
    {historical > 0 && <p>別管理の過去資料 {historical.toLocaleString()}件は事業票に含みません。</p>}
    <button type="button" className="text-button" onClick={() => onPanelChange({ tab: 'sources' })}>資料・本文を見る</button>
  </div>;

  const { dataset, integrity } = shard;
  const relief = projectScope(dataset.projects) === 'price-relief';
  const scope = relief &&
    <p className="evaluation-relief-note">
      <strong>物価高騰対策の交付金事業のみ</strong>　{dataset.projects.some(p => p.amounts.length)
        ? '交付金を含む事業全体の支出額を、資料の対象年度（事業の完了年度を含む）で集計しています。'
        : '年度ごとの支出額を確認できないため、実績・効果のみ掲載しています。'}
    </p>;
  const warning = integrity === 'sha256_unavailable' &&
    <p className="evaluation-warning-list" role="status">このブラウザではSHA-256を検証できません。バイト数・自治体コード・名称・件数と形式は確認済みです。</p>;
  return <>
    {costs && <div className="sankey-body evaluation-content" hidden={active !== 'costs'}>
      {scope}
      {warning}
      <ProjectCostSankey projects={dataset.projects} municipalityCode={code} municipalityName={name}
        panel={costs} onPanelChange={onPanelChange} />
    </div>}
    {search && <div className="sankey-body evaluation-content" hidden={active !== 'projects'}>
      {scope}
      {warning}
      <ProjectSearch code={code} name={name} dataset={dataset} search={search} relief={relief}
        active={active === 'projects'} onPanelChange={onPanelChange} />
      <p className="evaluation-muted evaluation-shard-note">自治体データ生成 {formatEvaluationTimestamp(dataset.generatedAt)} · {integrity === 'sha256_verified' ? 'SHA-256検証済み' : 'SHA-256未検証'}</p>
    </div>}
  </>;
}
