import { projectFigure, type ProjectFigure, type ProjectUnit } from './projectUnits';
import { fetchBoundedBytes } from './boundedFetch';
import {
  amountOptions, byAmount, matchingAmounts, projectTotals, totalFor,
  type AmountFilter, type AmountRow, type ProjectTotal,
} from './projectAmounts';

export interface ProjectNameIndex {
  schemaVersion: 1;
  /** 地図の自治体コードごとに、各年度の事業票と同じ順序で名前を保持する。 */
  names: Record<string, string[]>;
  /** 同じファイルの事業名を位置で参照する。旧版の名前だけの索引も読める。 */
  amounts?: Record<string, AmountRow[]>;
}

export interface ProjectMatch {
  count: number;
  title: string;
  totals?: ProjectTotal[];
  total?: ProjectTotal;
  figure?: ProjectFigure;
}
export type ProjectMatches = Record<string, ProjectMatch>;

export interface ProjectSearchResult {
  query: string;
  matches: ProjectMatches | null;
}

export function normalizeSearch(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

// 原文での部分一致（例「空き」「街」）を残すため、事業名は書き換えず検索語の中の既知の語だけを展開する。
const spellings = [
  ['空き家', '空家'],
  ['子ども', 'こども', '子供'],
  ['障害', '障がい', '障碍'],
  ['ごみ', 'ゴミ'],
  ['まちづくり', '街づくり', '町づくり', 'まち作り', '街作り', '町作り'],
  ['ひきこもり', '引きこもり'],
  ['見守り', 'みまもり'],
  ['取り組み', '取組み', '取組'],
];
const aliases = new Map(spellings.flatMap((group) => group.map((word) => [word, group] as const)));
const knownWords = new RegExp(Array.from(aliases.keys()).join('|'), 'g');
const escapeLiteral = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function searchTerms(query: string): (string | RegExp)[] {
  return normalizeSearch(query).trim().split(/\s+/).filter(Boolean).map((term) => {
    const words = term.match(knownWords);
    if (!words) return term;
    return new RegExp(escapeLiteral(term).replace(knownWords, (word) => `(?:${aliases.get(word)!.join('|')})`));
  });
}

export function searchSpellings(query: string): string[] {
  const words = normalizeSearch(query).match(knownWords) ?? [];
  return Array.from(new Set(words.map((word) => aliases.get(word)!.join('・'))));
}

export function includesTerms(text: string, terms: (string | RegExp)[]) {
  return terms.every((term) => typeof term === 'string' ? text.includes(term) : term.test(text));
}

function validRow(row: AmountRow, count: number) {
  if (!Array.isArray(row) || row.length < 4 || row.length > 6) return false;
  if (row.length >= 5 && !['ordinary', 'general', 'special', 'enterprise', 'summary'].includes(row[4]!)) return false;
  const [year, kind, yen, indices, scope, includedIn] = row;
  const validIndex = (i: number) => Number.isInteger(i) && i >= 0 && i < count;
  return Number.isInteger(year) && year >= 1000 && year <= 9999 && (kind === 'actual' || kind === 'budget')
    && (yen === null || (Number.isSafeInteger(yen) && yen >= 0))
    && Array.isArray(indices) && indices.length > 0 && indices.every(validIndex)
    && (row.length < 6 || (scope !== 'summary' && yen !== null && Array.isArray(includedIn)
      && includedIn.length > 0 && includedIn.every(i => validIndex(i) && !indices.includes(i))));
}

/** 親が索引から漏れた場合に、内数だけが合計から消えることを防ぐ。 */
function validAmounts(rows: AmountRow[], count: number) {
  if (!Array.isArray(rows) || !rows.every(row => validRow(row, count))) return false;
  return rows.every(([year, kind, yen, , scope, parent]) => !parent || rows.some(whole =>
    whole[0] === year && whole[1] === kind && whole[4] === scope && !whole[5]
    && whole[2] !== null && yen !== null && whole[2] >= yen
    && parent.length === whole[3].length && parent.every((index, i) => index === whole[3][i])));
}

/** 表示階層を混ぜずに年度を決め、同じ金額を地図・一覧・比較候補へ渡す。 */
export function projectSearchView(raw: ProjectMatches | null | undefined, municipal: boolean, filter: AmountFilter,
  unit: ProjectUnit = { scale: 'total' }) {
  const entries = Object.entries(raw ?? {});
  const active = entries.filter(([code]) => (code.length === 5) === municipal);
  const groups = active.map(([, hit]) => hit.totals ?? []);
  const compare = unit.scale === 'perCapita' && unit.populations
    ? (t: ProjectTotal, i: number) => projectFigure(t, active[i][0], unit).value !== null : undefined;
  const period = { ...amountOptions(groups, filter, compare), scale: unit.scale, confirmedOnly: !!filter.confirmedOnly };
  const allMatches = raw && Object.fromEntries(entries.map(([code, hit]) => {
    const total = totalFor(hit.totals, period);
    return [code, { ...hit, total, figure: projectFigure(total, code, unit) }];
  }));
  const matches = allMatches && filter.confirmedOnly
    ? Object.fromEntries(Object.entries(allMatches).filter(([, hit]) => hit.figure.value != null))
    : allMatches;
  return { matches, allMatches, period };
}

export function rankProjects(matches: ProjectMatches, a: string, b: string) {
  return byAmount(matches[a].figure?.value, matches[b].figure?.value) || a.localeCompare(b);
}

/** 初回の検索でだけ展開・正規化し、同じ索引で再検索できるようにする。 */
export function prepareNameSearch(data: ProjectNameIndex) {
  if (data?.schemaVersion !== 1 || !data.names || Array.isArray(data.names) || !Object.keys(data.names).length) {
    throw new Error('事業名の索引を読み取れませんでした。');
  }
  const regions = Object.entries(data.names).map(([code, names]) => {
    if (!/^(0[1-9]|[1-3]\d|4[0-7])(?:\d{3})?$/.test(code) || !Array.isArray(names) || !names.length ||
        !names.every((name) => typeof name === 'string')) {
      throw new Error('事業名の索引に不正な項目があります。');
    }
    const amounts = data.amounts?.[code];
    if (data.amounts !== undefined && (!amounts || !validAmounts(amounts, names.length))) {
      throw new Error('事業名の索引に不正な金額があります。');
    }
    return { code, names, normalized: names.map(normalizeSearch), amounts };
  });
  return (query: string) => {
    const matches: ProjectMatches = {};
    const terms = searchTerms(query);
    if (!terms.length) return matches;
    for (const { code, names, normalized, amounts } of regions) {
      const indices = new Set<number>();
      for (let i = 0; i < normalized.length; i++) {
        if (includesTerms(normalized[i], terms)) indices.add(i);
      }
      if (!indices.size) continue;
      const hit: ProjectMatch = { count: indices.size, title: names[indices.values().next().value!] };
      if (amounts) hit.totals = projectTotals(matchingAmounts(amounts, indices), names, code);
      matches[code] = hit;
    }
    return matches;
  };
}

export async function loadNameSearch(signal: AbortSignal) {
  const bytes = await fetchBoundedBytes('evaluation-search/names.json', signal, 16 * 1024 * 1024, fetch);
  return prepareNameSearch(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
}
