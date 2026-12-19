'use client';

import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { FLOW_KIND_LABEL, type FlowKind } from '@/lib/projectCostFlow';
import { comparisonTrend, trendAxis, trendLine, type ComparisonSummary, type TrendPoint } from '@/lib/projectComparisonTrend';
import { formatFigure, perPerson, populationBasis } from '@/lib/projectUnits';
import { formatAmount } from '@/lib/format';
import { formatEvaluationAmount } from '@/lib/evaluations';
import { ProjectUnitContext } from './ProjectAmount';

function amount({ total, figure }: TrendPoint) {
  if (total?.yen == null) return '金額未確認';
  if (figure.value === null) return formatFigure(figure);
  return figure.scale === 'perCapita' ? perPerson(figure.value) : formatAmount(figure.value);
}

interface Props {
  codes: string[];
  name: (code: string) => string;
  summaries: ComparisonSummary[];
  kind: FlowKind;
  year: number | 'all';
  onChange: (kind: FlowKind, year?: number | 'all') => void;
}

export function ProjectComparisonTrend({ codes, name, summaries, kind, year, onChange }: Props) {
  const unit = useContext(ProjectUnitContext);
  const { series, years, selected, byKind, max } = useMemo(() =>
    comparisonTrend(summaries, codes, unit, kind, year), [summaries, codes, unit, kind, year]);
  const [preview, setPreview] = useState<number>();
  const scroll = useRef<HTMLDivElement>(null);
  const position = selected == null ? -1 : years.indexOf(preview && years.includes(preview) ? preview : selected);
  const current = years[position];
  const span = years.length ? years[years.length - 1] - years[0] + 1 : 1;
  const { ceiling, suffix, ticks } = trendAxis(max, unit.scale === 'perCapita');
  const x = (fy: number) => ((fy - years[0] + .5) / span) * 100;
  const y = (value: number) => (1 - value / ceiling) * 100;

  // 長期の系列を狭い画面で開いても選択した年度が見えるようにする。ページ全体は動かさない。
  useEffect(() => {
    const el = scroll.current;
    const mark = el?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!el || !mark) return;
    const left = mark.offsetLeft;
    if (left < el.scrollLeft || left + mark.offsetWidth > el.scrollLeft + el.clientWidth) {
      el.scrollLeft = left + (mark.offsetWidth - el.clientWidth) / 2;
    }
  }, [kind, selected, years]);

  if (Math.max(byKind.actual.size, byKind.budget.size) < 2 || selected == null || !current) return null;
  const active = series.map(({ points }) => points[position]);
  const changed = active.some(p => p.change && (p.change.added.length || p.change.removed.length));
  return <section className="ev-trend" aria-label="検索した事業費の年度推移">
    <div className="ev-trend-head">
      <h4>事業費の年度推移</h4>
      <div className="comparison-segmented" role="group" aria-label="推移の区分">
        {(['actual', 'budget'] as const).map(type => <button type="button" key={type} disabled={!byKind[type].size}
          className={type === kind ? 'active' : ''} aria-pressed={type === kind} onClick={() => {
            setPreview(undefined);
            if (kind !== type) onChange(type, year === 'all' || byKind[type].has(year) ? year : undefined);
          }}>{FLOW_KIND_LABEL[type]}</button>)}
      </div>
      <span>年度を選ぶと下の内訳も切り替わります</span>
    </div>
    <div className="ev-trend-plot" onPointerLeave={() => setPreview(undefined)}>
      <div className="ev-trend-axis" aria-hidden="true">
        <small>{suffix}</small>
        {ticks.map((tick, i) => <span key={i} style={{ top: i * 25 + '%' }}>{tick}</span>)}
      </div>
      <div ref={scroll} className="ev-trend-scroll">
        <div className="ev-trend-lines" style={{ minWidth: Math.min(24, span) * 44 }}>
          <div aria-hidden="true">
            {ticks.map((_, i) => <i className="ev-trend-grid" key={i} style={{ top: i * 25 + '%' }} />)}
            <i className="ev-trend-cursor" style={{ left: x(current) + '%' }} />
            {series.map(({ points, code }, i) => <div key={code} data-line={i}>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
                <path d={trendLine(points, x, y)} vectorEffect="non-scaling-stroke" />
              </svg>
              {points.map(({ year: fy, figure }) => figure.value !== null &&
                <i key={fy} className="ev-trend-mark" data-active={fy === current}
                  style={{ left: x(fy) + '%', top: y(figure.value) + '%' }} />)}
            </div>)}
          </div>
          {years.map((fy, j) => <button key={fy} type="button" aria-pressed={fy === selected}
            data-current={fy === current} style={{ left: x(fy) + '%', width: 100 / span + '%' }}
            aria-label={fy + '年度　' + series.map(({ code, points }) => name(code) + ' ' + amount(points[j])).join('、')}
            onPointerEnter={e => { if (e.pointerType !== 'touch') setPreview(fy); }}
            onFocus={() => setPreview(fy)} onBlur={() => setPreview(undefined)}
            onClick={() => { setPreview(undefined); onChange(kind, fy); }}>{fy}</button>)}
        </div>
      </div>
    </div>
    <div className="ev-trend-summary" aria-live="polite" aria-atomic="true">
      <div className="ev-trend-period">{current}年度 <span>{FLOW_KIND_LABEL[kind]}</span></div>
      {active.map((point, i) => {
        const { total, figure, change } = point;
        return <div key={codes[i]} data-line={i}>
          <span><i className="ev-trend-mark" />{name(codes[i])}</span>
          <strong title={total?.yen != null ? formatEvaluationAmount(total.yen) +
            (figure.population ? ' ÷ ' + populationBasis(current, figure.population) : '') : undefined}>{amount(point)}</strong>
          {total?.yen != null && <small>{total.projects.toLocaleString()}事業
            {change && (change.added.length || change.removed.length) ?
              <span>（{[change.added.length ? '+' + change.added.length : '',
                change.removed.length ? '−' + change.removed.length : ''].filter(Boolean).join(' / ')}）</span> : null}</small>}
        </div>;
      })}
    </div>
    {changed && <details className="ev-trend-changes" key={current}>
      <summary>前年から収録対象が変わっています<span>　事業名を確認</span></summary>
      <p>事業名と担当などで照合した、金額を集計できた事業の差です。名称変更や資料の収録範囲も影響するため、新規・廃止の判定はしていません。</p>
      {active.map(({ change }, i) => change && (change.added.length || change.removed.length) ?
        <div key={codes[i]}><b>{name(codes[i])}</b>
          {!!change.added.length && <p>＋ 当年度のみ　{change.added.join('、')}</p>}
          {!!change.removed.length && <p>− 前年度のみ　{change.removed.join('、')}</p>}
        </div> : null)}
    </details>}
  </section>;
}
