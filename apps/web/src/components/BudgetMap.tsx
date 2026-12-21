'use client';
import { categoryColor, categoryOrder } from '@/lib/parties';
import type { ProjectMatches, ProjectMatch } from '@/lib/projectNameSearch';
import { formatFigure } from '@/lib/projectUnits';
import { amountBands, amountBand, byAmount, type AmountOptions } from '@/lib/projectAmounts';
import { FLOW_KIND_LABEL } from '@/lib/projectCostFlow';
import type { MapPanel } from '@/lib/mapPanel';

/** 欠損ではなく「対象外」を示す薄い灰色（要確認度の新規・終了など） */
const EXCLUDED_COLOR = '#d9dde3';

import { useEffect, useRef, useCallback, useMemo, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  GeoJSON,
  Marker,
  ZoomControl,
  useMapEvents,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';
import type { Layer, Path } from 'leaflet';
import type { LocalGovBudget, GeoFeature, MapScale } from '@/types/budget';
import {
  metricValue,
  formatMetricValue,
  metricDisplayLabel,
  metricDef,
  type MapMetricKey,
  metricLabelValue,
} from '@/lib/metrics';
import {
  NO_DATA_COLOR,
  DIVERGING_NEG,
  DIVERGING_POS,
  rampFor,
  computeBreaks,
  classColor,
  getClassColor,
  computeSignedBreaks,
  getDivergingColor,
} from '@/lib/choropleth';
import { COVERAGE_COLORS, COVERAGE_LEVELS, RATE_BANDS, rateBand } from '@/lib/evaluationCoverage';

const coverageLegend = COVERAGE_LEVELS.map((label) => ({ color: COVERAGE_COLORS[label], label }));
const compactCoverage = ['事業コスト', '整理済み事業票', '評価資料本文', '他の公式本文', '案内のみ', '未確認'];
const compactRates = ['30%以上', '10〜30%未満', '1〜10%未満', '1%未満', '比較不可', '決算額未確認'];

interface BudgetMapProps {
  /** ビュー識別子（変わるとレイヤーを作り直す） */
  viewKey: string;
  features: GeoFeature[];
  /**
   * 表示範囲合わせに使う主役のフィーチャー。
   * 市区町村ビューではfeaturesに周辺県の背景も含まれるため分けて渡す。
   * 省略時はfeatures全体
   */
  focusFeatures?: GeoFeature[];
  /** 選択年度の 自治体コード → 予算データ（現在の階層） */
  budgetsByCode: Map<string, LocalGovBudget>;
  /**
   * 市区町村ビューで背景の都道府県（2桁コード）を塗るための
   * 全国データ。全国モードの濃淡がそのまま維持される
   */
  backgroundBudgetsByCode?: Map<string, LocalGovBudget>;
  metricKey: MapMetricKey;
  scale: MapScale;
  /** 選挙カテゴリで表示する選挙の年（null は最新） */
  electionYear?: number | null;
  /** 選択中の自治体コード（pageが管理し、ビュー切替をまたいで維持される） */
  selectedCode: string | null;
  onSelectCode: (code: string | null) => void;
  /** 都道府県（2桁コード）クリック時にドリルダウン用ポップアップを出す */
  onDrillDown?: (code: string) => void;
  /** 市区町村ビューでのみ渡される。県域の近くに「全国に戻る」ポップアップを出す */
  onBack?: () => void;
  /**
   * 検索などで特定の自治体へ地図を移動させる。seqが変わるたびに実行される。
   * zoom: false ならズームせずポップアップ表示のみ（都道府県の場合）
   */
  focusTarget?: { code: string; seq: number; zoom?: boolean } | null;
  /** 塗り分けの上に線だけ重ねる境界（全国市区町村ビューの県境など） */
  borderFeatures?: GeoFeature[];
  /** 選択ポップアップから詳細モーダルを開く */
  onPanelChange: (panel: MapPanel) => void;
  highlighted?: ReadonlySet<string> | null;
  projectQuery?: string;
  projectMatches?: ProjectMatches;
  projectPreview?: string | null;
  projectPeriod: AmountOptions;
  picks?: string[];
  onStartComparison?: () => void;
}

const NATION_CENTER: [number, number] = [36.5, 138];
function hitLabel(name: string, hit: ProjectMatch) {
  const { total, figure } = hit;
  return total?.yen == null || !figure ? name + ' · 金額未確認'
    : `${name} · ${total.year}年度 ${FLOW_KIND_LABEL[total.kind]} ${formatFigure(figure)}`;
}
const NATION_ZOOM = 5;
const PREFECTURE_LABEL_MAX_ZOOM = 6;

interface PrefectureLabel {
  code: string;
  center: [number, number];
  icon: L.DivIcon;
}

/** 地理院タイル側で都道府県名が省略される縮小時だけ補助ラベルを表示する */
function PrefectureLabels({ labels }: { labels: PrefectureLabel[] }) {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());

  useEffect(() => {
    // 初期表示の範囲合わせが先に終わっている場合も実際の縮尺で配置する。
    const update = () => setZoom(map.getZoom());
    update();
    map.on('zoomend', update);
    return () => { map.off('zoomend', update); };
  }, [map]);

  if (zoom > PREFECTURE_LABEL_MAX_ZOOM) return null;

  const occupied: L.Point[] = [];
  // 縮小した全国図では隣り合う県名が地形を覆うため、ラベルの間隔を広く取る。
  const spacing = zoom < 5 ? 32 : 22;
  const visible = labels.filter(({ center }) => {
    const point = map.project(center, zoom);
    if (occupied.some((p) => Math.abs(p.x - point.x) < 60 && Math.abs(p.y - point.y) < spacing)) return false;
    occupied.push(point);
    return true;
  });
  return (
    <>
      {visible.map(({ code, center, icon }) => (
        <Marker
          key={`prefecture-label-${code}`}
          position={center}
          icon={icon}
          interactive={false}
          keyboard={false}
        />
      ))}
    </>
  );
}

// ポリゴンの面積を計算（符号付き）
function calcPolygonArea(coords: number[][]): number {
  let area = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    area += coords[i][0] * coords[i + 1][1];
    area -= coords[i + 1][0] * coords[i][1];
  }
  return Math.abs(area / 2);
}

// ポリゴンの重心を計算
function calcPolygonCentroid(coords: number[][]): [number, number] {
  let cx = 0, cy = 0, area = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const cross = coords[i][0] * coords[i + 1][1] - coords[i + 1][0] * coords[i][1];
    cx += (coords[i][0] + coords[i + 1][0]) * cross;
    cy += (coords[i][1] + coords[i + 1][1]) * cross;
    area += cross;
  }
  area /= 2;
  cx /= (6 * area);
  cy /= (6 * area);
  return [cy, cx]; // [lat, lng]
}

// 最大ポリゴンの重心を取得
function getLargestPolygonCenter(geometry: any): [number, number] | null {
  if (geometry.type === 'Polygon') {
    return calcPolygonCentroid(geometry.coordinates[0]);
  }

  if (geometry.type === 'MultiPolygon') {
    let maxArea = 0;
    let largestCoords: number[][] | null = null;

    for (const polygon of geometry.coordinates) {
      const area = calcPolygonArea(polygon[0]);
      if (area > maxArea) {
        maxArea = area;
        largestCoords = polygon[0];
      }
    }

    if (largestCoords) {
      return calcPolygonCentroid(largestCoords);
    }
  }

  return null;
}

