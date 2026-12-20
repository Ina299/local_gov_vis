'use client';

import { useEffect, useMemo, useState } from 'react';
import type { LocalGovBudget } from '@/types/budget';
import type { RegionScope } from './Sidebar';
import { formatAmount } from '@/lib/format';
import { formatMetricValue } from '@/lib/metrics';
import { EVIDENCE_LABELS } from '@/lib/evaluationEvidence';
import {
  COVERAGE_COLORS, COVERAGE_LEVELS, coverageLabel, loadEvaluationPreviews, previewFlow,
  RATE_BANDS, isReferenceRate, rateBand, municipalityCounts, matchesAvailability,
  type CoverageEntry, type EvaluationPreviews, type MunicipalityFilter,
} from '@/lib/evaluationCoverage';
import { evaluationPanel, type MapPanel } from '@/lib/mapPanel';
import { EvaluationScope } from './EvaluationScope';
import { RegionAction } from './RegionAction';
import { ACCOUNT_LABELS } from '@/lib/projectAccounts';
import { ProjectAmount } from './ProjectAmount';
import { FLOW_KIND_LABEL } from '@/lib/projectCostFlow';
import { ProjectMapSearch, type ProjectSearchProps } from './ProjectMapSearch';
import { ProjectComparisonPicker, type ComparisonPickerProps } from './ProjectComparisonPicker';

interface Props extends ProjectSearchProps {
  allMatches: ProjectSearchProps['projectMatches'];
  picker?: ComparisonPickerProps;
  region: LocalGovBudget | null;
  regions: LocalGovBudget[];
  scope: RegionScope;
  transparency: boolean;
  onHighlight: (codes: Set<string> | null) => void;
  coverageError: boolean;
  onRetryCoverage: () => void;
  onSelect: (code: string | null) => void;
  coverage: Record<string, CoverageEntry> | null;
  available: MunicipalityFilter | null;
  onClearAvailable: () => void;
  onDrillDown: (code: string, filter?: MunicipalityFilter) => void;
  onPanelChange: (panel: MapPanel) => void;
}

function RecordingRate({ entry, comparison, onOpen }: {
  entry: CoverageEntry;
  comparison?: EvaluationPreviews[string]['comparison'];
  onOpen?: (panel: MapPanel) => void;
}) {
  const band = RATE_BANDS[rateBand(entry)];
  const reference = isReferenceRate(entry);
  const reason = entry.transparency === undefined
    ? '事業別の決算額はありますが、比較に使える歳出総額がないか、収録額が歳出総額を超えています。'
    : entry.level <= 1 ? '事業票から集計できる決算額がありません。予算額は含めていません。'
      : entry.level === 2 ? '評価資料の本文は読めますが、事業ごとの票は未収録です。'
        : 'この地図では、評価資料の本文をまだ取得できていません。';
  return <div className="ev-ratio">
    <span>事業別決算額の収録率</span>
    {entry.transparency ? <>
      <strong>{formatMetricValue(entry.transparency, 'evaluationTransparency')}
        {reference && <span className="ev-reference">参考値・年度違い</span>}
      </strong>
      <dl className="ev-rate-amounts">
        <div><dt>{entry.transparencyYear}年度 {comparison?.scope === 'general' ? '一般会計の' : ''}事業別決算額</dt><dd>{comparison && onOpen
          ? <button type="button" className="ev-rate-link" aria-haspopup="dialog"
            aria-label={`${entry.transparencyYear}年度の決算額 ${formatAmount(comparison.recorded)}の内訳`}
            onClick={() => onOpen(evaluationPanel(entry, null, true))}>{formatAmount(comparison.recorded)} ›</button>
          : comparison ? formatAmount(comparison.recorded) : '—'}</dd></div>
        <div><dt>{entry.transparencyTotalYear}年度 普通会計歳出</dt><dd>{comparison ? formatAmount(comparison.total) : '—'}</dd></div>
      </dl>
      {comparison?.scope === 'general' ? <p>一般会計の個票を普通会計歳出と比べた参考比率です。</p>
        : !comparison?.scope && <p>会計未確認の事業費を含む参考比率です。</p>}
      <p>{reference ? '同年度の歳出総額を収録できていないため、過去の歳出総額を使っています。順位には含めません。'
        : '同年度で比較でき、会計が確認できる年度を優先し、同条件で収録率が最も高い年度を表示します。'}</p>
    </> : <>
      <strong className="ev-rate-unavailable"><i style={{ background: band.color }} />{band.label}</strong>
      <p>{reason}</p>
    </>}
  </div>;
}

