import type { IndexEntry } from '@/types/evaluationEvidence';
import type { CoverageEntry } from './evaluationCoverage';
import { createEvidenceLoader, isPrefectureEvaluationCode, loadEvidenceIndex } from './evaluationEvidenceLoader';
import { createEvaluationRequest, loadEvaluationIndex } from './evaluationLoader';
import { loadProjectSheets } from './loadProjectSheets';
import { evaluationPanel } from './mapPanel';

/** 選択中だけ、読込中の処理も検証済みの結果もモーダルと共有する。
 * 片方が閉じても、もう片方が使っている Worker や通信を止めない。 */
export function shareSelection<K, T>(keyOf: (key: K) => string,
  load: (key: K, signal: AbortSignal, reload: boolean) => Promise<T>) {
  const active = new Map<string, { controller: AbortController; result: Promise<T>; users: number }>();
  return (key: K, signal: AbortSignal, reload = false) => {
    signal.throwIfAborted();
    const id = keyOf(key);
    let task = active.get(id);
    if (!task || reload) {
      const controller = new AbortController();
      const result = load(key, controller.signal, reload);
      task = { controller, result, users: 0 };
      active.set(id, task);
      result.catch(() => {
        if (active.get(id) === task) active.delete(id);
      });
    }
    task.users++;
    signal.addEventListener('abort', () => {
      if (--task.users > 0) return;
      if (active.get(id) === task) active.delete(id);
      task.controller.abort();
    }, { once: true });
    return task.result;
  };
}

const scope = (code: string) => isPrefectureEvaluationCode(code) ? 'prefecture' : 'municipal';

export const readSelectedProjects = shareSelection((code: string) => code, async (code, signal, reload) => {
  const index = await loadEvaluationIndex(signal, fetch, scope(code));
  return loadProjectSheets(index, code, signal, reload);
});

export const readSelectedIndex = shareSelection((code: string) => code,
  (code, signal) => loadEvidenceIndex(signal, fetch, scope(code)));

const evidence = createEvidenceLoader();
export const readSelectedSources = shareSelection((entry: IndexEntry) => entry.municipalityCode + ':' + entry.shardSha256,
  (entry, signal, reload) => evidence.loadMunicipality(entry, signal, reload));

export function preloadEvaluation(mapCode: string, coverage: CoverageEntry) {
  const code = mapCode.padEnd(5, '0');
  return createEvaluationRequest().run(async (signal) => {
    if (evaluationPanel(coverage).tab !== 'sources') return readSelectedProjects(code, signal);
    const index = await readSelectedIndex(code, signal);
    const entry = index.municipalities.find((row) => row.municipalityCode === code);
    if (entry) return readSelectedSources(entry, signal);
    // 文書本文は資料を選んだ時だけ読み込む。
  }, () => { /* 先読みの失敗は表示せず、開いたときに通常の読み込みを行う。 */ });
}
