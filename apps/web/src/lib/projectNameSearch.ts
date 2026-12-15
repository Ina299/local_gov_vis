import { fetchBoundedBytes } from './boundedFetch';

export interface ProjectNameIndex {
  schemaVersion: 1;
  /** 地図の自治体コードごとに、各年度の事業票と同じ順序で名前を保持する。 */
  names: Record<string, string[]>;
}

export type ProjectMatches = Record<string, { count: number; title: string }>;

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
    return { code, names, normalized: names.map(normalizeSearch) };
  });
  return (query: string) => {
    const matches: ProjectMatches = {};
    const terms = searchTerms(query);
    if (!terms.length) return matches;
    for (const { code, names, normalized } of regions) {
      let count = 0, title = '';
      for (let i = 0; i < normalized.length; i++) {
        if (!includesTerms(normalized[i], terms)) continue;
        if (!count) title = names[i];
        count++;
      }
      if (count) matches[code] = { count, title };
    }
    return matches;
  };
}

export async function loadNameSearch(signal: AbortSignal) {
  const bytes = await fetchBoundedBytes('evaluation-search/names.json', signal, 16 * 1024 * 1024, fetch);
  return prepareNameSearch(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
}
