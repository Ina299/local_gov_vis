import type { AccountKind, ProjectEvaluation } from '@/types/evaluation';

export const ACCOUNT_LABELS = {
  ordinary: '普通会計', general: '一般会計', special: '特別会計', enterprise: '公営企業会計', unknown: '会計未確認',
} as const;
export type AccountScope = AccountKind | 'unknown';
export type AmountScope = AccountKind | 'summary';
export type AccountTotals = Partial<Record<AccountScope, number>>;

/** 資料に明示された区分だけを使う。「特別会計繰出金」の事業名から推測しない。 */
export function projectAccount(p: ProjectEvaluation): AmountScope | undefined {
  if (p.accountSummary) return 'summary';
  if (p.account) return p.account.kind;
  if (p.initialBudget?.account === '一般会計') return 'general';
  return undefined;
}

export function accountSummary(accounts?: AccountTotals) {
  const scopes = Object.keys(accounts ?? {}) as AccountScope[];
  if (!scopes.length) return ACCOUNT_LABELS.unknown;
  if (scopes.length === 1) return ACCOUNT_LABELS[scopes[0]];
  return scopes.includes('unknown') ? '会計未確認分を含む' : scopes.map(k => ACCOUNT_LABELS[k]).join('・');
}
