'use client';

import { useMemo, useRef, useState } from 'react';
import type { LocalGovBudget, MapScale } from '@/types/budget';
import { GLOSSARY } from '@/lib/glossary';
import { budgetTrends, yearChange, type BudgetSide, type TrendOptions, type TrendRow } from '@/lib/budgetYearChanges';
import { formatAmount, formatPerPerson } from '@/lib/format';

const number = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 });
const millions = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 3 });
const percent = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 1 });
const sign = (v: number) => v > 0 ? '+' : v < 0 ? '−' : '';
const direction = (v: number | null) => !v ? '' : v > 0 ? 'year-change-increase' : 'year-change-decrease';

function rate(v: number | null) {
  if (v === null) return '—';
  const n = Math.abs(v);
  return sign(v) + (n > 0 && n < 0.05 ? n.toPrecision(1) : percent.format(n)) + '%';
}

function exact(v: number | null, unit: MapScale) {
  if (v === null) return '未収録';
  return (v > 0 && v < .01 ? '0.01円未満' : number.format(v) + '円') + (unit === 'perCapita' ? '/人' : '');
}

function short(v: number, unit: MapScale) {
  if (unit === 'total') return formatAmount(v);
  return v > 0 && v < 1 ? exact(v, unit) : formatPerPerson(v) + '/人';
}

function cell(v: number | null, unit: MapScale) {
  if (v === null) return '—';
  if (unit === 'total') return millions.format(v / 1_000_000);
  return v > 0 && v < 0.01 ? '0.01未満' : number.format(v);
}

/** 欠測の前後は線を切る。定額なら中央に水平線を引く。 */
function line(values: TrendRow['values']) {
  const known = values.filter((v): v is number => v !== null);
  const low = Math.min(...known);
  const high = Math.max(...known);
  const points = values.map((v, i) => v === null ? null : {
    x: 100 * (i + .5) / values.length,
    y: low === high ? 50 : 8 + 84 * (high - v) / (high - low),
  });
  const path = points.map((p, i) => p ? `${points[i - 1] ? 'L' : 'M'}${p.x},${p.y}` : '').join(' ');
  return { points, path, high };
}

function Sparkline({ row, years, unit }: { row: TrendRow; years: number[]; unit: MapScale }) {
  const { points, path } = line(row.values);
  const description = years.map((year, i) => `${year}年度 ${exact(row.values[i], unit)}`).join('、');
  return <svg className="trend-spark" viewBox="0 0 100 30" role="img" aria-label={description}>
    <path d={path} transform="scale(1 .3)" fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    {points.map((p, i) => p && <circle key={i} cx={p.x} cy={p.y * .3} r={i === points.length - 1 ? 2.5 : 1.5} fill="currentColor" />)}
  </svg>;
}

function chartUnit(high: number, unit: MapScale) {
  if (unit === 'perCapita') return high >= 10_000 ? [10_000, '万円/人'] as const : [1, '円/人'] as const;
  if (high >= 10_000_000_000_000) return [1_000_000_000_000, '兆円'] as const;
  if (high >= 100_000_000) return [100_000_000, '億円'] as const;
  if (high >= 10_000) return [10_000, '万円'] as const;
  return [1, '円'] as const;
}

function TrendChart({ row, years, year, unit, from, onYear }: {
  row: TrendRow; years: number[]; year: number; unit: MapScale;
  from?: number; onYear: (year: number) => void;
}) {
  const [hover, setHover] = useState<number>();
  const active = hover ?? year;
  const i = years.indexOf(active);
  const base = active === year && from !== undefined && from < active ? from : active - 1;
  const { current, difference, rate: change } = yearChange(row.name, row.values[i], row.values[base - years[0]] ?? null);
  const { points, path, high } = line(row.values);
  const [factor, label] = chartUnit(high, unit);
  return <div className="trend-overview">
    <div className="trend-readout" aria-live="polite" aria-atomic="true">
      <h4>{active}年度　{row.name}</h4>
      <strong>{current === null ? '未収録' : short(current, unit)}</strong>
      <span>{current !== null && exact(current, unit) !== short(current, unit) ? exact(current, unit) : ''}</span>
      <div>{base === active - 1 ? '前年度比' : base + '年度比'} {difference === null ? '—' : <b className={direction(difference)}>
        {sign(difference)}{short(Math.abs(difference), unit)}{change !== null && `（${rate(change)}）`}
      </b>}</div>
    </div>
    <div className="trend-plot" role="group" aria-label={row.name + 'の年度推移'} onPointerLeave={() => setHover(undefined)}>
      <div className="trend-scale">単位　{label}</div>
      <div className="trend-lines" aria-hidden="true">
        <svg viewBox="0 0 100 100" width="100%" height="100%" preserveAspectRatio="none">
          <path d={path} fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      {years.map((y, index) => {
        const point = points[index], value = row.values[index];
        const figure = value === null ? null : value / factor;
        const amount = figure === null ? '—' : figure > 0 && figure < .01 ? '<0.01'
          : figure >= 1000 ? Math.round(figure).toLocaleString('ja-JP') : number.format(figure);
        // 谷と急な下りの終点では、金額が折れ線にかからないよう下側に置く。
        const below = point && (points[index - 1]?.y ?? point.y) + (points[index + 1]?.y ?? point.y) < 2 * point.y - 16;
        return <button type="button" key={y} aria-pressed={year === y} className={active === y ? 'is-active' : ''}
          aria-label={`${y}年度 ${exact(value, unit)}`}
          onPointerEnter={e => { if (e.pointerType === 'mouse') setHover(y); }}
          onFocus={() => setHover(y)} onBlur={() => setHover(undefined)}
          onClick={() => { onYear(y); setHover(undefined); }}>
          <span className="trend-point" style={{ top: (point?.y ?? 50) + '%' }}>
            <span className={below ? 'is-below' : undefined}>{amount}</span>{point && <i />}
          </span>
          <span className="trend-year">{y}</span>
        </button>;
      })}
    </div>
  </div>;
}

