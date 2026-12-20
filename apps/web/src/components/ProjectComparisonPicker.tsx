'use client';

import { useState } from 'react';
import type { LocalGovBudget } from '@/types/budget';
import type { ProjectMatches } from '@/lib/projectNameSearch';
import { EvaluationScope } from './EvaluationScope';
import { ProjectAmount, ProjectPeriod, useProjectPreview, type PeriodProps } from './ProjectAmount';

export interface ComparisonPickerProps {
  codes: string[];
  eligible: Set<string>;
  budgets: Map<string, LocalGovBudget>;
  notice: string;
  onToggle: (code: string) => void;
  onOpen: () => void;
  onEnd: () => void;
}

export function ProjectComparisonPicker({ codes, eligible, budgets, notice, onToggle, onOpen, onEnd, unit, keyword, matches, onRetry,
  period, onPeriodChange, onPreview }: ComparisonPickerProps & PeriodProps & {
  unit: string;
  keyword: string;
  matches?: ProjectMatches | null;
  onRetry: () => void;
  onPreview: (code: string | null) => void;
}) {
  const preview = useProjectPreview(onPreview, period);
  const [limit, setLimit] = useState(20);
  const size = codes.length;
  const candidates = Array.from(eligible).slice(0, limit);
  const maximum = matches?.[candidates[0]]?.figure?.value ?? 0;
  return <>
    <section className="ev-picks" aria-label="比較する自治体">
      <div className="ev-pick-head">
        <strong>自治体を比較 <span aria-live="polite">{size} / 3</span></strong>
        <button type="button" className="text-button" onClick={onEnd}>比較を終了</button>
      </div>
      {size === 0 ? <p>地図や一覧から{unit}を2〜3団体選んでください。</p> :
        <div className="ev-picked">
          {codes.map((code, i) => {
            const region = budgets.get(code);
            const name = region?.name ?? code;
            return <button type="button" key={code} onClick={() => onToggle(code)}
              aria-label={`${name}を比較から外す`} title={`${region?.prefecture ?? ''}${name}を外す`}>
              <b>{i + 1}</b>{name}<span aria-hidden="true">×</span>
            </button>;
          })}
        </div>}
      {notice && <p role="status" className="ev-pick-notice">{notice}</p>}
      {size > 0 && <button type="button" className="ev-compare-open" aria-haspopup="dialog" disabled={size < 2} onClick={onOpen}>
        {size < 2 ? 'あと1団体を選択' : `${size}団体の事業を比較`}
      </button>}
    </section>
    <section className="budget-card ev-hits ev-candidates" aria-label="比較候補">
      <h3>{keyword ? `「${keyword}」` : '事業票のある' + unit}<span>{eligible.size}団体</span></h3>
      {keyword && matches && <ProjectPeriod period={period} onPeriodChange={onPeriodChange} />}
      {candidates.map((code) => {
        const region = budgets.get(code)!;
        const match = matches?.[code];
        const picked = codes.includes(code);
        return <button key={code} type="button" className={match ? 'ev-row ev-money-row' : 'ev-row'} aria-pressed={picked}
          {...(match && preview(code))} onClick={() => onToggle(code)}>
          <span className="ev-hit-place"><strong>{region.name}</strong>{code.length === 5 && <small> {region.prefecture}</small>}<EvaluationScope entry={region.evaluationCoverage} /></span>
          {match ? <>
            <ProjectAmount match={match} period={period} maximum={maximum} />
            <span className="ev-hit-action" aria-hidden="true">{picked ? '✓' : '＋'}</span>
          </> : <b>{picked ? '✓ 選択中' : '＋ 追加'}</b>}
        </button>;
      })}
      {eligible.size > limit && <button type="button" className="text-button" onClick={() => setLimit(limit + 20)}>続きを表示</button>}
      {keyword && !matches ? matches === null
        ? <p role="alert">事業名の索引を読み込めませんでした。<button type="button" className="text-button" onClick={onRetry}>再試行</button></p>
        : <p role="status">比較候補を検索中…</p>
        : !eligible.size && <p>比較できる事業票がありません。表示範囲や絞り込みを変えてください。</p>}
    </section>
  </>;
}
