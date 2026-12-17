/**
 * 事業費の対象年度に対応する住民基本台帳の総人口（外国人住民を含む）。
 * 総務省「市区町村別人口、人口動態及び世帯数」総計の F 列。
 * 2013年度からは年度内の1月1日で統一できる。旧団体を現行団体に推計で割り振らない。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { readStatFile } from './utils/estat.js';

const publicDir = fileURLToPath(new URL('../../web/public/', import.meta.url));
// キーは事業費の年度。統計表は翌暦年の1月1日現在のもの。
const statIds: Record<number, string> = {
  2013: '000025711034',
  2014: '000030438568',
  2015: '000031430150',
  2016: '000031598538',
  2017: '000031736913',
  2018: '000031843908',
  2019: '000031971203',
  2020: '000040306659',
  2021: '000032224636',
  2022: '000040306647',
  2023: '000040306672',
  2024: '000040306653',
  2025: '000040479049',
};

const index: { code: string }[] = JSON.parse(await readFile(join(publicDir, 'search-index.json'), 'utf8'));
const codes = new Set(index.map(({ code }) => code));
const years: Record<number, Record<string, number>> = {};

for (const [year, id] of Object.entries(statIds)) {
  const book = XLSX.read(await readStatFile(id, 'xlsx'), { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1 });
  const counts: Record<string, number> = {};
  for (const [raw, , , , , population] of rows) {
    if (!/^\d{5,6}$/.test(String(raw))) continue;
    const key = String(raw).padStart(6, '0').slice(0, 5);
    const code = key.endsWith('000') ? key.slice(0, 2) : key;
    // 郡・政令市の行政区・集計行を除き、都道府県と市区町村の公表値を直接使う。
    if (!codes.has(code)) continue;
    if (counts[code] || typeof population !== 'number' || !Number.isSafeInteger(population) || population <= 0) {
      throw new Error(`${year}年度 ${code} 人口が不正または重複`);
    }
    counts[code] = population;
  }
  const missing = [...codes].filter((code) => !counts[code]);
  // 市制施行前の富谷市・那珂川市。旧町のコードは現行の地図にない。
  const expected = [...(+year < 2016 ? ['04216'] : []), ...(+year < 2018 ? ['40231'] : [])];
  if (missing.sort().join(',') !== expected.join(',')) throw new Error(`${year}年度 人口未収録 ${missing}`);
  const national = rows.find((row) => typeof row[5] === 'number' && row[5] > 100_000_000)?.[5];
  const sum = Object.entries(counts).reduce((n, [code, value]) => n + (code.length === 2 ? value : 0), 0);
  if (sum !== national) throw new Error(`${year}年度 都道府県の合計が全国人口と一致しません`);
  years[+year] = counts;
  console.log(`${year}年度 ${Object.keys(counts).length}団体 全国${sum}人`);
}

const out = join(publicDir, 'evaluation-search');
await mkdir(out, { recursive: true });
await writeFile(join(out, 'population.json'), JSON.stringify({ schemaVersion: 1, statIds, years }) + '\n');
