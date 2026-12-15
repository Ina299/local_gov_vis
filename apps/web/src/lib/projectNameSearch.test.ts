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

  it('rejects unreadable, empty or malformed releases instead of reporting zero matches', () => {
    for (const names of [{}, { '00': ['title'] }, { '01100': [] }, { '21': [null] }, { '12': '事業' }]) {
      expect(() => prepareNameSearch({ schemaVersion: 1, names } as ProjectNameIndex)).toThrow();
    }
  });
});
