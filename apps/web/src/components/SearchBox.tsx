'use client';

import { useState, useMemo, useRef, useEffect } from 'react';

export interface SearchEntry {
  code: string;
  name: string;
  prefCode?: string;
  prefName?: string;
  /** ひらがな読み（総務省コード表由来。import:yomi が付与） */
  yomi?: string;
  /** ローマ字読み（yomiから機械生成） */
  roma?: string;
}

interface SearchBoxProps {
  placeholder?: string;
  entries: SearchEntry[];
  onSelect: (entry: SearchEntry) => void;
}

const MAX_RESULTS = 8;

/** カタカナをひらがなに寄せる（IME確定前の入力・カタカナ入力の両方を拾う） */
function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** ローマ字の長音ゆれを吸収する（toukyou → tokyo で「tokyo」にも当たるように） */
function collapseLongVowels(s: string): string {
  return s.replace(/ou/g, 'o').replace(/uu/g, 'u');
}

export function SearchBox({ entries, onSelect, placeholder = '都道府県・市区町村を検索' }: SearchBoxProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const q = query.normalize('NFKC').trim();
    if (!q) return [];
    // 漢字はそのまま、ひらがな・カタカナは読み（yomi）、英字はローマ字（roma）で照合する
    const qKana = toHiragana(q);
    const terms = q.split(/\s+/);
    const qRoma = /^[a-zA-Z]+$/.test(q) ? collapseLongVowels(q.toLowerCase()) : null;
    // 前方一致を優先し、部分一致で補完する
    const starts: SearchEntry[] = [];
    const includes: SearchEntry[] = [];
    for (const entry of entries) {
      const yomi = entry.yomi ?? '';
      const roma = entry.roma ? collapseLongVowels(entry.roma) : '';
      const code = entry.code.length === 2 ? `${entry.code}000` : entry.code;
      if (code === q || entry.name.startsWith(q) || yomi.startsWith(qKana) || (qRoma !== null && roma.startsWith(qRoma))) {
        starts.push(entry);
      } else if (
        entry.name.includes(q) ||
        yomi.includes(qKana) ||
        terms.every((term) => `${entry.prefName ?? ''}${entry.name} ${code}`.includes(term))
      ) {
        includes.push(entry);
      }
      if (starts.length >= MAX_RESULTS) break;
    }
    return [...starts, ...includes].slice(0, MAX_RESULTS);
  }, [entries, query]);

  // 外側クリックで閉じる
  useEffect(() => {
    const handle = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, []);

  const select = (entry: SearchEntry) => {
    setQuery('');
    setOpen(false);
    // 選択後はソフトキーボードで地図や自治体の要約を隠さない。
    if (window.matchMedia('(pointer: coarse)').matches) rootRef.current?.querySelector('input')?.blur();
    onSelect(entry);
  };

  return (
    <div className="search-box" ref={rootRef}>
      <input
        type="text"
        className="search-input"
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActiveIndex(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'ArrowDown' && results.length) {
            e.preventDefault();
            setOpen(true);
            setActiveIndex((i) => open ? Math.min(i + 1, results.length - 1) : 0);
          } else if (e.key === 'ArrowUp' && results.length) {
            e.preventDefault();
            setOpen(true);
            setActiveIndex((i) => open ? Math.max(i - 1, 0) : results.length - 1);
          } else if (e.key === 'Enter' && open && results[activeIndex]) {
            // ペインが閉じてフォーカス先が変わっても同じ Enter で別のボタンを押さない。
            e.preventDefault();
            select(results[activeIndex]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        role="combobox"
        aria-label="自治体検索"
        aria-controls={open && results.length ? 'region-search-results' : undefined}
        aria-autocomplete="list"
        aria-expanded={open && results.length > 0}
        aria-activedescendant={open && results[activeIndex] ? `region-option-${results[activeIndex].code}` : undefined}
      />
      {open && results.length > 0 && (
        <ul id="region-search-results" className="search-results" role="listbox">
          {results.map((entry, index) => (
            <li
              key={entry.code}
              id={`region-option-${entry.code}`}
              role="option"
              aria-selected={index === activeIndex}
              className={`search-result ${index === activeIndex ? 'active' : ''}`}
              onMouseEnter={() => setActiveIndex(index)}
              onMouseDown={(e) => {
                e.preventDefault();
                select(entry);
              }}
            >
              {entry.name}
              {entry.prefName && <span className="search-result-pref">{entry.prefName}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
