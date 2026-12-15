'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { matchesAvailability } from '@/lib/evaluationCoverage';
import type { ProjectComparison } from '@/lib/mapPanel';
import type { ProjectMatches } from '@/lib/projectNameSearch';
import type { LocalGovBudget } from '@/types/budget';

export function useProjectComparison({ enabled, loading, municipal, budgets, highlighted, keyword, matches }: {
  enabled: boolean;
  loading: boolean;
  municipal: boolean;
  budgets: Map<string, LocalGovBudget>;
  highlighted: Set<string> | null;
  keyword: string;
  matches: ProjectMatches | null | undefined;
}) {
  const [selection, setSelection] = useState<ProjectComparison | null>(null);
  const [notice, setNotice] = useState('');
  const current = enabled && selection?.codes.every((code) => code.length === (municipal ? 5 : 2)) ? selection : null;
  useEffect(() => {
    if (!loading && selection && !current) setSelection(null);
  }, [loading, selection, current]);

  const picking = !!current;
  const eligible = useMemo(() => {
    if (!picking) return null;
    const candidates = Array.from(budgets.values()).filter((b) =>
      keyword ? matches?.[b.code] : matchesAvailability(b.evaluationCoverage, 'projects') && (!highlighted || highlighted.has(b.code)));
    if (keyword && matches) candidates.sort((a, b) => matches[b.code].count - matches[a.code].count || a.code.localeCompare(b.code));
    return new Set(candidates.map((b) => b.code));
  }, [picking, budgets, highlighted, keyword, matches]);

  const start = (code: string | null) => {
    const include = code && matchesAvailability(budgets.get(code)?.evaluationCoverage, 'projects') && (!keyword || matches?.[code]);
    setSelection({ codes: include ? [code] : [], open: false, query: keyword, records: {} });
    setNotice('');
  };

  const toggle = useCallback((code: string | null) => {
    if (!current || !code) return;
    const { codes } = current;
    const remove = codes.includes(code);
    const name = budgets.get(code)?.name;
    if (!remove && !eligible?.has(code)) {
      setNotice(!name ? '表示中の地域から選んでください。'
        : !matchesAvailability(budgets.get(code)?.evaluationCoverage, 'projects') ? `${name}は整理済みの事業票が未収録です。`
        : `${name}は絞り込み条件に一致しません。`);
      return;
    }
    if (!remove && codes.length >= 3) {
      setNotice('比較は3団体までです。入れ替える団体を外してください。');
      return;
    }
    const records = { ...current.records };
    delete records[code];
    setSelection({ ...current, codes: remove ? codes.filter((c) => c !== code) : [...codes, code], records, year: undefined });
    setNotice('');
  }, [current, budgets, eligible]);

  const restore = useCallback((value: ProjectComparison | null) => {
    setSelection(value);
    setNotice('');
  }, []);

  return { current, start, toggle, restore, eligible, notice };
}
