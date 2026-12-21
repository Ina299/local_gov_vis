'use client';

import { useEffect, useMemo, useState } from 'react';
import type { LocalGovBudget } from '@/types/budget';
import type { RegionScope } from './Sidebar';
import { formatAmount } from '@/lib/format';
import { formatMetricValue } from '@/lib/metrics';
import { EVIDENCE_LABELS } from '@/lib/evaluationEvidence';
import {
  COVERAGE_COLORS, COVERAGE_LEVELS, coverageLabel, loadEvaluationPreviews, previewFlow,
  RATE_BANDS, comparableRate, rateBand, municipalityCounts, matchesAvailability,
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
  rateYear: number;
  onToggleLayer: () => void;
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
  comparison?: NonNullable<EvaluationPreviews[string]['comparisons']>[number];
  onOpen?: (panel: MapPanel) => void;
}) {
  const band = RATE_BANDS[rateBand(entry)];
  const rate = comparableRate(entry);
  const reason = rateBand(entry) === 4
    ? '同年度の歳出総額や会計の範囲に照らして比較できないため、割合を表示していません。'
    : 'この年度に集計できる事業別決算額を確認できていません。0円としては扱いません。';
  return <div className="ev-ratio">
    <span>{entry.transparencyYear}年度の事業別決算額の収録率</span>
    {rate !== null ? <>
      <strong>{formatMetricValue(rate, 'evaluationTransparency')}</strong>
      <dl className="ev-rate-amounts">
        <div><dt>{entry.transparencyYear}年度 {comparison?.scope === 'general' ? '一般会計の' : ''}事業別決算額</dt><dd>{comparison && comparison.recorded > 0 && onOpen
          ? <button type="button" className="ev-rate-link" aria-haspopup="dialog"
            aria-label={`${entry.transparencyYear}年度の決算額 ${formatAmount(comparison.recorded)}の内訳`}
            onClick={() => onOpen(evaluationPanel(entry, null, true))}>{formatAmount(comparison.recorded)} ›</button>
          : comparison ? formatAmount(comparison.recorded) : '—'}</dd></div>
        <div><dt>{entry.transparencyYear}年度 普通会計歳出</dt><dd>{comparison ? formatAmount(comparison.total) : '—'}</dd></div>
      </dl>
      {comparison?.scope === 'general' ? <p>一般会計の個票を普通会計歳出と比べた参考比率です。</p>
        : !comparison?.scope && <p>会計未確認の事業費を含む参考比率です。</p>}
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
  const rate = comparableRate(c);
  return rate === null ? '' : formatMetricValue(rate, 'evaluationTransparency');
}

interface GuideProps extends Pick<Props, 'onToggleLayer'> {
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

function MapGuide({ onToggleLayer, regions, scope, transparency, available, level, status, matches, onFilter, onSelect, previews }: GuideProps) {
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
    {!transparency && <section className="budget-card ev-intro">
      <h3>資料の収録状況</h3>
      <p>全年度を通じて、この地図で読める資料の種類を表示します。</p>
      <button type="button" className="text-button" onClick={onToggleLayer}>決算収録率に戻る →</button>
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
      {transparency && <button type="button" className="ev-other-layer text-button" onClick={onToggleLayer}>
        資料の収録状況を見る →
      </button>}
    </section>
    {regions.some(r => r.evaluationCoverage?.projectScope === 'price-relief') &&
      <p className="ev-note">物価高騰対策の交付金事業だけを収録した自治体も含みます。</p>}
    {!transparency && <p className="ev-note">色分けはこの地図で読める範囲を表します。自治体の評価の実施状況や、事業の良し悪しを示すものではありません。</p>}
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
  const comparison = preview?.comparisons?.[props.rateYear];
  const hit = props.keyword && region && props.projectMatches?.[region.code];
  const flow = !props.keyword && previewFlow(preview, c, transparency);
  const detail = hit ? { tab: 'projects', query: props.keyword, nameOnly: true } as const : evaluationPanel(c, preview, transparency);
  return <aside key={region?.code ?? scope.prefName ?? scope.kind} className="sidebar ev-sidebar" aria-label="事務事業評価">
    {props.coverageError && <p className="ev-note" role="alert">
      地図の収録状況を読み込めませんでした。<button type="button" className="text-button" onClick={props.onRetryCoverage}>再試行</button>
    </p>}
    {!region && transparency && !props.keyword && <section className="budget-card ev-intro">
      <h3>{props.rateYear}年度の事業別決算額の収録率</h3>
      <p>このサイトに収録した事業別決算額の合計を、同年度の普通会計歳出で割った割合です。</p>
      <p className="ev-measured">比較できる{scope.unit} <strong>
        {regions.filter(r => comparableRate(r.evaluationCoverage) !== null).length.toLocaleString()}
      </strong> / {regions.length.toLocaleString()}</p>
      <p>資料の収集範囲に左右されるため、自治体の情報公開度は判断できません。</p>
    </section>}
    {!region && scope.kind !== 'municipal' &&
      <ProjectMapSearch key={props.keyword} keyword={props.keyword} projectMatches={props.allMatches}
        onPreview={props.onPreview}
        period={props.period} onPeriodChange={props.onPeriodChange} onStartComparison={props.onStartComparison}
        loadingMap={props.loadingMap} municipal={scope.kind === 'nationMuni'} regions={regions} onSelect={onSelect}
        onScope={props.onScope} onRetrySearch={props.onRetrySearch}
        onSearch={(query) => { setLevel(null); setStatus(''); props.onSearch(query); }} />}
    {!region ? !props.keyword && <MapGuide onToggleLayer={props.onToggleLayer} regions={regions} scope={scope} transparency={transparency} previews={previews}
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
        {transparency && c && !hit && <RecordingRate entry={c} comparison={comparison} onOpen={onPanelChange} />}
        {label && <p className="ev-status"><i style={{ background: COVERAGE_COLORS[label] }} />{label}<EvaluationScope entry={c} /></p>}
        {c?.projectScope === 'price-relief' && <p className="ev-relief-explanation">
          物価高騰対策の効果検証から収録。{c.level === 0 ? '金額は交付金を含む事業全体の支出額です。' : '年度別の支出額は未確認です。'}
        </p>}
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
        {preview.records > 0 && <p>事業票（全年度） <b>{preview.records.toLocaleString()}件</b></p>}
        {preview.texts > 0 && <p>評価資料の本文 <b>{preview.texts.toLocaleString()}件</b></p>}
        {preview.otherTexts > 0 && <p>その他の公式テキスト <b>{preview.otherTexts.toLocaleString()}件</b></p>}
        {preview.pages > 0 && <p>評価の案内・索引 <b>{preview.pages.toLocaleString()}件</b></p>}
        <p>{c?.projectScope && 'その他の評価資料　'}{EVIDENCE_LABELS[preview.status]}</p>
        {!transparency && c && <RecordingRate entry={c} comparison={comparison} onOpen={onPanelChange} />}
        {!hit && <button type="button" className="ev-other-layer text-button" onClick={props.onToggleLayer}>
          {transparency ? '資料の収録状況を見る' : '決算収録率に戻る'} →
        </button>}
      </section>}
      <p className="ev-note">自治体の公開資料から確認できた範囲を掲載しています。未収録の事業や、本文を取得できていない資料があります。</p>
    </>}
    {failed && <p className="ev-note" role="alert">事業の要約を読み込めませんでした。
      <button className="text-button" type="button" onClick={() => setFailed(false)}>再試行</button></p>}
  </aside>;
}