function metricValues(
  budgets: Map<string, LocalGovBudget>,
  metricKey: MapMetricKey,
  scale: MapScale,
  electionYear: number | null = null
): number[] {
  return Array.from(budgets.values())
    .map((b) => metricValue(b, metricKey, scale, electionYear))
    .filter((v): v is number => v !== null);
}

function breaksFor(budgets: Map<string, LocalGovBudget>, metricKey: MapMetricKey, scale: MapScale, electionYear: number | null = null): number[] {
  if (metricKey === 'evaluationTransparency') return []; // 資料の収録段階を含む固定区分
  return computeBreaks(metricValues(budgets, metricKey, scale, electionYear));
}

/** 地図の何もない場所（海など）のクリックを拾う */
function MapClickHandler({ onClick }: { onClick: () => void }) {
  useMapEvents({ click: onClick });
  return null;
}

/** 地図インスタンスを親コンポーネントへ渡す */
function MapRef({ mapRef }: { mapRef: React.MutableRefObject<L.Map | null> }) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
    // サイドバーの幅や検索状態で、ウィンドウサイズが同じでも表示範囲が変わる。
    const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    observer.observe(map.getContainer());
    return () => { observer.disconnect(); mapRef.current = null; };
  }, [map, mapRef]);
  return null;
}

/** ジオメトリ中の最大リング（本体）のバウンディングボックス */
function largestRingBounds(geometry: any): L.LatLngBounds | null {
  let ring: number[][] | null = null;
  let best = 0;
  const consider = (r: number[][]) => {
    const a = calcPolygonArea(r);
    if (a > best) {
      best = a;
      ring = r;
    }
  };
  if (geometry.type === 'Polygon') {
    consider(geometry.coordinates[0]);
  } else if (geometry.type === 'MultiPolygon') {
    for (const polygon of geometry.coordinates) consider(polygon[0]);
  }
  if (!ring) return null;
  return L.latLngBounds((ring as number[][]).map(([lng, lat]) => [lat, lng] as [number, number]));
}

// 1段階で大きさが倍になる通常のズームでは、狭い地図で余白が大きくなりすぎる。
function fitEvaluationBounds(map: L.Map, bounds: L.LatLngBoundsExpression, options: L.FitBoundsOptions) {
  const { zoomSnap } = map.options;
  try {
    map.options.zoomSnap = 0.25;
    map.fitBounds(bounds, { ...options, animate: false });
  } finally {
    map.options.zoomSnap = zoomSnap;
  }
}

/** 右下の凡例の左上を地図内の座標で測る。 */
function evaluationLegend(map: L.Map) {
  const canvas = map.getContainer();
  const legend = canvas.closest('.ev-map-frame')?.querySelector('.legend');
  if (!legend) return null;
  const box = legend.getBoundingClientRect();
  const frame = canvas.getBoundingClientRect();
  return { left: box.left - frame.left, top: box.top - frame.top };
}

/** 左下の拡大縮小ボタンと右下の凡例の間に日本列島を収める。 */
function fitJapan(map: L.Map) {
  const size = map.getSize();
  const legend = evaluationLegend(map);
  // ランキングがあると検索欄の下のボタン列が北海道まで伸びる。
  const ranking = map.getContainer().closest('.map-container')?.querySelector('.ranking-toggle');
  const top = size.x <= 768 && ranking ? 108 : 62;
  // 右上の北海道は凡例より上に来る。縦長の凡例のときだけ右側を広く空ける。
  const right = legend && size.x <= 768
    ? Math.round((size.x - legend.left) * (legend.top < size.y * 0.54 ? 1 : 0.6)) : 16;
  fitEvaluationBounds(map, [[24, 122.8], [45.6, 145.9]], {
    paddingTopLeft: [48, top], paddingBottomRight: [right, 28], maxZoom: 6,
  });
}

function regionBounds(features: GeoFeature[], code: string, includeNearby = false) {
  let bounds: L.LatLngBounds | null = null;
  for (const feature of features) {
    if (feature.properties.code !== code) continue;
    const b = largestRingBounds(feature.geometry);
    if (!b) continue;
    // 遠く離れた離島で全体を縮めず、本体に近い島は表示範囲に収める。
    if (includeNearby && feature.geometry.type === 'MultiPolygon') {
      const nearby = b.pad(1);
      for (const polygon of feature.geometry.coordinates as number[][][][]) {
        const island = L.latLngBounds(polygon[0].map(([lng, lat]: number[]) => L.latLng(lat, lng)));
        if (nearby.contains(island)) b.extend(island);
      }
    }
    bounds = bounds ? bounds.extend(b) : b;
  }
  return bounds;
}

/** 上部の検索欄・操作ボタンと右下の凡例を避ける。 */
function fitEvaluationRegion(map: L.Map, bounds: L.LatLngBounds, maxZoom: number, force = false) {
  const size = map.getSize();
  const legend = evaluationLegend(map);
  const top = size.x <= 768 ? 108 : 62;
  const bottom = 36;
  const right = legend ? size.x - legend.left + 4 : 26;
  const visible = L.bounds([18, top], size.subtract([right, bottom]));
  if (!force && visible.contains(map.latLngToContainerPoint(bounds.getNorthWest()))
      && visible.contains(map.latLngToContainerPoint(bounds.getSouthEast()))) return;
  fitEvaluationBounds(map, bounds, {
    paddingTopLeft: [26, top],
    paddingBottomRight: [right, bottom],
    maxZoom,
  });
}

/** 地図をパンせず、検索欄や操作ボタンを避けて吹き出しだけを移動する。 */
function positionSelectionPopup(map: L.Map, popup: L.Popup) {
  const root = map.getContainer().closest('.map-container');
  const element = popup.getElement();
  const location = popup.getLatLng();
  if (!root || !element || !location) return;
  const frame = map.getContainer().getBoundingClientRect();
  const point = map.latLngToContainerPoint(location);
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  const legend = evaluationLegend(map);
  // 背の低い画面では凡例の左側に寄せ、ボタンを操作できる幅を確保する。
  const edge = legend && legend.top < height + 120 && width + 12 <= legend.left
    ? legend.left : frame.width;
  const minLeft = frame.height <= 340 && edge >= width + 54 ? 48 : 6;
  const left = Math.max(minLeft, Math.min(point.x - width / 2, edge - width - 6));
  let top = 6;
  let bottom = frame.height - 6;
  const controls = root.querySelectorAll('.search-box, .granularity-toggle, .ranking-toggle, .ev-map-tools, .legend, .leaflet-control-zoom, .leaflet-control-attribution');
  controls?.forEach((control) => {
    const rect = control.getBoundingClientRect();
    if (rect.right < frame.left + left || rect.left > frame.left + left + width) return;
    if (control.matches('.search-box, .granularity-toggle, .ranking-toggle, .ev-map-tools')) {
      top = Math.max(top, rect.bottom - frame.top + 6);
    } else bottom = Math.min(bottom, rect.top - frame.top - 6);
  });
  // Leaflet の下余白とアンカーのオフセットを引いた通常位置を優先する。
  const above = point.y - height - 24;
  const below = point.y + 18;
  const flip = above < top && below + height <= bottom;
  const y = Math.max(top, Math.min(flip ? below : above, bottom - height));
  element.classList.toggle('popup-below', flip);
  element.classList.toggle('popup-centered', !flip && y > above + 12);
  element.style.setProperty('--popup-x', Math.round(left + width / 2 - point.x) + 'px');
  element.style.setProperty('--popup-y', Math.round(y - above) + 'px');
}

