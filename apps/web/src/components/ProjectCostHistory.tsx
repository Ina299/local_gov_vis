'use client';

import { useContext, useLayoutEffect, useRef, useState } from 'react';
import type { ProjectEvaluation } from '@/types/evaluation';
import { historyDecisions, historyRows, type HistoryAmount, type ProjectHistory } from '@/lib/projectHistory';
import { FLOW_KIND_LABEL, type FlowKind } from '@/lib/projectCostFlow';
import { formatAmount } from '@/lib/format';
import { formatFigure, perPerson, populationBasis } from '@/lib/projectUnits';
import { formatEvaluationAmount } from '@/lib/evaluations';
import { ProjectCard } from './NormalizedEvaluationDetails';
import { ProjectUnitContext, ProjectUnitSwitch } from './ProjectAmount';
import { MapDialog } from './MapDialog';

type HistoryRow = ReturnType<typeof historyRows>[number];
type Point = NonNullable<HistoryRow['actual']>;
type Ticket = { project: ProjectEvaluation; amount?: HistoryAmount };

function changeLabel(change: number | null) {
  if (change === null) return '—';
  if (!change) return '±0%';
  const n = Math.abs(change * 100);
  return (change > 0 ? '+' : '−') + (n < .05 ? '0.1%未満' : n.toLocaleString('ja-JP', { maximumFractionDigits: 1 }) + '%');
}

function valueLabel(point: Point, exact = false) {
  if (point.excluded) return point.excluded;
  if (point.value == null || point.scale === 'perCapita' || exact) return formatFigure(point);
  return formatAmount(point.value);
}

/** 横軸は年度、縦軸は両区分共通のゼロ始まり。欠測した年度を線でつながない。 */
function HistoryPlot({ rows, active, onFocusYear }: {
  rows: HistoryRow[];
  active: number;
  onFocusYear: (year: number) => void;
}) {
  const kinds = ['budget', 'actual'] as const;
  const first = rows[0].year;
  const last = rows[rows.length - 1].year;
  const x = (year: number) => 7 + 86 * (year - first) / (last - first);
  const values = rows.flatMap(row => kinds.map(kind => row[kind]?.value)).filter((v): v is number => v != null);
  const max = Math.max(0, ...values);
  const y = (v: number) => max ? 95 - 88 * v / max : 95;
  const unit = useContext(ProjectUnitContext);
  if (!values.length) return <p className="ph-no-data">この単位でグラフにできる金額がありません。</p>;
  return <div className="ph-chart" aria-hidden="true">
    <div className="ph-axis">{unit.scale === 'total' ? formatAmount(max) : perPerson(max)}</div>
    <div className="ph-plot">
      <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d="M0,7 H100 M0,51 H100 M0,95 H100" fill="none" stroke="#d9e0e9" vectorEffect="non-scaling-stroke" />
        <path d={`M${x(active)},0 V100`} stroke="var(--ink-3)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        {kinds.map(kind => {
          const d = rows.map((row, i) => {
            const v = row[kind]?.value;
            const prev = rows[i - 1];
            if (v == null) return '';
            const connected = prev?.year === row.year - 1 && prev[kind]?.value != null;
            return `${connected ? 'L' : 'M'}${x(row.year)},${y(v)}`;
          }).join(' ');
          return <path key={kind} className={`ph-${kind}`} d={d} stroke="currentColor" fill="none"
            strokeWidth="2.2" vectorEffect="non-scaling-stroke" strokeDasharray={kind === 'budget' ? '5 3' : undefined} />;
        })}
      </svg>
      {rows.map(row => <div key={row.year} className={'ph-column' + (active === row.year ? ' active' : '')}
        style={{ left: x(row.year) + '%', width: Math.min(row.year === first || row.year === last ? 14 : 86, 86 / (last - first)) + '%' }}
        onPointerEnter={() => onFocusYear(row.year)}>
        {kinds.map(kind => {
          const v = row[kind]?.value;
          return v != null && <i key={kind} className={`ph-${kind}`} style={{ top: y(v) + '%' }} />;
        })}
        {(last - first < 7 || row.year === first || row.year === last || (row.year === active && row.year > first + 1 && row.year < last - 1))
          && <span>{row.year}</span>}
      </div>)}
    </div>
  </div>;
}

