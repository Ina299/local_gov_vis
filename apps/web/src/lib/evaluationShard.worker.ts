import { createEvaluationShardLoader, type EvaluationIndexEntry } from './evaluationLoader';
import type { ShardMessage } from './readLargeEvaluation';

const send = (response: ShardMessage) => self.postMessage(response);

self.onmessage = async ({ data }: MessageEvent<EvaluationIndexEntry>) => {
  try {
    // 取得上限、SHA-256、自治体・票の照合条件は通常のローダーと共通。キャッシュは呼び出し側で持つ。
    const loader = createEvaluationShardLoader({ maxEntries: 0 });
    const { dataset, integrity } = await loader.load(data, new AbortController().signal);

    // 一括で渡すと受信側の復元でも画面が止まるため、検証の完了後に分割して渡す。
    const batch = 48;
    for (let i = 0; i < dataset.sources.length; i += batch) {
      send({ type: 'sources', items: dataset.sources.slice(i, i + batch) });
    }
    for (let i = 0; i < dataset.projects.length; i += batch) {
      send({ type: 'projects', items: dataset.projects.slice(i, i + batch) });
    }
    send({ type: 'ready', sourceCount: dataset.sources.length, generatedAt: dataset.generatedAt, integrity });
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : '事業票の読み込みに失敗しました。' });
  }
};
