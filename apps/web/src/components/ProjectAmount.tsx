import { createContext } from 'react';
import { formatEvaluationAmount } from '@/lib/evaluations';
import { FLOW_KIND_LABEL, type FlowKind } from '@/lib/projectCostFlow';
import type { AmountFilter, AmountOptions } from '@/lib/projectAmounts';
import type { ProjectMatch } from '@/lib/projectNameSearch';

/** 全国検索から開いた事業票でも、地図で選択中の金額年度を使う。 */
export const MapProjectPeriod = createContext<AmountOptions | undefined>(undefined);

export interface PeriodProps {
  period: AmountOptions;
  onPeriodChange: (filter: AmountFilter) => void;
}

export function ProjectPeriod({ period, onPeriodChange }: PeriodProps) {
  const { year, kind, byKind, years } = period;
  if (!byKind.actual.size && !byKind.budget.size) {
    return <p className="ev-amount-empty">年度を特定できる決算額・予算額がありません。事業票は閲覧できます。</p>;
  }
  const available = year !== undefined && years.includes(year);
  return <div className="ev-period">
    <div className="comparison-segmented" role="group" aria-label="金額の区分">
      {(['actual', 'budget'] as const).map((key: FlowKind) => <button type="button" key={key}
        aria-pressed={key === kind} className={key === kind ? 'active' : ''}
        disabled={!byKind[key].size} onClick={() => {
          if (kind !== key) onPeriodChange({ kind: key, year: year && byKind[key].has(year) ? year : undefined });
        }}>{FLOW_KIND_LABEL[key]}</button>)}
    </div>
    <select aria-label="金額の年度" disabled={!years.length} value={year ?? ''}
      onChange={(e) => onPeriodChange({ kind, year: Number(e.target.value) })}>
      {!available && <option value={year ?? ''}>{year ? year + '年度' : '年度なし'}</option>}
      {years.map((y) => <option value={y} key={y}>{y}年度</option>)}
    </select>
  </div>;
}

export function ProjectAmount({ match, period, maximum }: {
  match: ProjectMatch;
  period: AmountOptions;
  maximum: number;
}) {
  const { total, totals } = match;
  const title = total?.title ?? match.title;
  const otherYear = totals?.some((t) => t.kind === period.kind && t.yen !== null);
  const missing = total?.excluded ? '金額不一致' : otherYear ? '他年度のみ'
    : totals?.some((t) => t.yen !== null) ? (period.kind === 'actual' ? '予算額のみ' : '決算額のみ') : '金額未確認';
  return <span className="ev-row-amount">
    {total?.yen != null ? <>
      <b>{formatEvaluationAmount(total.yen)}</b>
      <small title={title}>{total.projects > 1 ? `${total.projects}事業の合計` : title}</small>
      {total.excluded > 0 && <small>金額不一致の{total.excluded}事業を除外</small>}
      <i aria-hidden="true"><i style={{ width: (maximum ? total.yen / maximum * 100 : 0) + '%' }} /></i>
    </> : <><span>{missing}</span><small title={title}>{title}</small></>}
  </span>;
}
