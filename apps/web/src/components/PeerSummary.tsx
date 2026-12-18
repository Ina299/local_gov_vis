import { useMemo } from 'react';
import { fiscalSelection, peerDifferences, peerGroup, peerStat, type PeerScope } from '@/lib/budgetPeers';
import { formatAmount } from '@/lib/format';
import type { LocalGovBudget, MapScale } from '@/types/budget';
import type { MapMetricKey } from '@/lib/metrics';

export interface PeerOptions {
  all: LocalGovBudget[] | null;
  scope: PeerScope;
  onScope: (scope: PeerScope) => void;
  failed: boolean;
  retry: () => void;
}

export function PeerTabs({ scope, onScope, prefecture }: Pick<PeerOptions, 'scope' | 'onScope'> & { prefecture: string }) {
  return <div className="peer-tabs comparison-segmented" role="group" aria-label="比較する団体の範囲">
    {(['similar', 'prefecture', 'national'] as const).map(value => (
      <button type="button" key={value} aria-pressed={value === scope} className={value === scope ? 'active' : ''}
        onClick={() => onScope(value)}>
        {value === 'similar' ? '同規模' : value === 'national' ? '全国' : prefecture.slice(-1) + '内'}
      </button>
    ))}
  </div>;
}

export function PeerSummary({ budget, metric, scale, options, onTrend }: {
  budget: LocalGovBudget; metric: MapMetricKey; scale: MapScale; options: PeerOptions;
  onTrend: (key: MapMetricKey) => void;
}) {
  const { all, scope, onScope, failed, retry } = options;
  const { label, stat, rows } = useMemo(() => {
    const { label, members } = peerGroup(budget, all ?? [], scope);
    return { label, stat: peerStat(budget, members, metric, scale),
      rows: peerDifferences(budget, members, metric, scale) };
  }, [budget, all, scope, metric, scale]);
  const selected = fiscalSelection(metric);
  const money = (n: number) => scale === 'perCapita' ? Math.round(n).toLocaleString('ja-JP') + '円' : formatAmount(n);
  const delta = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + money(Math.abs(v));
  const tone = (v: number) => v > 0 ? 'year-change-increase' : v < 0 ? 'year-change-decrease' : '';
  const visible = rows.slice(0, 3);
  return <div className="peer-summary">
    {budget.code.length === 5 && <PeerTabs scope={scope} onScope={onScope} prefecture={budget.prefecture} />}
    <div aria-live="polite">
      <p className="peer-base">{label}{stat && '（' + stat.count.toLocaleString() + '団体）'}</p>
      {!all ? failed ? <p>全国データを読み込めません。<button className="text-button" onClick={retry}>再試行</button></p>
        : <p role="status">同年度の決算を照合中…</p>
        : !stat ? <p>比較できる団体がありません。範囲を広げてください。</p>
        : <>
          <div className="peer-result">
            <div>順位（高い順）<strong>{stat.rank.toLocaleString()}位</strong></div>
            <div>中央値<strong>{money(stat.median)}</strong></div>
            <div>中央値との差<strong className={tone(stat.difference)}>{delta(stat.difference)}</strong></div>
          </div>
          <div className="peer-heading">差の大きい{selected?.side === 'revenues' ? '歳入' : '歳出'}項目
            <span>{scale === 'perCapita' ? '1人当たり' : '総額'}</span>
          </div>
          {visible.map(row => <button key={row.key} type="button" className="peer-item"
            aria-label={row.name + 'の年度推移　中央値との差 ' + delta(row.difference)}
            onClick={() => onTrend(row.key)}>
            <span>{row.name}</span>
            <span className="peer-bar" aria-hidden="true">
              <i style={{ width: Math.abs(row.difference) * 50 / (Math.abs(visible[0].difference) || 1) + '%',
                ...(row.difference < 0 ? { right: '50%', background: '#2a78d6' } : { left: '50%', background: '#cb5732' }) }} />
            </span>
            <b className={tone(row.difference)}>{delta(row.difference)}</b><span aria-hidden="true">›</span>
          </button>)}
          <details><summary>比較方法</summary>
            <p>選択した自治体を含む同年度の決算を比較しています。地図で選べる{rows.length}項目のうち、中央値との差の絶対値が大きい順に表示します。各項目から年度推移を開けます。差は丸める前の金額から計算しています。</p>
            {scope === 'similar' && budget.code.length === 5 &&
              <p>同規模は市・町・村・特別区ごとに人口帯で分けたものです。行政の分担や面積の違いは調整していません。</p>}
            <p>地図の色とランキングは地図の表示範囲を基準にしています。</p>
          </details>
        </>}
    </div>
  </div>;
}