/** 画面回転や地図のサイズ変更に追従し、利用者自身が動かした地図は維持する。 */
function resizeUntilMoved(map: L.Map, fit: () => void) {
  let manual = false;
  const mark = () => { manual = true; };
  const refit = () => {
    if (manual) return;
    fit();
    manual = false;
  };
  const resize = (event: L.ResizeEvent) => {
    if (!event.oldSize.equals(event.newSize)) refit();
  };
  map.on('dragstart zoomstart', mark).on('resize', resize);
  const legend = map.getContainer().closest('.ev-map-frame')?.querySelector('.legend');
  const observer = new ResizeObserver(refit);
  if (legend) observer.observe(legend);
  return () => {
    observer.disconnect();
    map.off('dragstart zoomstart', mark).off('resize', resize);
  };
}

/** 全国表示で面積の小さい市区町村も見つけられるよう、拡大するまで点で補う。 */
function ProjectMarkers({ features, matches, onSelect }: {
  features: GeoFeature[];
  matches: ProjectMatches;
  onSelect: BudgetMapProps['onSelectCode'];
}) {
  const map = useMap();
  const select = useRef(onSelect);
  select.current = onSelect;
  useEffect(() => {
    const layer = L.layerGroup().addTo(map);
    const touch = window.matchMedia('(pointer: coarse)').matches;
    const targets = L.layerGroup();
    const dots = L.layerGroup();
    const seen = new Set<string>();
    // 点が重なったときは収録額のある自治体を前面に置く。
    const ordered = [...features].sort((a, b) => byAmount(matches[b.properties.code]?.figure?.value, matches[a.properties.code]?.figure?.value));
    for (const { properties } of ordered) {
      const { code, name, center } = properties;
      const match = matches[code];
      if (!center || !match || seen.has(code)) continue;
      seen.add(code);
      const label = document.createElement('span');
      label.textContent = hitLabel(name ?? '', match);
      const point = center as [number, number];
      // 透明なタップ領域を点より先に描く。近接する別の点をタップした場合はその点を優先する。
      if (touch) {
        L.circleMarker(point, { radius: 12, fillOpacity: 0, stroke: false, bubblingMouseEvents: false })
          .on('click', () => select.current(code)).addTo(targets);
      }
      L.circleMarker(point, {
        radius: match.figure?.value == null ? 4 : 6, fillColor: amountBand(match.figure?.value, match.figure?.scale).color,
        color: '#fff', weight: 1.5, fillOpacity: 1,
        bubblingMouseEvents: false,
      }).bindTooltip(label, { direction: 'top', offset: [0, -5] })
        .on('click', () => select.current(code)).addTo(dots);
    }
    targets.addTo(layer);
    dots.addTo(layer);
    return () => { layer.remove(); };
  }, [map, features, matches]);
  return null;
}

/** 検索行の一時強調。既存の地図を描き直さず、選択や拡大率を変えない。 */
function ProjectPreview({ code, features, match }: { code: string; features: GeoFeature[]; match: ProjectMatch }) {
  const map = useMap();
  useEffect(() => {
    const targets = features.filter(f => f.properties.code === code);
    const { center, name } = targets[0]?.properties ?? {};
    if (!center) return;
    const layer = L.layerGroup().addTo(map);
    for (const target of targets) {
      L.geoJSON(target as GeoJSON.Feature, {
        interactive: false, style: { color: '#102d4b', fillColor: '#ffce41', fillOpacity: 0.74, weight: 2 },
      }).addTo(layer);
    }
    const point = center as [number, number];
    L.circleMarker(point, { radius: 12, fill: false, weight: 5, color: '#fff', interactive: false }).addTo(layer);
    L.circleMarker(point, { radius: 12, fill: false, weight: 3, color: '#163962', interactive: false }).addTo(layer);
    const label = document.createElement('span');
    const city = document.createElement('strong');
    city.textContent = name ?? code;
    label.append(city);
    if (match.total) {
      const period = document.createElement('small');
      period.textContent = match.total.year + '年度 ' + FLOW_KIND_LABEL[match.total.kind];
      label.append(period);
    }
    const amount = document.createElement('b');
    amount.textContent = match.total?.yen != null && match.figure ? formatFigure(match.figure) : '金額未確認';
    label.append(amount);
    const below = map.latLngToContainerPoint(point).y < 90;
    const tooltip = L.tooltip({ className: 'ev-preview-label', direction: below ? 'bottom' : 'top',
      offset: [0, below ? 14 : -14], interactive: false })
      .setLatLng(point).setContent(label).addTo(layer);
    return () => {
      // Leaflet は通常の吹き出しをフェードアウトする。行を移る際は前の名称を残さない。
      const label = tooltip.getElement();
      layer.remove();
      label?.remove();
    };
  }, [map, code, features, match]);
  return null;
}

/** 全国図では隣接する市区町村が同じ点に集まる。番号だけずらし引出線で地図と結ぶ。 */
function ComparisonPins({ codes, features }: { codes: string[]; features: GeoFeature[] }) {
  const map = useMap();
  useEffect(() => {
    const centers = codes.map((code) => features.find((f) => f.properties.code === code && f.properties.center)?.properties.center);
    const layer = L.layerGroup().addTo(map);
    const draw = () => {
      layer.clearLayers();
      const occupied: L.Point[] = [];
      const offsets = [[0, -17], [-28, -17], [28, -17], [0, 17], [-28, 17], [28, 17]];
      const size = map.getSize();
      centers.forEach((center, i) => {
        if (!center) return;
        const source = map.latLngToContainerPoint(center as [number, number]);
        const candidates = offsets.map(([x, y]) => source.add([x, y]));
        const free = (point: L.Point) => occupied.every((p) => Math.abs(p.x - point.x) >= 25 || Math.abs(p.y - point.y) >= 25);
        const point = candidates.find((p) => p.x >= 14 && p.x < size.x - 14 && p.y >= 68 && p.y < size.y - 30 && free(p))
          ?? candidates.find(free) ?? source;
        occupied.push(point);
        const position = map.containerPointToLatLng(point);
        L.polyline([center as [number, number], position], { color: '#124d91', weight: 1.5, interactive: false }).addTo(layer);
        L.marker(position, {
          interactive: false, keyboard: false,
          icon: L.divIcon({ className: 'ev-map-pin', html: String(i + 1), iconSize: [23, 23] }),
        }).addTo(layer);
      });
    };
    draw();
    map.on('moveend resize', draw);
    return () => { map.off('moveend resize', draw); layer.remove(); };
  }, [map, codes, features]);
  return null;
}

