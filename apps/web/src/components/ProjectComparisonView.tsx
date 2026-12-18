'use client';

import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LocalGovBudget } from '@/types/budget';
import type { ProjectEvaluation } from '@/types/evaluation';
import type { ProjectComparison } from '@/lib/mapPanel';
import { createEvaluationRequest, loadEvaluationIndex, type EvaluationLoadState } from '@/lib/evaluationLoader';
import { loadProjectSheets, type LoadedProjects } from '@/lib/loadProjectSheets';
import { comparisonAmounts, comparisonProjects, comparisonYears, costSegments, sharedTopics } from '@/lib/projectComparison';
import { formatEvaluationAmount, formatEvaluationYear, safeEvaluationUrl } from '@/lib/evaluations';
import { includesTerms, normalizeSearch, searchSpellings, searchTerms } from '@/lib/projectNameSearch';
import { needsAmountReview } from '@/lib/projectReview';
import { formatAmount, formatShare } from '@/lib/format';
import { projectAmountIndex, type ProjectAmountIndex } from '@/lib/projectAmountIndex';
import { prepareHistory } from '@/lib/projectHistory';
import { ProjectCostHistory } from './ProjectCostHistory';
import { prepareProjectAmounts, totalFor, type AmountFilter, type ProjectAmountItem, type ProjectTotal } from '@/lib/projectAmounts';
import { FLOW_KIND_LABEL, type FlowKind } from '@/lib/projectCostFlow';
import { formatFigure, perPerson, populationBasis, projectFigure, type ProjectFigure } from '@/lib/projectUnits';
import { ProjectUnitContext, ProjectUnitSwitch } from './ProjectAmount';
import { ProjectBreakdown } from './ProjectBreakdown';
import { MapDialog } from './MapDialog';

type Load = EvaluationLoadState<LoadedProjects>;

/** 索引は一度だけ読み、各団体の検証結果を独立して反映する。閉じたら取得とWorkerを止める。 */
function useComparisonData(codes: string[]) {
  const [loads, setLoads] = useState<Record<string, Load>>({});
  const [requested, setRequested] = useState(codes);
  useEffect(() => {
    const controller = new AbortController();
    let index: ReturnType<typeof loadEvaluationIndex> | undefined;
    const cancel = requested.map((code) => createEvaluationRequest<LoadedProjects>().run(async (signal) => {
      const scope = code.length === 2 ? 'prefecture' : 'municipal';
      index ??= loadEvaluationIndex(controller.signal, fetch, scope);
      return loadProjectSheets(await index, code.padEnd(5, '0'), signal);
    }, (load) => setLoads((prev) => ({ ...prev, [code]: load }))));
    return () => {
      controller.abort();
      for (const stop of cancel) stop();
    };
  }, [requested]);
  const loading = codes.some((code) => !loads[code] || loads[code].status === 'loading');
  const failed = codes.filter((code) => loads[code]?.status === 'error');
  return { loads, loading, failed, retry: () => setRequested(failed) };
}

function ticketYear(p: ProjectEvaluation) {
  if (p.initialBudget) return `当初予算 ${formatEvaluationYear(p.initialBudget.fiscalYear)}`;
  if (p.evaluationYear) return `評価 ${formatEvaluationYear(p.evaluationYear)}`;
  if (p.evaluatedFiscalYear) return `対象 ${formatEvaluationYear(p.evaluatedFiscalYear)}`;
  return '年度不明';
}

const PAGE_SIZE = 30;

