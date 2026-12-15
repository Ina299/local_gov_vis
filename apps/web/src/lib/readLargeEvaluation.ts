import type { EvaluationDataset } from '@/types/evaluation';
import type { EvaluationIndexEntry, LoadedEvaluationShard } from './evaluationLoader';

export type ShardMessage =
  | { type: 'sources'; items: EvaluationDataset['sources'] }
  | { type: 'projects'; items: EvaluationDataset['projects'] }
  | { type: 'ready'; sourceCount: number; generatedAt: string; integrity: LoadedEvaluationShard['integrity'] }
  | { type: 'error'; message: string };

/** 大きな事業票だけを別スレッドで展開・検証する。起動できなければ通常のローダーで読む。 */
export async function readLargeEvaluation(entry: EvaluationIndexEntry, signal: AbortSignal): Promise<LoadedEvaluationShard | null> {
  if (entry.datasetBytes < 2 * 1024 * 1024 || typeof Worker === 'undefined') return null;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./evaluationShard.worker.ts', import.meta.url));
  } catch {
    return null;
  }
  const projects: EvaluationDataset['projects'] = [];
  const sources: EvaluationDataset['sources'] = [];
  let abort: () => void;
  return new Promise<LoadedEvaluationShard | null>((resolve, reject) => {
    abort = () => reject(new DOMException('読み込みを中止しました。', 'AbortError'));
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = (event) => {
      // スクリプト自体の配信失敗。データの取得・検証エラーは下で明示的に拒否する。
      event.preventDefault();
      resolve(null);
    };
    worker.onmessageerror = () => {
      reject(new Error('自治体データを受け取れませんでした。'));
    };
    worker.onmessage = ({ data }: MessageEvent<ShardMessage>) => {
      switch (data.type) {
        case 'sources': sources.push(...data.items); return;
        case 'projects': projects.push(...data.items); return;
        case 'error':
          reject(new Error(data.message));
          return;
        case 'ready':
          if (sources.length !== data.sourceCount || projects.length !== entry.primaryEvaluationRecords) {
            reject(new Error('自治体データをすべて受け取れませんでした。'));
            return;
          }
          resolve({
            dataset: { schemaVersion: 1, generatedAt: data.generatedAt, sources, projects },
            integrity: data.integrity,
          });
      }
    };
    worker.postMessage(entry);
  }).finally(() => {
    signal.removeEventListener('abort', abort);
    worker.terminate();
  });
}
