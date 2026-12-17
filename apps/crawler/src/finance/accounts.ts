import type { BudgetCategory, BudgetItem, LocalGovBudget } from '../types/budget.js';
import { amount, type Accounts, type Scope } from './tables.js';

// 地方財政状況調査の表07～13。位置はすべて調査表に印刷された1始まりの番号。
// 都道府県と市区町村では款・項、行位置が違うため、それぞれの様式で集計する。
type Part = [name: string, ...columns: number[]];
interface Purpose {
  table: number;
  name: string;
  category: BudgetCategory;
  column?: number;
  parts?: Part[];
}

function purposes(pref: boolean): Purpose[] {
  const education = pref ? 2 : 3;
  return [
    { table: 7, name: '総務費', category: 'general_affairs', column: 2, parts: pref
      ? [['総務管理費', 3], ['企画費', 4], ['徴税費', 5], ['市町村振興費', 6], ['選挙費', 7], ['防災費', 8],
        ['統計調査費', 9], ['人事委員会費', 10], ['監査委員費', 11]]
      : [['総務管理費', 3], ['徴税費', 4], ['戸籍・住民基本台帳費', 5], ['選挙費', 6], ['統計調査費', 7], ['監査委員費', 8]] },
    { table: 8, name: '民生費', category: 'welfare', column: 1, parts: [
      ['社会福祉費', 2], ['老人福祉費', 3], ['児童福祉費', 4], ['生活保護費', 5], ['災害救助費', 6],
    ] },
    { table: 8, name: '衛生費', category: 'health', column: 7, parts: pref
      ? [['公衆衛生費', 8], ['結核対策費', 9], ['精神衛生費', 10], ['環境衛生費', 11], ['清掃費', 12], ['保健所費', 13], ['医薬費', 14]]
      : [['保健衛生費', 8], ['結核対策費', 9], ['保健所費', 10], ['清掃費', 11]] },
    { table: 9, name: '農林水産業費', category: 'agriculture', column: pref ? 6 : 4, parts: pref
      ? [['農業費', 7], ['畜産業費', 8], ['農地費', 9], ['林業費', 10], ['水産業費', 11]]
      : [['農業費', 5], ['畜産業費', 6], ['農地費', 7], ['林業費', 8], ['水産業費', 9]] },
    { table: 10, name: '土木費', category: 'civil_engineering', column: 1, parts: [
      ['土木管理費', 2], ['道路橋りょう費', 3], [pref ? '河川海岸費' : '河川費', 4], ['港湾費', 5],
      ['都市計画費', 6, 7, 8, 9], ['住宅費', 10], ['空港費', 11],
    ] },
    { table: 11, name: '教育費', category: 'education', column: pref ? 1 : 2, parts: [
      ['教育総務費', education], ['小学校費', education + 1], ['中学校費', education + 2],
      ['高等学校費', education + 3], ['特別支援学校費', education + 4], ['幼稚園費', education + 5],
      ['社会教育費', education + 6], ['保健体育費', education + 7, education + 8], ['大学費', education + 9],
    ] },
    { table: 7, name: '議会費', category: 'assembly', column: 1 },
    { table: 9, name: '労働費', category: 'labor', column: 1 },
    { table: 9, name: '商工費', category: 'commerce', column: pref ? 12 : 10 },
    { table: pref ? 10 : 11, name: '消防費', category: 'fire_police', column: pref ? 13 : 1 },
    { table: 12, name: '公債費', category: 'public_debt', column: 23 },
    ...(pref ? [{ table: 10, name: '警察費', category: 'police' as const, column: 12 }] : []),
    { table: 12, name: 'その他', category: 'other', parts: pref
      ? [['災害復旧費', 1], ['諸支出金', 24], ['前年度繰上充用金', 27],
        ['税関係交付金', 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38], ['特別区財政調整交付金', 39]]
      : [['災害復旧費', 1], ['諸支出金', 24], ['前年度繰上充用金', 28]] },
  ];
}

const NATURES = ['人件費', '物件費', '維持補修費', '扶助費', '補助費等', '普通建設事業費', '災害復旧事業費',
  '失業対策事業費', '公債費', '積立金', '投資及び出資金', '貸付金', '繰出金', '前年度繰上充用金'] as const;
