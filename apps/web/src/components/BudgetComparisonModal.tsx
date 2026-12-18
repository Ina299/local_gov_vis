'use client';

import { useEffect, useMemo, useState } from 'react';
import type { LocalGovBudget, MapScale } from '@/types/budget';
import { formatAmount } from '@/lib/format';
import {
  buildBudgetComparisonRows,
  closestPopulationBudget,
  type BudgetComparisonSide,
} from '@/lib/budgetComparison';
import { peerGroup, type BudgetMatch } from '@/lib/budgetPeers';
import { PeerTabs, type PeerOptions } from './PeerSummary';
import { MapDialog } from './MapDialog';
import { EXPENDITURE_COLORS, REVENUE_COLORS } from '@/lib/donut';

interface BudgetComparisonModalProps {
  budget: LocalGovBudget;
  peers: PeerOptions;
  match: BudgetMatch;
  onChange: (match: BudgetMatch) => void;
  focusItem?: string;
  getDetails: (code: string) => Promise<LocalGovBudget[]>;
  onClose: () => void;
}

function displayValue(value: number | null, scale: MapScale): string {
  if (value === null) return '人口データなし';
  return scale === 'perCapita' ? `${Math.round(value).toLocaleString('ja-JP')}円/人` : formatAmount(value);
}

function totalValue(
  budget: LocalGovBudget,
  side: BudgetComparisonSide,
  scale: MapScale
): number | null {
  const total = side === 'expenditure' ? budget.totalExpenditure : budget.totalRevenue;
  if (scale === 'total') return total;
  return budget.population && budget.population > 0 ? total / budget.population : null;
}

