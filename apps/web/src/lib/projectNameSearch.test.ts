import { describe, expect, it } from 'vitest';
import { prepareNameSearch, projectSearchView, rankProjects, type ProjectNameIndex } from './projectNameSearch';

describe('national project name search', () => {
  const find = prepareNameSearch({ schemaVersion: 1, names: {
    '01': ['ＩＣＴ推進', '学校給食費無償化'],
    '01100': ['ＩＣＴ事業', '学校給食費の無償化事業', '学校給食費の無償化事業'],
    '01202': ['給食費の補助', '教材費の無償化'],
  } });

  it('matches all terms on the same record and counts annual records without merging levels', () => {
    expect(find(' 無償化　給食費 ')).toEqual({
      '01': { count: 1, title: '学校給食費無償化' },
      '01100': { count: 2, title: '学校給食費の無償化事業' },
    });
    expect(find('給食費無償化')).toEqual({ '01': { count: 1, title: '学校給食費無償化' } });
    expect(find('ict 事業')).toEqual({ '01100': { count: 1, title: 'ＩＣＴ事業' } });
    expect(find('　')).toEqual({});
    expect(find('.*')).toEqual({});
  });

  it('finds spelling variants in compound terms, retaining source names, partial terms and counts', () => {
    const variants = prepareNameSearch({ schemaVersion: 1, names: {
      '01': ['空き家対策', '空家対策', '空家・空き家対策', '空き地の管理'],
      '01100': ['障がいのあるこども見守り事業', '障害のある子供みまもり事業'],
      '01202': ['街づくりの取組み', 'ごみ処理（空家）', 'ごみ処理場'],
    } });
    for (const query of ['空き家対策', '空家対策']) {
      expect(variants(query)).toEqual({ '01': { count: 3, title: '空き家対策' } });
    }
    expect(variants('障害のある子ども 見守り')).toEqual({ '01100': { count: 2, title: '障がいのあるこども見守り事業' } });
    expect(variants('まちづくり 取り組み')['01202'].title).toBe('街づくりの取組み');
    expect(variants('空き')['01'].count).toBe(3);
    expect(variants('ｺﾞﾐ処理(空き家)')['01202'].count).toBe(1);
    expect(variants('ゴミ処理.*')).toEqual({});
    expect(variants('空家[')).toEqual({});
  });

  it('ranks matching project sums, keeping all prefectures out of the municipal year selection', () => {
    const find = prepareNameSearch({ schemaVersion: 1,
      names: {
        '01': ['空家'], '02': ['空家'], '01100': ['空家対策', '空家対策', '空き家改修', '給食'],
        '01202': ['空家'], '01203': ['空家'], '01204': ['空家', '空家管理', '空家相談'],
      },
      amounts: {
        '01': [[2026, 'actual', 1000, [0]]], '02': [[2026, 'actual', 500, [0]]],
        '01100': [[2024, 'actual', 40, [0, 1]], [2024, 'actual', 60, [2]], [2024, 'actual', 999, [3]]],
        '01202': [], '01203': [[2024, 'actual', 0, [0]]],
        '01204': [[2024, 'actual', 20, [0]], [2025, 'budget', 80, [1]]],
      },
    });
    const raw = find('空き家');
    const { matches, period } = projectSearchView(raw, true, {});
    expect(period).toMatchObject({ year: 2024, kind: 'actual' });
    expect(period.byKind.actual.get(2024)).toBe(3);
    expect(matches!['01100'].total).toMatchObject({ yen: 100, title: '空き家改修', projects: 2 });
    expect(['01202', '01204', '01203', '01100'].sort((a, b) => rankProjects(matches!, a, b)))
      .toEqual(['01100', '01204', '01203', '01202']);
    const unit = { scale: 'perCapita' as const, populations: {
      2024: { '01100': 150, '01203': 1, '01204': 20 },
      2025: { '01100': 1000, '01203': 10, '01204': 25 },
    } };
    const confirmed = projectSearchView(raw, true, { confirmedOnly: true });
    expect(Object.keys(confirmed.matches!).sort()).toEqual(['01100', '01203', '01204']);
    expect(confirmed.allMatches!['01202']).toBeDefined();
    const covered = projectSearchView(raw, true, { confirmedOnly: true }, {
      scale: 'perCapita', populations: { 2024: { '01203': 100, '01204': 40 } },
    });
    expect(covered.period.byKind.actual.get(2024)).toBe(2);
    expect(covered.period.byKind.budget.get(2025)).toBe(0);
    expect(Object.keys(covered.matches!).sort()).toEqual(['01203', '01204']);
    expect(covered.matches!['01203'].figure.value).toBe(0);
    expect(covered.allMatches!['01100'].total?.yen).toBe(100);
    const perCapita = projectSearchView(raw, true, {}, unit).matches!;
    expect(['01202', '01204', '01203', '01100'].sort((a, b) => rankProjects(perCapita, a, b)))
      .toEqual(['01204', '01100', '01203', '01202']);
    expect(perCapita['01100'].figure?.value).toBe(100 / 150);
    expect(projectSearchView(raw, true, { kind: 'budget' }, unit).matches!['01204'].figure?.value).toBe(80 / 25);
    expect(projectSearchView(raw, false, {}).period.year).toBe(2026);
    const budget = projectSearchView(raw, true, { kind: 'budget' }).matches!;
    expect(budget['01204'].total?.yen).toBe(80);
    expect(budget['01100'].total).toBeUndefined();
    expect(raw['01100'].total).toBeUndefined();
  });

  it('rejects malformed amounts, unknown kinds and references outside the local name array', () => {
    for (const row of [[2024, 'actual', 30, [1]], [2024, 'actual', 10, []], [null, 'budget', 5, [0]],
      [2024, 'actual', 3, [0], 'untrusted'], [2024, 'other', 3, [0]], [2024, 'budget', -1, [0]], [2024, 'actual', '100', [0]], null]) {
      expect(() => prepareNameSearch({
        schemaVersion: 1, names: { '01': ['道路'] }, amounts: { '01': [row] },
      } as unknown as ProjectNameIndex)).toThrow();
    }
  });

  it('rejects unreadable, empty or malformed releases instead of reporting zero matches', () => {
    for (const names of [{}, { '00': ['title'] }, { '01100': [] }, { '21': [null] }, { '12': '事業' }]) {
      expect(() => prepareNameSearch({ schemaVersion: 1, names } as ProjectNameIndex)).toThrow();
    }
  });
});