// 総額行、一般財源等行、上記の性質別行（0 は様式上該当する行がない）。
const muniRows: Record<number, number[]> = {
  7:  [25, 35, 1, 3, 4, 5, 6, 12, 0, 0, 0, 21, 22, 23, 24, 0],
  8:  [25, 35, 1, 3, 4, 5, 6, 12, 0, 0, 0, 21, 22, 23, 24, 0],
  9:  [28, 38, 1, 3, 4, 5, 6, 12, 0, 21, 0, 24, 25, 26, 27, 0],
  10: [27, 37, 1, 3, 4, 5, 6, 12, 0, 21, 0, 23, 24, 25, 26, 0],
  11: [25, 35, 1, 3, 4, 5, 6, 12, 0, 0, 0, 21, 22, 23, 24, 0],
  12: [33, 43, 1, 3, 0, 0, 4, 10, 19, 0, 27, 28, 29, 30, 31, 32],
  13: [38, 0,  1, 3, 4, 5, 6, 12, 21, 29, 32, 33, 34, 35, 36, 37],
};
const prefRows: Record<number, number[]> = {
  7:  [32, 41, 1, 3, 4, 5, 6, 11, 0, 0, 0, 27, 28, 29, 31, 0],
  8:  [32, 41, 1, 3, 4, 5, 6, 11, 0, 0, 0, 27, 28, 29, 31, 0],
  9:  [38, 47, 1, 3, 4, 5, 6, 11, 0, 27, 0, 33, 34, 35, 37, 0],
  10: [37, 46, 1, 3, 4, 5, 6, 11, 0, 27, 0, 32, 33, 34, 36, 0],
  11: [32, 41, 1, 3, 4, 5, 6, 11, 0, 0, 0, 27, 28, 29, 31, 0],
  12: [50, 59, 1, 3, 4, 5, 6, 11, 27, 0, 43, 44, 45, 46, 48, 49],
  13: [56, 0,  1, 3, 4, 5, 6, 11, 27, 43, 49, 50, 51, 52, 54, 55],
};

function item(name: string, yen: number, children?: BudgetItem[], category: BudgetCategory = 'other'): BudgetItem {
  if (!Number.isSafeInteger(yen) || yen < 0) throw new Error(`${name}の金額が不正 ${yen}円`);
  if (children) check(name, yen, sum(children));
  return { name, amount: yen, category, ...(children ? { children } : {}) };
}

const sum = (items: BudgetItem[]) => items.reduce((total, entry) => total + entry.amount, 0);
function check(label: string, expected: number, actual: number) {
  if (expected !== actual) throw new Error(`${label}が一致しません ${expected}円 ≠ ${actual}円`);
}

function spending(data: Accounts, pref: boolean, total: number) {
  const rows = pref ? prefRows : muniRows;
  const byNature = NATURES.map(() => 0);
  // 歳出合計の直後から一般財源等まで。市町村分には都道府県支出金もある。
  const byFunding = new Array<number>(pref ? 9 : 10).fill(0);
  const add = (sum: number, yen: number) => sum + yen;
  const expenditures = purposes(pref).map(({ table, name, category, column, parts }) => {
    const [totalRow, generalRow, ...natureRows] = rows[table];
    const columns = column ? [column] : parts!.flatMap(([, ...cols]) => cols);
    const value = (row: number, cols: number[]) => row
      ? cols.reduce((n, c) => n + amount(data, table, row, c) * 1000, 0) : 0;
    const purpose = (label: string, cols: number[], top: boolean, children?: BudgetItem[]) => {
      const entry = item(label, value(totalRow, cols), children, category);
      // 款ごとの合計が合っても、項どうしの誤った振り替えは相殺される。小さい項も個別に照合する。
      const funding = Array.from({ length: generalRow - totalRow }, (_, i) => value(totalRow + 1 + i, cols));
      const nature = natureRows.map((row) => value(row, cols));
      check(label + 'の財源内訳', entry.amount, funding.reduce(add, 0));
      check(label + 'の性質別内訳', entry.amount, nature.reduce(add, 0));
      if (top) {
        entry.generalFunds = funding[funding.length - 1];
        funding.forEach((yen, i) => { byFunding[i] += yen; });
        nature.forEach((yen, i) => { byNature[i] += yen; });
      }
      if (top || entry.amount >= total * 0.01) {
        const natures = nature.map((yen, i) => ({
          name: NATURES[i], share: entry.amount > 0 ? Math.round(yen * 100 / entry.amount) : 0,
        })).filter((n) => n.share >= 5).sort((a, b) => b.share - a.share).slice(0, 3);
        if (natures.length && entry.amount > 0) entry.natures = natures;
      }
      return entry;
    };
    return purpose(name, columns, true, parts?.map(([label, ...cols]) => purpose(label, cols, false)));
  });

  const [totalRow, , ...natureRows] = rows[13];
  const natureValue = (row: number) => amount(data, 13, row, 1) * 1000;
  check('目的別歳出', total, sum(expenditures));
  check('表13の歳出合計', total, natureValue(totalRow));
  byFunding.forEach((yen, i) => {
    check(`表13の財源内訳（第${i + 2}列）`, amount(data, 13, totalRow, i + 2) * 1000, yen);
  });
  // 表07～12を性質ごとに合算し、独立した表13と各項目を突き合わせる。
  const nature = (i: number, children?: BudgetItem[]) => {
    const yen = natureValue(natureRows[i]);
    check(NATURES[i], yen, byNature[i]);
    return item(NATURES[i], yen, children);
  };
  const construction: [string, number][] = pref
    ? [['補助', 12], ['単独', 17], ['国直轄', 22], ['同級他団体施行', 23], ['受託', 24]]
    : [['補助', 13], ['単独', 14], ['国直轄', 15], ['県営', 16], ['同級他団体施行', 17], ['受託', 18]];
  const other = [6, 7, 2, 10, 12, 9, 11, 13].map((i) => nature(i));
  const expendituresByNature = [
    nature(0), nature(3), nature(8), nature(5, construction.map(([name, row]) => item(name, natureValue(row)))),
    nature(1), nature(4), item('その他', sum(other), other),
  ];
  check('性質別歳出', total, sum(expendituresByNature));
  return { expenditures, expendituresByNature };
}

