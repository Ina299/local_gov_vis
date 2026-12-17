import { parse } from 'csv-parse/sync';
import { readStatFile } from './estat.js';
import { resolveMunicipality } from './municipality.js';

type Counts = { hospitals: number; hospitalBeds: number };

/** 厚生労働省 令和7年医療施設（動態）調査 二次医療圏・市区町村編 第1表。 */
export async function hospitalCounts2025(codes: Set<string>) {
  const data = await readStatFile('000040501271', 'csv');
  const rows: string[][] = parse(new TextDecoder('shift_jis').decode(data), { relax_column_count: true });
  if (!rows[0][0].normalize('NFKC').includes('2025') || rows[2][1] !== '施設数' || rows[2][7] !== '病床数') {
    throw new Error('医療施設調査の年度・列を確認してください');
  }
  const read = (s: string) => {
    if (s === '-') return 0;
    if (!/^\d+$/.test(s)) throw new Error(`医療施設調査の値が不正です ${s}`);
    return Number(s);
  };
  const totals = new Map<string, Counts>();
  const result = new Map<string, Counts>();
  const add = (code: string, counts: Counts) => {
    const item = result.get(code) ?? { hospitals: 0, hospitalBeds: 0 };
    item.hospitals += counts.hospitals;
    item.hospitalBeds += counts.hospitalBeds;
    result.set(code, item);
  };
  for (const row of rows.slice(9)) {
    const raw = row[0]?.match(/^(\d{2}|\d{5})\s/)?.[1];
    if (!raw) continue; // 二次医療圏の小計は除く
    const counts = { hospitals: read(row[1]), hospitalBeds: read(row[7]) };
    if (raw.length === 2) totals.set(raw, counts);
    else {
      const code = resolveMunicipality(raw, codes);
      if (!code) throw new Error(`医療施設調査の市区町村を解決できません ${raw}`);
      add(code, counts);
      add(code.slice(0, 2), counts);
    }
  }
  if (totals.size !== 47 || result.size !== codes.size + totals.size) throw new Error('医療施設調査の団体数が不正です');
  for (const [code, total] of totals) {
    const value = result.get(code);
    if (value?.hospitals !== total.hospitals || value.hospitalBeds !== total.hospitalBeds) {
      throw new Error(`医療施設調査 ${code} の県計が一致しません`);
    }
  }
  return result;
}
