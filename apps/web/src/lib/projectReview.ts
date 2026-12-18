import file from '../../public/evaluation-budget-totals.json';

export type ExpenditureLimits = Record<string, Record<string, number>>;

// 検索ワーカー、比較表、事業票で同じ判定を行う。資料の金額や単位は書き換えない。
export function annualExpenditure(code: string, year: number, limits: ExpenditureLimits = file.totals) {
  return limits[code.replace(/^(\d{2})000$/, '$1')]?.[year];
}

export function needsAmountReview(code: string, kind: string, year: number | null, yen: number | null,
  limits?: ExpenditureLimits): boolean {
  if (kind !== 'actual' || !code || year == null || yen == null) return false;
  const total = annualExpenditure(code, year, limits);
  return total > 0 && yen > total;
}
