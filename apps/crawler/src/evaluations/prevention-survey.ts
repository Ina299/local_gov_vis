import assert from 'node:assert/strict';

// 厚労省の令和6年度実施分、市町村別「Ⅱ 一般介護予防事業」。
// 回答欄の 1 は実施あり。開催回数は別の列で、参加者数とも区別する。
export const preventionSurveyUrl = 'https://www.mhlw.go.jp/content/12300000/001730266.xlsx';
type Cell = [number, number | string, string, number?];

const fields = {
  F2: { name: '介護予防把握事業', flag: 'F', choices: ['G', 'H', 'I', 'J', 'K', 'L', 'M'], counts: [] },
  O2: { name: '介護予防普及啓発事業', flag: 'O', choices: ['P', 'Q', 'R', 'S'], counts: ['U', 'V'] },
  Y2: { name: '地域介護予防活動支援事業', flag: 'Y', choices: ['Z', 'AA', 'AB'], counts: ['AG', 'AH', 'AI'] },
} as const;

export function preventionResult(code: string, name: string, title: Cell, results: Cell[]) {
  const key = String(title[1]);
  assert(Object.hasOwn(fields, key));
  const field = fields[key as keyof typeof fields];
  const compact = (s: string) => s.normalize('NFKC').replace(/\s/g, '');
  assert(title[0] === 1 && compact(title[2]).replace(/^\d+\./, '') === field.name);
  const row = String(results[0]?.[1]).match(/^B([1-9]\d*)$/)?.[1];
  assert(row && Number(row) >= 11 && Number(row) <= 1751);
  let pos = 0;
  function take(address: string) {
    const cell = results[pos++];
    assert(cell && cell[0] === 1 && cell[1] === address, 'Survey row or column mismatch at ' + address);
    return cell[2];
  }
  assert.equal(take('B' + row), name);
  assert.equal(take('C' + row), code);
  assert.equal(take('E' + row), name);
  assert.equal(compact(take(field.flag + '5')), '実施の有無:有=1');
  assert.equal(take(field.flag + row), '1');
  const activities: string[] = [];
  const selected = new Set<string>();
  for (const column of field.choices) {
    if (results[pos]?.[1] !== column + '6') continue;
    const label = take(column + '6').trim().replace(/^(?:[a-g]\.\s*|[iｉⅰⅴvⅳ]+[)）])/, '').replace(/\s*1\)$/, '');
    assert.equal(take(column + row), '1');
    selected.add(column);
    activities.push(label);
  }
  assert(activities.length);
  if (field.counts.length && pos < results.length) {
    const unit = take(field.flag === 'O' ? 'U5' : 'AG5');
    assert(compact(unit).startsWith('開催(実施)回数(単位:回)'));
    for (const column of field.counts) {
      if (results[pos]?.[1] !== column + '6') continue;
      const activity = take(column + '6');
      const linked = { U: 'Q', V: 'R', AG: 'Z', AH: 'AA', AI: 'AB' }[column];
      assert(selected.has(linked) && results.some(c => c[1] === linked + '6' && c[2] === activity));
      const count = take(column + row);
      assert.match(count, /^[1-9]\d*$/);
      const index = [...selected].indexOf(linked);
      activities[index] += '（' + count + '回）';
    }
  }
  assert.equal(pos, results.length);
  return { projectName: field.name, outcomes: '実施内容\n' + activities.map(a => '・' + a).join('\n') };
}
