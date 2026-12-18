'use client';

import { useContext, useState } from 'react';
import type { ProjectEvaluation } from '@/types/evaluation';
import type { ProjectAmountItem, ProjectTotal } from '@/lib/projectAmounts';
import { FLOW_KIND_LABEL } from '@/lib/projectCostFlow';
import { formatEvaluationAmount } from '@/lib/evaluations';
import { formatFigure, populationBasis, projectFigure } from '@/lib/projectUnits';
import { ProjectUnitContext } from './ProjectAmount';
import { MapDialog } from './MapDialog';

const PAGE_SIZE = 20;

/** 内訳は開いた時にだけ描画し、事業数が多くても比較表の行を引き伸ばさない。 */
export function ProjectBreakdown({ items, total, onChoose }: {
  items: ProjectAmountItem[];
  total: ProjectTotal;
  onChoose: (project: ProjectEvaluation) => void;
}) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const unit = useContext(ProjectUnitContext);
  if (!items.length) return null;
  const code = items[0].project.municipalityCode;
  const figure = projectFigure(total, code, unit);
  const close = () => { setOpen(false); setLimit(PAGE_SIZE); };
  const title = `${items[0].project.municipalityName}の${FLOW_KIND_LABEL[total.kind]}内訳`;
  return <>
    <button type="button" className="ev-breakdown" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      内訳 {items.length.toLocaleString()}事業 <span aria-hidden="true">›</span>
    </button>
    {open && <MapDialog label={title} onClose={close}>
      <div className="modal-head ev-compare-head">
        <h3>{title}</h3>
        <button type="button" className="modal-close" aria-label="内訳を閉じる" onClick={close}>×</button>
      </div>
      <div className="ev-compare-tools">
        {total.year}年度　{total.projects.toLocaleString()}事業の合計　<b>{formatEvaluationAmount(total.yen)}</b>
        {figure.population && total.yen != null && <p>{populationBasis(total.year, figure.population)}
          <strong>　{formatFigure(figure)}</strong></p>}
        <p>事業を選ぶと、金額の出典となった事業票を表示します。</p>
      </div>
      <div className="sankey-body ev-ticket-list ev-breakdown-list">
        {items.slice(0, limit).map(({ project, yen, label }) =>
          <button key={project.id} type="button" className="ev-row" onClick={() => { close(); onChoose(project); }}>
            <span><strong>{label ?? project.projectName}</strong>{project.department && <small>{project.department}</small>}</span>
            <b>{figure.population && <small>{formatFigure(projectFigure({ year: total.year, yen }, code, unit))}</small>}
              {formatEvaluationAmount(yen)} ›</b>
          </button>)}
        {items.length > limit && <button type="button" className="text-button" onClick={() => setLimit(limit + PAGE_SIZE)}>
          次の{Math.min(PAGE_SIZE, items.length - limit)}事業を表示
        </button>}
      </div>
    </MapDialog>}
  </>;
}
