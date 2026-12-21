'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { Sidebar } from '@/components/Sidebar';
import { EvaluationSidebar } from '@/components/EvaluationSidebar';
import { useProjectNameSearch } from '@/components/useProjectNameSearch';
import { projectSearchView } from '@/lib/projectNameSearch';
import type { AmountFilter } from '@/lib/projectAmounts';
import { useProjectComparison } from '@/components/useProjectComparison';
import { MapDialog } from '@/components/MapDialog';
import { MapProjectPeriod, ProjectUnitContext, useProjectUnit } from './ProjectAmount';
import { SankeyModal } from '@/components/SankeyModal';
import { SearchBox, type SearchEntry } from '@/components/SearchBox';
import { MetricMenu } from '@/components/MetricMenu';
import { RankingModal } from '@/components/RankingModal';
import { BudgetComparisonModal } from './BudgetComparisonModal';
import { municipalYear, useBudgetPeers } from './useBudgetPeers';
import { metricSource } from '@/lib/metricSource';
import { fiscalSelection, readBudgetMatch, writeBudgetMatch, type BudgetMatch, type PeerScope } from '@/lib/budgetPeers';
import { IndicatorComparison } from '@/components/IndicatorComparison';
import {
  METRICS,
  metricDef,
  metricCategory,
  categoryKeys,
  type MapMetricKey,
  type MetricCategory,
  headerEntries,
  groupVariants,
  ELECTION_YEARS,
} from '@/lib/metrics';
import { dataUrl } from '@/lib/paths';
import { fetchJson } from '@/lib/fetchJson';
import { DEFAULT_RATE_YEAR, loadEvaluationAreas, loadEvaluationCoverage, matchesAvailability, type CoverageEntry, type MunicipalityFilter } from '@/lib/evaluationCoverage';
import {
  legacyMapCode, readMapPanel, writeMapPanel, type MapPanel, readProjectComparison, writeProjectComparison,
  readAmountFilter, writeAmountFilter,
} from '@/lib/mapPanel';
import { fetchTopoFeatures } from '@/lib/topo';
import type { RegionScope } from '@/components/Sidebar';
import type { LocalGovBudget, GeoFeature, MapScale } from '@/types/budget';

const ProjectComparisonView = dynamic(() => import('./ProjectComparisonView').then((m) => m.ProjectComparisonView), {
  loading: () => <p className="sankey-body" role="status">比較表を読み込み中…</p>,
});

// Leafletはクライアントサイドでのみ動作
const BudgetMap = dynamic(() => import('@/components/BudgetMap'), {
  ssr: false,
  loading: () => <div className="map-container">地図を読み込み中...</div>,
});

const SCALE_LABELS: Record<MapScale, string> = {
  total: '総額',
  perCapita: '一人当たり',
};

/** カテゴリ切替時のデフォルト指標 */
const CATEGORY_DEFAULT_KEY: Record<MetricCategory, MapMetricKey> = {
  money: 'expenditure',
  population: 'population',
  fiscal: 'fiscalIndex',
  labor: 'avgIncome',
  infra: 'roadPerCapita',
  safety: 'trafficAccidents',
  election: 'electionWinnerMargin',
  evaluation: 'evaluationTransparency',
};

/** 表示階層: 全国（都道府県） / 全国（市区町村） / 特定都道府県内の市区町村 */
type ViewState =
  | { level: 'nation' }
  | { level: 'nationMuni' }
  | { level: 'municipal'; prefCode: string; prefName: string };

interface RegionData {
  budgets: LocalGovBudget[];
  features: GeoFeature[];
}

interface HomeProps {
  initialView?: 'map' | 'comparison';
  initialMetric?: MapMetricKey;
}