/** 選択中の団体と同年度・同階層の団体を、歳入／歳出の大分類ごとに比較する */
export function BudgetComparisonModal({
  budget,
  peers, match, onChange, focusItem, getDetails, onClose,
}: BudgetComparisonModalProps) {
  const { side, scale, target } = match;
  const { all, scope, onScope, failed, retry } = peers;
  const city = budget.code.length === 5;
  const { label, members } = useMemo(() => peerGroup(budget, all ?? [], scope), [all, budget, scope]);
  const eligible = useMemo(() => members.filter(b => b.code !== budget.code)
    .sort((a, b) => a.code.slice(0, 2).localeCompare(b.code.slice(0, 2)) || a.name.localeCompare(b.name, 'ja')), [members, budget.code]);
  const nearest = useMemo(() => closestPopulationBudget(budget, eligible), [budget, eligible]);
  const candidate = target ? eligible.find(b => b.code === target) : nearest;
  const byPref = city && scope === 'national';
  const prefectures = byPref ? Array.from(new Set(eligible.map(b => b.prefecture))) : [];
  const selectedPref = candidate?.prefecture ?? prefectures[0];
  const choices = byPref ? eligible.filter(b => b.prefecture === selectedPref) : eligible;

  const [detail, setDetail] = useState<{ code: string; rows: LocalGovBudget[] | null }>();
  const [attempt, refresh] = useState(0);
  const pref = city && candidate?.code.slice(0, 2);
  useEffect(() => {
    if (!pref) return;
    let live = true;
    getDetails(pref).then(rows => {
      if (live) setDetail({ code: pref, rows });
    }, () => {
      if (live) setDetail({ code: pref, rows: null });
    });
    return () => { live = false; };
  }, [pref, getDetails, attempt]);
  // 全国版は一部費目しか持たない。県別の内訳が届くまで比較表に0を表示しない。
  const comparison = !city ? candidate : candidate && detail?.code === pref
    ? detail?.rows?.find(b => b.code === candidate.code && b.fiscalYear === budget.fiscalYear) : undefined;
  const rows = useMemo(() => {
    if (!comparison) return [];
    const result = buildBudgetComparisonRows(budget, comparison, side, scale);
    return focusItem ? result.sort((a, b) => Number(b.name === focusItem) - Number(a.name === focusItem)) : result;
  }, [budget, comparison, side, scale, focusItem]);
  const colors = side === 'expenditure' ? EXPENDITURE_COLORS : REVENUE_COLORS;
  const primaryTotal = totalValue(budget, side, scale);
  const comparisonTotal = comparison ? totalValue(comparison, side, scale) : null;

  return (
    <MapDialog label={budget.name + 'の決算比較'} onClose={onClose} className="budget-comparison-modal">
        <div className="modal-head">
          <div>
            <h3>決算比較（{budget.fiscalYear}年度）</h3>
            <p>{budget.name}と別の自治体の歳入・歳出を比べます</p>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="閉じる">
            ×
          </button>
        </div>

        {city && <div className="budget-comparison-scope">
          <PeerTabs scope={scope} prefecture={budget.prefecture} onScope={next => {
            if (scope !== next) { onScope(next); onChange({ ...match, target: undefined }); }
          }} />
          <small>{label}</small>
        </div>}
        <div className="budget-comparison-controls">
          {byPref && <label className="budget-comparison-select">
            <span>都道府県</span>
            <select value={selectedPref ?? ''} aria-label="比較先の都道府県"
              onChange={e => onChange({ ...match, target: eligible.find(b => b.prefecture === e.target.value)?.code })}>
              {prefectures.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>}
          <label className="budget-comparison-select">
            <span>比較先</span>
            <select
              aria-label="比較先"
              value={candidate?.code ?? ''}
              onChange={(event) => onChange({ ...match, target: event.target.value })}
              disabled={!choices.length}
            >
              {!candidate && <option value="">{!all ? '読み込み中…' : '比較先を選択'}</option>}
              {choices.map((b) => (
                <option key={b.code} value={b.code}>
                  {city && !byPref ? b.prefecture + ' ' : ''}{b.name}
                </option>
              ))}
            </select>
            {candidate && nearest?.code === candidate.code && <small>範囲内で人口が最も近い団体</small>}
          </label>
          <div className="budget-comparison-toggles">
            <div className="comparison-segmented" role="group" aria-label="決算区分">
              <button
                className={side === 'expenditure' ? 'active' : ''}
                onClick={() => onChange({ ...match, side: 'expenditure' })}
                aria-pressed={side === 'expenditure'}
              >
                歳出
              </button>
              <button
                className={side === 'revenue' ? 'active' : ''}
                onClick={() => onChange({ ...match, side: 'revenue' })}
                aria-pressed={side === 'revenue'}
              >
                歳入
              </button>
            </div>
            <div className="comparison-segmented" role="group" aria-label="金額スケール">
              <button
                className={scale === 'perCapita' ? 'active' : ''}
                onClick={() => onChange({ ...match, scale: 'perCapita' })}
                aria-pressed={scale === 'perCapita'}
              >
                一人当たり
              </button>
              <button
                className={scale === 'total' ? 'active' : ''}
                onClick={() => onChange({ ...match, scale: 'total' })}
                aria-pressed={scale === 'total'}
              >
                総額
              </button>
            </div>
          </div>
        </div>

        {comparison ? (
          <>
            <div className="budget-comparison-summary">
              <div>
                <strong>{city && budget.name === comparison.name && budget.prefecture}{budget.name}</strong>
                <span>{budget.population?.toLocaleString() ?? '—'}人</span>
                <b>{displayValue(primaryTotal, scale)}</b>
              </div>
              <span className="budget-comparison-versus">比較</span>
              <div>
                <strong>{city && budget.name === comparison.name && comparison.prefecture}{comparison.name}</strong>
                <span>{comparison.population?.toLocaleString() ?? '—'}人</span>
                <b>{displayValue(comparisonTotal, scale)}</b>
              </div>
            </div>

            <div className="budget-comparison-list">
              {rows.map((row) => {
                const primaryWidth =
                  row.primaryValue !== null && row.maxValue > 0
                    ? (row.primaryValue / row.maxValue) * 100
                    : 0;
                const comparisonWidth =
                  row.comparisonValue !== null && row.maxValue > 0
                    ? (row.comparisonValue / row.maxValue) * 100
                    : 0;
                const difference =
                  row.primaryValue !== null && row.comparisonValue !== null
                    ? row.comparisonValue - row.primaryValue
                    : null;
                const color = colors[row.name] ?? '#8f8d86';
                return (
                  <div className={'budget-comparison-row' + (row.name === focusItem ? ' focused' : '')} key={row.name}>
                    <div className="budget-comparison-row-head">
                      <strong>{row.name}</strong>
                      {difference !== null && (
                        <span className={difference >= 0 ? 'positive' : 'negative'}>
                          比較先が{difference >= 0 ? '+' : '−'}
                          {displayValue(Math.abs(difference), scale)}
                        </span>
                      )}
                    </div>
                    <div className="budget-comparison-pair">
                      <span title={budget.name}>{budget.name}</span>
                      <div className="budget-comparison-track">
                        <i style={{ width: `${primaryWidth}%`, background: color }} />
                      </div>
                      <b>{displayValue(row.primaryValue, scale)}</b>
                    </div>
                    <div className="budget-comparison-pair">
                      <span title={comparison.name}>{comparison.name}</span>
                      <div className="budget-comparison-track">
                        <i
                          style={{
                            width: `${comparisonWidth}%`,
                            background: color,
                            opacity: 0.58,
                          }}
                        />
                      </div>
                      <b>{displayValue(row.comparisonValue, scale)}</b>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="attribution budget-comparison-note">
              棒の長さは項目ごとに2団体の大きい方を100%として比較しています。
              一人当たり額は各年度の人口で計算しています。
            </p>
          </>
        ) : (
          <div className="budget-comparison-empty" role="status">
            {failed ? <button className="text-button" onClick={retry}>全国データの取得を再試行</button>
              : !all ? '比較候補を読み込んでいます…'
              : !candidate ? '比較先がありません。範囲や自治体を選び直してください。'
              : detail?.code === pref ? <>比較先の内訳を取得できません。
                <button className="text-button" onClick={() => { setDetail(undefined); refresh(n => n + 1); }}>再試行</button></>
              : '比較先の決算内訳を読み込んでいます…'}
          </div>
        )}
    </MapDialog>
  );
}