/** 「事業」など数千件に一致する語でも、表の初期表示で全件の option を作らない。 */
function TicketFinder({ name, choices, selected, onChoose }: {
  name: string;
  choices: ProjectEvaluation[];
  selected: ProjectEvaluation;
  onChoose: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const filtered = useMemo(() => {
    const terms = searchTerms(keyword);
    return !open || !terms.length ? choices : choices.filter((p) => includesTerms(normalizeSearch(
      [p.projectName, p.department, p.projectCode, p.evaluationYear, p.evaluatedFiscalYear, p.initialBudget?.fiscalYear].join(' ')
    ), terms));
  }, [choices, keyword, open]);
  const close = () => { setOpen(false); setKeyword(''); setLimit(PAGE_SIZE); };
  const title = `${name}の事業票を選ぶ`;
  return <>
    <button type="button" className="ev-ticket-options" aria-haspopup="dialog" aria-label={title}
      onClick={() => setOpen(true)}>{choices.length.toLocaleString()}件から選ぶ</button>
    {open && <MapDialog label={title} onClose={close}>
      <div className="modal-head ev-compare-head">
        <h3>{title}</h3>
        <button type="button" className="modal-close" aria-label="比較表に戻る" onClick={close}>×</button>
      </div>
      <div className="ev-compare-tools">
        <div className="ev-search-bar">
          <input type="search" aria-label="事業票の候補を絞り込む" placeholder="事業名、担当、年度でさらに絞り込む"
            maxLength={100} value={keyword} onChange={(e) => { setKeyword(e.target.value); setLimit(PAGE_SIZE); }} />
        </div>
        <p role="status">{choices.length.toLocaleString()}件中 {filtered.length.toLocaleString()}件が該当</p>
      </div>
      <div className="sankey-body ev-ticket-list">
        {filtered.slice(0, limit).map((p) => <button key={p.id} type="button" className="ev-row" aria-pressed={selected.id === p.id}
          onClick={() => { onChoose(p.id); close(); }}>
          <span><strong>{p.projectName}</strong><small>{ticketYear(p)}　{p.department} {p.projectCode}</small></span>
          <b>{selected.id === p.id ? '選択中' : '選ぶ'}</b>
        </button>)}
        {!filtered.length && <p>該当する票がありません。語句を短くしてみてください。</p>}
        {filtered.length > limit && <button type="button" className="text-button"
          onClick={() => setLimit(limit + PAGE_SIZE)}>次の{Math.min(PAGE_SIZE, filtered.length - limit)}件を表示</button>}
      </div>
    </MapDialog>}
  </>;
}

function Ticket({ name, load, choices, selected, onChoose }: {
  name: string;
  load?: Load;
  choices: ProjectEvaluation[];
  selected?: ProjectEvaluation;
  onChoose: (id: string) => void;
}) {
  if (!load || load.status === 'loading') return <span>読み込み中…</span>;
  if (load.status === 'error') return <span role="alert">{load.message}</span>;
  if (!load.value.shard) return <>事業票が未収録です</>;
  if (!selected) return <>該当する事業票がありません</>;
  return <>
    <strong>{selected.projectName}</strong>
    <small>{ticketYear(selected)}
      {selected.evaluationYear && selected.evaluatedFiscalYear ? ` ／ 対象 ${selected.evaluatedFiscalYear}年度` : ''}
      {selected.extractionStatus === 'partial' && <> <span className="ev-partial">一部抽出</span></>}
    </small>
    {selected.department && <small>{selected.department}</small>}
    {selected.projectCode && <small>事業番号 {selected.projectCode}</small>}
    {selected.initialBudget && <small>{selected.initialBudget.account}・{selected.initialBudget.category}・{selected.initialBudget.item}</small>}
    {choices.length > PAGE_SIZE ? <TicketFinder name={name} selected={selected} choices={choices} onChoose={onChoose} />
      : choices.length > 1 && <label className="ev-ticket-options">
        <span>{choices.length.toLocaleString()}件から選ぶ</span>
        <select aria-label={`${name}の事業票`} value={selected.id} onChange={(e) => onChoose(e.target.value)}>
          {choices.map((p, i) => <option value={p.id} key={p.id}>{i + 1}. {ticketYear(p)}　{p.projectName} {p.department}</option>)}
        </select>
      </label>}
  </>;
}

function TicketAmounts({ project }: { project: ProjectEvaluation }) {
  const unit = useContext(ProjectUnitContext);
  const years = Array.from(new Set(project.amounts.map((a) => a.fiscalYear))).sort((a, b) => (b ?? 0) - (a ?? 0));
  const figures = years.flatMap((year) => (['actual', 'budget'] as const).flatMap((kind) =>
    comparisonAmounts(project, kind, year).map((a, i) => <p key={`${year}-${kind}-${i}`}>
      <small>{formatEvaluationYear(year)} {kind === 'budget' && project.initialBudget ? '当初予算額' : FLOW_KIND_LABEL[kind]}</small>
      {formatEvaluationAmount(a.amountYen)}
      {needsAmountReview(project.municipalityCode, kind, year, a.amountYen)
        ? <small className="ev-review">歳出総額を超えるため集計外</small>
        : unit.scale === 'perCapita' && unit.populations && year && a.amountYen != null &&
        <small>{formatFigure(projectFigure({ year, yen: a.amountYen }, project.municipalityCode, unit))}</small>}
    </p>)));
  return figures.length ? <details><summary>この票の金額</summary>{figures}</details> : null;
}

function Ratings({ project }: { project: ProjectEvaluation }) {
  return project.ratings.length ? project.ratings.map((r, i) => <div className="ev-compare-rating" key={i}>
    <small>{r.kind === 'external' ? '外部評価' : '自己評価'} ・ {r.label}</small>
    <strong>{r.value}</strong>
    {r.scale && <small>尺度　{r.scale}</small>}
  </div>) : <Missing />;
}

function Sources({ project }: { project: ProjectEvaluation }) {
  const urls = new Set(project.evidence.map((e) => safeEvaluationUrl(e.sourceUrl)).filter((url): url is string => !!url));
  return <>
    {urls.size ? Array.from(urls).map((url, i) => <a href={url} key={url} rel="noopener noreferrer" target="_blank">
      原資料{urls.size > 1 && ` ${i + 1}`} ↗
    </a>) : <Missing />}
    {project.warnings.length > 0 && <details><summary>抽出時の注意 {project.warnings.length}件</summary>
      {project.warnings.map((warning, i) => <p key={i}>{warning}</p>)}
    </details>}
  </>;
}

/** 幅の狭い比較列でも丸めずに表示し、数字の途中で折り返さない。 */
function ComparisonAmount({ yen, figure, year }: { yen: number; figure: ProjectFigure; year: number }) {
  if (figure.scale === 'perCapita') return <>
    <strong>{formatFigure(figure)}</strong>
    <small>{formatEvaluationAmount(yen)}{figure.population && <> <span title={populationBasis(year, figure.population)}>÷ {figure.population.toLocaleString('ja-JP')}人</span></>}</small>
  </>;
  const value = formatEvaluationAmount(yen);
  if (yen < 1e8) return <strong>{value}</strong>;
  const groups = [1e12, 1e8, 1e4, 1].map((unit, i) => {
    const n = Math.floor(yen / unit) % 10000;
    return n ? n + ['兆', '億', '万', ''][i] : '';
  }).filter(Boolean);
  return <strong className="ev-large-amount" title={value}>
    <span>{value}</span>
    <span>{groups.map((part, i) => <span key={i}>{part}{i === groups.length - 1 && '円'}</span>)}</span>
  </strong>;
}

/** 棒全体の長さは同じ年度・区分の最大値に対する比。色は自治体ごとの金額順位。 */
function Composition({ items, total, figure, maximum, onChoose }: {
  items: ProjectAmountItem[];
  total: ProjectTotal;
  figure: ProjectFigure;
  maximum: number;
  onChoose: (project: ProjectEvaluation) => void;
}) {
  const [active, setActive] = useState<number>();
  const parts = costSegments(items, total.yen ?? 0);
  const value = (yen: number) => figure.scale === 'total' ? formatAmount(yen)
    : figure.population ? perPerson(yen / figure.population) : '';
  return <>
    {!!parts.length && <div className="ev-composition">
      {figure.value !== null && maximum > 0 && <div className="ev-total-bar" aria-hidden="true">
        <div style={{ width: 100 * figure.value / maximum + '%' }}>
          {parts.map(({ share }, i) => <i key={i} data-part={i} style={{
            width: 100 * share + '%', opacity: active == null || active === i ? 1 : .45,
          }} />)}
        </div>
      </div>}
      {parts.map(({ project, share, label, yen }, i) => {
        const detail = <><span className="ev-part-label">{label}</span>
          <span className="ev-part-value">{value(yen)} <b>{formatShare(share)}</b></span></>;
        return project ? <button type="button" className="ev-part" data-part={i} key={project.id}
          title={`${label}　${formatEvaluationAmount(yen)}`} onClick={() => onChoose(project)}
          onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(undefined)}
          onFocus={() => setActive(i)} onBlur={() => setActive(undefined)}>
          {detail}
        </button> : <div key="rest" className="ev-part" data-part={i}>{detail}</div>;
      })}
    </div>}
    <ProjectBreakdown items={items} total={total} onChoose={onChoose} />
  </>;
}

