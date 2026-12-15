'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LocalGovBudget } from '@/types/budget';
import type { ProjectEvaluation } from '@/types/evaluation';
import type { ProjectComparison } from '@/lib/mapPanel';
import { createEvaluationRequest, loadEvaluationIndex, type EvaluationLoadState } from '@/lib/evaluationLoader';
import { loadProjectSheets, type LoadedProjects } from '@/lib/loadProjectSheets';
import { comparisonAmounts, comparisonProjects, comparisonYears, sharedTopics } from '@/lib/projectComparison';
import { formatEvaluationAmount, formatEvaluationYear, safeEvaluationUrl } from '@/lib/evaluations';
import { includesTerms, normalizeSearch, searchSpellings, searchTerms } from '@/lib/projectNameSearch';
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
  const { loads, loading, failed, retry } = useComparisonData(codes);
  const groups = useMemo(() => codes.map((code) => {
    const load = loads[code];
    return load?.status === 'ready' ? load.value.shard?.dataset.projects ?? [] : [];
  }), [codes, loads]);
  const choices = useMemo(() => groups.map((ps) => comparisonProjects(ps, query)), [groups, query]);
  const selected = choices.map((ps, i) => ps.find((p) => p.id === records[codes[i]]) ?? ps[0]);
  const { preferred, options } = comparisonYears(selected);
  const year = selection.year === 'all' || (selection.year && options.includes(selection.year)) ? selection.year : preferred;
  const years: (number | null)[] = year === 'all' ? [...options] : [year];
  if (year === 'all' && selected.some((p) => p?.amounts.some((a) => a.fiscalYear === null))) years.push(null);
  const search = (text: string) => onChange({ ...selection, query: text.trim(), year: undefined, records: {} });
  const variants = searchSpellings(query);
  const found = selected.filter(Boolean).length;
  const suggest = !loading && found < codes.length;
  const suggestions = useMemo(() => suggest ? sharedTopics(groups) : [], [groups, suggest]);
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
        {options.length > 0 && <label>金額の年度
          <select value={year} onChange={(e) => onChange({ ...selection, year: e.target.value === 'all' ? 'all' : Number(e.target.value) })}>
            <option value="all">全年度</option>
            {options.map((y) => <option key={y} value={y}>{y}年度</option>)}
          </select>
        </label>}
        {query && <button className="text-button" type="button" onClick={() => search('')}>テーマを選び直す</button>}
      </form>
      {loading && <p role="status">事業票を読み込んでいます…</p>}
      {failed.length > 0 && <p role="alert">{failed.map(name).join('・')}の事業票を読み込めませんでした。
        <button type="button" disabled={loading} className="text-button" onClick={retry}>再試行</button>
      </p>}
      {unverified && <p>このブラウザではSHA-256を検証できません。バイト数・自治体・件数と形式は確認済みです。</p>}
      {query && <p role="status">一致 {found} / {codes.length}団体
        {variants.length > 0 && `　表記揺れも検索（${variants.join(' ／ ')}）`}
      </p>}
      {query && suggestions.length > 0 && <div className="ev-examples">
        <span>共通のテーマ</span>
        {suggestions.map(({ topic }) => <button type="button" key={topic} onClick={() => search(topic)}>{topic}</button>)}
      </div>}
    </div>
    <div className="sankey-body ev-compare-body" tabIndex={0} aria-label="事業の比較表">
      <table className="ev-compare-table" aria-label="事業費と評価内容" data-size={codes.length}>
        <thead><tr>
          <th scope="col">自治体</th>
          {codes.map((code, i) => <th key={code} scope="col">
            <b>{i + 1}</b>{name(code)}{code.length === 5 && <small>{budgets.get(code)?.prefecture}</small>}
          </th>)}
        </tr></thead>
        <tbody>
          {!query ? <>
            <tr><th scope="row">収録事業票</th>
              {codes.map((code, i) => <td key={code}>
                {groups[i].length ? <strong>{groups[i].length.toLocaleString()}件</strong> : '—'}
              </td>)}
            </tr>
            <tr><td className="ev-compare-guidance" colSpan={codes.length + 1}>
              {suggestions.length > 0 ? <><strong>共通のテーマから選ぶ</strong>
                テーマを選ぶと、各団体の該当する事業票を比較できます。</> :
                '比較したい事業名を入力してください。複数の語はスペースで区切れます。'}
            </td></tr>
            {suggestions.map(({ topic, counts }) => <tr className="ev-compare-topic" key={topic}>
              <th scope="row"><button type="button" onClick={() => search(topic)}>{topic} <span aria-hidden="true">›</span></button></th>
              {codes.map((code, i) => <td key={code}>{counts[i] ? counts[i].toLocaleString() + '件' : '該当なし'}</td>)}
            </tr>)}
          </> : <>
            <tr><th scope="row">事業票</th>{codes.map((code, i) => <td key={code}>
              <Ticket load={loads[code]} name={name(code)} choices={choices[i]} selected={selected[i]}
                onChoose={(id) => onChange({ ...selection, records: { ...records, [code]: id } })} />
            </td>)}</tr>
            {found > 0 && <>
              {(['actual', 'budget'] as const).map((kind) => (years.length ? years : [null]).map((y) => {
                const amounts = selected.map((p) => p ? comparisonAmounts(p, kind, y) : []);
                if (years.length > 1 && !amounts.some((a) => a.length)) return null;
                return <tr className={`ev-compare-${kind}`} key={`${kind}-${y}`}>
                  <th scope="row">{kind === 'actual' ? '決算額' : '予算額'}{years.length > 0 && <small>{formatEvaluationYear(y)}</small>}</th>
                  {codes.map((code, i) => <td key={code}>
                    {amounts[i].length ? amounts[i].map((a, j) => <strong key={j}>
                      {kind === 'budget' && selected[i]?.initialBudget && <small>当初予算</small>}
                      {formatEvaluationAmount(a.amountYen)}
                    </strong>) : selected[i] ? <Missing /> : '—'}
                  </td>)}
                </tr>;
              }))}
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
      {query && <p className="ev-compare-note">各団体の事業票を1件ずつ表示します。金額の年度と評価年度は別です。事業範囲や評価基準は自治体ごとに異なります。未取得は資料に記載がない場合も含み、0円を意味しません。</p>}
    </div>
  </>;
}
