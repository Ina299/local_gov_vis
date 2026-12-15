'use client';

import { useState } from 'react';
import type { LocalGovBudget } from '@/types/budget';
import { searchSpellings, type ProjectMatches } from '@/lib/projectNameSearch';

export interface ProjectSearchProps {
  keyword: string;
  projectMatches: ProjectMatches | null | undefined;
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

function Results({ keyword, projectMatches, regions, municipal, loadingMap, onScope, onSelect, onRetrySearch }: Props) {
  const [limit, setLimit] = useState(12);
  if (projectMatches === null) return <p role="alert">事業名の索引を読み込めませんでした。
    <button className="text-button" type="button" onClick={onRetrySearch}>再試行</button>
  </p>;
  if (!projectMatches || loadingMap) return <p role="status">全国の事業票を検索中…</p>;
  const variants = searchSpellings(keyword);
  const codes = Object.keys(projectMatches);
  const cities = codes.filter((code) => code.length === 5).length;
  const prefectures = codes.length - cities;
  const hits = regions.filter((b) => projectMatches[b.code])
    .sort((a, b) => projectMatches[b.code].count - projectMatches[a.code].count || a.code.localeCompare(b.code));
  const count = hits.reduce((sum, b) => sum + projectMatches[b.code].count, 0);

  return <section className="budget-card ev-hits" aria-label="全国の事業名検索結果">
    <h3 role="status">「{keyword}」<span>全国 {codes.length.toLocaleString()}団体</span></h3>
    {variants.length > 0 && <p className="ev-variants">表記揺れも検索　{variants.join(' ／ ')}</p>}
    {!!codes.length && <div className="ev-scopes" role="group" aria-label="検索結果の表示範囲">
      <button type="button" aria-pressed={municipal} onClick={() => onScope('muni')}>市区町村 {cities}</button>
      <button type="button" aria-pressed={!municipal} onClick={() => onScope('pref')}>都道府県 {prefectures}</button>
    </div>}
    {!hits.length ? <p>{codes.length
      ? `${municipal ? '市区町村' : '都道府県'}の事業名には一致しませんでした。表示範囲を切り替えてください。`
      : '一致する事業名がありません。短い語や、スペースで区切った複数の語で検索してみてください。'}</p> : <>
      <p className="ev-hit-summary">{hits.length.toLocaleString()}団体の事業票 {count.toLocaleString()}件</p>
      {hits.slice(0, limit).map(({ code, name, prefecture }) => {
        const { title, count: records } = projectMatches[code];
        return <button type="button" className="ev-row" key={code} onClick={() => onSelect(code)}>
          <span><strong>{name}</strong>{municipal && <small> {prefecture}</small>}
            <small title={title}>{title}</small>
          </span>
          <b>{records.toLocaleString()}件 ›</b>
        </button>;
      })}
      {hits.length > limit && <button type="button" className="text-button" onClick={() => setLimit(limit + 12)}>続きを表示</button>}
    </>}
    <p className="ev-hit-note">整理済みの事業票を年度別に数えます。検索結果にない自治体でも実施している場合があります。</p>
  </section>;
}

export function ProjectMapSearch(props: Props) {
  const { keyword, onSearch } = props;
  const [text, setText] = useState(keyword);
  return <>
    <form className="budget-card ev-intro ev-search" role="search" aria-label="全国の事業名を検索"
      onSubmit={(event) => { event.preventDefault(); if (text.trim()) onSearch(text); }}>
      <div className="ev-search-head">
        <h3><label htmlFor="ev-project">全国の事業名を検索</label></h3>
        {keyword && <button type="button" className="text-button" onClick={() => onSearch('')}>検索を解除</button>}
      </div>
      <div className="ev-search-bar">
        <input id="ev-project" type="search" placeholder="例　給食費 無償化" value={text} maxLength={100}
          autoComplete="off" enterKeyHint="search" onChange={(event) => setText(event.target.value)} />
        <button type="submit" disabled={!text.trim()}>検索</button>
      </div>
      {!keyword && <div className="ev-examples">
        {['給食費 無償化', '空き家対策', '移住促進'].map((word) =>
          <button type="button" key={word} onClick={() => onSearch(word)}>{word}</button>)}
      </div>}
      {!keyword && <p>複数の語はスペースで区切って検索できます。</p>}
    </form>
    {keyword && <Results {...props} />}
  </>;
}