function HistoryLink({ projects, project, year, index }: {
  index: ProjectAmountIndex;
  projects: ProjectEvaluation[];
  project: ProjectEvaluation;
  year?: number;
}) {
  const [open, setOpen] = useState(false);
  const forProject = useMemo(() => prepareHistory(projects, index), [projects, index]);
  const history = forProject(project);
  if (history.years.length < 2) return null;
  const title = `${project.municipalityName}　${project.projectName}`;
  return <>
    <button className="text-button ev-history-link" type="button" onClick={() => setOpen(true)} aria-haspopup="dialog">
      年度推移 ›
    </button>
    {open && <MapDialog label={title} onClose={() => setOpen(false)}>
      <div className="modal-head ev-compare-head">
        <h3>{title}</h3>
        <button type="button" className="modal-close" aria-label="比較表に戻る" onClick={() => setOpen(false)}>×</button>
      </div>
      <div className="sankey-body">
        <ProjectCostHistory history={history} initialYear={year} defaultOpen />
      </div>
    </MapDialog>}
  </>;
}

function Missing() {
  return <span className="ev-compare-missing">未取得</span>;
}

interface Props {
  selection: ProjectComparison;
  budgets: Map<string, LocalGovBudget>;
  onChange: (selection: ProjectComparison) => void;
}

