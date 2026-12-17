import { parse } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { readStatFile } from '../utils/estat.js';

export type Scope = 'municipal' | 'prefecture';
export type Accounts = Map<number, number[]>;

// 決算年度 → e-Statの調査表00/01（標準財政規模）、02（収支）、04（歳入）、06（税収）、07～13（歳出・財源）の先頭ID。
// 年次は決算年度の翌年。市町村の表07～13は表12のみ3分割、ほかは2分割。
const municipal: Record<number, string[]> = {
  2020: ['000032188693', '000032188696', '000032188698', '000032188701', '000032188703'],
  2021: ['000040044696', '000040044699', '000040044921', '000040044924', '000040044926'],
  2022: ['000040171677', '000040171700', '000040171702', '000040171705', '000040171707'],
  2023: ['000040231586', '000040231589', '000040231591', '000040231594', '000040231596'],
  2024: ['000040375633', '000040375636', '000040375638', '000040375641', '000040375643'],
  2025: ['000040531842', '000040531845', '000040531847', '000040531850', '000040531852'],
};
const prefectural: Record<number, string[]> = {
  2020: ['000032188826', '000032188827', '000032188829', '000032188831', '000032188832', '000032188869'],
  2021: ['000040045060', '000040045061', '000040045063', '000040045065', '000040045066', '000040045103'],
  2022: ['000040171234', '000040171235', '000040171237', '000040171239', '000040171280', '000040171317'],
  2023: ['000040231578', '000040231579', '000040231721', '000040231723', '000040231724', '000040231761'],
  2024: ['000040374258', '000040374259', '000040374261', '000040374263', '000040374264', '000040374321'],
  2025: ['000040531974', '000040531975', '000040531977', '000040531979', '000040531980', '000040532017'],
};

export function statFiles(scope: Scope, year: number) {
  const pref = scope === 'prefecture';
  const [cover, balance, revenue, tax, first, ward] = (pref ? prefectural : municipal)[year];
  const tables = pref ? [7, 8, 9, 10, 11, 12, 13] : [7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 12, 13, 13];
  return [
    { table: pref ? 1 : 0, id: cover }, { table: 2, id: balance }, { table: 4, id: revenue }, { table: 6, id: tax },
    ...tables.map((table, i) => {
      // 令和6年度の都道府県分は表11からIDが飛ぶ。
      const offset = pref && year === 2024 && table >= 11 ? 20 : 0;
      return { table, id: String(Number(first) + i + offset).padStart(12, '0') };
    }),
    ...(pref ? [{ table: 52, id: ward }] : []), // 東京都が徴収する市町村税
  ];
}

function surveyRows(bytes: Buffer, excel: boolean): unknown[][] {
  if (excel) {
    const book = XLSX.read(bytes, { type: 'buffer', dense: true });
    return XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 });
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('shift_jis').decode(bytes);
  }
  return parse(text, { skip_empty_lines: true, relax_column_count: true });
}

/** 旧CSVと令和7年度からのExcelで列順が異なる。表番号・行番号・列番号は総務省の調査表様式に従う。 */
export function addTable(accounts: Map<string, Accounts>, rows: unknown[][], scope: Scope, year: number, table: number) {
  const excel = year >= 2025;
  const pref = scope === 'prefecture';
  const fields = rows[0]?.map((v) => String(v).trim()) ?? [];
  const at = (name: string) => {
    const i = fields.indexOf(name);
    if (i < 0) throw new Error(`${year}年度 表${table} ${name}列がありません`);
    return i;
  };
  const fiscal = at('決算年度'), municipality = at('団体コード'), form = at('表番号'), line = at('行番号');
  const start = excel ? at('列001') : at('行名称') + 1;
  let count = 0;
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    const raw = String(cells[municipality] ?? '').trim();
    if (!/^\d{5,6}$/.test(raw)) continue;
    const code = raw.padStart(6, '0').slice(0, pref ? 2 : 5);
    const account = accounts.get(code);
    if (!account) continue; // 一部事務組合・広域連合は市区町村に加算しない。
    const row = Number(cells[line]);
    if (Number(cells[fiscal]) !== year || Number(cells[form]) !== table || !Number.isInteger(row) || row < 1 || row >= 100) {
      throw new Error(`${year}年度 表${table} ${code} 年度・表・行が不正`);
    }
    if (table === 6 && (row < 4 || row > 14) && !(pref && row === (year >= 2024 ? 36 : 37))) continue;
    if (table === 52 && (code !== '13' || row !== 37)) continue;
    const key = table * 100 + row;
    if (account.has(key)) throw new Error(`${code} 表${table} 行${row} が重複`);
    // 1始まりの列番号をそのまま参照する。空欄は金額0に置き換えない。
    const values = [NaN];
    for (let j = start; j < cells.length; j++) {
      const cell = cells[j];
      values.push(cell == null || cell === '' ? NaN : Number(cell));
    }
    account.set(key, values);
    count++;
  }
  if (!count) throw new Error(`${year}年度 表${table} 対象団体がありません`);
}

export async function readAccounts(scope: Scope, year: number, codes: string[]) {
  const accounts = new Map(codes.map((code) => [code, new Map<number, number[]>()]));
  for (const { id, table } of statFiles(scope, year)) {
    const excel = year >= 2025;
    const bytes = await readStatFile(id, excel ? 'xlsx' : 'csv');
    addTable(accounts, surveyRows(bytes, excel), scope, year, table);
  }
  return accounts;
}

export function amount(accounts: Accounts, table: number, row: number, column: number): number {
  const value = accounts.get(table * 100 + row)?.[column];
  if (value === undefined || !Number.isSafeInteger(value)) {
    throw new Error(`表${table} 行${row} 列${column} の金額が不正`);
  }
  return value;
}
