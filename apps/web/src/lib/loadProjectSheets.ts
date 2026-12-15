import { createEvaluationShardLoader, type EvaluationIndex, type LoadedEvaluationShard } from './evaluationLoader';
import { readLargeEvaluation } from './readLargeEvaluation';

// 1団体の詳細と比較で、同じ検証・Worker・上限付きキャッシュを使う。
const loader = createEvaluationShardLoader({ backgroundLoad: readLargeEvaluation });

export interface LoadedProjects {
  shard: LoadedEvaluationShard | null;
  historical: number;
}

export async function loadProjectSheets(index: EvaluationIndex, code: string, signal: AbortSignal, reload = false): Promise<LoadedProjects> {
  const entry = index.municipalities.find((row) => row.municipalityCode === code);
  const shard = entry?.dataStatus === 'primary_available' ? await loader.load(entry, signal, reload) : null;
  return { shard, historical: entry?.historicalEvaluationRecords ?? 0 };
}
