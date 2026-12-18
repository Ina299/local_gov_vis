import { useEffect, useState } from 'react';
import { fetchJson } from '@/lib/fetchJson';
import { dataUrl } from '@/lib/paths';
import type { LocalGovBudget } from '@/types/budget';

// 比較と全国地図で同じ年度の取得を共有する。別の県の全年度の明細は比較先が決まってから取得する。
const requests = new Map<number, Promise<LocalGovBudget[]>>();
export function municipalYear(year: number) {
  const cached = requests.get(year);
  if (cached) return cached;
  const request = fetchJson<LocalGovBudget[]>(dataUrl('/budgets/municipal-all/' + year + '.json'))
    .catch(error => {
      requests.delete(year);
      throw error;
    });
  requests.set(year, request);
  return request;
}

export function useBudgetPeers(year?: number) {
  const [data, setData] = useState<{ year: number; rows: LocalGovBudget[] | null }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!year) return;
    let live = true;
    municipalYear(year).then(rows => {
      if (live) setData({ year, rows });
    }, () => {
      if (live) setData({ year, rows: null });
    });
    return () => { live = false; };
  }, [year, attempt]);
  return {
    all: data?.year === year ? data?.rows ?? null : null,
    failed: data?.year === year && data?.rows === null,
    retry: () => { setData(undefined); retry(n => n + 1); },
  };
}