function itemDescription(row: TrendRow, side: BudgetSide) {
  if (row.total) return side === 'revenues'
    ? 'その年度に自治体に入ったお金の合計です。地方税や国からの交付金、地方債などを含みます。'
    : 'その年度に自治体が支出したお金の合計です。福祉や教育、道路の整備、借入金の返済などを含みます。';
  // 収支図の表示用に小項目をまとめた「その他」とは範囲が違う。
  if (row.name === 'その他') return side === 'revenues'
    ? '地方税や地方交付税など、この表で個別に示した項目以外の収入をまとめています。'
    : '災害復旧費や諸支出金など、この表で個別に示した項目以外の支出をまとめています。';
  return GLOSSARY[row.name];
}

export function BudgetYearChanges({ budget, yearlyBudgets, options, onChange }: {
  budget: LocalGovBudget;
  yearlyBudgets: LocalGovBudget[];
  options: TrendOptions;
  onChange: (options: TrendOptions) => void;
}) {
  const { side = 'expenditures', unit = 'total' } = options;
  const { rows, years, available, from, to, selected } = useMemo(
    () => budgetTrends(budget, yearlyBudgets, options), [budget, yearlyBudgets, options]);
  const choices = useMemo(() => [...rows.slice(1)].sort((a, b) => a.name.localeCompare(b.name, 'ja')), [rows]);
  const section = useRef<HTMLElement>(null);
  const itemSelect = useRef<HTMLSelectElement>(null);
  const [tip, setTip] = useState<{ name: string; text: string; top?: number; bottom?: number }>();
  const hideTip = () => setTip(undefined);
  const showTip = (target: HTMLElement, row: TrendRow) => {
    const text = itemDescription(row, side);
    if (!section.current || !text) return hideTip();
    const frame = section.current.getBoundingClientRect();
    const bounds = target.getBoundingClientRect();
    const position = frame.bottom - bounds.bottom >= 110
      ? { top: bounds.bottom - frame.top + 4 }
      : { bottom: frame.bottom - bounds.top + 4 };
    setTip({ name: row.name, text, ...position });
  };
  const choose = (item?: string) => onChange({ ...options, item });
  const focusRow = (target: HTMLTableRowElement, row: TrendRow) => {
    choose(row.total ? undefined : row.name);
    itemSelect.current?.focus({ preventScroll: true });
    showTip(target, row);
  };
  const graphYear = options.to && available.includes(options.to) ? options.to : budget.fiscalYear;
  const changeYear = (target: number) => {
    onChange({ ...options, to: target, from: options.from && options.from < target ? options.from : undefined });
  };
  const measure = unit === 'perCapita' ? '円/人' : '百万円';
  return <section className="year-changes" ref={section} aria-label="年度別の収支推移と増減"
    onPointerDownCapture={hideTip} onFocusCapture={hideTip}
    onKeyDown={event => {
      if (tip && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        hideTip();
      }
    }}>
    <div className="trend-controls">
      <div className="comparison-segmented" role="group" aria-label="決算の区分">
        {(['expenditures', 'revenues'] as const).map(key => <button key={key} type="button" aria-pressed={side === key}
          className={side === key ? 'active' : ''} onClick={() => {
            if (side !== key) onChange({ ...options, side: key, item: undefined });
          }}>{key === 'expenditures' ? '歳出' : '歳入'}</button>)}
      </div>
      <select ref={itemSelect} aria-label="推移を表示する項目" value={selected.total ? '' : selected.name} onChange={e => choose(e.target.value || undefined)}>
        <option value="">{rows[0].name}</option>
        {choices.map(row => <option key={row.name} value={row.name}>{row.name}</option>)}
      </select>
      <div className="comparison-segmented" role="group" aria-label="決算額の表示単位">
        {(['total', 'perCapita'] as const).map(key => <button key={key} type="button" aria-pressed={unit === key}
          className={unit === key ? 'active' : ''} onClick={() => onChange({ ...options, unit: key })}>
          {key === 'total' ? '総額' : '1人当たり'}
        </button>)}
      </div>
    </div>
    <TrendChart row={selected} years={years} year={graphYear} unit={unit} from={from} onYear={changeYear} />
    <div className="year-change-controls">
      <h4><span className="trend-heading-prefix">項目別の</span>増減<small>（{measure}）</small></h4>
      <span className="trend-hint">{to}年度の金額順。行に触れると解説を表示します。</span>
      {from !== undefined && <div>
        <label><span>比較元</span><select aria-label="比較元" value={from} onChange={e => onChange({ ...options, to, from: Number(e.target.value) })}>
          {available.filter(y => y < to).map(y => <option key={y} value={y}>{y}年度</option>)}
        </select></label>
        <span aria-hidden="true">→</span>
        <label><span>比較先</span><select aria-label="比較先" value={to} onChange={e => changeYear(Number(e.target.value))}>
          {available.slice(1).map(y => <option key={y} value={y}>{y}年度</option>)}
        </select></label>
      </div>}
    </div>
    {from === undefined && <p role="status">収録は{to}年度のみのため、増減は表示できません。</p>}
    <div className="year-change-scroll" onScroll={hideTip} key={side} tabIndex={0} role="region" aria-label="決算の項目一覧">
      <table className="year-change-table" aria-label={to + '年度の金額が大きい順'}>
        <thead><tr>
          <th scope="col">項目<span className="trend-table-unit">（{measure}）</span></th><th scope="col">推移</th>
          {years.map(y => <th scope="col" key={y} aria-sort={y === to ? 'descending' : undefined}
            className={y === from ? 'is-from' : y === to ? 'is-to' : 'is-other'}>{y}年度{y === to && <span aria-hidden="true"> ↓</span>}</th>)}
          <th scope="col">増減額</th><th scope="col">増減率</th>
        </tr></thead>
        <tbody>{rows.map(row => <tr key={row.total ? '' : row.name} className={row === selected ? 'is-selected' : ''}
          onPointerEnter={e => { if (e.pointerType === 'mouse') showTip(e.currentTarget, row); }}
          onPointerLeave={e => { if (e.pointerType === 'mouse') hideTip(); }}
          onClick={e => focusRow(e.currentTarget, row)}>
          <th scope="row">
            <button type="button" aria-pressed={selected === row}
              aria-describedby={tip?.name === row.name ? 'trend-description' : undefined}
              onFocus={e => showTip(e.currentTarget, row)} onBlur={hideTip}>{row.name}</button>
          </th>
          <td className="trend-spark-cell"><Sparkline row={row} years={years} unit={unit} /></td>
          {years.map((y, i) => <td key={y} title={exact(row.values[i], unit)}
            className={y === from ? 'is-from' : y === to ? 'is-to' : 'is-other'}>{cell(row.values[i], unit)}</td>)}
          <td className={'trend-delta ' + direction(row.difference)}>{row.difference === null ? '—'
            : sign(row.difference) + cell(Math.abs(row.difference), unit)}</td>
          <td className={'trend-rate ' + direction(row.difference)}>{rate(row.rate)}</td>
        </tr>)}</tbody>
      </table>
      <details className="trend-notes">
        <summary>表の見方と出典</summary>
        <p>折れ線は項目ごとに目盛りを調整しています。増減額は比較先から比較元を引いた金額です。比較元が0円の場合、増減率は「—」とします。</p>
        <p>同名の項目だけを比較し、未収録の金額は「—」で表示します。名称や分類が変わった項目は合算しません。</p>
        {unit === 'perCapita' && <p>各年度の決算額を、年度内の1月1日時点の住民基本台帳人口で割っています。{graphYear}年度の場合は{graphYear + 1}年1月1日時点の人口です。人口が未収録の年度は「—」で表示します。</p>}
        <p>出典　総務省「地方財政状況調査」{unit === 'perCapita' && '・「住民基本台帳に基づく人口、人口動態及び世帯数調査」'}</p>
      </details>
    </div>
    {tip && <div className="trend-description" id="trend-description" role="tooltip"
      style={{ top: tip.top, bottom: tip.bottom }}>
      <strong>{tip.name}</strong>
      <p>{tip.text}</p>
    </div>}
  </section>;
}
