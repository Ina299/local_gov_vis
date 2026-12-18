/**
 * 愛知県 管理事業評価調書。令和6〜8年度の局別PDFは1事業1ページ。
 * pdftotext -layout で保存した経費表は、左から当年度当初・前年度当初・前年度決算・前々年度決算。
 * 再掲列は部局間の組替え等で値が変わることがあるため、原則として当年度当初と前年度決算を採用。
 * 最古の調書に限りもう1年分を収録する。異なる調書の列を合算・平均しない。
 */
import type { ProjectEvaluation } from '../../../../web/src/types/evaluation';
import { type CachedInput, evidence, project } from '../../evaluations/expansion/shared';
import { amount, nfkc, num, type Entry } from '../../evaluations/expansion/batch9/i1-util';

const CODE = '23000';
const PAGE = /令和 *([6-8６-８])年度 管理事業評価調書[（(] *([6-8６-８])年度対象[）)]/g;
const GRADE: Record<string, RegExp> = {
  A: /^目標超過達成$/, B: /^目標達成$/, C: /^相当程度の?進展(?:あり|有り)$/,
  D: /^進展[がは]大きくない$/, E: /^目標に向かっていない$/,
};
const SCALE = 'Ａ目標超過達成、Ｂ目標達成、Ｃ相当程度進展あり、Ｄ進展が大きくない、Ｅ目標に向かっていない';

interface Sheet {
  input: CachedInput;
  text: string;
  start: number;
  page: number;
  year: number;
  code: string;
  name: string;
  heading: string;
}

function sheets(input: CachedInput): Sheet[] {
  if (input.municipalityCode !== CODE || input.format !== 'pdf') return [];
  const headers = [...input.text.matchAll(PAGE)];
  return headers.map((header, i) => {
    const start = header.index!;
    const text = input.text.slice(start, headers[i + 1]?.index);
    const id = /^事業コード +(\d{4}) +事業名 +(.+?) *$/m.exec(text);
    if (!id || nfkc(header[1]) !== nfkc(header[2]) || input.truncated) {
      throw new Error('Incomplete Aichi project sheet: ' + input.sourceUrl + ' p.' + (i + 1));
    }
    return { input, start, text, page: i + 1, year: 2018 + Number(nfkc(header[1])),
      code: id[1], name: id[2], heading: text.slice(0, id.index + id[0].length) };
  });
}

function cite(s: Sheet, raw: string, at: number) {
  return { ...evidence(s.input, raw, s.start + at), page: s.page };
}

/** 所属は「評価責任者」「作成責任者」の左側だけ。折り返した断片もそれぞれ原文を残す。 */
function department(p: ProjectEvaluation, s: Sheet) {
  const end = s.text.indexOf('作成責任者');
  const head = s.text.slice(s.heading.length, end);
  const parts = [];
  for (const row of head.matchAll(/^(?: *所属名 *| {6,22})(\S[^\n]*?)(?= {2,}|$)/gm)) {
    // 左の所属名の列から始まる行だけ。右隣の責任者欄とは複数の空白で区切られる。
    const raw = row[1].split('評価責任者')[0].trim();
    if (raw) parts.push(cite(s, raw, s.heading.length + row.index! + row[0].indexOf(raw)));
  }
  const name = parts.map(f => f.rawText).join('').replace(/ /g, '');
  if (end > 0 && head.includes('所属名') && /(?:課|室|局|部|所|庁|本部|センター|事務局|委員会|課）)$/.test(name)) {
    p.department = name;
    p.evidence.push(...parts);
  } else p.warnings.push('所属名欄を一意に読めないため所管は未収録。');
}

function descriptions(p: ProjectEvaluation, s: Sheet) {
  const { text } = s;
  // 目的欄は最大2行。右端にある「施策名」の折り返しや直後の根拠法令は含めない。
  const match = /^(?: {6,24}(\S[^\n]*)\n)?事業目的 *(.*)$/m.exec(text);
  if (match && text.slice(0, match.index).includes('施策名')) {
    const tail = !match[2] && /^\n {6,24}(\S[^\n]*)\n根拠法令/.exec(text.slice(match.index + match[0].length));
    const value = [match[1], match[2], tail && tail[1]].filter(Boolean).join('');
    if (value) {
      p.purpose = value;
      const raw = tail ? match[0] + tail[0].split('\n根拠法令')[0] : match[0];
      p.evidence.push(cite(s, raw, match.index));
    }
  }
  const plan = /一般財源等[^\n]*\n([\s\S]+?)\n +指標\(指標によっては算式／解説\)/.exec(text);
  if (plan && /^事業計画/m.test(plan[1])) {
    const raw = plan[1].trimEnd();
    // 左端の欄名は改行の位置が2通りある。
    const lines = raw.split('\n').map(line => line.replace(/^ *(?:事業計画の?|内容及び事|業費の内訳|の内容及|び事業費|の内訳)(?= |$)/, '').trim()).filter(Boolean);
    if (lines.length) {
      p.activities = lines.join('\n');
      p.evidence.push(cite(s, raw, plan.index + plan[0].indexOf(raw)));
    }
  }
  const grade = /([A-EＡ-Ｅ－\-―‐]) *[：:]? *(目標超過達成|目標達成|相当程度の?進展度?(?:あり|有り)|進展[がは]大きくない|目標に向かっていない|評価(?:なし|無し))/g;
  const grades = [...text.matchAll(grade)];
  if (grades.length !== 1) return;
  const g = grades[0], letter = nfkc(g[1]);
  if (!(GRADE[letter]?.test(g[2]) ?? /^評価/.test(g[2]))) {
    p.warnings.push('目的の達成に関する評価「' + g[0] + '」は区分と説明が一致しないため未収録。');
    return;
  }
  p.ratings.push({ kind: 'self', label: '目的の達成に関する評価', value: g[0],
    scale: s.year >= 2025 && GRADE[letter] ? SCALE : null, evidence: cite(s, g[0], g.index!) });
}

