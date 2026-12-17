import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import type { FiscalIndicator, LocalGovBudget } from '../types/budget.js';
import { readMinistryExcel } from '../utils/estat.js';
import { amount, readAccounts, statFiles, type Accounts, type Scope } from './tables.js';
import { buildFinance } from './accounts.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const publicDir = join(root, 'apps/web/public');
const municipalities = join(publicDir, 'budgets/municipal');
type Region = { code: string; name: string; prefName?: string };
const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8'));

// 総務省「主要財政指標一覧」全都道府県、全市町村の順。
// https://www.soumu.go.jp/iken/shihyo_ichiran.html
const sources: Record<number, [string, string]> = {
  2020: ['000781155', '000781156'],
  2021: ['000849997', '000849999'],
  2022: ['000917807', '000917808'],
  2023: ['000983093', '000983094'],
  2024: ['001044528', '001044529'],
  2025: ['001105489', '001105490'],
};

async function indicators(year: number, scope: Scope, regions: Region[]) {
  const pref = scope === 'prefecture';
  const book = XLSX.read(await readMinistryExcel(sources[year][pref ? 0 : 1]), { type: 'buffer' });
  const [title, header, ...rows] = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1 });
  const start = pref ? 1 : 3;
  const names = ['財政力指数', '経常収支比率', '実質公債費比率', '将来負担比率'];
  if (!String(title[0]).normalize('NFKC').includes(`令和${year - 2018}年度`) ||
      names.some((name, i) => header[start + i] !== name)) throw new Error(`${year}年度 主要財政指標一覧の様式が違います`);
  const codes = new Map(regions.map((r) => [r.name, r.code]));
  const result = new Map<string, FiscalIndicator[]>();
  for (const row of rows) {
    const id = String(row[0] ?? '').trim();
    const code = pref ? codes.get(id) : /^\d{5,6}$/.test(id) ? id.padStart(6, '0').slice(0, 5) : null;
    if (!code) continue;
    if (result.has(code)) throw new Error(`${year}年度 財政指標が重複 ${code}`);
    result.set(code, names.flatMap((name, i) => {
      const raw = row[start + i];
      // 比率の「－」と明示の0は区別する。地図側は割合を0～1単位で扱う。
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return [];
      return [{ name, value: i === 0 ? raw : raw / 100, unit: i === 0 ? '' : '割合' }];
    }));
  }
  return result;
}

function balanceIndicators(data: Accounts, pref: boolean): FiscalIndicator[] {
  const real = amount(data, 2, 1, 5);
  const standard = amount(data, pref ? 1 : 0, 1, pref ? 4 : 8);
  return [
    { name: '実質収支', value: real, unit: '千円' },
    ...(standard > 0 ? [{ name: '実質収支比率', value: real / standard, unit: '割合' }] : []),
  ];
}

/** 全年度を検証してから書き出す。財政以外の既存の付与項目は同一団体・年度で維持する。 */
export async function refreshFinance(scope: Scope) {
  const pref = scope === 'prefecture';
  const regions = read<Region[]>(join(publicDir, 'search-index.json'))
    .filter((r) => r.code.length === (pref ? 2 : 5)).sort((a, b) => a.code.localeCompare(b.code));
  const codes = regions.map((r) => r.code);
  const codeSet = new Set(codes);
  if (codeSet.size !== (pref ? 47 : 1741) || regions.length !== codeSet.size) {
    throw new Error('検索用自治体マスタの団体数が不正です');
  }
  const { years } = read<{ years: Record<number, Record<string, number>> }>(join(publicDir, 'evaluation-search/population.json'));
  const paths = pref ? [join(publicDir, 'budgets.json')] :
    [...new Set(codes.map((c) => join(municipalities, c.slice(0, 2) + '.json')))];
  const existing = paths.filter(existsSync).flatMap((file) => read<LocalGovBudget[]>(file));
  const prev = new Map(existing.map((b) => [b.code + ':' + b.fiscalYear, b]));
  if (prev.size !== existing.length || existing.some((b) => !sources[b.fiscalYear] || !codeSet.has(b.code))) {
    throw new Error('既存決算に重複または取込対象外のデータがあるため上書きを中止しました');
  }
  const records = new Map<string, LocalGovBudget[]>();
  const crawledAt = new Date().toISOString();
  for (const key of Object.keys(sources)) {
    const year = Number(key);
    const fiscal = await indicators(year, scope, regions);
    const accounts = await readAccounts(scope, year, codes);
    const id = statFiles(scope, year).find((file) => file.table === 2)!.id;
    const sourceUrl = 'https://www.e-stat.go.jp/stat-search/files?stat_infid=' + id;
    for (const { code, name, prefName } of regions) {
      const population = years[year]?.[code];
      const data = accounts.get(code)!;
      const financial = fiscal.get(code);
      if (!population || !financial?.length) throw new Error(`${year}年度 ${code} 人口または財政指標がありません`);
      const previous = prev.get(code + ':' + year);
      // 新年度にも使うのは、雇用・選挙・道路配分のように年度に依存しない別統計のみ。
      const last = prev.get(code + ':' + (year - 1));
      const custom = previous ?? { employment: last?.employment, elections: last?.elections, roadFunding: last?.roadFunding };
      try {
        const finance = buildFinance(data, scope, year, code);
        const budget: LocalGovBudget = {
          ...custom, code, name, prefecture: prefName ?? name, fiscalYear: year, budgetType: 'final',
          ...finance, population, perCapitaExpenditure: Math.round(finance.totalExpenditure / population),
          fiscalIndicators: [...financial, ...balanceIndicators(data, pref)], sourceUrl, crawledAt,
        };
        const group = pref ? 'all' : code.slice(0, 2);
        if (!records.has(group)) records.set(group, []);
        records.get(group)!.push(budget);
      } catch (error) {
        throw new Error(`${year}年度 ${code} ${name} ${error}`, { cause: error });
      }
    }
    console.log(`${year}年度 ${scope} ${regions.length}団体の収支・目的別・性質別・財源内訳を照合`);
  }
  if (pref) {
    const json = JSON.stringify(records.get('all'));
    mkdirSync(join(root, 'data/budgets'), { recursive: true });
    writeFileSync(join(root, 'data/budgets/prefectures.json'), json);
    writeFileSync(join(publicDir, 'budgets.json'), json);
  } else {
    mkdirSync(municipalities, { recursive: true });
    for (const [code, values] of records) writeFileSync(join(municipalities, code + '.json'), JSON.stringify(values));
  }
  return records;
}