/** 地域名で移動したときだけ選択地域に合わせ、事業票の開閉では位置を保つ。 */
function EvaluationExtent({ national, features, selectedCode, focusTarget, onCompact, projectQuery }: {
  national: boolean;
  projectQuery?: string;
  features: GeoFeature[];
  selectedCode: string | null;
  focusTarget: BudgetMapProps['focusTarget'];
  onCompact: (compact: boolean) => void;
}) {
  const map = useMap();
  const initial = useRef(national);
  const lastFocus = useRef<number>();
  const searchView = useRef<{ query: string; center: L.LatLng; zoom: number }>();
  useEffect(() => {
    if (initial.current && map.getZoom() === NATION_ZOOM) fitJapan(map);
    const update = () => onCompact(map.getZoom() < 7);
    update();
    map.on('zoomend', update);
    return () => { map.off('zoomend', update); };
  }, [map, onCompact]);

  useEffect(() => {
    if (searchView.current?.query !== projectQuery) searchView.current = undefined;
    if (!national) return;
    const isOverview = () => map.getBounds().contains([[24.1, 122.9], [45.5, 145.8]]);
    const remember = () => {
      if (!projectQuery) return;
      searchView.current = isOverview() ? undefined : { query: projectQuery, center: map.getCenter(), zoom: map.getZoom() };
    };
    if (projectQuery) {
      // 事業票を閉じたら、検索結果を拡大・移動した位置に戻す。
      map.invalidateSize({ animate: false });
      const saved = searchView.current;
      if (saved) map.setView(saved.center, saved.zoom, { animate: false });
      // 検索で地図の高さが変わった直後は、地図内でもボタンの下に隠れる地域がある。
      else fitJapan(map);
      map.on('dragend zoomend', remember);
    }
    const stop = isOverview() ? resizeUntilMoved(map, () => fitJapan(map)) : undefined;
    return () => {
      map.off('dragend zoomend', remember);
      stop?.();
    };
  }, [map, national, projectQuery]);

  useEffect(() => {
    if (!selectedCode || focusTarget?.code !== selectedCode || focusTarget.zoom === false) return;
    const bounds = regionBounds(features, selectedCode, true);
    if (!bounds) return;
    const fit = (force = false) => fitEvaluationRegion(map, bounds, selectedCode.length === 2 ? 9 : 11, force);
    if (focusTarget.seq !== lastFocus.current) {
      map.invalidateSize({ animate: false });
      fit(true);
      lastFocus.current = focusTarget.seq;
    }
    return resizeUntilMoved(map, fit);
  }, [map, features, selectedCode, focusTarget]);
  return null;
}

/** 市区町村ビューへ入ったとき県全体に表示範囲を合わせる */
function FitView({ viewKey, features, evaluation }: {
  viewKey: string; features: GeoFeature[]; evaluation: boolean;
}) {
  const map = useMap();
  useEffect(() => {
    // 県ドリルダウン時のみフィットする（全国ビュー・全国市区町村ビューは対象外）
    if (!viewKey.startsWith('municipal-')) return;
    if (features.length > 0) {
      // 離島（小笠原など）まで含めると本土が豆粒になるため、本土クラスタに合わせる
      const result = mainClusterBounds(features);
      if (result) {
        const { cluster } = result;
        const bounds = L.latLngBounds([cluster.s, cluster.w], [cluster.n, cluster.e]);
        if (evaluation) {
          const fit = () => fitEvaluationRegion(map, bounds, 9, true);
          fit();
          return resizeUntilMoved(map, fit);
        }
        // 既に県全体より深くズームしている場合は、ズームアウトになるので表示範囲を変えない
        // （同ズームなら位置合わせのパンだけ行われるので実行する）
        const targetZoom = map.getBoundsZoom(bounds, false, L.point(40, 40));
        if (map.getZoom() > targetZoom) return;
        map.fitBounds(bounds, { padding: [40, 40] });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, map]);
  return null;
}

interface SimpleBounds {
  s: number;
  w: number;
  n: number;
  e: number;
}

/**
 * 県の「本土」（最大の連結クラスタ）のバウンディングボックスを求める。
 * 全フィーチャーのバウンディングボックスだと離島（小笠原・北方領土など）まで
 * 含んでしまい、ポップアップが本土から非常に遠い位置に出るため。
 * members はクラスタに含まれる各フィーチャーのバウンディングボックス。
 */
function mainClusterBounds(
  features: GeoFeature[]
): { cluster: SimpleBounds; members: SimpleBounds[] } | null {
  const GAP = 0.6; // これ以上（度）離れたフィーチャーは別クラスタ＝離島とみなす

  // フィーチャー内で最大のリングの実面積。バウンディングボックス面積だと
  // 離島が点在するMultiPolygon（小笠原村など）が最大になってしまう
  const largestRingArea = (geometry: any): number => {
    if (geometry.type === 'Polygon') return calcPolygonArea(geometry.coordinates[0]);
    if (geometry.type === 'MultiPolygon') {
      return Math.max(...geometry.coordinates.map((p: number[][][]) => calcPolygonArea(p[0])));
    }
    return 0;
  };

  const boxes: Array<SimpleBounds & { ringArea: number }> = [];
  for (const feature of features) {
    const b = L.geoJSON(feature as any).getBounds();
    if (b.isValid()) {
      boxes.push({
        s: b.getSouth(),
        w: b.getWest(),
        n: b.getNorth(),
        e: b.getEast(),
        ringArea: largestRingArea(feature.geometry),
      });
    }
  }
  if (boxes.length === 0) return null;

  const seed = boxes.reduce((a, b) => (b.ringArea > a.ringArea ? b : a));

  let cluster: SimpleBounds = { s: seed.s, w: seed.w, n: seed.n, e: seed.e };
  const members: SimpleBounds[] = [seed];
  const remaining = boxes.filter((b) => b !== seed);
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = remaining.length - 1; i >= 0; i--) {
      const b = remaining[i];
      const near =
        b.w <= cluster.e + GAP &&
        b.e >= cluster.w - GAP &&
        b.s <= cluster.n + GAP &&
        b.n >= cluster.s - GAP;
      if (near) {
        cluster = {
          s: Math.min(cluster.s, b.s),
          w: Math.min(cluster.w, b.w),
          n: Math.max(cluster.n, b.n),
          e: Math.max(cluster.e, b.e),
        };
        members.push(b);
        remaining.splice(i, 1);
        merged = true;
      }
    }
  }
  return { cluster, members };
}