function WithinPrefecture({ region, coverage, onDrillDown }: Pick<Props, 'coverage' | 'onDrillDown'> & { region: LocalGovBudget }) {
  const counts = useMemo(() => coverage && municipalityCounts(coverage, region.code), [coverage, region.code]);
  return <section className="budget-card ev-local">
    <h3>{region.name}の市区町村{counts && <small>全{counts.total}団体</small>}</h3>
    {counts && counts.total > 0 && <>
      <p>項目を選んで地図で絞り込めます。</p>
      <div className="ev-local-meter" aria-hidden="true">
        <i style={{ width: `${100 * counts.costs / counts.total}%` }} />
        <i style={{ width: `${100 * (counts.projects - counts.costs) / counts.total}%` }} />
      </div>
      {(['costs', 'projects'] as const).map((key) => <button key={key} type="button" className="ev-row"
        disabled={!counts[key]} onClick={() => onDrillDown(region.code, key)}>
        <span>{key === 'costs' ? '事業コストあり' : '整理済み事業票あり'}</span>
        <b>{counts[key]}団体</b><span aria-hidden="true">›</span>
      </button>)}
      <p className="ev-includes">「整理済み事業票あり」は、事業コストを読める団体も含みます。</p>
    </>}
    <button type="button" className="ev-drill text-button" onClick={() => onDrillDown(region.code)}>
      市区町村をすべて表示 →
    </button>
  </section>;
}

const coverageBands = COVERAGE_LEVELS.map((label, level) => ({ label, level, color: COVERAGE_COLORS[label] }));
const rateBands = RATE_BANDS.map((band, level) => ({ ...band, level }));

function regionLevel(region: LocalGovBudget, transparency: boolean) {
  const c = region.evaluationCoverage;
  return c && transparency ? rateBand(c) : c?.level;
}

function regionHint(c: CoverageEntry | undefined, transparency: boolean) {
  if (!c) return '';
  if (!transparency) return c.flowYear ? `${c.flowYear}年度` : '';
  if (!c.transparency) return '';
  return (isReferenceRate(c) ? '参考 ' : '') + formatMetricValue(c.transparency, 'evaluationTransparency');
}

interface GuideProps {
  regions: LocalGovBudget[];
  scope: RegionScope;
  transparency: boolean;
  available: MunicipalityFilter | null;
  level: number | null;
  status: string;
  matches: LocalGovBudget[] | null;
  previews: EvaluationPreviews | null;
  onFilter: (level: number | null, status: string) => void;
  onSelect: Props['onSelect'];
}

