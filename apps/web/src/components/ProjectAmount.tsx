import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { formatFigure, loadProjectPopulations, populationBasis, type Populations } from '@/lib/projectUnits';
import type { MapScale } from '@/types/budget';
import { formatEvaluationAmount } from '@/lib/evaluations';
import { FLOW_KIND_LABEL, type FlowKind } from '@/lib/projectCostFlow';
import type { AmountFilter, AmountOptions } from '@/lib/projectAmounts';
import type { ProjectMatch } from '@/lib/projectNameSearch';

/** 総額の共有URLや財政地図の単位を変えず、事業の地図と比較表だけを一緒に切り替える。 */
export function useProjectUnit() {
  const [scale, setScale] = useState<MapScale>('total');
  const [populations, setPopulations] = useState<Populations | null>();
  useEffect(() => {
    if (scale !== 'perCapita' || populations !== undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); setPopulations(null); }, 30_000);
    loadProjectPopulations(controller.signal).then((data) => {
      if (!controller.signal.aborted) setPopulations(data);
    }).catch(() => {
      if (!controller.signal.aborted) setPopulations(null);
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [scale, populations]);
  return useMemo(() => ({ scale, setScale, populations, retry: () => setPopulations(undefined) }),
    [scale, populations]);
}

export const ProjectUnitContext = createContext<ReturnType<typeof useProjectUnit>>({
  scale: 'total', setScale: () => {}, populations: undefined, retry: () => {},
});

export function ProjectUnitSwitch() {
  const { scale, setScale, populations, retry } = useContext(ProjectUnitContext);
  return <>
    <div className="comparison-segmented ev-unit" role="group" aria-label="事業費の表示単位">
      {(['total', 'perCapita'] as const).map((key) => <button key={key} type="button"
        aria-pressed={scale === key} className={scale === key ? 'active' : ''}
        onClick={() => setScale(key)}>{key === 'total' ? '総額' : '1人当たり'}</button>)}
    </div>
    {scale === 'perCapita' && (populations === undefined ? <small role="status">人口を読み込み中…</small>
      : populations === null && <small role="alert">人口を取得できませんでした。
        <button type="button" className="text-button" onClick={retry}>再試行</button></small>)}
  </>;
}

/** 全国検索から開いた事業票でも、地図で選択中の金額年度を使う。 */
export const MapProjectPeriod = createContext<AmountOptions | undefined>(undefined);

export interface PeriodProps {
  period: AmountOptions;
  onPeriodChange: (filter: AmountFilter) => void;
}

export function useProjectPreview(onPreview: (code: string | null) => void, period: AmountOptions) {
  const focused = useRef<string | null>(null);
  useEffect(() => {
    focused.current = null;
    return () => onPreview(null);
  }, [period, onPreview]);
  return (code: string) => ({
    onPointerEnter: (e: React.PointerEvent<HTMLButtonElement>) => { if (e.pointerType !== 'touch') onPreview(code); },
    onPointerLeave: () => onPreview(focused.current),
    onFocus: (e: React.FocusEvent<HTMLButtonElement>) => {
      if (e.currentTarget.matches(':focus-visible')) { focused.current = code; onPreview(code); }
    },
    onBlur: () => { focused.current = null; onPreview(null); },
  });
}

function ConfirmedOnly({ period, onPeriodChange }: PeriodProps) {
  return <label className="ev-confirmed">
    <input type="checkbox" checked={!!period.confirmedOnly}
      onChange={e => onPeriodChange({ year: period.year, kind: period.kind, confirmedOnly: e.target.checked })} />
    {period.scale === 'perCapita' ? '1人当たりを算出できる団体のみ' : '金額を確認できる団体のみ'}
  </label>;
}

export function ProjectPeriod({ period, onPeriodChange }: PeriodProps) {
  const { year, kind, byKind, years, confirmedOnly } = period;
  const { scale, populations } = useContext(ProjectUnitContext);
  if (!byKind.actual.size && !byKind.budget.size) {
    return <>
      <p className="ev-amount-empty">年度を特定できる決算額・予算額がありません。事業票は閲覧できます。</p>
      {confirmedOnly && <ConfirmedOnly period={period} onPeriodChange={onPeriodChange} />}
    </>;
  }
  const available = year !== undefined && years.includes(year);
  return <><div className="ev-period">
    <div className="comparison-segmented" role="group" aria-label="金額の区分">
      {(['actual', 'budget'] as const).map((key: FlowKind) => <button type="button" key={key}
        aria-pressed={key === kind} className={key === kind ? 'active' : ''}
        disabled={!byKind[key].size} onClick={() => {
          if (kind !== key) onPeriodChange({ kind: key, confirmedOnly, year: year && byKind[key].has(year) ? year : undefined });
        }}>{FLOW_KIND_LABEL[key]}</button>)}
    </div>
    <select aria-label="金額の年度" disabled={!years.length} value={year ?? ''}
      onChange={(e) => onPeriodChange({ kind, confirmedOnly, year: Number(e.target.value) })}>
      {!available && <option value={year ?? ''}>{year ? year + '年度（0団体）' : '年度なし'}</option>}
      {years.map((y) => <option value={y} key={y}>{y}年度（{scale === 'perCapita' && populations == null ? '—' : byKind[kind].get(y)}団体）</option>)}
    </select>
    <ProjectUnitSwitch />
    {scale === 'perCapita' && populations && year && !populations[year] &&
      <small className="ev-no-population">{year}年度の人口は未収録です。年度を変えるか総額を選んでください。</small>}
  </div>
    <ConfirmedOnly period={period} onPeriodChange={onPeriodChange} />
  </>;
}

export function ProjectAmount({ match, period, maximum }: {
  match: ProjectMatch;
  period: AmountOptions;
  maximum: number;
}) {
  const { total, totals, figure } = match;
  const title = total?.title ?? match.title;
  const otherYear = totals?.some((t) => t.kind === period.kind && t.yen !== null);
  const missing = total?.summaries && !total.projects ? '会計総括・集計外' : total?.review ? '要確認・集計外' : total?.excluded ? '金額不一致' : otherYear ? '他年度のみ'
    : totals?.some((t) => t.yen !== null) ? (period.kind === 'actual' ? '予算額のみ' : '決算額のみ') : '金額未確認';
  return <span className="ev-row-amount">
    {total?.yen != null && figure ? <>
      <b title={figure.population ? formatEvaluationAmount(total.yen) + ' ÷ ' + populationBasis(total.year, figure.population) : undefined}>
        {formatFigure(figure)}
      </b>
      <small title={title}>{total.projects > 1 ? `${total.projects}事業の合計` : title}</small>
      {!!total.summaries && <small>会計総括{total.summaries}票を除外</small>}
      {!!total.review && <small className="ev-review">要確認の{total.review}事業を除外</small>}
      {total.excluded > 0 && <small>金額不一致の{total.excluded}事業を除外</small>}
      <i aria-hidden="true"><i style={{ width: (maximum && figure.value != null ? figure.value / maximum * 100 : 0) + '%' }} /></i>
    </> : <><span>{missing}</span><small title={title}>{title}</small></>}
  </span>;
}