// 表04の行1（特例交付金等、地方交付税、国庫支出金）、行2（地方債、繰入金、歳入合計）。
const municipalIncome: Record<number, number[]> = {
  2020: [21, 25, 45, 49, 32, 53],
  2021: [21, 26, 46, 48, 31, 52],
  2022: [21, 26, 46, 48, 31, 52],
  2023: [20, 23, 43, 48, 31, 52],
  2024: [19, 23, 43, 48, 31, 52],
  2025: [19, 23, 43, 46, 29, 50],
};

const prefecturalIncome: Record<number, number[]> = {
  2020: [12, 15, 35, 6, 75, 7],
  2021: [12, 16, 36, 6, 76, 7],
  2022: [12, 16, 36, 6, 77, 7],
  2023: [11, 14, 34, 6, 76, 7],
  2024: [11, 15, 35, 6, 78, 7],
  2025: [11, 15, 35, 6, 73, 7],
};

function income(data: Accounts, pref: boolean, year: number, code: string, total: number) {
  const [special, allocation, national, debt, transfer, sumColumn] = pref
    ? prefecturalIncome[year] : municipalIncome[year];
  const revenue = (col: number, row = 1) => amount(data, 4, row, col) * 1000;
  check('表13の歳入合計', total, amount(data, 13, pref ? 59 : 41, 1) * 1000);
  // 伊賀市の表04のみ2023年度は千円少なく、2024年度は千円多い。表02と表13の一致額を使う。
  const difference = code === '24216' ? (year === 2023 ? -1000 : year === 2024 ? 1000 : 0) : 0;
  const reported = revenue(sumColumn, 2);
  if (reported !== total) check('表04の歳入合計', total + difference, reported);
  const tax = (row: number) => amount(data, 6, row, pref ? 10 : 8) * 1000;
  // 表06は清算前の地方消費税。歳入（清算後）と徴収額の差を反映する。
  // 都が特別区分として徴収した市町村税（表52）は清算差に含まない。
  const wardTaxes = code === '13' ? amount(data, 52, 37, 8) * 1000 : 0;
  const taxes = pref ? [
    item('道府県民税（個人）', tax(4) + tax(5)), item('道府県民税（法人）', tax(6) + tax(7)),
    item('道府県民税（利子割）', tax(8)), item('道府県民税（配当割）', tax(9)),
    item('道府県民税（株式等譲渡所得）', tax(10)), item('事業税（個人）', tax(12)),
    item('事業税（法人）', tax(13)), item('地方消費税', tax(14) + revenue(1) - tax(year >= 2024 ? 36 : 37) - wardTaxes),
  ] : [
    item('市町村民税（個人）', tax(4) + tax(5)), item('市町村民税（法人）', tax(7) + tax(8)),
    item('固定資産税（土地）', tax(11)), item('固定資産税（家屋）', tax(12)),
    item('固定資産税（償却資産）', tax(13)), item('固定資産税（交付金）', tax(14)),
  ];
  taxes.push(item('その他の税', revenue(1) - sum(taxes)));
  // 23区に東京都から配分される調整交付金（表04の行2）は国の地方交付税と区別する。
  const adjustment = pref ? 0 : revenue(sumColumn - 3, 2);
  if (adjustment && !/^131(0[1-9]|1\d|2[0-3])$/.test(code)) throw new Error('特別区以外に調整交付金があります');
  const result = [
    item('地方税', revenue(1), taxes), item('地方交付税', revenue(allocation)),
    ...(adjustment ? [item('特別区財政調整交付金', adjustment)] : []),
    item('地方特例交付金等', revenue(special)), item('地方譲与税', revenue(2)), item('国庫支出金', revenue(national)),
    ...(pref ? [] : [item('都道府県支出金', revenue(1, 2))]),
    item('地方債', revenue(debt, 2)), item('繰入金', revenue(transfer, pref ? 1 : 2)),
  ];
  result.push(item('その他', total - sum(result)));
  return result;
}

type Finance = Pick<LocalGovBudget, 'totalRevenue' | 'totalExpenditure' | 'revenues' | 'expenditures' | 'expendituresByNature'>;

export function buildFinance(data: Accounts, scope: Scope, year: number, code: string): Finance {
  const pref = scope === 'prefecture';
  const balance = (col: number) => amount(data, 2, 1, col) * 1000;
  const totalRevenue = balance(1), totalExpenditure = balance(2);
  check('歳入歳出差引', balance(3), totalRevenue - totalExpenditure);
  check('実質収支', balance(5), balance(3) - balance(4));
  return { totalRevenue, totalExpenditure, revenues: income(data, pref, year, code, totalRevenue),
    ...spending(data, pref, totalExpenditure) };
}