/** 市区町村ビューで県域の近くに「全国に戻る」ポップアップを常時表示する */
function BackPopup({
  viewKey,
  features,
  onBack,
}: {
  viewKey: string;
  features: GeoFeature[];
  onBack?: () => void;
}) {
  const map = useMap();
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!onBackRef.current || features.length === 0) return;

    const result = mainClusterBounds(features);
    if (!result) return;
    const { cluster, members } = result;

    const container = document.createElement('div');
    container.className = 'drill-popup';
    const button = document.createElement('button');
    button.className = 'drill-popup-button';
    button.textContent = '← 全国に戻る';
    // 縮尺・位置は変えず、市区町村レイヤーを閉じて全国表示に戻すだけ
    button.onclick = () => onBackRef.current?.();
    container.appendChild(button);

    // 中央直上ではなく、東寄り（中央と東端の中間）に置く。
    // 緯度はバウンディングボックス北端ではなく「その経度に実在する自治体の北端」を使う
    // （横長の県だとボックス北端は県境からかなり浮いてしまうため）
    const centerLng = (cluster.w + cluster.e) / 2;
    const anchorLng = centerLng + (cluster.e - centerLng) * 0.5;
    const atLng = members.filter((b) => b.w <= anchorLng && anchorLng <= b.e);
    const anchorLat = atLng.length > 0 ? Math.max(...atLng.map((b) => b.n)) : cluster.n;
    const anchor = L.latLng(anchorLat, anchorLng);

    const popup = L.popup({
      closeButton: false,
      autoClose: false,
      closeOnClick: false,
      autoPan: false,
      offset: L.point(0, -4),
    })
      .setLatLng(anchor)
      .setContent(container)
      .addTo(map);

    // 深いズームで県北端が画面外になっても戻れるよう、常に表示範囲内へクランプする
    const clampIntoView = () => {
      const view = map.getBounds().pad(-0.08);
      popup.setLatLng(
        L.latLng(
          Math.min(Math.max(anchor.lat, view.getSouth()), view.getNorth()),
          Math.min(Math.max(anchor.lng, view.getWest()), view.getEast())
        )
      );
    };
    clampIntoView();
    map.on('moveend', clampIntoView);

    return () => {
      map.off('moveend', clampIntoView);
      map.removeLayer(popup);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, map]);
  return null;
}