function HistoryBody({ history, initialYear }: { history: ProjectHistory; initialYear?: number }) {
  const unit = useContext(ProjectUnitContext);
  const rows = historyRows(history, unit);
  const decisions = historyDecisions(history);
  const pane = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<number>();
  const [ticket, setTicket] = useState<Ticket>();
  const active = rows.find(r => r.year === (highlight ?? initialYear)) ?? rows[rows.length - 1];
  // 固定見出しの下に対象行を出す。事業票やグラフの位置は動かさない。
  useLayoutEffect(() => {
    const list = pane.current;
    const row = list?.querySelector('tr.active');
    if (!list || !row || list.scrollHeight <= list.clientHeight) return;
    const box = list.getBoundingClientRect();
    const top = box.top + (list.querySelector('thead')?.clientHeight ?? 0);
    const rect = row.getBoundingClientRect();
    if (rect.top < top) list.scrollTop += rect.top - top;
    else if (rect.bottom > box.bottom) list.scrollTop += rect.bottom - box.bottom;
  }, [active.year, unit.scale]);
  const kinds = (['actual', 'budget'] as const).filter(kind => rows.some(r => r[kind]));
  const delta = rows.some(r => r.change !== null);
  const open = (amount: HistoryAmount) => setTicket({ project: amount.project, amount });
  const cell = (row: HistoryRow, kind: FlowKind) => {
    const point = row[kind];
    if (!point) return <td key={kind}>—</td>;
    const exact = valueLabel(point, true);
    return <td key={kind}>
      <button type="button" onClick={() => open(point)} title={exact} aria-haspopup="dialog"
        aria-label={`${row.year}年度 ${FLOW_KIND_LABEL[kind]} ${exact}の事業票を開く`}>
        {valueLabel(point)}
      </button>
    </td>;
  };
  const denominator = active.actual?.population ?? active.budget?.population;
  const amount = ticket?.amount;
  return <div className="ph-body">
    <div className="ph-tools">
      <div className="ph-key">{kinds.map(k => <span key={k}><i className={`ph-${k}`} />{FLOW_KIND_LABEL[k]}</span>)}</div>
      <ProjectUnitSwitch />
    </div>
    <div className="ph-grid">
      <HistoryPlot rows={rows} active={active.year} onFocusYear={setHighlight} />
      <div className="ph-rows" ref={pane}>
        <table aria-label="年度別の事業費">
          <thead><tr><th scope="col">年度</th>
            {kinds.map(k => <th scope="col" key={k}>{FLOW_KIND_LABEL[k]}</th>)}
            {delta && <th scope="col">決算前年比</th>}
          </tr></thead>
          <tbody>{rows.map(row => <tr key={row.year} className={row === active ? 'active' : ''}
            onPointerEnter={() => setHighlight(row.year)} onFocus={() => setHighlight(row.year)}
            onClick={e => { if (!(e.target as HTMLElement).closest('button')) setHighlight(row.year); }}>
            <th scope="row">{row.year}</th>
            {kinds.map(k => cell(row, k))}
            {delta && <td>{changeLabel(row.change)}</td>}
          </tr>)}</tbody>
        </table>
      </div>
    </div>
    <div className="ph-exact">
      <strong>{active.year}年度</strong>
      {kinds.map(kind => {
        const point = active[kind];
        return <span key={kind}>{FLOW_KIND_LABEL[kind]}　{point ? valueLabel(point, true) : '未収録'}
          {unit.scale === 'perCapita' && point?.yen != null && `（総額 ${formatEvaluationAmount(point.yen)}）`}</span>;
      })}
      {denominator && <span>{populationBasis(active.year, denominator)}</span>}
    </div>
    <p className="ph-note">金額を選ぶと根拠の事業票が開きます。「—」は未収録または算出不可です。{unit.scale === 'perCapita' && '各年度内の1月1日の住民基本台帳人口で計算しています。'}</p>
    {decisions.length > 0 && <div className="ph-decisions">
      <b>事業票の方針</b>
      {decisions.map(({ rating, project, year }, i) =>
        <button type="button" className="text-button" key={i} aria-haspopup="dialog" onClick={() => setTicket({ project })}>
          {year && `${project.evaluationYear ? '評価' : '対象'}${year}年度　`}{rating.label}　{rating.value} ›
        </button>)}
    </div>}
    {ticket && <MapDialog label="年度別の事業票" onClose={() => setTicket(undefined)}>
      <div className="modal-head">
        <h3>{amount ? `${amount.year}年度の${FLOW_KIND_LABEL[amount.kind]}` : '事業票の方針'}　{ticket.project.municipalityName}</h3>
        <button type="button" className="modal-close" aria-label="年度推移に戻る" onClick={() => setTicket(undefined)}>×</button>
      </div>
      <div className="sankey-body evaluation-content">
        {amount?.excluded && <p className="cost-review">{amount.excluded}のため推移の集計から外しています。</p>}
        <ProjectCard project={ticket.project} defaultOpen selectedCost={amount?.yen != null
          ? { kind: amount.kind, fiscalYear: amount.year, amountYen: amount.yen } : undefined} />
      </div>
    </MapDialog>}
  </div>;
}

export function ProjectCostHistory({ history, initialYear, defaultOpen = false }: {
  history: ProjectHistory;
  initialYear?: number;
  defaultOpen?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const { years } = history;
  if (years.length < 2) return defaultOpen && years.length === 1
    ? <p className="ph-note">事業費の収録は{years[0].year}年度のみです。</p> : null;
  return <details className="project-history" open={defaultOpen || undefined} onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>事業費の年度推移 <span>{years[0].year}〜{years[years.length - 1].year}年度</span></summary>
    {expanded && <HistoryBody history={history} initialYear={initialYear} />}
  </details>;
}