export function ProjectComparisonView({ selection, budgets, onChange }: Props) {
  const { codes, records, query } = selection;
  const unit = useContext(ProjectUnitContext);
  const perCapita = unit.scale === 'perCapita';
  const { loads, loading, failed, retry } = useComparisonData(codes);
  const groups = useMemo(() => codes.map((code) => {
    const load = loads[code];
    return load?.status === 'ready' ? load.value.shard?.dataset.projects ?? [] : [];
  }), [codes, loads]);
  const choices = useMemo(() => groups.map((ps) => comparisonProjects(ps, query)), [groups, query]);
  const indices = useMemo(() => groups.map(projectAmountIndex), [groups]);
  const measure = useMemo(() => groups.map((ps, i) => prepareProjectAmounts(ps, indices[i])), [groups, indices]);
  const summaries = useMemo(() => choices.map((ps, i) => measure[i](ps)), [choices, measure]);
  const { options, year, kind } = useMemo(() =>
    comparisonYears(summaries.map((s) => s.totals), selection.year, selection.kind), [summaries, selection.year, selection.kind]);
  const rows = useMemo(() => {
    const kinds: FlowKind[] = kind === 'actual' ? ['actual', 'budget'] : ['budget', 'actual'];
    const years = year === 'all' ? options : [year];
    return years.flatMap((fy) => kinds.flatMap((type) => {
      const filter = { year: fy, kind: type };
      const cells = summaries.map((s, i) => {
        const total = totalFor(s.totals, filter);
        return { total, figure: projectFigure(total, codes[i], unit), items: s.breakdown(filter) };
      });
      if (!cells.some((c) => c.total) && (year === 'all' || type !== kind)) return [];
      const maximum = Math.max(...cells.map((c) => c.figure.value ?? 0));
      return [{ ...filter, cells, maximum }];
    }));
  }, [summaries, options, year, kind, codes, unit]);
  const selected = choices.map((ps, i) => ps.find((p) => p.id === records[codes[i]])
    ?? rows.find((r) => r.cells[i].items.length)?.cells[i].items[0].project ?? ps[0]);
  const search = (text: string, period: AmountFilter = {}) =>
    onChange({ ...selection, query: text.trim(), year: period.year, kind: period.kind, records: {} });
  const choose = (code: string, id: string) => onChange({ ...selection, records: { ...records, [code]: id } });
  const variants = searchSpellings(query);
  const found = selected.filter(Boolean).length;
  const suggest = !loading && found < codes.length;
  const suggestions = useMemo(() => suggest ? sharedTopics(groups, measure) : [], [groups, suggest, measure]);
  const unverified = Object.values(loads).some((load) => load.status === 'ready' && load.value.shard?.integrity === 'sha256_unavailable');
  const name = (code: string) => budgets.get(code)?.name ?? code;

  const row = (label: string, cell: (p: ProjectEvaluation) => ReactNode) => <tr>
    <th scope="row">{label}</th>
    {codes.map((code, i) => {
      const p = selected[i];
      return <td key={code}>{p ? cell(p) : '—'}</td>;
    })}
  </tr>;

  return <>
    <div className="ev-compare-tools">
      <form key={query} role="search" aria-label="比較する事業名を検索"
        onSubmit={(e) => { e.preventDefault(); search(String(new FormData(e.currentTarget).get('topic') ?? '')); }}>
        <div className="ev-search-bar">
          <input name="topic" type="search" defaultValue={query} maxLength={100} aria-label="比較する事業名"
            autoComplete="off" enterKeyHint="search" placeholder="事業名で絞り込む" />
          <button type="submit">検索</button>
        </div>
        <ProjectUnitSwitch />
        {options.length > 0 && <label><span className="ev-year-label">金額の年度</span>
          <select aria-label="金額の年度" value={year} onChange={(e) => onChange({ ...selection, year: e.target.value === 'all' ? 'all' : Number(e.target.value) })}>
            <option value="all">全年度</option>
            {options.map((y) => <option key={y} value={y}>{y}年度</option>)}
          </select>
        </label>}
        {query && <button className="text-button" type="button" onClick={() => search('')}>テーマ<span className="ev-theme-long">を選び直す</span><span className="ev-theme-short">変更</span></button>}
      </form>
      {loading && <p role="status">事業票を読み込んでいます…</p>}
      {failed.length > 0 && <p role="alert">{failed.map(name).join('・')}の事業票を読み込めませんでした。
        <button type="button" disabled={loading} className="text-button" onClick={retry}>再試行</button>
      </p>}
      {unverified && <p>このブラウザではSHA-256を検証できません。バイト数・自治体・件数と形式は確認済みです。</p>}
      {query && <p role="status">一致 {found} / {codes.length}団体
        {found > 0 && rows.length > 0 && <span className="ev-rank-hint">棒の長さは合計額、色は各団体の金額順。割合は検索結果の合計に対する比率です。</span>}
        {variants.length > 0 && `　表記揺れも検索（${variants.join(' ／ ')}）`}
      </p>}
      {query && suggestions.length > 0 && <div className="ev-examples">
        <span>共通のテーマ</span>
        {suggestions.map(({ topic }) => <button type="button" key={topic} onClick={() => search(topic)}>{topic}</button>)}
      </div>}
    </div>
    <div key={query} className="sankey-body ev-compare-body" tabIndex={0} aria-label="事業の比較表">
      <table className="ev-compare-table" aria-label="事業費と評価内容" data-size={codes.length}>
        <thead><tr>
          <th scope="col">自治体</th>
          {codes.map((code, i) => <th key={code} scope="col">
            <b>{i + 1}</b>{name(code)}{code.length === 5 && <small>{budgets.get(code)?.prefecture}</small>}
          </th>)}
        </tr></thead>
        <tbody>
          {!query ? <>
            <tr><td className="ev-compare-guidance" colSpan={codes.length + 1}>
              {suggestions.length > 0 ? <><strong>共通のテーマから選ぶ</strong>
                同じ年度・区分で金額を確認できた事業を集計しました。テーマを選ぶと内訳と事業票を比較できます。
                {perCapita && '1人当たりは各年度内の1月1日の住民基本台帳人口を使用しています。'}</> :
                '比較したい事業名を入力してください。複数の語はスペースで区切れます。'}
            </td></tr>
            {suggestions.map(({ topic, amounts, year: fy, kind: type }) => <tr className="ev-compare-topic" key={topic}>
              <th scope="row"><button type="button" onClick={() => search(topic, { year: fy, kind: type })}>{topic} <span aria-hidden="true">›</span></button>
                {fy && <small>{fy}年度 {FLOW_KIND_LABEL[type]}</small>}
              </th>
              {codes.map((code, i) => {
                const { total, matched } = amounts[i];
                return <td key={code}>{total?.yen != null ? <ComparisonAmount yen={total.yen} year={total.year} figure={projectFigure(total, code, unit)} /> :
                  <span className="ev-compare-missing">{matched ? '金額未確認' : '該当なし'}</span>}</td>;
              })}
            </tr>)}
          </> : <>
            {found > 0 && rows.map(({ year: fy, kind: type, cells, maximum }) =>
              <tr className={`ev-compare-${type}${type === kind ? ' ev-compare-primary' : ''}`} key={`${query}-${type}-${fy}`}>
                <th scope="row">{FLOW_KIND_LABEL[type]}{perCapita ? <small>1人当たり</small> : '合計'}<small>{formatEvaluationYear(fy)}</small></th>
                {codes.map((code, i) => {
                  const { total, figure, items } = cells[i];
                  return <td key={code}>
                    {total?.yen != null ? <>
                      <div className="ev-figure"><ComparisonAmount yen={total.yen} year={fy} figure={figure} /></div>
                      <Composition items={items} total={total} figure={figure} maximum={maximum} onChoose={(p) => {
                        choose(code, p.id);
                        requestAnimationFrame(() => document.getElementById(`ev-ticket-${code}`)?.focus());
                      }} />
                    </> : <span className="ev-figure ev-compare-missing">{selected[i] ? '金額未確認' : '—'}</span>}
                    {!!total?.review && <small className="ev-review">歳出総額を超える{total.review}事業を除外</small>}
                    {!!total?.excluded && <small>金額不一致の{total.excluded}事業を除外</small>}
                  </td>;
                })}
              </tr>)}
            {found > 0 && <tr><td className="ev-compare-guidance" colSpan={codes.length + 1}>
              {rows.length ? '事業名が一致し、金額を確認できた分だけを合計しました。未確認は0円と区別しています。'
                : '年度と金額を確認できた事業がありません。'}
              {perCapita && '1人当たりは各年度内の1月1日の住民基本台帳人口で算出しています。'}
              下の事業票を切り替えても合計は変わりません。
            </td></tr>}
            <tr><th scope="row">事業票の詳細</th>{codes.map((code, i) => <td key={code} tabIndex={-1} id={`ev-ticket-${code}`}>
              <Ticket load={loads[code]} name={name(code)} choices={choices[i]} selected={selected[i]}
                onChoose={(id) => choose(code, id)} />
              {selected[i] && <>
                <HistoryLink index={indices[i]} projects={groups[i]} project={selected[i]} year={year === 'all' ? undefined : year} />
                <TicketAmounts project={selected[i]} />
              </>}
            </td>)}</tr>
            {found > 0 && <>
              {row('自治体の評価', (p) => <Ratings project={p} />)}
              {row('目的・内容', (p) => p.purpose || p.activities
                ? <>{p.purpose && <p>{p.purpose}</p>}{p.activities && <p>{p.activities}</p>}</> : <Missing />)}
              {row('成果・指標', (p) => p.outcomes || p.indicators.length
                ? <>{p.outcomes && <p>{p.outcomes}</p>}{p.indicators.map((ind, i) => <p key={i}>
                  {ind.name}（{formatEvaluationYear(ind.fiscalYear)}）
                  <small>目標 {ind.target ?? '未取得'} ／ 実績 {ind.actual ?? '未取得'} {ind.unit}</small>
                </p>)}</> : <Missing />)}
              {row('出典', (p) => <Sources project={p} />)}
            </>}
          </>}
        </tbody>
      </table>
      {query && <p className="ev-compare-note">同じ事業の同額の再掲は一度だけ計上します。金額の年度と評価年度は別です。事業範囲や収録率、評価基準は自治体ごとに異なります。</p>}
    </div>
  </>;
}
