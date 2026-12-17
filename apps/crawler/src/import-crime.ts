/**
 * 犯罪統計（刑法犯総数・殺人・強盗・侵入盗・不同意性交等の認知件数）を
 * 警察庁「犯罪統計【確定値】」（e-Stat掲載のCSV）から都道府県別・年別に取得し、
 * 予算JSONの都道府県レコードに safety フィールドの一部として付与する。
 *
 * 市区町村別の罪種別データは全国統一の現行統計が存在しないため都道府県のみ
 * （web側は prefOnly 指標として市区町村ビューを無効化する）。
 * 年度Yには「Y年中（暦年）」の認知件数を対応させる。
 * 不同意性交等は2023年の法改正前は「強制性交等」（さらに前は強姦）で、
 * 各年版の表題がどちらかで存在する。
 *
 * import:dashboard の後に実行する（既存JSONを上書き更新する）。
 * 実行: npm run -w @local-gov/crawler import:crime
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parse } from 'csv-parse/sync';
import { readStatFile } from './utils/estat.js';
import type { LocalGovBudget, Safety } from './types/budget.js';

/** 年 → 確定値のstatInfId（e-Stat「令和N年1～12月犯罪統計【確定値】」） */
const KAKUTEI_IDS: Record<number, string> = {
  2020: '000032049031',
  2021: '000032168154',
  2022: '000040015380',
  2023: '000040141107',
  2024: '000040247461',
  2025: '000040410682',
};

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..', '..');
const WEB_PUBLIC = join(REPO_ROOT, 'apps', 'web', 'public');

type CrimeCounts = Pick<
  Safety,
  'penalCodeOffenses' | 'homicides' | 'robberies' | 'burglaries' | 'sexualAssaults'
>;

/**
 * 都道府県別の表から 都道府県名 → 当年認知件数（3列目）を返す。
 * 行形式: [地方名, 都道府県名, 当年, 前年, …]。北海道は方面別の内訳行があり
 * [北海道, 計] が県計。東京都は [東京都, null]。地方計（[東北, 計]等）は除く
 */
function parsePrefRows(rows: string[][]): Map<string, number> {
  const result = new Map<string, number>();
  for (const row of rows) {
    const region = String(row[0] ?? '').trim();
    const sub = String(row[1] ?? '').trim();
    const value = Number(row[2]?.trim() || NaN);
    if (!Number.isSafeInteger(value) || value < 0) continue;
    if (region === '北海道' && sub === '計') result.set('北海道', value);
    else if (region === '東京都' && !sub) result.set('東京都', value);
    else if (/[県府]$/.test(sub)) result.set(sub, value);
  }
  if (result.size !== 47) {
    throw new Error(`都道府県の行数が47ではありません: ${result.size}`);
  }
  return result;
}

// 全表が1つのCSV。第6表は罪種ごとに繰り返すため、括弧内を完全一致させる。
function parseCsv(buf: Buffer, year: number) {
  const rows: string[][] = parse(new TextDecoder('shift_jis').decode(buf), { relax_column_count: true });
  const sections = rows.map((row, i) => ({ i, title: row.join('').replace(/\s/g, '') }))
    .filter(({ title }) => /^第[０-９]+表/.test(title));
  function extract(title: RegExp) {
    const index = sections.findIndex((s) => title.test(s.title));
    if (index < 0) throw new Error(`犯罪統計に表がありません ${title}`);
    const part = rows.slice(sections[index].i, sections[index + 1]?.i);
    if (!part.some((r) => r[2]?.startsWith(year + '年'))) throw new Error('犯罪統計の対象年が違います');
    const result = parsePrefRows(part);
    const total = Number(part.find((r) => r[0] === '総数')?.[2]);
    if ([...result.values()].reduce((a, b) => a + b, 0) !== total) throw new Error(`${title} 全国計が一致しません`);
    return result;
  }
  return joinTables([
    ['penalCodeOffenses', extract(/^第３表刑法犯総数/)],
    ['homicides', extract(/^第６表.*（殺人）$/)],
    ['robberies', extract(/^第６表.*（強盗）$/)],
    ['burglaries', extract(/^第６表.*（侵入盗）$/)],
    ['sexualAssaults', extract(/^第６表.*（(?:不同意性交等|強制性交等)）$/)],
  ]);
}

function joinTables(tables: Array<[keyof CrimeCounts, Map<string, number>]>) {
  const result = new Map<string, CrimeCounts>();
  for (const [key, table] of tables) {
    for (const [pref, value] of table) {
      const c = result.get(pref) ?? {};
      c[key] = value;
      result.set(pref, c);
    }
  }
  return result;
}

/** 都道府県予算JSONへ年度別に付与（既存のsafety=交通事故とマージ）して書き戻す */
function patchFile(path: string, byYear: Map<number, Map<string, CrimeCounts>>): number {
  if (!existsSync(path)) {
    console.warn(`スキップ（未生成）: ${path}`);
    return 0;
  }
  const budgets: LocalGovBudget[] = JSON.parse(readFileSync(path, 'utf-8'));
  let patched = 0;
  for (const b of budgets) {
    if (b.code.length !== 2) continue;
    const c = byYear.get(b.fiscalYear)?.get(b.name);
    if (c) {
      b.safety = { ...b.safety, ...c };
      patched++;
    }
  }
  writeFileSync(path, JSON.stringify(budgets));
  return patched;
}

async function main() {
  const byYear = new Map<number, Map<string, CrimeCounts>>();
  for (const [year, id] of Object.entries(KAKUTEI_IDS)) {
    const parsed = parseCsv(await readStatFile(id, 'csv'), Number(year));
    byYear.set(Number(year), parsed);
    const total = Array.from(parsed.values()).reduce((s, c) => s + (c.homicides ?? 0), 0);
    console.log(`${year}年: 47都道府県 / 殺人 全国${total}件`);
  }

  for (const path of [
    join(WEB_PUBLIC, 'budgets.json'),
    join(REPO_ROOT, 'data', 'budgets', 'prefectures.json'),
  ]) {
    console.log(`${path}: ${patchFile(path, byYear)}件付与`);
  }
  console.log('完了（市区町村データは対象外。municipal-allの再生成も不要）');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
