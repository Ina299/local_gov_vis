import { describe, expect, it } from 'vitest';
import type { ProjectEvaluation } from '@/types/evaluation';
import { historyDecisions, historyRows, prepareHistory } from './projectHistory';

const ticket = (id: string, values: [number, number, ('actual' | 'budget')?][], extra: Partial<ProjectEvaluation> = {}) =>
  ({ id, projectName: '電線共同溝', department: '道路課', municipalityCode: '20202', projectCode: 'A',
    amounts: values.map(([fiscalYear, amountYen, kind]) => ({ kind: kind ?? 'actual', fiscalYear, amountYen })),
    ratings: [], ...extra }) as ProjectEvaluation;

describe('個別事業の年度推移', () => {
  it('同じ番号・名称・所管の票だけをつなぎ、再掲より対象年度の原票を優先する', () => {
    const a = ticket('a', [[2022, 50], [2023, 60]], { evaluatedFiscalYear: 2023, evaluationYear: 2024 });
    const b = ticket('b', [[2023, 60], [2024, 80], [2024, 90, 'budget']], { evaluatedFiscalYear: 2024, evaluationYear: 2025 });
    const others = [ticket('c', [[2021, 100]], { department: '土木課' }),
      ticket('d', [[2021, 100]], { projectCode: 'B' }), ticket('e', [[2021, 100]], { projectName: '電線共同溝整備' })];
    const get = prepareHistory([b, a, ...others]);
    expect(get(a).years.map(y => y.year)).toEqual([2022, 2023, 2024]);
    expect(get(b).years[1].actual?.project).toBe(a);
    expect(get(b).years[2].budget?.yen).toBe(90);
    expect(historyDecisions(get(b))).toHaveLength(0);
    for (const other of others) expect(get(other).years).toHaveLength(1);
  });

  it('事業番号と担当部署欄が一致すれば局名だけの票もつなぎ、方針の字間は原文に残す', () => {
    const old = ticket('old', [[2024, 10]], { department: '都市局 道路課' });
    const current = ticket('current', [[2025, 20]], {
      department: '都市局', evaluationYear: 2026,
      evidence: [{ cell: '担当部署', rawText: '都市局　道路課' } as ProjectEvaluation['evidence'][number]],
      ratings: [{ label: '今後の方針', value: '完　了' } as ProjectEvaluation['ratings'][number]],
    });
    const other = ticket('other', [[2023, 50]], { department: '都市局 土木課' });
    const history = prepareHistory([old, other, current])(current);
    expect(history.years.map(y => y.year)).toEqual([2024, 2025]);
    expect(historyDecisions(history)[0].rating.value).toBe('完　了');
  });

  it('所管と番号を特定できない場合は同じ票に明記された範囲に限る', () => {
    const unknown = { department: null, projectCode: null };
    const a = ticket('a', [[2023, 100], [2024, 300]], unknown);
    const b = ticket('b', [[2025, 400]], unknown);
    expect(prepareHistory([a, b])(a).years.map(y => y.year)).toEqual([2023, 2024]);
  });

  it('各年度の人口を使い、金額や人口の欠測・0円・区分の切替を前年比に混ぜない', () => {
    const a = ticket('a', [[2018, 10], [2020, 20], [2021, 0], [2022, 30], [2023, 45], [2024, 100, 'budget'], [2025, 100]]);
    const history = prepareHistory([a])(a);
    const rows = historyRows(history, { scale: 'perCapita', populations: {
      2018: { '20202': 5 }, 2020: { '20202': 10 }, 2021: { '20202': 15 },
      2022: { '20202': 15 }, 2023: { '20202': 15 }, 2024: { '20202': 20 },
    } });
    expect(rows.map(r => r.change)).toEqual([null, null, -1, null, 0.5, null, null]);
    expect(rows[2].actual?.value).toBe(0);
    expect(rows[5].budget?.value).toBe(5);
    expect(rows[6].actual?.value).toBeNull();
    expect(historyRows(history, { scale: 'total' })[6].actual?.value).toBe(100);
  });

  it('値の不一致と歳出総額を単独で超える決算はグラフに含めず、方針は資料の表記を保つ', () => {
    const a = ticket('a', [[2024, 100], [2024, 200], [2025, 131_285_000_000]], { evaluationYear: 2026 });
    a.ratings = [{ label: '今後の方向性', value: '継続（廃止を検討）' } as ProjectEvaluation['ratings'][number]];
    const history = prepareHistory([a])(a);
    const rows = historyRows(history, { scale: 'total' });
    expect(rows.map(r => r.actual?.excluded)).toEqual(['金額不一致', '要確認']);
    expect(rows.every(r => r.actual?.value == null)).toBe(true);
    expect(historyDecisions(history)).toEqual([{ project: a, rating: a.ratings[0], year: 2026 }]);
  });
});
