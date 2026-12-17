/**
 * 総務省「地方財政状況調査」の市区町村決算と、
 * smartnews-smri/japan-topography の市区町村境界GeoJSONから、
 * 都道府県別の遅延ロード用データを生成する。
 *
 * 出力:
 *   apps/web/public/budgets/municipal/{都道府県コード}.json  … 予算データ（全年度）
 *   data/geo/municipal/{都道府県コード}.json                 … 境界GeoJSON（政令市の区は市コードに解決。
 *                                                             webへは build:topo がTopoJSONに変換して配置）
 *
 * データソース:
 *   財政: https://www.e-stat.go.jp/stat-search/files?toukei=00200251&tstat=000001077755
 *   境界: 国土交通省 国土数値情報（行政区域） を smartnews-smri/japan-topography が1%簡略化したもの
 *
 * 実行: npm run -w @local-gov/crawler import:municipal
 */
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import type { LocalGovBudget } from './types/budget.js';
import { refreshFinance } from './finance/load.js';

const GEO_URL_TEMPLATE =
  'https://raw.githubusercontent.com/smartnews-smri/japan-topography/main/data/municipality/geojson/s0010/N03-21_{pref}_210101.json';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..', '..');
const WEB_PUBLIC = join(REPO_ROOT, 'apps', 'web', 'public');

interface N03Feature {
  type: 'Feature';
  properties: {
    N03_001: string; // 都道府県名
    N03_003: string | null; // 郡・政令市名
    N03_004: string | null; // 市区町村名
    N03_007: string | null; // 行政区域コード
  };
  geometry: unknown;
}

/** N03の行政区域コードを予算データの団体コードに解決する（政令市の区 → 市コード） */
function resolveCode(
  props: N03Feature['properties'],
  budgetCodes: Set<string>,
  nameToCode: Map<string, string>
): { code: string; name: string } | null {
  const rawCode = props.N03_007;
  if (!rawCode) return null; // 所属未定地など

  if (budgetCodes.has(rawCode)) {
    return { code: rawCode, name: props.N03_004 ?? '' };
  }
  // 政令市の区: N03_003 が市名（例: 札幌市）
  if (props.N03_003 && nameToCode.has(props.N03_003)) {
    return { code: nameToCode.get(props.N03_003)!, name: props.N03_003 };
  }
  return null;
}

async function buildGeo(prefCode: string, budgets: LocalGovBudget[]): Promise<object> {
  const url = GEO_URL_TEMPLATE.replace('{pref}', prefCode);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`境界データ取得失敗 (${prefCode}): HTTP ${res.status}`);
  const geo = (await res.json()) as { features: N03Feature[] };

  const budgetCodes = new Set(budgets.map((b) => b.code));
  const nameToCode = new Map(budgets.map((b) => [b.name, b.code]));

  const features = geo.features
    .map((feature) => {
      const resolved = resolveCode(feature.properties, budgetCodes, nameToCode);
      if (!resolved) return null;
      return {
        type: 'Feature',
        properties: resolved,
        geometry: feature.geometry,
      };
    })
    .filter(Boolean);

  return { type: 'FeatureCollection', features };
}

async function main() {
  const byPref = await refreshFinance('municipal');
  console.log(`予算データ: ${byPref.size}都道府県分`);

  const geoDir = join(REPO_ROOT, 'data', 'geo', 'municipal');
  mkdirSync(geoDir, { recursive: true });

  const prefCodes = Array.from(byPref.keys()).sort();
  for (const prefCode of prefCodes) {
    const budgets = byPref.get(prefCode)!;
    const geo = await buildGeo(prefCode, budgets);
    writeFileSync(join(geoDir, `${prefCode}.json`), JSON.stringify(geo));

    const muniCount = new Set(budgets.map((b) => b.code)).size;
    console.log(`${prefCode}: ${muniCount}団体 / geo ${(geo as any).features.length}ポリゴン`);
    // GitHub raw への連続アクセスを抑える
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  // 検索ボックス用インデックス（都道府県＋全市区町村の名前とコード）
  const searchIndex: Array<{ code: string; name: string; prefCode?: string; prefName?: string }> = [];
  const seenPref = new Set<string>();
  for (const prefCode of prefCodes) {
    const budgets = byPref.get(prefCode)!;
    const prefName = budgets[0]?.prefecture ?? '';
    if (!seenPref.has(prefCode)) {
      seenPref.add(prefCode);
      searchIndex.push({ code: prefCode, name: prefName });
    }
    const seenMuni = new Set<string>();
    for (const b of budgets) {
      if (seenMuni.has(b.code)) continue;
      seenMuni.add(b.code);
      searchIndex.push({ code: b.code, name: b.name, prefCode, prefName });
    }
  }
  writeFileSync(join(WEB_PUBLIC, 'search-index.json'), JSON.stringify(searchIndex));
  console.log(`検索インデックス: ${searchIndex.length}件`);
  console.log('完了');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