function MapGuide({ regions, scope, transparency, available, level, status, matches, onFilter, onSelect, previews }: GuideProps) {
  const [limit, setLimit] = useState(12);
  const bands = transparency ? rateBands : coverageBands;
  const counts = Array<number>(bands.length).fill(0);
  for (const region of regions) {
    const i = regionLevel(region, transparency);
    if (i !== undefined) counts[i]++;
  }
  const where = scope.kind === 'municipal' ? scope.prefName : '全国';
  const places = matches && <div className="ev-places">
    <div><strong role="status">{matches.length.toLocaleString()}団体</strong>
      <button type="button" className="text-button" onClick={() => onFilter(null, '')}>絞り込みを解除</button>
    </div>
    {matches.slice(0, limit).map((r) => <button className="ev-row" key={r.code} type="button" onClick={() => onSelect(r.code)}>
      <span>{r.name}{scope.kind === 'nationMuni' && <small> {r.prefecture}</small>}<EvaluationScope entry={r.evaluationCoverage} /></span>
      <span>{regionHint(r.evaluationCoverage, transparency)} ›</span>
    </button>)}
    {matches.length > limit && <button type="button" className="text-button" onClick={() => setLimit(limit + 12)}>続きを表示</button>}
  </div>;

  if (available) return <section className="budget-card ev-results">
    <h3>{where}の市区町村</h3>
    <p>{available === 'costs' ? '事業コストを読める団体' : '整理済みの事業票を読める団体'}を強調しています。</p>
    {places}
  </section>;

  return <>
    {(transparency || scope.kind === 'municipal') && <section className="budget-card ev-intro">
      <h3>{transparency ? '事業別決算額の収録率' : '地図から事業を探す'}</h3>
      <p>{transparency
        ? '事業別の決算額を普通会計の歳出総額で割った参考比率です。同年度で比較できる中で、会計を確認できた年度を優先します。同じ条件では最も高い割合を示します。'
        : '自治体を選ぶと、事業ごとの金額や評価票、原資料を確認できます。'}</p>
    </section>}
    <section className="budget-card ev-legend">
      <h3>{where}の{transparency ? '決算額の収録率' : '収録状況'} <span>{regions.length > 0 && `${regions.length.toLocaleString()}${scope.unit}`}</span></h3>
      {scope.kind === 'nation' && <p>地図の色は都道府県庁の資料に基づきます。都道府県を選ぶと、域内の市区町村も探せます。</p>}
      <p>{matches ? '絞り込んだ地域を地図で強調しています。' : '項目を選ぶと該当する地域を地図で強調します。'}</p>
      <div className="ev-levels">
        {bands.map(({ label, level: i, color }) => <button key={label} type="button" disabled={!counts[i]}
          className={transparency && i === 4 ? 'ev-rate-break' : undefined}
          aria-pressed={level === i} onClick={() => { onFilter(level === i ? null : i, status); setLimit(12); }}>
          <i style={{ background: color }} />
          <span>{label}</span><b>{counts[i].toLocaleString()}</b>
        </button>)}
      </div>
      {previews && <label className="ev-status-filter">資料の確認状況
        <select value={status} onChange={(e) => { onFilter(level, e.target.value); setLimit(12); }}>
          <option value="">すべて</option>
          {Object.entries(EVIDENCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>}
      {places}
    </section>
    {regions.some(r => r.evaluationCoverage?.projectScope === 'price-relief') &&
      <p className="ev-note">物価高騰対策の交付金事業だけを収録した自治体も含みます。</p>}
    <p className="ev-note">{transparency ? '色分けは決算額を事業別に読み取れた割合です。' : '色分けはこの地図で読める範囲を表します。'}自治体の評価の実施状況や、事業の良し悪しを示すものではありません。</p>
  </>;
}

export function EvaluationSidebar(props: Props) {
  const { region, regions, onSelect, onPanelChange, onDrillDown, transparency, scope, onHighlight, available } = props;
  const [level, setLevel] = useState<number | null>(null);
  const [status, setStatus] = useState('');
  const [previews, setPreviews] = useState<EvaluationPreviews | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (!failed) loadEvaluationPreviews().then((data) => { if (live) setPreviews(data); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [failed]);
  const matches = useMemo(() => available ? regions.filter((r) => matchesAvailability(r.evaluationCoverage, available))
    : level === null && !status ? null : regions.filter((r) =>
    (level === null || regionLevel(r, transparency) === level) && (!status || previews?.[r.code]?.status === status)
  ), [level, status, regions, previews, transparency, available]);
  useEffect(() => {
    onHighlight(matches && new Set(matches.map((r) => r.code)));
    return () => onHighlight(null);
  }, [matches, onHighlight]);

  if (props.picker) return <aside key="compare" className="sidebar ev-sidebar ev-pick-sidebar" aria-label="事務事業評価">
    <ProjectComparisonPicker {...props.picker} unit={scope.unit} keyword={props.keyword} matches={props.projectMatches}
      period={props.period} onPeriodChange={props.onPeriodChange}
      onRetry={props.onRetrySearch} onPreview={props.onPreview} />
    {props.coverageError && <p className="ev-note" role="alert">地図の収録状況を読み込めませんでした。
      <button type="button" className="text-button" onClick={props.onRetryCoverage}>再試行</button></p>}
  </aside>;

  const c = region?.evaluationCoverage;
  const label = coverageLabel(c);
  const preview = region && previews?.[region.code];
  const hit = props.keyword && region && props.projectMatches?.[region.code];
  const flow = !props.keyword && previewFlow(preview, c, transparency);
  const detail = hit ? { tab: 'projects', query: props.keyword, nameOnly: true } as const : evaluationPanel(c, preview, transparency);
  return <aside key={region?.code ?? scope.prefName ?? scope.kind} className="sidebar ev-sidebar" aria-label="事務事業評価">
    {props.coverageError && <p className="ev-note" role="alert">
      地図の収録状況を読み込めませんでした。<button type="button" className="text-button" onClick={props.onRetryCoverage}>再試行</button>
    </p>}
    {!region && !transparency && scope.kind !== 'municipal' &&
      <ProjectMapSearch key={props.keyword} keyword={props.keyword} projectMatches={props.allMatches}
        onPreview={props.onPreview}
        period={props.period} onPeriodChange={props.onPeriodChange} onStartComparison={props.onStartComparison}
        loadingMap={props.loadingMap} municipal={scope.kind === 'nationMuni'} regions={regions} onSelect={onSelect}
        onScope={props.onScope} onRetrySearch={props.onRetrySearch}
        onSearch={(query) => { setLevel(null); setStatus(''); props.onSearch(query); }} />}
    {!region ? !props.keyword && <MapGuide regions={regions} scope={scope} transparency={transparency} previews={previews}
      available={available} level={level} status={status} matches={matches} onSelect={onSelect}
      onFilter={(value, condition) => { props.onClearAvailable(); setLevel(value); setStatus(condition); }} /> : <>
      <section className="budget-card ev-region">
        <div className="ev-region-head">
          <h3>{region.name}<span className="region-pref">
            {region.code.length === 2 ? '都道府県の資料' : region.prefecture}
          </span></h3>
          <button type="button" className="text-button" onClick={() => onSelect(null)}>{props.keyword ? '検索結果に戻る' : '選択解除'}</button>
        </div>
        <div className="budget-action-row">
          <RegionAction action="flow" onClick={() => onPanelChange({ tab: 'flow' })} />
          <RegionAction action="evaluation" subtitle={detail.tab === 'costs' ? '事業コスト' : detail.tab === 'projects' ? '事業票を検索' : '資料・本文'}
            onClick={() => onPanelChange(detail)} />
        </div>
        {detail.tab !== 'sources' && <div className="card-head-actions ev-shortcuts">
          {(detail.tab === 'costs' || hit) && <button type="button" className="text-button" aria-haspopup="dialog"
            onClick={() => onPanelChange({ tab: 'projects' })}>事業票を検索</button>}
          <button type="button" className="text-button" aria-haspopup="dialog"
            onClick={() => onPanelChange({ tab: 'sources' })}>資料・本文</button>
          {(!props.keyword || props.projectMatches?.[region.code]) &&
            <button type="button" className="text-button" onClick={props.onStartComparison}>比較に追加</button>}
        </div>}
        {label && <p className="ev-status"><i style={{ background: COVERAGE_COLORS[label] }} />{label}<EvaluationScope entry={c} /></p>}
        {c?.projectScope === 'price-relief' && <p className="ev-relief-explanation">
          物価高騰対策の効果検証から収録。{c.level === 0 ? '金額は交付金を含む事業全体の支出額です。' : '年度別の支出額は未確認です。'}
        </p>}
        {transparency && c && <RecordingRate entry={c} comparison={preview?.comparison} />}
      </section>
      {region.code.length === 2 && <WithinPrefecture region={region} coverage={props.coverage} onDrillDown={onDrillDown} />}
      {hit && <section className="budget-card ev-preview">
        <h3>「{props.keyword}」{props.period.year && `　${props.period.year}年度 ${FLOW_KIND_LABEL[props.period.kind]}`}</h3>
        <button type="button" className="ev-row ev-money-row" onClick={() => onPanelChange(detail)}>
          <span>内訳を見る</span>
          <ProjectAmount match={hit} period={props.period} maximum={hit.figure?.value ?? 0} />
        </button>
      </section>}
      {flow && <section className="budget-card ev-preview">
        <div className="ev-preview-head"><h3>{flow.fiscalYear}年度の{flow.initial ? '当初予算' : flow.kind === 'actual' ? '決算額' : '予算額'}</h3>
          <span>収録 {flow.count.toLocaleString()}事業</span></div>
        <strong className="ev-preview-total">{formatAmount(flow.total)}</strong>
        <p>{flow.scope === 'all' ? '全会計' : ACCOUNT_LABELS[flow.scope ?? 'unknown']} · 収録した事業の合計です。{flow.count > 5 && '金額の大きい事業から5件を表示します。'}</p>
        {flow.top.map((item) => <button key={item.id} type="button" className="ev-row ev-project"
          onClick={() => onPanelChange({ tab: 'costs', kind: flow.kind, fiscalYear: flow.fiscalYear, recordId: item.id })}
          title={item.name}>
          <span>{item.name}</span><b>{formatAmount(item.amount)}</b><span aria-hidden="true">›</span>
          <i style={{ width: `${item.amount / flow.top[0].amount * 100}%` }} />
        </button>)}
      </section>}
      {preview && <section className="budget-card ev-materials">
        <h3>この地図で読める資料</h3>
        {preview.records > 0 && <p>年度別の事業票 <b>{preview.records.toLocaleString()}件</b></p>}
        {preview.texts > 0 && <p>評価資料の本文 <b>{preview.texts.toLocaleString()}件</b></p>}
        {preview.otherTexts > 0 && <p>その他の公式テキスト <b>{preview.otherTexts.toLocaleString()}件</b></p>}
        {preview.pages > 0 && <p>評価の案内・索引 <b>{preview.pages.toLocaleString()}件</b></p>}
        <p>{c?.projectScope && 'その他の評価資料　'}{EVIDENCE_LABELS[preview.status]}</p>
        {!transparency && c?.transparencyYear && <RecordingRate entry={c} comparison={preview.comparison} onOpen={onPanelChange} />}
      </section>}
      <p className="ev-note">自治体の公開資料から確認できた範囲を掲載しています。未収録の事業や、本文を取得できていない資料があります。</p>
    </>}
    {failed && <p className="ev-note" role="alert">事業の要約を読み込めませんでした。
      <button className="text-button" type="button" onClick={() => setFailed(false)}>再試行</button></p>}
  </aside>;
}