export default function BudgetMap({
  viewKey,
  features,
  focusFeatures,
  budgetsByCode,
  backgroundBudgetsByCode,
  metricKey,
  scale,
  electionYear = null,
  selectedCode,
  onSelectCode,
  onDrillDown,
  onBack,
  focusTarget,
  borderFeatures,
  onPanelChange,
  highlighted = null,
  projectQuery,
  projectMatches,
  projectPreview,
  projectPeriod,
  picks,
  onStartComparison,
}: BudgetMapProps) {
  const evaluation = metricDef(metricKey).category === 'evaluation';
  const [compact, setCompact] = useState(true);
  const thinBorders = evaluation && compact;
  // 同一コードが複数ポリゴンを持つ（政令市の区）ため、レイヤーは配列で持つ
  const layersRef = useRef<Array<{ layer: Path; feature: GeoFeature }>>([]);
  const mapRef = useRef<L.Map | null>(null);
  // 選択状態はpageが持ち、refは常にプロパティを反映する（ビュー切替でも維持）
  const selectedCodeRef = useRef<string | null>(selectedCode);
  selectedCodeRef.current = selectedCode;

  // 全国検索では全市区町村のレイヤーを毎回作らず、県境の上に該当団体だけを重ねる。
  // 自治体名から別の団体を直接選んだときはその地形も表示する。
  const hitsOnly = viewKey === 'nation-muni' && !!projectQuery;
  const additionalCode = hitsOnly && selectedCode && !projectMatches?.[selectedCode] ? selectedCode : '';
  // React Leaflet は GeoJSON の data を差し替えない。表示対象そのものが変わる場合だけ再作成。
  const shapeKey = hitsOnly ? JSON.stringify([viewKey, projectQuery, projectMatches && Object.keys(projectMatches), additionalCode]) : viewKey;
  const visibleFeatures = useMemo(() => hitsOnly
    ? features.filter(({ properties: { code } }) => projectMatches?.[code] || code === additionalCode)
    : features, [features, hitsOnly, projectMatches, additionalCode]);

  // 各featureに重心（ツールチップ位置）を付与
  const preparedFeatures = useMemo(
    () =>
      visibleFeatures.map((feature) => ({
        ...feature,
        properties: {
          ...feature.properties,
          center: getLargestPolygonCenter(feature.geometry),
        },
      })),
    [visibleFeatures]
  );

  // 全国表示を大きく縮小した際に、タイルから消える都道府県名を補う
  const prefectureLabels = useMemo<PrefectureLabel[]>(
    () =>
      viewKey === 'nation'
        ? preparedFeatures.flatMap((feature) => {
            const center = feature.properties.center as [number, number] | undefined;
            const name = feature.properties.name;
            if (!center || !name) return [];
            return [{
              code: feature.properties.code,
              center,
              icon: L.divIcon({
                className: 'prefecture-map-label',
                html: `<span>${name}</span>`,
                iconSize: [0, 0],
                iconAnchor: [0, 0],
              }),
            }];
          })
        : [],
    [preparedFeatures, viewKey]
  );

  // コードから予算データを引く。背景の都道府県（2桁コード）は全国データから
  const budgetFor = useCallback(
    (code: string): LocalGovBudget | undefined =>
      code.length === 2 && backgroundBudgetsByCode
        ? backgroundBudgetsByCode.get(code)
        : budgetsByCode.get(code),
    [budgetsByCode, backgroundBudgetsByCode]
  );

  // 現在階層の分位（凡例にも使用）
  const breaks = useMemo(
    () => breaksFor(budgetsByCode, metricKey, scale, electionYear),
    [budgetsByCode, metricKey, scale, electionYear]
  );
  // 背景の都道府県用の分位（全国モードと同じ濃淡になる）
  const backgroundBreaks = useMemo(
    () => (backgroundBudgetsByCode ? breaksFor(backgroundBudgetsByCode, metricKey, scale, electionYear) : []),
    [backgroundBudgetsByCode, metricKey, scale, electionYear]
  );

  const invertColor = metricDef(metricKey).invertColor ?? false;
  const ramp = rampFor(metricKey);
  // 符号付き指標（増減数）は0中心の発散配色にする
  const isDiverging = ['change', 'changeRatio'].includes(metricDef(metricKey).kind);
  const signedBreaks = useMemo(
    () => (isDiverging ? computeSignedBreaks(metricValues(budgetsByCode, metricKey, scale, electionYear)) : null),
    [isDiverging, budgetsByCode, metricKey, scale, electionYear]
  );
  const backgroundSignedBreaks = useMemo(
    () =>
      isDiverging && backgroundBudgetsByCode
        ? computeSignedBreaks(metricValues(backgroundBudgetsByCode, metricKey, scale, electionYear))
        : null,
    [isDiverging, backgroundBudgetsByCode, metricKey, scale, electionYear]
  );

  // 区分の指標（当選者の政党）は階級ではなく区分色で塗る
  const isCategory = metricDef(metricKey).kind === 'category';
  const getDefaultStyle = useCallback((feature: GeoFeature) => {
    const code = feature.properties.code;
    const isBackground = code.length === 2 && backgroundBudgetsByCode !== undefined;
    if (projectMatches) {
      return projectMatches[code]
        ? { fillColor: amountBand(projectMatches[code].figure?.value, projectMatches[code].figure?.scale).color, weight: 1, color: '#fff', fillOpacity: 0.88 }
        : { fillColor: '#b6c4d3', weight: thinBorders ? 0 : 0.5, color: '#fff', fillOpacity: 0.25 };
    }
    if (evaluation && (isBackground || !budgetFor(code)?.evaluationCoverage)) {
      return { fillColor: '#a8b7c4', weight: 0, color: '#fff', fillOpacity: 0.24 };
    }
    const value = metricValue(budgetFor(code), metricKey, scale, electionYear);
    const c = budgetFor(code)?.evaluationCoverage;
    const categoryFill = metricKey === 'evaluationTransparency' && c ? RATE_BANDS[rateBand(c)].color
      : isCategory ? categoryColor(metricKey, metricLabelValue(budgetFor(code), metricKey, electionYear)) ?? NO_DATA_COLOR : null;
    // 要確認度: 記載はあるが前年度比を作れない自治体（新規・終了）は欠損ではなく「対象外」の薄い灰色
    const excludedFill = metricKey === 'roadFundingAnomaly' && value === null && budgetFor(code)?.roadFunding ? EXCLUDED_COLOR : null;
    return {
      fillColor: categoryFill ?? excludedFill ?? (signedBreaks
        ? getDivergingColor(
            value,
            (isBackground ? backgroundSignedBreaks : signedBreaks) ?? signedBreaks
          )
        : getClassColor(value, isBackground ? backgroundBreaks : breaks, invertColor, ramp)),
      // 市区町村ポリゴンはドリルダウンと同じ白細線。全国（都道府県）と背景県は線なし
      weight: viewKey === 'nation' || isBackground ? 0 : thinBorders ? 0.2 : 1,
      color: '#ffffff',
      fillOpacity: highlighted === null ? (evaluation ? 0.72 : 0.6) : highlighted.has(code) ? 0.96 : 0.1,
    };
  }, [budgetFor, backgroundBudgetsByCode, metricKey, scale, breaks, backgroundBreaks, viewKey, invertColor, ramp, signedBreaks, backgroundSignedBreaks, isCategory, electionYear, highlighted, evaluation, thinBorders, projectMatches]);

  const getSelectedStyle = useCallback(() => ({
    fillColor: '#ffd700',
    weight: 2,
    color: '#333',
    fillOpacity: 0.9,
  }), []);

  // イベントハンドラのクロージャから常に最新のスタイル/指標/データを参照できるようにする
  const getDefaultStyleRef = useRef(getDefaultStyle);
  getDefaultStyleRef.current = getDefaultStyle;
  const getSelectedStyleRef = useRef(getSelectedStyle);
  getSelectedStyleRef.current = getSelectedStyle;
  const metricKeyRef = useRef(metricKey);
  metricKeyRef.current = metricKey;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const electionYearRef = useRef(electionYear);
  electionYearRef.current = electionYear;
  const budgetForRef = useRef(budgetFor);
  budgetForRef.current = budgetFor;
  // GeoJSON のイベントは初回に登録される。再検索後は最新の条件で事業票を開く。
  const onSelectCodeRef = useRef(onSelectCode);
  onSelectCodeRef.current = onSelectCode;
  const pickingRef = useRef(!!picks);
  pickingRef.current = !!picks;
  const projectMatchesRef = useRef(projectMatches);
  projectMatchesRef.current = projectMatches;
  const onDrillDownRef = useRef(onDrillDown);
  onDrillDownRef.current = onDrillDown;
  const onPanelChangeRef = useRef(onPanelChange);
  onPanelChangeRef.current = onPanelChange;

  // 指標の変更は GeoJSON の style 更新に任せる。選択時は前後の団体だけを塗り直す。
  const paintedCode = useRef<string | null>(null);
  const paintSelection = useCallback((next: string | null) => {
    const previous = paintedCode.current;
    if (previous === next) return;
    for (const { layer, feature } of layersRef.current) {
      const code = feature.properties.code;
      if (code === next) layer.setStyle(getSelectedStyleRef.current());
      else if (code === previous) layer.setStyle(getDefaultStyleRef.current(feature));
    }
    paintedCode.current = next;
  }, []);

  // ビュー切替時にレイヤー参照をリセット
  // （effectだと新レイヤーの登録後に走ってしまうため、render中に同期で行う）
  const prevViewKeyRef = useRef(shapeKey);
  if (prevViewKeyRef.current !== shapeKey) {
    prevViewKeyRef.current = shapeKey;
    layersRef.current = [];
  }

  // 比較候補の選択中や、選択解除・地域の切替後に古い吹き出しを残さない。
  useEffect(() => {
    if (!selectedCode || selectPopupRef.current?.code !== selectedCode) {
      mapRef.current?.closePopup();
    }
  }, [viewKey, selectedCode]);

  useEffect(() => {
    paintSelection(selectedCode);
  }, [selectedCode, paintSelection]);

  const clearSelection = useCallback(() => {
    if (selectedCodeRef.current === null) return;
    selectedCodeRef.current = null;
    paintSelection(null);
    onSelectCode(null);
  }, [onSelectCode, paintSelection]);

  // 選択ポップアップの中身（自治体名＋指標情報。都道府県は市区町村を表示ボタン付き）
  const buildSelectContent = useCallback((map: L.Map, code: string, name: string) => {
    const container = document.createElement('div');
    container.className = 'drill-popup';
    const title = document.createElement('div');
    title.className = 'drill-popup-title';
    title.textContent = name;
    container.appendChild(title);
    const budget = budgetForRef.current(code);
    const key = metricKeyRef.current;
    const value = metricValue(budget, key, scaleRef.current, electionYearRef.current);
    const label = metricLabelValue(budget, key, electionYearRef.current);
    const coverage = budget?.evaluationCoverage;
    const infoText = key === 'evaluationCoverage' ? label
      : key === 'evaluationTransparency' && value === null && coverage ? RATE_BANDS[rateBand(coverage)].label
      : value !== null || label !== null
        ? `${metricDisplayLabel(key, scaleRef.current)}: ${label ?? formatMetricValue(value!, key, scaleRef.current)}` : null;
    if (infoText) {
      const info = document.createElement('div');
      info.className = 'drill-popup-info';
      const limited = metricDef(key).category === 'evaluation' && coverage?.projectScope === 'price-relief';
      info.textContent = limited ? infoText + ' · 交付金事業のみ' : infoText;
      container.appendChild(info);
    }
    const buttons = document.createElement('div');
    buttons.className = 'drill-popup-buttons';
    if (budget) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'drill-popup-button';
      button.setAttribute('aria-haspopup', 'dialog');
      button.textContent = '収支図を見る';
      button.onclick = () => onPanelChangeRef.current({ tab: 'flow' });
      buttons.appendChild(button);
    }
    // 都道府県（2桁コード）はドリルダウンボタンも表示
    if (code.length === 2 && onDrillDownRef.current) {
      const button = document.createElement('button');
      button.className = 'drill-popup-button';
      button.type = 'button';
      button.textContent = '市区町村を表示';
      button.onclick = () => {
        map.closePopup();
        onDrillDownRef.current?.(code);
      };
      buttons.appendChild(button);
    }
    if (buttons.childElementCount > 0) container.appendChild(buttons);
    return container;
  }, []);

  // 開いている選択ポップアップ（指標・年度切替で内容を更新するために保持）
  const selectPopupRef = useRef<{ popup: L.Popup; code: string; name: string } | null>(null);

  // 選択ポップアップを開く
  const openSelectPopup = useCallback(
    (map: L.Map, code: string, name: string, latlng: L.LatLngExpression) => {
      const popup = L.popup({ closeButton: false, autoPan: false, offset: L.point(0, -4),
        className: 'selection-popup', maxWidth: metricDef(metricKeyRef.current).category === 'evaluation' ? 420 : 300 })
        .setLatLng(latlng)
        .setContent(buildSelectContent(map, code, name))
        .openOn(map);
      selectPopupRef.current = { popup, code, name };
      const place = () => positionSelectionPopup(map, popup);
      const resize = () => { popup.update(); place(); };
      place();
      map.on('moveend', place).on('resize', resize);
      popup.once('remove', () => { map.off('moveend', place).off('resize', resize); });
    },
    [buildSelectContent]
  );

  // 指標・スケール・年度の切替に合わせて、開いているポップアップの内容を更新する
  useEffect(() => {
    const map = mapRef.current;
    const open = selectPopupRef.current;
    if (!map || !open || !open.popup.isOpen()) return;
    open.popup.options.maxWidth = evaluation ? 420 : 300;
    open.popup.setContent(buildSelectContent(map, open.code, open.name));
    positionSelectionPopup(map, open.popup);
  }, [metricKey, evaluation, scale, budgetsByCode, backgroundBudgetsByCode, buildSelectContent]);

  // 検索などからの自治体フォーカス
  useEffect(() => {
    if (!focusTarget || focusTarget.code !== selectedCodeRef.current) return;
    const map = mapRef.current;
    if (!map) return;
    const matched = layersRef.current.filter(
      ({ feature }) => feature.properties.code === focusTarget.code
    );
    if (matched.length === 0) return;

    // 離島を含む全域ではなく本体（最大リング）に合わせる
    const bounds = regionBounds(matched.map(({ feature }) => feature), focusTarget.code);
    if (!bounds) return;

    const isPref = focusTarget.code.length === 2;
    // 評価の地図の表示範囲は EvaluationExtent が合わせる。吹き出しで再ズームしない。
    if (!evaluation && focusTarget.zoom !== false) {
      map.fitBounds(bounds, {
        padding: [60, 60], maxZoom: isPref ? 9 : 11,
        animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      });
    }
    const center = matched[0].feature.properties.center as [number, number] | undefined;
    openSelectPopup(
      map,
      focusTarget.code,
      matched[0].feature.properties.name ?? '',
      center ?? bounds.getCenter()
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);

  const onEachFeature = useCallback((feature: GeoFeature, layer: Layer) => {
    const pathLayer = layer as Path;
    const code = feature.properties.code;

    layersRef.current.push({ layer: pathLayer, feature });

    const center = feature.properties.center as [number, number] | undefined;

    const tooltipContent = () => {
      const name = feature.properties.name ?? '';
      const hit = projectMatchesRef.current?.[code];
      const limited = budgetForRef.current(code)?.evaluationCoverage?.projectScope === 'price-relief';
      const scope = limited && metricDef(metricKeyRef.current).category === 'evaluation' ? '<br>物価高騰対策の交付金事業のみ' : '';
      if (projectMatchesRef.current) return hit ? hitLabel(name, hit) + scope : name;
      const value = metricValue(budgetForRef.current(code), metricKeyRef.current, scaleRef.current, electionYearRef.current);
      const label = metricLabelValue(budgetForRef.current(code), metricKeyRef.current, electionYearRef.current);
      if (label !== null) return `<strong>${name}</strong><br>${metricDisplayLabel(metricKeyRef.current, scaleRef.current)}: ${label}${scope}`;
      if (value === null && metricKeyRef.current === 'evaluationTransparency') {
        const c = budgetForRef.current(code)?.evaluationCoverage;
        if (c) return `<strong>${name}</strong><br>${c.transparencyYear}年度 · ${RATE_BANDS[rateBand(c)].label}${scope}`;
      }
      if (value === null) return name + scope;
      return `<strong>${name}</strong><br>${metricDisplayLabel(metricKeyRef.current, scaleRef.current)}: ${formatMetricValue(value, metricKeyRef.current, scaleRef.current)}${scope}`;
    };

    // 自治体の中心に被らないよう上方向にずらす
    const hoverTooltip = L.tooltip({
      permanent: false,
      direction: 'center',
      offset: L.point(0, -56),
      className: 'prefecture-tooltip',
    });

    pathLayer.on({
      click: (e) => {
        // 地図側のクリック（選択解除）に伝播させない。
        // Leafletイベントごと渡さないと内部の _stopped フラグが立たない
        L.DomEvent.stopPropagation(e as any);

        const map = e.target._map;

        if (pickingRef.current) {
          map.closeTooltip(hoverTooltip);
          onSelectCodeRef.current(code);
          return;
        }
        selectedCodeRef.current = code;
        paintSelection(code);
        onSelectCodeRef.current(code);

        // 選択ポップアップ（指標情報付き）を表示。ツールチップは重複するので閉じる
        map.closeTooltip(hoverTooltip);
        // 全国検索で一致した自治体はそのまま事業票を開く。
        if (!projectMatchesRef.current?.[code]) {
          openSelectPopup(map, code, feature.properties.name ?? '', e.latlng);
        }
      },
      mouseover: (e) => {
        const map = e.target._map;

        // 選択中の自治体はポップアップに情報が出ているため枠線もツールチップも出さない
        if (selectedCodeRef.current !== code) {
          pathLayer.setStyle({
            ...getDefaultStyleRef.current(feature),
            weight: 2,
            color: '#333',
          });
          if (center) {
            hoverTooltip.setContent(tooltipContent());
            hoverTooltip.setLatLng(center);
            map.openTooltip(hoverTooltip);
          }
        }
      },
      mouseout: (e) => {
        const map = e.target._map;

        // ホバー解除時に枠線を消す（選択中でなければ）
        if (selectedCodeRef.current !== code) {
          pathLayer.setStyle(getDefaultStyleRef.current(feature));
        }
        // ホバー用ツールチップを閉じる
        map.closeTooltip(hoverTooltip);
      },
    });
  }, [paintSelection, openSelectPopup]);

  const style = useCallback((feature: GeoFeature | undefined) => {
    if (!feature) return {};
    if (feature.properties.code === selectedCodeRef.current) return getSelectedStyle();
    return getDefaultStyle(feature);
  }, [getDefaultStyle, getSelectedStyle]);

  const borderStyle = useMemo(() => ({
    fill: false, color: thinBorders ? '#435a4e' : '#333333', weight: thinBorders ? 0.65 : 2,
  }), [thinBorders]);

  const bandCounts = useMemo(() => {
    if (!projectQuery || !projectMatches) return null;
    const count = new Map<string, number>();
    for (const code of Array.from(budgetsByCode.keys())) {
      const hit = projectMatches[code];
      if (!hit) continue;
      const { color } = amountBand(hit.figure?.value, projectPeriod.scale);
      count.set(color, (count.get(color) ?? 0) + 1);
    }
    return count;
  }, [projectQuery, projectMatches, projectPeriod.scale, budgetsByCode]);

  // 凡例の階級ラベルを生成
  const legendItems = useMemo(() => {
    if (projectQuery) return amountBands(projectPeriod.scale);
    if (metricKey === 'evaluationTransparency') return RATE_BANDS;
    if (metricKey === 'evaluationCoverage') return coverageLegend;
    if (isCategory) {
      // 区分色: 表示中の自治体に出てくる区分を多い順に
      const counts = new Map<string, number>();
      for (const b of Array.from(budgetsByCode.values())) {
        const label = metricLabelValue(b, metricKey, electionYear);
        if (label !== null) counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      // 順序のある区分（整備状況）はその順、それ以外は多い順
      const order = categoryOrder(metricKey);
      const rank = (label: string) => (order ? order.indexOf(label) : 0);
      const items = Array.from(counts.entries()).sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]).slice(0, 12).map(([label, n]) => ({ color: categoryColor(metricKey, label)!, label: `${label}（${n}）` }));
      return items; // 「データなし」は凡例の共通処理が足す
    }
    if (signedBreaks) {
      const fmt = (v: number) => formatMetricValue(v, metricKey);
      const items: Array<{ color: string; label: string }> = [];
      const { neg, pos } = signedBreaks;
      // 負側: 最も減少が大きい階級から0へ向かって
      for (let i = 0; i <= neg.length; i++) {
        const color = classColor(DIVERGING_NEG, i, neg.length + 1);
        let label: string;
        if (neg.length === 0) label = '減少';
        else if (i === 0) label = `${fmt(neg[0])}未満`;
        else if (i === neg.length) label = `${fmt(neg[neg.length - 1])}〜0`;
        else label = `${fmt(neg[i - 1])}〜${fmt(neg[i])}`;
        items.push({ color, label });
      }
      // 正側: 0から増加が大きい階級へ
      for (let i = 0; i <= pos.length; i++) {
        const color = classColor(DIVERGING_POS, i, pos.length + 1);
        let label: string;
        if (pos.length === 0) label = '増加';
        else if (i === 0) label = `0〜${fmt(pos[0])}`;
        else if (i === pos.length) label = `${fmt(pos[pos.length - 1])}以上`;
        else label = `${fmt(pos[i - 1])}〜${fmt(pos[i])}`;
        items.push({ color, label });
      }
      return items;
    }
    if (breaks.length === 0) return [];
    const classCount = breaks.length + 1;
    const classes = Array.from({ length: classCount }, (_, i) => {
      const color = classColor(ramp, invertColor ? breaks.length - i : i, classCount);
      let label: string;
      if (i === 0) {
        label = `${formatMetricValue(breaks[0], metricKey)}未満`;
      } else if (i === breaks.length) {
        label = `${formatMetricValue(breaks[breaks.length - 1], metricKey)}以上`;
      } else {
        label = `${formatMetricValue(breaks[i - 1], metricKey)}〜${formatMetricValue(breaks[i], metricKey)}`;
      }
      return { color, label };
    });
    if (metricKey === 'roadFundingAnomaly') classes.push({ color: EXCLUDED_COLOR, label: '対象外（前年度比なし: 新規・終了）' });
    return classes;
  }, [breaks, metricKey, invertColor, ramp, signedBreaks, isCategory, budgetsByCode, electionYear, projectQuery, projectPeriod.scale]);

  const legendTitle = projectQuery
    ? projectPeriod.year
      ? `${projectPeriod.year}年度 ${FLOW_KIND_LABEL[projectPeriod.kind]}${projectPeriod.scale === 'perCapita' ? '/人' : ''}`
      : '事業名検索'
    : metricDisplayLabel(metricKey, scale);

  return (
    <div className={evaluation ? 'ev-map-frame' : undefined} style={{ position: 'relative', height: '100%', width: '100%' }}>
      <MapContainer
        center={NATION_CENTER}
        zoom={NATION_ZOOM}
        style={{ height: '100%', width: '100%' }}
        scrollWheelZoom={true}
        zoomControl={false}
        // 全国市区町村ビューは1,741ポリゴンでSVGだとDOMが数千ノードになるため
        // Canvasレンダラーで描画する（ホバー・選択はsetStyleベースなので挙動互換）
        preferCanvas={true}
      >
        <ZoomControl position="bottomleft" />
        <TileLayer
          className="budget-map-base-tiles"
          attribution='<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院</a> | Shoreline data: US NIMA VMAP0'
          url="https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png"
        />
        <MapRef mapRef={mapRef} />
        <MapClickHandler onClick={clearSelection} />
        {evaluation && <EvaluationExtent national={!selectedCode && !viewKey.startsWith('municipal-')}
          features={features} selectedCode={selectedCode} focusTarget={focusTarget}
          projectQuery={projectQuery} onCompact={setCompact} />}
        <FitView viewKey={viewKey} evaluation={evaluation} features={evaluation && selectedCode ? [] : focusFeatures ?? features} />
        {!evaluation && <BackPopup viewKey={viewKey} features={focusFeatures ?? features} onBack={onBack} />}
        <PrefectureLabels labels={prefectureLabels} />
        {preparedFeatures.length > 0 && (
          <GeoJSON
            key={shapeKey}
            data={{ type: 'FeatureCollection', features: preparedFeatures } as any}
            style={style as any}
            onEachFeature={onEachFeature as any}
          />
        )}
        {borderFeatures && borderFeatures.length > 0 && (
          <GeoJSON
            key={`${viewKey}-borders`}
            data={{ type: 'FeatureCollection', features: borderFeatures } as any}
            style={borderStyle}
            interactive={false}
          />
        )}
        {compact && viewKey === 'nation-muni' && projectMatches && !selectedCode &&
          <ProjectMarkers features={preparedFeatures} matches={projectMatches} onSelect={onSelectCode} />}
        {projectPreview && !selectedCode && projectMatches?.[projectPreview] &&
          <ProjectPreview code={projectPreview} features={preparedFeatures} match={projectMatches[projectPreview]} />}
        {picks && <ComparisonPins codes={picks} features={preparedFeatures} />}
      </MapContainer>
      {evaluation && <div className="ev-map-tools">
        {!picks && onStartComparison && <button type="button" className="ev-start-compare" aria-label="自治体を比較" onClick={onStartComparison}>
          <span>自治体を</span>比較
        </button>}
        {onBack ? <button type="button" aria-label="全国に戻る" onClick={() => { onBack(); if (mapRef.current) fitJapan(mapRef.current); }}>← 全国<span className="ev-back-extra">に戻る</span></button>
          : <button type="button" onClick={() => { if (mapRef.current) fitJapan(mapRef.current); }}>全国表示</button>}
      </div>}
      {legendItems.length > 0 && (
        <div className={projectQuery ? 'legend ev-money-legend' : 'legend'} role="group" aria-label="凡例">
          <div className="legend-title" title={legendTitle}>
            <span>{legendTitle}</span>
            {evaluation && !projectQuery && <span className="ev-short-label">
              {metricKey === 'evaluationTransparency' ? '決算額の収録率' : '収録状況'}
            </span>}
          </div>
          {legendItems.map(({ color, label }, index) => (
            <div className="legend-item" key={color} title={label}>
              <div className="legend-color" style={{ background: color }} />
              <span>{label}</span>
              {evaluation && <span className="ev-short-label">
                {projectQuery ? amountBands(projectPeriod.scale)[index].short : metricKey === 'evaluationTransparency' ? compactRates[index] : compactCoverage[index]}
              </span>}
              {bandCounts && <b className="ev-band-count">{bandCounts.get(color) ?? 0}<span>団体</span></b>}
            </div>
          ))}
          {!evaluation && <div className="legend-item">
            <div className="legend-color" style={{ background: NO_DATA_COLOR }} />
            <span>データなし</span>
          </div>}
        </div>
      )}
    </div>
  );
}
