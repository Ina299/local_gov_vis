'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import { formatAmount } from '@/lib/format';
import { EXP_COLOR, ribbonPath } from '@/lib/sankey';
import { FLOW, type ExpenditureShare, type FlowKind, type FlowLayout, type FlowNode } from '@/lib/projectCostFlow';

const percentage = new Intl.NumberFormat('ja-JP', { style: 'percent', maximumFractionDigits: 1 });
export const formatShare = (ratio: number) => ratio > 0 && ratio < 0.001 ? '0.1%未満' : percentage.format(ratio);

interface Tip {
  node: FlowNode;
  x: number;
  y: number;
}

interface Props {
  layout: FlowLayout;
  context: ExpenditureShare | null;
  kind: FlowKind;
  groupLabel: string;
  onSelect: (node: FlowNode, button: HTMLButtonElement) => void;
}

// 比較できるときだけ左に歳出総額を追加する。3列の金額や縦の縮尺は変えない。
const expandedX = [164, 326, 624] as const;
const budgetX = FLOW.x[0];
const xPercent = (x: number) => `${100 * x / FLOW.width}%`;

// 横幅だけを伸縮する。文字と操作領域は SVG に縮小させず、同じ中心座標に HTML の行を置く。
export const CostFlowDiagram = memo(function CostFlowDiagram({ layout, context, kind, groupLabel, onSelect }: Props) {
  const { nodes, ribbons, height } = layout;
  const root = nodes[0];
  const x = context ? expandedX : FLOW.x;
  const slice = context ? root.h * context.ratio : 0;
  const header = context ? [x[0], x[1] - x[0], x[2] - x[1]] : [x[1], x[2] - x[1]];
  const byKey = useMemo(() => new Map(nodes.map((n) => [n.key, n])), [nodes]);
  const [tip, setTip] = useState<Tip | null>(null);
  const active = tip?.node;
  useEffect(() => {
    if (!active) return;
    const clear = () => setTip(null);
    window.addEventListener('scroll', clear, true);
    window.addEventListener('resize', clear);
    return () => {
      window.removeEventListener('scroll', clear, true);
      window.removeEventListener('resize', clear);
    };
  }, [active]);
  const show = (node: FlowNode, target: HTMLElement) => {
    const rect = target.getBoundingClientRect();
    setTip({ node, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  };
  const clear = () => setTip(null);
  const related = (n: FlowNode) => active && (n.column === 0 || active.key === n.key
    || ((n.column === 1 || active.column === 1) && active.group === n.group));

  return <div className="evaluation-cost-flow-chart" onPointerLeave={clear}>
    <div className="cost-diagram">
      <div className="cost-columns" style={{ gridTemplateColumns: `${header.map(xPercent).join(' ')} 1fr` }}>
        {context && <span>歳出総額（決算）</span>}
        <span>{kind === 'budget' ? '収録予算額' : '収録合計'}</span><span>{groupLabel}別</span><span>事業名・金額</span>
      </div>
      <div className="cost-plot" style={{ height, marginTop: context ? Math.max(0, 64 - root.y) : undefined }}>
        <svg width="100%" height={height} viewBox={`0 0 ${FLOW.width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
          {context && <g className="cost-budget-scale" transform={`translate(0 ${root.y})`}>
            <path d={`M${budgetX + FLOW.nodeW},0 H${x[0]} V${root.h} L${budgetX + FLOW.nodeW},${slice} Z`}
              fill={EXP_COLOR} fillOpacity={0.11} stroke={EXP_COLOR} strokeOpacity={0.65} strokeDasharray="4 3" />
            <rect x={budgetX} width={FLOW.nodeW} height={root.h} fill="#dce1e7" rx={1.5} />
            <rect x={budgetX} width={FLOW.nodeW} height={slice} fill={EXP_COLOR} />
          </g>}
          {ribbons.map((r) => {
            const from = byKey.get(r.from)!;
            const to = byKey.get(r.to)!;
            return <path key={r.key} d={ribbonPath(x[from.column] + FLOW.nodeW, r.y0, x[to.column], r.y1, r.h)}
              fill={EXP_COLOR} fillOpacity={related(to) ? 0.58 : active ? 0.12 : 0.28}
              onPointerEnter={(event) => {
                if (event.pointerType !== 'touch') setTip({ node: to, x: event.clientX, y: event.clientY });
              }} onPointerLeave={clear} />;
          })}
          {nodes.map((n) => {
            const h = Math.max(1, n.h);
            return <rect key={n.key} x={x[n.column]} y={n.y + (n.h - h) / 2} rx={1.5}
              width={FLOW.nodeW} height={h} fill={related(n) ? '#a83c20' : EXP_COLOR} />;
          })}
        </svg>
        {context && <>
          <div className="cost-budget-label" style={{ left: xPercent(budgetX), top: root.y }}>
            <b>{formatAmount(context.total)}</b>
            <span>{kind === 'budget' ? '参考比率' : 'うち収録'} <strong>{formatShare(context.ratio)}</strong></span>
          </div>
          {context.ratio < 1 && <span className="cost-zoom" aria-hidden="true" style={{
            left: xPercent((budgetX + FLOW.nodeW + x[0]) / 2), top: root.y + (root.h + slice) / 4,
          }}>拡大 →</span>}
        </>}
        <div className="cost-root" style={{ left: xPercent(x[0] + FLOW.nodeW + 6), top: root.y + root.h / 2 }}>
          <b>{formatAmount(root.amount)}</b><span>{root.count.toLocaleString()}事業</span>
        </div>
        {nodes.slice(1).map((n) => {
          const middle = n.column === 1;
          const name = n.project ? n.label : middle ? n.label : `その他 ${n.count.toLocaleString()}事業`;
          return <button key={n.key} type="button"
            className={`cost-node${middle ? ' cost-group' : n.project ? ' cost-project' : ' cost-rest'}${related(n) ? ' related' : ''}`}
            style={{ left: xPercent(x[n.column]), width: xPercent(middle ? x[2] - x[1] - 36 : FLOW.width - x[2]),
              top: n.y + n.h / 2, height: Math.max(FLOW.row, n.h) }}
            aria-label={`${n.label}、${formatAmount(n.amount)}、収録合計の${formatShare(n.amount / root.amount)}、${n.project ? '事業票を開く' : n.count + '事業を一覧で見る'}`}
            onPointerEnter={(e) => { if (e.pointerType !== 'touch') show(n, e.currentTarget); }}
            onPointerLeave={clear} onFocus={(e) => show(n, e.currentTarget)} onBlur={clear}
            onClick={(e) => { clear(); onSelect(n, e.currentTarget); }}>
            <span className="cost-node-info"><span>{name}</span><b>{formatAmount(n.amount)}</b><i aria-hidden="true">›</i></span>
          </button>;
        })}
      </div>
    </div>
    {tip && <div className="evaluation-cost-flow-tooltip" role="tooltip"
      style={{ left: Math.max(8, Math.min(tip.x - 144, window.innerWidth - 296)),
        ...(tip.y > window.innerHeight / 2 ? { bottom: window.innerHeight - tip.y + 18 } : { top: tip.y + 18 }) }}>
      <strong>{tip.node.label}</strong>
      <span>{tip.node.project?.department ?? `${tip.node.count.toLocaleString()}事業`}</span>
      <div>{formatAmount(tip.node.amount)} · 収録合計の{formatShare(tip.node.amount / root.amount)}</div>
    </div>}
  </div>;
});