function expenses(s: Sheet) {
  const { text, year } = s;
  const reiwa = year - 2018;
  const header = /予算額 +決算額（C\/F\)\n[^\n]*\n[^\n]+/.exec(text);
  const expected = `${reiwa}年度(当初)${reiwa - 1}年度(当初)${reiwa - 1}年度${reiwa - 2}年度`;
  if (!header || nfkc(header[0].split('\n')[2]) !== expected) return null;
  const rows = [];
  for (const label of ['人件費(a)', '事業費(b)', '公債費(c)', '計(a)+(b)+(c)']) {
    const offset = text.indexOf(label, header.index + header[0].length);
    if (offset < 0) return null;
    const raw = text.slice(offset, text.indexOf('\n', offset));
    const cells = [...raw.matchAll(/(\d{1,3}(?:,\d{3})*) +千円/g)];
    if (cells.length !== 4 || raw.slice(label.length).replace(/\d{1,3}(?:,\d{3})* +千円/g, '').trim()) return null;
    rows.push({ raw, offset, values: cells.map(m => m[1]) });
  }
  return { header, rows };
}

type Costs = ReturnType<typeof expenses>;

function record(s: Sheet, table: Costs, previous: Costs | undefined) {
  const { input, year } = s;
  const p = project(input, s.code, s.name, year, s.heading, s.start);
  p.evidence[0].page = s.page;
  p.evaluatedFiscalYear = year;
  p.warnings = [];
  department(p, s);
  descriptions(p, s);
  if (!table) {
    p.warnings.push('年度・当初予算と決算の列順・千円単位を確認できないため金額は未収録。');
    return p;
  }
  const { header, rows } = table;
  p.evidence.push(cite(s, header[0], header.index));
  for (let col = 0; col < 4; col++) {
    const budget = col < 2;
    const fy = year - (budget ? col : col - 1);
    const label = fy + (budget ? '年度当初予算' : '年度決算');
    // 古い調書がなくても、後に新設・改組された事業の遡及値で過年度の合計を書き換えない。
    if (col % 2 && year > 2024) {
      const primary = previous?.rows[1].values[col - 1];
      const printed = rows[1].values[col];
      if (primary && primary !== printed) {
        p.warnings.push(label + 'の再掲額（' + printed + '千円）は前年の同じ事業コードの調書（' + primary + '千円）と異なります。再掲額は集計していません。');
      }
      continue;
    }
    const [a, b, c, total] = rows.map(row => num(row.values[col]));
    // 原文の四捨五入の注記は決算列のみ。合計が合わない列からは一切採らない。
    if (Math.abs(a + b + c - total) > (budget ? 0 : 2)) {
      p.warnings.push(label + 'は人件費・事業費・公債費の合計が計欄と一致しないため未収録。');
      continue;
    }
    const add = (row: number, kind: 'budget' | 'actual' | 'personnel' | 'fullCost') => {
      const { values, raw, offset } = rows[row];
      const item = amount(input, kind, fy, values[col], '千円', raw, s.start + offset);
      item.evidence.page = s.page;
      p.amounts.push(item);
    };
    add(1, budget ? 'budget' : 'actual');
    if (!budget) { add(0, 'personnel'); add(3, 'fullCost'); }
  }
  p.warnings.push('集計対象は「従事人員・経費等」の事業費(b)です。人件費(a)と公債費(c)を含む計は別掲です。' +
    (year === 2024 ? '最も古い調書のため経費表の過年度分も収録しています。' : '当年度当初予算と前年度決算を収録し、再掲された過年度分は除きました。'));
  return p;
}

const cache = new WeakMap<CachedInput[], Map<string, ProjectEvaluation[]>>();
function records(inputs: CachedInput[]) {
  const cached = cache.get(inputs);
  if (cached) return cached;
  const pages = inputs.flatMap(sheets);
  const costs = new Map<string, Costs>();
  for (const s of pages) {
    const id = s.year + ':' + s.code;
    if (costs.has(id)) throw new Error('Duplicate Aichi evaluation: ' + id);
    costs.set(id, expenses(s));
  }
  const bySource = new Map<string, ProjectEvaluation[]>();
  for (const s of pages) {
    const id = s.input.sourceId;
    const items = bySource.get(id) ?? [];
    items.push(record(s, costs.get(s.year + ':' + s.code)!, costs.get((s.year - 1) + ':' + s.code)));
    bySource.set(id, items);
  }
  cache.set(inputs, bySource);
  return bySource;
}

export const entries: Record<string, Entry> = {
  [CODE]: {
    scope: '管理事業評価調書（2024〜2026年度、局別PDF）。事業コード・名称・所属、事業目的、事業計画と自己評価を収録。経費表の当年度当初予算と前年度決算の事業費(b)を集計し、最古の調書のみさらに1年分を収録。決算の人件費・計は別掲。指標表・評価理由・課題・今後の方向性は対象外。',
    extract: (input, inputs) => records(inputs).get(input.sourceId) ?? [],
  },
};
