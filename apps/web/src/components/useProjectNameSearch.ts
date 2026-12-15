import { useEffect, useRef, useState } from 'react';
import { loadNameSearch, type ProjectSearchResult } from '@/lib/projectNameSearch';

/** 索引の取得・展開は最初の検索時だけ。地図や選択自治体を切り替えても索引を使い回す。 */
export function useProjectNameSearch(query: string) {
  const [result, setResult] = useState<ProjectSearchResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = useRef<(keyword: string) => void>();
  const active = !!query;

  useEffect(() => {
    setResult(null);
    if (!active) return;
    const controller = new AbortController();
    let worker: Worker | undefined;
    let index: ReturnType<typeof loadNameSearch> | undefined;
    let current = '';
    let timeout: number;
    const finish = (value: ProjectSearchResult) => {
      if (controller.signal.aborted || value.query !== current) return;
      window.clearTimeout(timeout);
      setResult(value);
    };
    const fallback = async () => {
      worker?.terminate();
      worker = undefined;
      const keyword = current;
      try {
        index ??= loadNameSearch(controller.signal);
        const find = await index;
        if (current === keyword && !controller.signal.aborted) finish({ query: keyword, matches: find(keyword) });
      } catch {
        index = undefined;
        finish({ query: keyword, matches: null });
      }
    };
    try {
      worker = new Worker(new URL('../lib/projectNameSearch.worker.ts', import.meta.url));
      worker.onmessage = ({ data }: MessageEvent<ProjectSearchResult>) => finish(data);
      worker.onerror = (event) => { event.preventDefault(); void fallback(); };
      worker.onmessageerror = fallback;
    } catch {
      // Worker を使えない環境では同じ上限・照合条件で検索する。
    }
    request.current = (keyword) => {
      current = keyword;
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        worker?.terminate();
        worker = undefined;
        finish({ query: keyword, matches: null });
      }, 30000);
      if (worker) worker.postMessage(keyword);
      else void fallback();
    };
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
      worker?.terminate();
      request.current = undefined;
    };
  }, [active, attempt]);

  useEffect(() => {
    if (query) request.current?.(query);
  }, [query, attempt]);

  return {
    matches: query && result?.query === query ? result.matches : undefined,
    retry: () => setAttempt((n) => n + 1),
  };
}
