import type { CoverageEntry } from '@/lib/evaluationCoverage';

/** 町名や検索件数の横で、事業票の収録対象だけを伝える。 */
export function EvaluationScope({ entry }: { entry?: CoverageEntry }) {
  if (entry?.projectScope !== 'price-relief') return null;
  return <span className="ev-relief-label" title="物価高騰対策の交付金事業の効果検証のみを収録">交付金事業のみ</span>;
}
