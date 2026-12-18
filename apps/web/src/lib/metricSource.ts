import type { MapScale } from '@/types/budget';
import { ELECTION_YEARS, metricDef, type MapMetricKey } from './metrics';

/** 比較の年度選択が変える値を軸ごとに明示する。道路配分は人口の分母だけが変わる。 */
export function metricSource(key: MapMetricKey, year: number | null, scale: MapScale, electionYear: number | null = null) {
  const def = metricDef(key);
  const period = year ? year + '年度' : '年度未選択';
  const date = year ? year + '年' : '年未選択';
  const census = year ? year + 1 + '年1月1日' : '時点未選択';
  const annual = !def.yearIndependent || (key === 'roadFunding' && scale === 'perCapita');
  const source = (label: string, name: string) => ({ label, name, annual });
  if (key === 'avgIncome') return source('2024年中の所得', '総務省「市町村税課税状況等の調」');
  if (def.category === 'labor') return source('2020年', '総務省「国勢調査」');
  if (def.category === 'election') {
    const y = electionYear ?? ELECTION_YEARS[ELECTION_YEARS.length - 1];
    return source(y + '年', '衆議院議員総選挙・小選挙区の開票結果');
  }
  if (def.category === 'evaluation') return source('団体ごとに異なる年度', '各団体の評価資料と決算（同年度の収録率の最大値）');
  if (def.group?.key === 'roadFunding') {
    const population = annual ? '・人口は' + census : '';
    return source(def.asOf + '年度配分' + population, '国土交通省「道路関係予算配分について」箇所表');
  }
  if (def.category === 'money') return source(period + '決算', '総務省「地方財政状況調査」');
  if (def.category === 'fiscal') return source(period, '総務省「主要財政指標一覧」');
  if (def.category === 'safety') return source(date,
    key === 'trafficAccidents' || key === 'trafficFatalities' ? '警察庁「交通事故統計」' : '警察庁「犯罪統計」');
  if (def.category === 'infra') {
    if (key === 'bridgeRepairRate') return source('2020〜2024年度', '国土交通省「道路メンテナンス年報」');
    if (key === 'waterPipeAging') return source(period, '地方公営企業決算（内閣府「見える化DB」経由）');
    if (key === 'hospitals' || key === 'hospitalBeds') return source(date, '厚生労働省「医療施設調査」');
    return source(period + '期首', '総務省「公共施設状況調」');
  }
  if (key === 'totalFertilityRate') return source(def.asOfLabel!, '厚生労働省「人口動態保健所・市区町村別統計」');
  if (key === 'regionalReproductionRate') return source(period + '推計', '住民基本台帳と2018〜2022年の年齢別出生率');
  if (key === 'populationDensity') return source(census, '住民基本台帳・国土地理院「面積調」');
  const movement = key === 'births' || key === 'foreignBirthRatio' || key === 'populationChange';
  return source(movement ? date : census, '総務省「住民基本台帳に基づく人口、人口動態及び世帯数」');
}