export default function Home({ initialView = 'map', initialMetric = 'expenditure' }: HomeProps) {
  const [national, setNational] = useState<RegionData | null>(null);
  const [municipal, setMunicipal] = useState<RegionData | null>(null);
  // 全国市区町村ビュー用の軽量データ（総額・人口・指標のみ。初回切替時に遅延ロード）
  const [nationMuni, setNationMuni] = useState<RegionData | null>(null);
  // 全国市区町村ビューで選択した団体の詳細（内訳）。県単位でキャッシュ
  const [muniDetail, setMuniDetail] = useState<{
    prefCode: string;
    budgets: LocalGovBudget[];
  } | null>(null);
  const [view, setView] = useState<ViewState>({ level: 'nation' });
  const [rateYear, setRateYear] = useState(DEFAULT_RATE_YEAR);
  const [requestedYear, setRequestedYear] = useState<number | null>(null);
  const [metricKey, setMetricKey] = useState<MapMetricKey>(initialMetric);
  // 初期表示は「歳出・一人当たり」。総額は人口マップと化して情報量が乏しく、
  // 一人当たりなら収支図の「あなたの1人分」の世界観ともつながる
  const [scale, setScale] = useState<MapScale>('perCapita');
  // 選挙カテゴリで表示する選挙の年（null は最新）
  const [electionYear, setElectionYear] = useState<number | null>(null);
  const category = metricCategory(metricKey);
  const yearIndependent = metricDef(metricKey).yearIndependent ?? false;
  // 都道府県別のみの指標（犯罪統計等）では市区町村ビューを使わせない
  const prefOnly = metricDef(metricKey).prefOnly ?? false;
  const muniOnly = metricDef(metricKey).muniOnly ?? false;
  const isCategoryMetric = metricDef(metricKey).kind === 'category';
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [loadingDrilldown, setLoadingDrilldown] = useState(false);
  const [panel, setPanel] = useState<MapPanel | null>(null);
  const [budgetMatch, setBudgetMatch] = useState<BudgetMatch | null>(null);
  const [scope, setScope] = useState<PeerScope>('similar');
  const fiscal = useMemo(() => fiscalSelection(metricKey), [metricKey]);
  const [highlighted, setHighlighted] = useState<Set<string> | null>(null);
  const [availability, setAvailability] = useState<MunicipalityFilter | null>(null);
  const localFilter = view.level === 'municipal' && metricKey === 'evaluationCoverage' ? availability : null;
  const [urlRestored, setUrlRestored] = useState(false);
  const [keyword, setKeyword] = useState('');
  const projectQuery = view.level !== 'municipal' && category === 'evaluation' ? keyword : '';
  const [amountFilter, setAmountFilter] = useState<AmountFilter>({});
  const [projectPreview, setProjectPreview] = useState<string | null>(null);
  const projectUnit = useProjectUnit();
  const { setScale: setProjectScale } = projectUnit;
  const { matches: searchHits, retry: retryProjectSearch } = useProjectNameSearch(projectQuery);
  const { matches: projectMatches, allMatches, period } = useMemo(() =>
    projectSearchView(searchHits, view.level === 'nationMuni', amountFilter, projectUnit), [searchHits, view.level, amountFilter, projectUnit]);
  useEffect(() => {
    if (!loadingDrilldown) {
      if (availability && !localFilter) setAvailability(null);
      if (keyword && !projectQuery) setKeyword('');
    }
  }, [availability, localFilter, keyword, projectQuery, loadingDrilldown]);
  const pushHistory = useRef(false);
  const openPanel = useCallback((next: MapPanel | null) => {
    // 事業・資料を開く直前の地図を「戻る」で復元できるようにする。
    pushHistory.current = !!next && (!panel ||
      (next.tab === 'sources' && !!next.source && panel.tab === 'sources' && !panel.source) ||
      (next.tab === 'costs' && !!next.recordId && panel.tab === 'costs' && !panel.recordId));
    setPanel(next);
  }, [panel]);
  // ランキングモーダルの開閉
  const [rankingOpen, setRankingOpen] = useState(false);
  const [comparisonOpen, setComparisonOpen] = useState(initialView === 'comparison');
  const [comparisonXKey, setComparisonXKey] =
    useState<MapMetricKey>('populationDensity');
  const [comparisonYKey, setComparisonYKey] = useState<MapMetricKey>('avgIncome');
  // 公表が遅れる統計はデータのある年度まで。指標比較では両軸に共通の年度を使う。
  const maxYear = Math.min(...(comparisonOpen ? [comparisonXKey, comparisonYKey] : [metricKey])
    .map((key) => metricDef(key).maxYear ?? Infinity));
  // 選択肢の更新と同じ描画で年度を揃える。元の地図に戻れば指定年度を再び使える。
  const evaluationMap = category === 'evaluation' && !comparisonOpen;
  const year = requestedYear === null ? null : evaluationMap ? rateYear : Math.min(requestedYear, maxYear);
  // データ取得失敗時のエラーバナー（再試行コールバック付き）
  const [loadError, setLoadError] = useState<{ message: string; retry: () => void } | null>(null);

  // 連続呼び出しで古い応答が新しい状態を上書きしないよう、要求ごとに採番して照合する
  // 県内と全国の市区町村表示は同じ地図を書き換えるため、要求の順序を共通にする。
  const viewReqRef = useRef(0);
  const cancelViewLoad = useCallback(() => {
    ++viewReqRef.current;
    setLoadingDrilldown(false);
  }, []);
  const [budgetRetry, setBudgetRetry] = useState(0);
  const pendingDetails = useRef(new Map<string, Promise<LocalGovBudget[]>>());
  // 全国市区町村ビューの詳細JSON（県別・約1.8MB）を県コードごとにキャッシュし、
  // 県を切り替えるたびの再ダウンロードを防ぐ
  const muniDetailCacheRef = useRef(new Map<string, LocalGovBudget[]>());
  // 全国市区町村データ（municipal-all/{年度}.json・年度別分割）の取得状況。
  // Mapは取得中含む重複リクエスト防止用、Setはロード完了済み年度（表示のフォールバック判定用）
  const nationMuniLoadsRef = useRef(new Map<number, Promise<boolean>>());
  const nationMuniFgReqRef = useRef(0);
  const [nationMuniYears, setNationMuniYears] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    if (!selectedCode) { setPanel(null); setBudgetMatch(null); }
  }, [selectedCode]);


  // モバイルではトグル群が横スクロールするため、指標切替時に
  // 選択中の指標ボタンが見える位置までスクロールする（デスクトップでは何もしない）。
  // 年度・スケールのトグルは対象外（そちらに合わせると指標が画面外に流れる）
  useEffect(() => {
    document
      .querySelector('[aria-label="表示指標"] .metric-toggle-button.active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [metricKey]);

  // カテゴリごとに最後に選んだ指標を覚え、ハンバーガーで戻ってきたときに復元する
  // （例: 教育費→人口の出生数→歳入・歳出に戻ると教育費のまま）
  const lastKeyByCategoryRef = useRef<Partial<Record<MetricCategory, MapMetricKey>>>({});
  useEffect(() => {
    // 収録段階は補助表示。メニューからは常に決算収録率を開く。
    if (metricKey !== 'evaluationCoverage') lastKeyByCategoryRef.current[metricCategory(metricKey)] = metricKey;
  }, [metricKey]);
  const [searchEntries, setSearchEntries] = useState<SearchEntry[]>([]);
  const [focusTarget, setFocusTarget] = useState<
    { code: string; seq: number; zoom?: boolean } | null
  >(null);
  const focusSeqRef = useRef(0);

  const focusOn = useCallback((code: string, zoom = true) => {
    focusSeqRef.current += 1;
    setFocusTarget({ code, seq: focusSeqRef.current, zoom });
  }, []);

  // 全国（都道府県）データと境界の初回ロード。失敗時はバナーから再試行できる
  const loadCoreData = useCallback(() => {
    setLoadError(null);
    Promise.all([
      fetchJson<LocalGovBudget[]>(dataUrl('/budgets.json')),
      fetchTopoFeatures<any>(dataUrl('/japan.topo.json')),
    ])
      .then(([budgets, geoJson]: [LocalGovBudget[], { features: any[] }]) => {
        const features: GeoFeature[] = geoJson.features.map((feature: any) => ({
          type: 'Feature',
          properties: {
            code: String(feature.properties.id).padStart(2, '0'),
            name: feature.properties.nam_ja,
          },
          geometry: feature.geometry,
        }));
        setNational({ budgets, features });
        // URLの年度指定があれば優先（StrictModeの二重フェッチでも同じ結果になるようここで解決）
        const urlYear = Number(new URLSearchParams(window.location.search).get('y'));
        const available = new Set(budgets.map((b) => b.fiscalYear));
        setRequestedYear(available.has(urlYear) ? urlYear : Math.max(...Array.from(available)));
      })
      .catch((err) => {
        console.error('データ読み込みエラー:', err);
        setLoadError({ message: 'データの読み込みに失敗しました', retry: loadCoreData });
      });
  }, []);

  // 事務事業評価の整備状況（地図の層・収支図からの遷移先）。取れなければ層は「データなし」、遷移先は資料一覧になる
  const [coverage, setCoverage] = useState<Record<string, CoverageEntry> | null>(null);
  const [coverageError, setCoverageError] = useState(false);
  const loadCoverage = useCallback(() => {
    setCoverageError(false);
    loadEvaluationCoverage()
      .then((file) => setCoverage(file.municipalities))
      .catch(() => setCoverageError(true));
  }, []);
  useEffect(loadCoverage, [loadCoverage]);

  // 地図で選んだ団体の最初のタブだけを先読みする。モーダルの描画や資料本文の取得はしない。
  const selectedCoverage = selectedCode ? coverage?.[selectedCode] : undefined;
  useEffect(() => {
    if (!selectedCode || !selectedCoverage) return;
    let disposed = false;
    let cancel: (() => void) | undefined;
    void import('./EvaluationBrowser').then(({ preloadEvaluation }) => {
      if (!disposed) cancel = preloadEvaluation(selectedCode, selectedCoverage);
    }).catch(() => { /* モーダルを開いたときに再試行する。 */ });
    return () => { disposed = true; cancel?.(); };
  }, [selectedCode, selectedCoverage]);

  // 予算データに整備状況を付ける。同じ予算には同じオブジェクトを返し、選択中の団体の参照を安定させる
  const mapRateYear = evaluationMap ? rateYear : null;
  const withCoverage = useMemo(() => {
    const cache = new WeakMap<LocalGovBudget, LocalGovBudget>();
    return (b: LocalGovBudget): LocalGovBudget => {
      const entry = coverage?.[b.code];
      if (!entry) return b;
      let out = cache.get(b);
      if (!out) cache.set(b, (out = { ...b, evaluationCoverage: { ...entry, transparencyYear: mapRateYear ?? b.fiscalYear } }));
      return out;
    };
  }, [coverage, mapRateYear]);

  useEffect(() => {
    fetchJson<SearchEntry[]>(dataUrl('/search-index.json'))
      .then(setSearchEntries)
      .catch((err) => console.error('検索インデックス読み込みエラー:', err));
    loadCoreData();
  }, [loadCoreData]);

  const active =
    view.level === 'municipal' ? municipal : view.level === 'nationMuni' ? nationMuni : national;

  const years = useMemo(
    () => (national ? Array.from(new Set(national.budgets.map((b) => b.fiscalYear))).sort() : []),
    [national]
  );

  // 地図・一覧の表示に使う年度。全国市区町村ビューで未ロードの年度を選んでいる間は、
  // 全団体が「データなし」で塗られるのを避けるため、直近のロード済み年度の表示を維持する
  // （ロード完了で選択年度に切り替わる。ロード中はオーバーレイで明示）
  const dataYear = useMemo(() => {
    if (view.level !== 'nationMuni' || year === null || nationMuniYears.has(year)) return year;
    if (evaluationMap && nationMuni?.budgets.some(b => b.fiscalYear === year)) return year;
    let nearest: number | null = null;
    nationMuniYears.forEach((y) => {
      if (nearest === null || Math.abs(y - year) < Math.abs(nearest - year)) nearest = y;
    });
    return nearest ?? year;
  }, [view, year, nationMuniYears, evaluationMap, nationMuni]);

  // 選択年度の 自治体コード → 予算データ
  const budgetsByCode = useMemo(() => {
    const map = new Map<string, LocalGovBudget>();
    if (active) {
      for (const b of active.budgets) {
        if (b.fiscalYear === dataYear) map.set(b.code, withCoverage(b));
      }
    }
    return map;
  }, [active, dataYear, withCoverage]);

  // 未選択時サイドバーの全国サマリー用（選択年度・現在の表示階層の全団体）
  const regionBudgets = useMemo(() => Array.from(budgetsByCode.values()), [budgetsByCode]);

  const { current: projectComparison, start: startPicking, toggle: togglePick, restore: restoreComparison, eligible, notice } =
    useProjectComparison({
      enabled: category === 'evaluation' && !comparisonOpen && !selectedCode,
      loading: loadingDrilldown, municipal: view.level !== 'nation', budgets: budgetsByCode, highlighted,
      keyword: projectQuery, matches: projectMatches,
    });
  // 全国図での最初の1団体は、自治体名から直接探して表示単位を切り替えられる。
  const chooseLevel = projectComparison?.codes.length === 0 && view.level !== 'municipal' && !highlighted;
  const mapSearchEntries = useMemo(() => {
    if (!eligible) return searchEntries;
    return searchEntries.filter(({ code }) => chooseLevel
      ? projectQuery ? projectMatches?.[code] : matchesAvailability(coverage?.[code], 'projects')
      : eligible.has(code));
  }, [eligible, searchEntries, chooseLevel, projectQuery, projectMatches, coverage]);
  const canPickProjects = !projectQuery || (!!projectMatches && (!period.confirmedOnly ||
    (period.year != null && (period.byKind[period.kind].get(period.year) ?? 0) >= 2)));
  const startComparison = () => {
    pushHistory.current = true;
    setSelectedCode(null);
    setPanel(null);
    startPicking(selectedCode);
  };

  // 選択年度の全国（都道府県）データ。市区町村ビューの背景着色に使う
  const nationalBudgetsByCode = useMemo(() => {
    const map = new Map<string, LocalGovBudget>();
    if (national) {
      for (const b of national.budgets) {
        if (b.fiscalYear === year) map.set(b.code, withCoverage(b));
      }
    }
    return map;
  }, [national, year, withCoverage]);

  // 選択コードから予算データを引く。市区町村ビューで隣県（2桁コード）を
  // 選択した場合は全国データから引く。全国市区町村ビューでは軽量データに
  // 内訳がないため、遅延ロード済みの詳細（県別JSON）があればそちらを優先
  const lookupBudget = useCallback(
    (code: string, fiscalYear: number | null): LocalGovBudget | null => {
      if (fiscalYear === null) return null;
      const source =
        view.level === 'nationMuni' && code.length === 5 && muniDetail?.prefCode === code.slice(0, 2)
          ? muniDetail
          : code.length === 2
            ? national
            : active;
      const found = source?.budgets.find((b) => b.code === code && b.fiscalYear === fiscalYear);
      return found ? withCoverage(found) : null;
    },
    [national, active, view, muniDetail, withCoverage]
  );

  // 地図の切替と収支図が同じ県のデータを待っている場合は、取得と展開も一度だけ行う。
  const getMuniBudgets = useCallback((prefCode: string) => {
    const cached = muniDetailCacheRef.current.get(prefCode);
    if (cached) return Promise.resolve(cached);
    const pending = pendingDetails.current.get(prefCode);
    if (pending) return pending;
    const request = fetchJson<LocalGovBudget[]>(dataUrl(`/budgets/municipal/${prefCode}.json`))
      .then((budgets) => {
        muniDetailCacheRef.current.set(prefCode, budgets);
        return budgets;
      })
      .finally(() => pendingDetails.current.delete(prefCode));
    pendingDetails.current.set(prefCode, request);
    return request;
  }, []);

  // 事業票・評価資料の閲覧だけなら、全年度の財政内訳は必要ない。
  const detailPref = view.level === 'nationMuni' && selectedCode?.length === 5 ? selectedCode.slice(0, 2) : null;
  const needBudget = category !== 'evaluation' || panel?.tab === 'flow' || panel?.tab === 'changes';
  const pendingBudget = !!detailPref && detailPref !== muniDetail?.prefCode && needBudget;
  useEffect(() => {
    if (!pendingBudget || !detailPref) return;
    let active = true;
    setLoadError(null);
    getMuniBudgets(detailPref)
      .then((budgets) => {
        if (active) setMuniDetail({ prefCode: detailPref, budgets });
      })
      .catch((err) => {
        if (!active) return;
        console.error('市区町村詳細データ読み込みエラー:', err);
        setLoadError({
          message: '詳細データの読み込みに失敗しました',
          retry: () => setBudgetRetry((n) => n + 1),
        });
      });
    return () => { active = false; };
  }, [pendingBudget, detailPref, getMuniBudgets, budgetRetry]);

  // 選択団体の詳細。選択年度がまだなければ表示中の年度（dataYear）にフォールバック
  const selectedRegion = selectedCode
    ? (lookupBudget(selectedCode, year) ?? lookupBudget(selectedCode, dataYear))
    : null;

  // 全国版は比較対象の選択と地図にある費目の集計に使う。全費目の比較には県別の明細を読む。
  const peers = useBudgetPeers(selectedRegion?.code.length === 5 && (budgetMatch || fiscal) && !comparisonOpen
    ? selectedRegion.fiscalYear : undefined);
  const peerOptions = { ...peers, scope, onScope: setScope,
    all: selectedRegion?.code.length === 2 ? regionBudgets : peers.all };
  const openBudgetMatch = () => {
    pushHistory.current = true;
    setBudgetMatch({ scale, side: fiscal?.side === 'revenues' ? 'revenue' : 'expenditure' });
  };

  // タブ・履歴・共有時に場所が分かるよう、タイトルを表示中の自治体に追従させる
  // （OGスクレイパーは静的HTMLを読むためSNSカードには効かないが、ブラウザ経由の共有には効く）
  useEffect(() => {
    const base = '地方自治体予算マップ';
    if (comparisonOpen) {
      document.title = `指標比較 | ${base}`;
      return;
    }
    if (projectComparison?.open) {
      document.title = `${projectComparison.query ? projectComparison.query + 'の' : ''}事業比較 | ${base}`;
      return;
    }
    const place =
      selectedRegion?.name ?? (view.level === 'municipal' ? view.prefName : null);
    const subject = category === 'evaluation' ? '事務事業評価' : '財政';
    document.title = place ? `${place}の${subject} | ${base}` : category === 'evaluation' ? `${subject} | ${base}` : base;
  }, [selectedRegion, view, comparisonOpen, category, projectComparison]);

  // 選択団体の全年度データ（サイドバーの推移グラフ・前年比用）
  const yearlyBudgets = useMemo(
    () =>
      selectedCode
        ? years
            .map((y) => lookupBudget(selectedCode, y))
            .filter((b): b is LocalGovBudget => b !== null)
        : [],
    [selectedCode, years, lookupBudget]
  );

  // 地図に渡すフィーチャー。市区町村ビューでは周辺県をグレー地として重ねる
  // （背景を先に置き、市区町村ポリゴンを上に描画する）
  const mapFeatures = useMemo(() => {
    if (view.level === 'nationMuni') {
      return nationMuni?.features ?? [];
    }
    if (view.level !== 'municipal' || !municipal || !national) {
      return national?.features ?? [];
    }
    const background = national.features.filter(
      (f) => f.properties.code !== view.prefCode
    );
    return [...background, ...municipal.features];
  }, [view, municipal, national, nationMuni]);

  // 全国市区町村データ（年度別分割）を追加ロードする。取得中・取得済みなら同じPromiseを返す。
  // 失敗はfalseで返す（エラーバナーは前面ロード側が出す。先読みは静かに諦める）
  const loadNationMuniYear = useCallback((y: number): Promise<boolean> => {
    const existing = nationMuniLoadsRef.current.get(y);
    if (existing) return existing;
    const p = municipalYear(y)
      .then((budgets) => {
        setNationMuni((prev) =>
          prev ? { ...prev, budgets: [...prev.budgets.filter((b) => b.fiscalYear !== y), ...budgets] } : prev
        );
        setNationMuniYears((prev) => new Set(prev).add(y));
        return true;
      })
      .catch((err) => {
        nationMuniLoadsRef.current.delete(y);
        console.error('全国市区町村データ読み込みエラー:', err);
        return false;
      });
    nationMuniLoadsRef.current.set(y, p);
    return p;
  }, []);

  // 表示中の年度のロード（ローディング表示・失敗時のエラーバナー付き）
  const loadNationMuniYearFg = useCallback(
    (y: number) => {
      const reqId = ++nationMuniFgReqRef.current;
      setLoadError(null);
      setLoadingDrilldown(true);
      void loadNationMuniYear(y).then((ok) => {
        if (reqId !== nationMuniFgReqRef.current) return;
        setLoadingDrilldown(false);
        if (!ok) {
          setLoadError({
            message: 'データの読み込みに失敗しました',
            retry: () => loadNationMuniYearFg(y),
          });
        }
      });
    },
    [loadNationMuniYear]
  );

  // 全国市区町村ビューで未ロードの年度に切り替えたら、その年度のデータをロードする
  useEffect(() => {
    if (view.level !== 'nationMuni' || year === null || !nationMuni) return;
    if (nationMuniYears.has(year)) return;
    if (category === 'evaluation' && !comparisonOpen && nationMuni.budgets.some((b) => b.fiscalYear === year)) return;
    loadNationMuniYearFg(year);
  }, [view.level, year, nationMuni, nationMuniYears, loadNationMuniYearFg, category, comparisonOpen]);

  // 初回表示後、残りの年度を新しい順に裏で先読みし、年度切替を待たせない
  useEffect(() => {
    if (view.level !== 'nationMuni' || !nationMuni || years.length === 0 || category === 'evaluation') return;
    let cancelled = false;
    void (async () => {
      for (const y of [...years].sort((a, b) => b - a)) {
        if (cancelled) return;
        await loadNationMuniYear(y);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [view.level, nationMuni, years, loadNationMuniYear, category]);

  // 全国市区町村ビューへ切り替える（境界と表示年度のデータは初回のみフェッチ。
  // 他年度は年度切替時に遅延ロード）。selectCode指定時はその団体を選択して移動（URL復元用）
  const enterNationMuni = useCallback(
    (selectCode?: string, nextPanel: MapPanel | null = null) => {
      const reqId = ++viewReqRef.current;
      const apply = () => {
        setPanel(nextPanel);
        setView({ level: 'nationMuni' });
        setMunicipal(null);
        if (selectCode) {
          setSelectedCode(selectCode);
          focusOn(selectCode);
        } else {
          // 都道府県を選択したままだと市区町村ビューで引けないので解除
          setSelectedCode((c) => (c && c.length === 2 ? null : c));
        }
      };
      if (nationMuni) {
        setLoadingDrilldown(false);
        apply();
        return;
      }
      if (year === null) return;
      const firstYear = year;
      const areasOnly = category === 'evaluation' && !comparisonOpen;
      setLoadError(null);
      setLoadingDrilldown(true);
      Promise.all([
        areasOnly ? loadEvaluationAreas(firstYear) : municipalYear(firstYear),
        fetchTopoFeatures<GeoFeature>(dataUrl('/geo/municipal-all.topo.json')),
      ])
        .then(([budgets, geo]: [LocalGovBudget[], { features: GeoFeature[] }]) => {
          if (reqId !== viewReqRef.current) return;
          // 評価用の索引だけの場合は、ほかの指標を開いた段階で正式な年度データに置き換える。
          if (!areasOnly) {
            nationMuniLoadsRef.current.set(firstYear, Promise.resolve(true));
            setNationMuniYears((prev) => new Set(prev).add(firstYear));
          }
          setNationMuni({ budgets, features: geo.features });
          apply();
        })
        .catch((err) => {
          if (reqId !== viewReqRef.current) return;
          console.error('全国市区町村データ読み込みエラー:', err);
          setLoadError({
            message: 'データの読み込みに失敗しました',
            retry: () => enterNationMuni(selectCode, nextPanel),
          });
        })
        .finally(() => {
          if (reqId === viewReqRef.current) setLoadingDrilldown(false);
        });
    },
    [nationMuni, year, focusOn, category, comparisonOpen]
  );

  // 全国表示の粒度切替（都道府県 ⇔ 市区町村）。ドリルダウン中の切替も全国へ戻す
  const setGranularity = useCallback(
    (granularity: 'pref' | 'muni') => {
      if (granularity === 'pref') {
        cancelViewLoad();
        if (view.level === 'nation') return;
        setPanel(null);
        setView({ level: 'nation' });
        setMunicipal(null);
        // 市区町村を選択したままだと都道府県ビューで引けないので解除
        setSelectedCode((c) => (c && c.length === 5 ? null : c));
        return;
      }
      if (view.level === 'nationMuni') return;
      setPanel(null);
      enterNationMuni();
    },
    [view, enterNationMuni, cancelViewLoad]
  );

  const searchProjects = (value: string) => {
    const query = value.trim();
    // 初回検索で境界の到着前に検索し直した場合も、読み込み中の市区町村地図を引き継ぐ。
    if (!query || !projectQuery || !loadingDrilldown) cancelViewLoad();
    if (urlRestored) setLoadError(null);
    setPanel(null);
    setSelectedCode(null);
    setAvailability(null);
    setKeyword(query);
    if (query !== projectQuery) setAmountFilter({});
    pushHistory.current = !!query && query !== projectQuery;
    // 全国検索は市区町村を最初に表示。再検索時は利用者が選んだ階層を保つ。
    if (urlRestored && query && !projectQuery && view.level !== 'nationMuni') enterNationMuni();
  };

  // 都道府県別のみの指標が選ばれたら市区町村ビュー（全国・ドリルダウンとも）を閉じる
  useEffect(() => {
    if (!comparisonOpen && prefOnly) setGranularity('pref');
  }, [prefOnly, setGranularity, comparisonOpen]);
  // 市区町村別のみの指標（当選者の政党・地元での差）は市区町村ビューに固定する
  useEffect(() => {
    if (!comparisonOpen && muniOnly) setGranularity('muni');
  }, [muniOnly, setGranularity, comparisonOpen]);

  // 都道府県 → 市区町村ビューへドリルダウン。selectCode指定時はその団体を選択して移動
  const drillDown = useCallback((prefCode: string, selectCode?: string, nextPanel: MapPanel | null = null,
    options?: { filter?: MunicipalityFilter | null; fromOverview?: boolean }) => {
    const prefName =
      national?.budgets.find((b) => b.code === prefCode)?.name ?? '';
    const reqId = ++viewReqRef.current;
    setPanel(null);
    setLoadError(null);
    setLoadingDrilldown(true);
    Promise.all([
      getMuniBudgets(prefCode),
      fetchTopoFeatures<GeoFeature>(dataUrl(`/geo/municipal/${prefCode}.topo.json`)),
    ])
      .then(([budgets, geo]: [LocalGovBudget[], { features: GeoFeature[] }]) => {
        // 別の県へ連続ドリルダウンしていたら古い応答は破棄
        if (reqId !== viewReqRef.current) return;
        if (options?.fromOverview) {
          pushHistory.current = true;
          if (options.filter) setMetricKey('evaluationCoverage');
        }
        setAvailability(options?.filter ?? null);
        setMunicipal({ budgets, features: geo.features });
        setView({ level: 'municipal', prefCode, prefName });
        setSelectedCode(selectCode ?? null);
        setPanel(selectCode ? nextPanel : null);
        if (selectCode) focusOn(selectCode);
      })
      .catch((err) => {
        if (reqId !== viewReqRef.current) return;
        console.error('市区町村データ読み込みエラー:', err);
        setLoadError({
          message: 'データの読み込みに失敗しました',
          retry: () => drillDown(prefCode, selectCode, nextPanel, options),
        });
      })
      .finally(() => {
        if (reqId === viewReqRef.current) setLoadingDrilldown(false);
      });
  }, [national, focusOn, getMuniBudgets]);

  // --- URL共有: 表示状態（年度・指標・粒度・選択）をクエリに反映・復元 ---
  // 共有リンク（旧 /evaluations/ の資料・検索リンクも含む）と履歴から復元する。
  const restoreLocation = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const legacy = legacyMapCode(params);
    // 指標はクエリ（m）優先、なければ指標別の事前ビルドページ（/m/{指標}）のパスから復元
    const pathMetric = window.location.pathname.match(/\/m\/([A-Za-z]+)\/?$/)?.[1];
    const m = params.get('m') ?? pathMetric;
    const evaluationPage = /\/evaluations\/?$/.test(window.location.pathname);
    const restoredMetric = METRICS.find(d => d.key === m)?.key ?? (evaluationPage ? 'evaluationTransparency' : 'expenditure');
    setMetricKey(restoredMetric);
    setComparisonOpen(/\/compare\/?$/.test(window.location.pathname));
    const comparisonX = params.get('x');
    const comparisonY = params.get('yMetric');
    if (comparisonX && METRICS.some((d) => d.key === comparisonX)) {
      setComparisonXKey(comparisonX as MapMetricKey);
    }
    if (comparisonY && METRICS.some((d) => d.key === comparisonY)) {
      setComparisonYKey(comparisonY as MapMetricKey);
    }
    const s = params.get('s');
    setScale(s === 'total' ? 'total' : 'perCapita');
    const restoredYear = Number(params.get('y'));
    if (metricCategory(restoredMetric) === 'evaluation') {
      setRateYear(years.includes(restoredYear) ? restoredYear : DEFAULT_RATE_YEAR);
    } else if (years.includes(restoredYear)) setRequestedYear(restoredYear);
    const election = Number(params.get('election'));
    setElectionYear(ELECTION_YEARS.some(y => y === election) ? election : null);

    // 県別の事前ビルドページ（/p/{県コード}）ではパスを選択状態の初期値にする
    // （クエリの sel があればそちらを優先）
    const pathPref = window.location.pathname.match(/\/p\/(\d{2})\/?$/)?.[1];
    const code = legacy ?? params.get('sel') ?? pathPref;
    const sel = code && /^(0[1-9]|[123]\d|4[0-7])(?:\d{3})?$/.test(code) ? code : null;
    const muniSel = sel?.length === 5 ? sel : undefined;
    const prefSel = sel?.length === 2 ? sel : undefined;
    const v = params.get('v');
    // 評価マップの入口では市区町村を表示。既存の地域・事業検索・比較リンクの粒度は保つ。
    const startMunicipal = !m && evaluationPage
      && !sel && Array.from(params.keys()).every(k => k === 'y');
    const nationMuni = !prefSel && !v && (startMunicipal || params.get('g') === 'muni');
    const drillPref = prefSel || nationMuni ? null : muniSel?.slice(0, 2)
      ?? (v && /^(0[1-9]|[123]\d|4[0-7])$/.test(v) ? v : null);
    const level = drillPref ? 'municipal' : nationMuni ? 'nationMuni' : 'nation';
    const available = params.get('available');
    const filter = drillPref && (available === 'costs' || available === 'projects') ? available : null;
    const savedScope = params.get('scope');
    setScope(savedScope === 'national' || savedScope === 'prefecture' ? savedScope : 'similar');
    setBudgetMatch(readBudgetMatch(params, sel));
    const nextPanel = muniSel || prefSel ? readMapPanel(params, window.location.hash) : null;
    setKeyword(drillPref ? '' : params.get('project')?.trim().slice(0, 100) ?? '');
    setAmountFilter(readAmountFilter(params));
    setProjectScale(params.get('amountScale') === 'perCapita' ? 'perCapita' : 'total');
    restoreComparison(sel ? null : readProjectComparison(params, level !== 'nation', drillPref));
    pushHistory.current = false;
    cancelViewLoad();
    // 同じ地図内の「戻る」「進む」では地形を再取得しない。別の地域の詳細は地図と一緒に開く。
    if (view.level === level && (view.level !== 'municipal' || view.prefCode === drillPref)) {
      setPanel(nextPanel);
      setAvailability(filter);
      if (sel === selectedCode) return;
      setSelectedCode(sel);
      if (sel && !(nextPanel && params.has('project'))) focusOn(sel);
      return;
    }
    if (drillPref) {
      drillDown(drillPref, muniSel, nextPanel, { filter });
    } else if (level === 'nationMuni') {
      setPanel(null);
      if (!muniSel) setSelectedCode(null);
      enterNationMuni(muniSel, nextPanel);
    } else {
      setPanel(nextPanel);
      setView({ level: 'nation' });
      setMunicipal(null);
      setSelectedCode(prefSel ?? null);
      if (prefSel) focusOn(prefSel);
    }
  }, [cancelViewLoad, drillDown, enterNationMuni, focusOn, selectedCode, view, restoreComparison, setProjectScale, years]);

  useEffect(() => {
    if (!national) return;
    if (!urlRestored) {
      // 初期地図の到着前にも全国検索は送信できる。画面で確定した検索を初期URLで消さない。
      if (projectQuery) enterNationMuni();
      else restoreLocation();
      setUrlRestored(true);
    }
    window.addEventListener('popstate', restoreLocation);
    return () => window.removeEventListener('popstate', restoreLocation);
  }, [national, restoreLocation, urlRestored, projectQuery, enterNationMuni]);

  // 状態が変わるたびにURLへ書き出す（復元前は書かない）
  useEffect(() => {
    if (!urlRestored || loadingDrilldown) return;
    // 事前ビルドページ（OGP入り）のパスに載せ替える。都道府県選択（県名入り）を優先し、
    // それ以外で指標を選んでいれば指標別ページ（指標名入りタイトル＋指標別コロプレス画像）。
    // そのままURLを共有すると「どこの・何の」地図かが伝わる
    const onPrefPage =
      !comparisonOpen &&
      selectedCode !== null &&
      selectedCode.length === 2 &&
      view.level !== 'nationMuni';
    const onMetricPage = !comparisonOpen && !onPrefPage && metricKey !== 'expenditure';
    const params = new URLSearchParams();
    if (year !== null) params.set('y', String(year));
    if (electionYear !== null && (category === 'election' || comparisonOpen)) params.set('election', String(electionYear));
    if (comparisonOpen) {
      if (selectedCode) params.set('sel', selectedCode);
      params.set('x', comparisonXKey);
      params.set('yMetric', comparisonYKey);
      if (scale !== 'perCapita') params.set('s', scale);
      if (view.level === 'nationMuni') params.set('g', 'muni');
    } else {
      if (metricKey !== 'expenditure' && !onMetricPage) params.set('m', metricKey);
      if (scale !== 'perCapita') params.set('s', scale);
      if (view.level === 'nationMuni') params.set('g', 'muni');
      if (view.level === 'municipal') params.set('v', view.prefCode);
      if (localFilter) params.set('available', localFilter);
      if (projectQuery) {
        params.set('project', projectQuery);
        writeAmountFilter(params, amountFilter);
      }
      if ((projectQuery || projectComparison || panel?.tab === 'costs' || panel?.tab === 'projects') && projectUnit.scale === 'perCapita') params.set('amountScale', 'perCapita');
      if (selectedCode) params.set('sel', selectedCode);
      if (selectedCode?.length === 5 && scope !== 'similar' && (fiscal || budgetMatch)) params.set('scope', scope);
      if (budgetMatch && selectedCode) writeBudgetMatch(params, budgetMatch);
      else if (panel && selectedCode) writeMapPanel(params, panel);
      if (projectComparison) writeProjectComparison(params, projectComparison);
    }
    const path = comparisonOpen
      ? dataUrl('/compare/')
      : onPrefPage
        ? dataUrl(`/p/${selectedCode}/`)
        : onMetricPage
          ? dataUrl(`/m/${metricKey}/`)
          : dataUrl('/');
    const qs = params.toString();
    const url = `${path}${qs ? `?${qs}` : ''}`;
    if (window.location.pathname + window.location.search + window.location.hash !== url) {
      if (pushHistory.current) window.history.pushState(null, '', url);
      else window.history.replaceState(null, '', url);
    }
    pushHistory.current = false;
  }, [
    urlRestored, category, electionYear, budgetMatch, scope, fiscal,
    loadingDrilldown,
    year,
    metricKey,
    scale,
    view,
    localFilter,
    projectQuery,
    amountFilter,
    projectUnit.scale,
    projectComparison,
    selectedCode,
    panel,
    comparisonOpen,
    comparisonXKey,
    comparisonYKey,
  ]);

  // 「全国に戻る」ポップアップから全国ビューへ復帰
  // （表示していた県を選択状態にし、ドリルダウン用ポップアップも出す）
  const backToNation = useCallback(() => {
    cancelViewLoad();
    setPanel(null);
    if (view.level === 'municipal') {
      setSelectedCode(view.prefCode);
      focusOn(view.prefCode, false);
    } else {
      setSelectedCode(null);
    }
    setView({ level: 'nation' });
    setMunicipal(null);
  }, [view, focusOn, cancelViewLoad]);

  // 選択の反映。市区町村ビューで他県（2桁コード）を選択したら
  // 市区町村レイヤーを閉じて全国ビューに戻る（選択は維持）
  const handleSelectCode = useCallback(
    (code: string | null) => {
      cancelViewLoad();
      const match = code && projectQuery && projectMatches?.[code];
      setPanel(match ? { tab: 'projects', query: projectQuery, nameOnly: true } : null);
      if ((localFilter || projectQuery) && code && !selectedCode) pushHistory.current = true;
      setSelectedCode(code);
      if (
        code !== null &&
        code.length === 2 &&
        view.level === 'municipal' &&
        code !== view.prefCode
      ) {
        setView({ level: 'nation' });
        setMunicipal(null);
        // ビュー切替でクリック時のポップアップが閉じるため、全国ビュー側で出し直す
        focusOn(code, false);
      }
    },
    [view, focusOn, cancelViewLoad, localFilter, selectedCode, projectQuery, projectMatches]
  );

  // 検索結果の選択
  const handleSearchSelect = useCallback(
    (entry: SearchEntry) => {
      // 検索結果にある同じ階層の団体は、地図の点や一覧と同じ事業票を開く。
      if (projectQuery && projectMatches?.[entry.code] && (view.level === 'nationMuni') === !!entry.prefCode) {
        handleSelectCode(entry.code);
        return;
      }
      cancelViewLoad();
      setPanel(null);
      if (!entry.prefCode) {
        // 都道府県: 選択して移動（市区町村ビュー中なら全国ビューへ戻る）
        if (view.level !== 'nation') {
          setView({ level: 'nation' });
          setMunicipal(null);
        }
        setSelectedCode(entry.code);
        focusOn(entry.code);
      } else if (view.level === 'nationMuni') {
        // 全国市区町村ビュー中: そのまま選択して移動
        setSelectedCode(entry.code);
        focusOn(entry.code);
      } else if (view.level === 'municipal' && view.prefCode === entry.prefCode) {
        // 表示中の県内の市区町村: 選択して移動
        setSelectedCode(entry.code);
        focusOn(entry.code);
      } else {
        // 他県の市区町村: その県にドリルダウンして選択
        drillDown(entry.prefCode, entry.code);
      }
    },
    [view, cancelViewLoad, drillDown, focusOn, projectQuery, projectMatches, handleSelectCode]
  );

  const localView = view.level === 'municipal';
  const viewKey =
    view.level === 'municipal'
      ? `municipal-${view.prefCode}`
      : view.level === 'nationMuni'
        ? 'nation-muni'
        : 'nation';

  // サイドバーの中央値・合計ラベルの母集団（全国／県内）と単位を、
  // regionBudgetsの中身ではなく現在の表示階層から決める（ロード中の取り違え防止）
  const regionScope = useMemo<RegionScope>(() => {
    if (view.level === 'municipal') {
      return { kind: 'municipal', unit: '市区町村', prefName: view.prefName };
    }
    if (view.level === 'nationMuni') return { kind: 'nationMuni', unit: '市区町村' };
    return { kind: 'nation', unit: '都道府県' };
  }, [view]);

  return (
    <ProjectUnitContext.Provider value={projectUnit}>
    <div className="container">
      <header className="header">
        <h1>地方自治体予算マップ</h1>
        <div className="header-controls">
          {!comparisonOpen && <div className="header-toggles">
            {/* 見方の切替（総額／一人当たり、配分額／前年度比…）は主の指標列の左に置き、主の列の位置が動かないようにする */}
            {category === 'money' && metricDef(metricKey).kind === 'money' && (
              <div className="metric-toggle" role="group" aria-label="表示スケール">
                {(Object.keys(SCALE_LABELS) as MapScale[]).map((s) => (
                  <button
                    key={s}
                    className={`metric-toggle-button ${scale === s ? 'active' : ''}`}
                    onClick={() => setScale(s)}
                    aria-pressed={scale === s}
                  >
                    {SCALE_LABELS[s]}
                  </button>
                ))}
              </div>
            )}
            {/* 組（道路の国費など）を選んだときだけ、見方の切替を下の段に出す（総額／一人当たりと同じ作法） */}
            {metricDef(metricKey).group && (
              <div className="metric-toggle" role="group" aria-label={`${metricDef(metricKey).group!.label}の見方`}>
                {groupVariants(metricDef(metricKey).group!.key).map((v) => (
                  <button
                    key={v.key}
                    className={`metric-toggle-button ${metricKey === v.key ? 'active' : ''}`}
                    onClick={() => setMetricKey(v.key)}
                    aria-pressed={metricKey === v.key}
                    title={metricDef(v.key).description}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            )}
            {category === 'evaluation' ? (
              <strong className="ev-map-title">
                {projectQuery ? '事業名検索' : metricKey === 'evaluationTransparency'
                  ? <><span className="ev-long-label">事業別</span>決算<span className="ev-long-label">額の</span>収録率</>
                  : '資料の収録状況'}
              </strong>
            ) : <div
              className={`metric-toggle ${categoryKeys(category).length > 5 ? 'compact' : ''}`}
              role="group"
              aria-label="表示指標"
            >
              {headerEntries(category, metricKey).map((entry) => {
                const def = metricDef(entry.key);
                const active = entry.groupKey ? metricDef(metricKey).group?.key === entry.groupKey : metricKey === entry.key;
                return (
                  <button
                    key={entry.key}
                    className={`metric-toggle-button ${active ? 'active' : ''}`}
                    onClick={() => setMetricKey(entry.key)}
                    aria-pressed={active}
                    title={entry.groupKey ? `${entry.label}（${groupVariants(entry.groupKey).map((v) => v.label).join('・')}）` : def.description}
                  >
                    {entry.label}
                  </button>
                );
              })}
            </div>}
          </div>}
            {comparisonOpen || (category === 'evaluation' && (metricKey !== 'evaluationTransparency' || projectQuery)) ? null : category === 'election' ? (
              <div className="year-select" title="表示する選挙">
                <select aria-label="選挙" value={electionYear ?? ELECTION_YEARS[ELECTION_YEARS.length - 1]} onChange={(e) => setElectionYear(Number(e.target.value))}>
                  {ELECTION_YEARS.map((y) => (
                    <option key={y} value={y}>{y}年</option>
                  ))}
                </select>
              </div>
            ) : yearIndependent ? (
              <div className="year-select year-select--fixed" title="この指標は年度によらない値です（表示は値の年）">
                <select aria-label="年度" value="fixed" disabled>
                  <option value="fixed">{metricSource(metricKey, year, scale).label}</option>
                </select>
              </div>
            ) : (
              <div className="year-select">
                <select aria-label="年度" value={year ?? ''} onChange={(e) => (evaluationMap ? setRateYear : setRequestedYear)(Number(e.target.value))}>
                  {years.filter((y) => y <= maxYear).map((y) => (
                    <option key={y} value={y}>{y}年度</option>
                  ))}
                </select>
              </div>
            )}
          <MetricMenu
            metricKey={metricKey}
            comparisonActive={comparisonOpen}
            onSelectCategory={(c) => {
              setPanel(null);
              setComparisonOpen(false);
              setMetricKey(lastKeyByCategoryRef.current[c] ?? CATEGORY_DEFAULT_KEY[c])
            }}
            onSelectComparison={() => {
              if (comparisonOpen) return;
              pushHistory.current = true;
              setPanel(null);
              setComparisonOpen(true);
              if (metricDef(metricKey).kind !== 'category') {
                setComparisonXKey(metricKey);
                if (metricKey === comparisonYKey) setComparisonYKey(metricKey === 'avgIncome' ? 'populationDensity' : 'avgIncome');
              }
              setRankingOpen(false);
              if (view.level === 'municipal') enterNationMuni(selectedCode ?? undefined);
            }}
          />
        </div>
      </header>
      {comparisonOpen ? (
        <IndicatorComparison
          budgets={regionBudgets}
          years={years.filter((y) => y <= maxYear)}
          year={dataYear}
          selectedCode={selectedCode}
          onElectionYearChange={setElectionYear}
          xKey={comparisonXKey}
          yKey={comparisonYKey}
          scale={scale}
          electionYear={electionYear}
          granularity={view.level === 'nation' ? 'pref' : 'muni'}
          loading={!urlRestored || loadingDrilldown}
          onYearChange={setRequestedYear}
          onXKeyChange={setComparisonXKey}
          onYKeyChange={setComparisonYKey}
          onScaleChange={setScale}
          onGranularityChange={setGranularity}
        />
      ) : <main className={category === 'evaluation' ? 'main evaluation-map' : 'main'} data-project-search={projectQuery ? '' : undefined}>
        <div className="map-container">
          <BudgetMap
            viewKey={viewKey}
            features={mapFeatures}
            focusFeatures={active?.features ?? []}
            budgetsByCode={budgetsByCode}
            backgroundBudgetsByCode={
              view.level === 'municipal' ? nationalBudgetsByCode : undefined
            }
            metricKey={metricKey}
            scale={scale}
            electionYear={electionYear}
            selectedCode={selectedCode}
            onSelectCode={projectComparison ? togglePick : handleSelectCode}
            picks={projectComparison?.codes}
            onStartComparison={!loadingDrilldown && coverage && canPickProjects ? startComparison : undefined}
            highlighted={category === 'evaluation' ? eligible ?? highlighted : null}
            projectQuery={projectQuery}
            projectMatches={projectMatches ?? undefined}
            projectPreview={projectPreview}
            projectPeriod={period}
            onDrillDown={prefOnly ? undefined : drillDown}
            onBack={view.level === 'municipal' ? backToNation : undefined}
            focusTarget={focusTarget}
            borderFeatures={view.level === 'nationMuni' ? national?.features : undefined}
            onPanelChange={openPanel}
          />
          <div className="map-options">
            <SearchBox
              placeholder={projectComparison ? '比較候補を検索' : category === 'evaluation' ? '自治体を検索' : undefined}
              entries={mapSearchEntries}
              onSelect={projectComparison ? ({ code }) => {
                if (chooseLevel && !eligible?.has(code)) {
                  restoreComparison({ ...projectComparison, codes: [code] });
                  setGranularity(code.length === 5 ? 'muni' : 'pref');
                } else togglePick(code);
              } : handleSearchSelect}
            />
            {!isCategoryMetric && !projectQuery && (
              <button className="ranking-toggle" onClick={() => setRankingOpen(true)}>
                ランキング
              </button>
            )}
            {/* 都道府県別のみの指標では表示単位の切替を出さない */}
            {!prefOnly && (
              <div className="granularity-toggle" role="group" aria-label={localView ? '表示範囲' : '表示単位'}>
                {localView ? (
                  <span className="granularity-button active ev-local-scope" aria-current="true">{view.prefName}内</span>
                ) : (
                  <button
                    className={`granularity-button ${view.level !== 'nationMuni' ? 'active' : ''}`}
                    onClick={() => setGranularity('pref')}
                    aria-pressed={view.level !== 'nationMuni'}
                    disabled={muniOnly}
                    title={muniOnly ? 'この指標は市区町村別のみ' : undefined}
                  >
                    都道府県
                  </button>
                )}
                <button
                  className={`granularity-button ${view.level === 'nationMuni' ? 'active' : ''}`}
                  onClick={() => setGranularity('muni')}
                  aria-pressed={view.level === 'nationMuni'}
                >
                  {localView ? '全国の市区町村' : '市区町村'}
                </button>
              </div>
            )}
          </div>
          {loadingDrilldown && <div className="map-loading">市区町村データを読み込み中...</div>}
          {loadError && (
            <div className="load-error-banner" role="alert">
              <span>{loadError.message}</span>
              <button
                className="load-error-retry"
                onClick={() => {
                  const retry = loadError.retry;
                  setLoadError(null);
                  retry();
                }}
              >
                再試行
              </button>
              <button
                className="load-error-dismiss"
                aria-label="閉じる"
                onClick={() => setLoadError(null)}
              >
                ×
              </button>
            </div>
          )}
          {rankingOpen && (
            <RankingModal
              budgets={regionBudgets}
              metricKey={metricKey}
              scale={scale}
              electionYear={electionYear}
              year={yearIndependent ? null : evaluationMap ? rateYear : dataYear}
              selectedCode={selectedCode}
              localName={metricKey === 'evaluationTransparency' && view.level === 'municipal' ? view.prefName : undefined}
              granularity={view.level === 'nationMuni' ? 'muni' : 'pref'}
              onGranularityChange={setGranularity}
              prefOnly={prefOnly}
              loading={loadingDrilldown}
              onSelect={(code) => {
                setRankingOpen(false);
                if (projectComparison) { togglePick(code); return; }
                setPanel(null);
                setSelectedCode(code);
                focusOn(code);
              }}
              onClose={() => setRankingOpen(false)}
            />
          )}
        </div>
        {category === 'evaluation' ? (
          <EvaluationSidebar key={metricKey + viewKey}
            rateYear={rateYear}
            onToggleLayer={() => {
              setAvailability(null);
              setMetricKey(metricKey === 'evaluationTransparency' ? 'evaluationCoverage' : 'evaluationTransparency');
            }}
            onStartComparison={startComparison}
            picker={projectComparison && eligible ? {
              codes: projectComparison.codes, budgets: budgetsByCode, eligible, notice, onToggle: togglePick,
              onOpen: () => {
                pushHistory.current = true;
                const fromSearch = projectQuery && projectComparison.query === projectQuery;
                restoreComparison({
                  ...projectComparison, open: true,
                  year: projectComparison.year ?? (fromSearch ? period.year : undefined),
                  kind: projectComparison.kind ?? (fromSearch ? period.kind : undefined),
                });
              },
              onEnd: () => restoreComparison(null),
            } : undefined}
            coverage={coverage}
            available={localFilter}
            keyword={projectQuery}
            projectMatches={projectMatches}
            allMatches={allMatches}
            onPreview={setProjectPreview}
            period={period}
            onPeriodChange={(filter) => {
              setAmountFilter(filter);
              if (projectComparison && projectComparison.query === projectQuery) {
                restoreComparison({ ...projectComparison, year: undefined, kind: undefined });
              }
            }}
            onSearch={searchProjects}
            onRetrySearch={retryProjectSearch}
            onScope={setGranularity}
            loadingMap={!urlRestored || loadingDrilldown}
            onClearAvailable={() => setAvailability(null)}
            region={projectQuery && panel ? null : selectedRegion}
            regions={regionBudgets}
            scope={regionScope}
            transparency={metricKey === 'evaluationTransparency'}
            onHighlight={setHighlighted}
            coverageError={coverageError}
            onRetryCoverage={loadCoverage}
            onPanelChange={openPanel}
            onSelect={(code) => { handleSelectCode(code); if (code && !projectMatches?.[code]) focusOn(code); }}
            onDrillDown={(code, filter) => drillDown(code, undefined, null, { filter, fromOverview: true })}
          />
        ) : (
          <Sidebar
            selectedRegion={selectedRegion}
            yearlyBudgets={yearlyBudgets}
            regionBudgets={regionBudgets}
            peers={peerOptions}
            onCompare={openBudgetMatch}
            onTrend={(key) => openPanel({ tab: 'changes', ...fiscalSelection(key), unit: scale })}
            regionScope={regionScope}
            metricKey={metricKey}
            scale={scale}
            electionYear={electionYear}
            onShowFlow={() => openPanel({ tab: 'flow' })}
          />
        )}
        {budgetMatch && selectedRegion && !pendingBudget && (
          <BudgetComparisonModal key={selectedRegion.code + '-' + selectedRegion.fiscalYear}
            budget={selectedRegion} peers={peerOptions} match={budgetMatch} onChange={setBudgetMatch}
            focusItem={fiscal?.item} getDetails={getMuniBudgets} onClose={() => setBudgetMatch(null)} />
        )}
        {projectComparison?.open && !loadingDrilldown && (
          <MapDialog label="自治体の事業を比較" onClose={() => restoreComparison({ ...projectComparison, open: false })}>
            <div className="modal-head ev-compare-head">
              <h3>自治体の事業を比較</h3>
              <button className="modal-close" type="button" aria-label="閉じる" title="地図に戻る"
                onClick={() => restoreComparison({ ...projectComparison, open: false })}>×</button>
            </div>
            <ProjectComparisonView key={projectComparison.codes.join(',')} selection={projectComparison}
              budgets={budgetsByCode} onChange={restoreComparison} />
          </MapDialog>
        )}
        {panel && selectedRegion && (
          <MapProjectPeriod.Provider value={projectQuery ? period : undefined}>
            <SankeyModal key={selectedRegion.code} budget={selectedRegion} yearlyBudgets={yearlyBudgets}
              pendingBudget={pendingBudget} retryBudget={pendingBudget ? loadError?.retry : undefined}
              initialTrend={{ ...fiscal, unit: fiscal ? scale : 'total' }}
              fromFiscalMap={!!fiscal} transparency={metricKey === 'evaluationTransparency'}
              panel={panel} onPanelChange={openPanel}
              onClose={() => projectQuery ? handleSelectCode(null) : openPanel(null)} />
          </MapProjectPeriod.Provider>
        )}
      </main>}
    </div>
    </ProjectUnitContext.Provider>
  );
}
