import { describe, expect, it } from 'vitest';
import { prepareNameSearch, type ProjectNameIndex } from './projectNameSearch';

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

  it('rejects unreadable, empty or malformed releases instead of reporting zero matches', () => {
    for (const names of [{}, { '00': ['title'] }, { '01100': [] }, { '21': [null] }, { '12': '事業' }]) {
      expect(() => prepareNameSearch({ schemaVersion: 1, names } as ProjectNameIndex)).toThrow();
    }
  });
});
