'use client';

import { useContext, useState } from 'react';
import type { LocalGovBudget } from '@/types/budget';
import { EvaluationScope } from './EvaluationScope';
import { ProjectAmount, ProjectPeriod, ProjectUnitContext, useProjectPreview, type PeriodProps } from './ProjectAmount';
import { FLOW_KIND_LABEL } from '@/lib/projectCostFlow';
import { rankProjects, searchSpellings, type ProjectMatches } from '@/lib/projectNameSearch';

export interface ProjectSearchProps extends PeriodProps {
  onStartComparison: () => void;
  keyword: string;
  projectMatches: ProjectMatches | null | undefined;
  onPreview: (code: string | null) => void;
  loadingMap: boolean;
  onSearch: (query: string) => void;
  onScope: (granularity: 'pref' | 'muni') => void;
  onRetrySearch: () => void;
}

interface Props extends ProjectSearchProps {
  municipal: boolean;
  regions: LocalGovBudget[];
  onSelect: (code: string) => void;
}

function Results({ keyword, projectMatches, regions, municipal, loadingMap, onScope, onSelect, onRetrySearch,
  period, onPeriodChange, onStartComparison, onPreview }: Props) {
  const [limit, setLimit] = useState(12);
  const preview = useProjectPreview(onPreview, period);
  const { populations } = useContext(ProjectUnitContext);
  const waiting = period.scale === 'perCapita' && populations == null;
  if (projectMatches === null) return <p role="alert">事業名の索引を読み込めませんでした。
    <button className="text-button" type="button" onClick={onRetrySearch}>再試行</button>
  </p>;
  if (!projectMatches || loadingMap) return <p role="status">全国の事業票を検索中…</p>;
  const variants = searchSpellings(keyword);
  const codes = Object.keys(projectMatches);
  const cities = codes.filter((code) => code.length === 5).length;
  const prefectures = codes.length - cities;
  const matchingRegions = regions.filter((b) => projectMatches[b.code]);
  const hits = matchingRegions.filter(b => !period.confirmedOnly || projectMatches[b.code].figure?.value != null)
    .sort((a, b) => rankProjects(projectMatches, a.code, b.code));
  const maximum = hits.length ? projectMatches[hits[0].code].figure?.value ?? 0 : 0;
  const withAmount = hits.filter((b) => projectMatches[b.code].figure?.value != null).length;

  return <section className="ev-hits" aria-label={`「${keyword}」の事業名検索結果`}>
    {!!codes.length && <div className="ev-scopes" role="group" aria-label="検索結果の表示範囲">
      <button type="button" aria-pressed={municipal} onClick={() => onScope('muni')}>市区町村 {cities}</button>
      <button type="button" aria-pressed={!municipal} onClick={() => onScope('pref')}>都道府県 {prefectures}</button>
    </div>}
    {!matchingRegions.length ? <p>{codes.length
      ? `${municipal ? '市区町村' : '都道府県'}の事業名には一致しませんでした。表示範囲を切り替えてください。`
      : '一致する事業名がありません。短い語や、スペースで区切った複数の語で検索してみてください。'}</p> : <>
      <ProjectPeriod period={period} onPeriodChange={onPeriodChange} />
      <div className="ev-amount-head">
        <p className="ev-hit-summary" role="status">{waiting ? `一致 ${matchingRegions.length}団体` : withAmount
          ? (period.scale === 'perCapita' ? '1人当たり' : FLOW_KIND_LABEL[period.kind]) + '順　' + withAmount + '/' + matchingRegions.length + '団体で確認'
          : (period.scale === 'perCapita' ? '算出不可 ' : '金額未確認 ') + matchingRegions.length + '団体'}</p>
        {hits.length >= 2 && <button type="button" className="text-button" onClick={onStartComparison}>選んで比較</button>}
      </div>
      {!hits.length && !waiting && <p>この条件で比較できる団体はありません。年度や区分を変えるか、絞り込みを解除してください。</p>}
      {hits.slice(0, limit).map(({ code, name, prefecture, evaluationCoverage }) =>
        <button key={code} className="ev-row ev-money-row" type="button" aria-haspopup="dialog"
          {...preview(code)}
          onClick={() => { onPreview(null); onSelect(code); }}>
          <span className="ev-hit-place"><strong>{name}</strong>{municipal && <small> {prefecture}</small>}<EvaluationScope entry={evaluationCoverage} /></span>
          <ProjectAmount match={projectMatches[code]} period={period} maximum={maximum} />
          <span className="ev-hit-action" aria-hidden="true">›</span>
        </button>)}
      {hits.length > limit && <button type="button" className="text-button" onClick={() => setLimit(limit + 12)}>続きを表示</button>}
    </>}
    {variants.length > 0 && <p className="ev-variants">表記揺れも検索　{variants.join(' ／ ')}</p>}
    {!!withAmount && <p className="ev-hit-note">{period.scale === 'perCapita' && period.year &&
      `1人当たりは${period.year + 1}年1月1日の住民基本台帳人口で算出しています。`}一致した個別事業の合計です。複数会計や会計未確認分を含み、会計全体の総括票は除きます。同じ事業の同額の再掲は一度だけ数え、金額が食い違う事業は除外します。事業範囲や収録率は自治体ごとに異なります。</p>}
  </section>;
}

export function ProjectMapSearch(props: Props) {
  const { keyword, onSearch } = props;
  const [text, setText] = useState(keyword);
  return <section className={keyword ? 'budget-card ev-search-results' : 'budget-card ev-intro'}>
    <form className="ev-search" role="search" method="get" aria-label="全国の事業名を検索"
      onSubmit={(event) => {
        event.preventDefault();
        // 初期表示直後に入力された文字も送れるよう、入力欄の現在値を使う。
        const query = new FormData(event.currentTarget).get('project');
        if (typeof query === 'string' && query.trim()) onSearch(query);
      }}>
      {/* JavaScript の起動前でも、共有URLと同じ形式で全国検索を開ける。 */}
      {(!keyword || props.municipal) && <input type="hidden" name="g" value="muni" />}
      {!keyword && <h3><label htmlFor="ev-project">全国の事業名を検索</label></h3>}
      <div className="ev-search-bar">
        <input id="ev-project" name="project" aria-label="全国の事業名を検索" type="search" required
          placeholder="例　給食費 無償化" defaultValue={keyword} maxLength={100}
          autoComplete="off" enterKeyHint="search" onChange={(event) => setText(event.target.value)} />
        <button type="submit">検索</button>
        {keyword && <button type="button" className="ev-clear" aria-label="検索を解除" onClick={() => onSearch('')}>解除</button>}
      </div>
      {!keyword && <div className="ev-examples">
        {['給食費 無償化', '空き家対策', '移住促進'].map((word) =>
          <button type="button" key={word} onClick={() => onSearch(word)}>{word}</button>)}
      </div>}
      {!keyword && <p>複数の語はスペースで区切って検索できます。</p>}
    </form>
    {keyword && text.trim() !== keyword && <p className="ev-applied">「{keyword}」の検索結果</p>}
    {keyword && <Results {...props} />}
  </section>;
}
