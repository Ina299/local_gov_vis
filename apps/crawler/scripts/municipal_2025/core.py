"""Utilities for the reviewed FY2025 Japanese municipal evaluation layouts."""
from __future__ import annotations

import re
import unicodedata

import fitz

from ruled import table


def require(condition, message):
    if not condition:
        raise ValueError(str(message))


def norm(value):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value or ""))


def pdf_pages(raw, city=None, *, with_tables=False):
    """Retain original glyph text. Coordinates are PDF points, top-left origin."""
    with fitz.open("pdf", raw) as pdf:
        require(not pdf.needs_pass, "Protected PDF")
        for page in pdf:
            spans = []
            for block in page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)["blocks"]:
                for line in block.get("lines", []):
                    for span in line["spans"]:
                        text = span["text"].strip()
                        if text:
                            spans.append([*(round(v, 1) for v in span["bbox"]), text])
            if with_tables:
                # 石狩市は横書きの原座標に対してページの回転属性が付いている。
                if city == "01235":
                    page.set_rotation(0)
                yield spans, table(page)
            elif city == "21221":
                # 海津市の横長個票は、回転前の縦長座標でテキストが保存されている。
                if page.rotation == 90:
                    spans = rotate_kaizu(spans)
                rows = sorted({round(a, 1) for a, b, c, d in
                               (t["rect"] for t in page.get_cdrawings())
                               if 62 < 842 - d < 73 and 395 < 842 - b < 526 and c - a < 2 and a > 201})
                yield spans, rows
            elif city == "30390":
                # 印南町の罫線はパス内の矩形。折り返しや欄の高さがページごとに異なる。
                boxes = [tuple(round(v, 1) for v in item[1]) for path in page.get_cdrawings()
                         for item in path["items"] if item[0] == "re"]
                yield spans, boxes
            elif city == "36388":
                # 横罫線から説明、各指標の上段（目標）・下段（実績）、達成状況の境界を読む。
                lines = sorted({(round(b, 1), round(a) < 35 or b < 202 or d - b > 1.5)
                                for a, b, c, d in
                                (t["rect"] for t in page.get_cdrawings())
                                if c - a > 225 and 165 < b < 590 and d - b < 2.1})
                yield spans, lines
            elif city == "28203":
                # 指標が多いと事業内容欄の位置が下にずれる。太い横罫を境界にする。
                ys = [round(d["rect"].y0, 1) for d in page.get_drawings()
                      if 254 < d["rect"].y0 < 427 and d["rect"].width > 490
                      and d["rect"].x0 < 49 and 1.2 < d["rect"].height < 4]
                yield spans, ys
            elif city == "11234":
                # 桁数によっては隣接する金額が同じ span になるので数表だけ語単位で取得。
                spans = [s for s in spans if not (s[0] < 407 and 205 < s[1] < 451)]
                spans.extend([*(round(v, 1) for v in word[:4]), word[4]]
                             for word in page.get_text("words") if word[0] < 407 and 205 < word[1] < 451)
                yield spans
            elif city == "04207":
                bounds = []
                for top in sorted(d["rect"].y0 for d in page.get_drawings()
                                  if d["rect"].x0 < 31 and d["rect"].x1 > 525
                                  and d["rect"].height < 1 and d["rect"].y0 > 158):
                    if not bounds or top - bounds[-1] > 1:
                        bounds.append(round(top, 2))
                yield spans, bounds
            elif city == "13114":
                y = next((s[1] for s in spans if norm(s[4]) == "決算額(事業費ベース)"), None)
                if not y:
                    yield [], []
                    continue
                # 決算額の右隣は投入労働量。ダッシュ記号等が金額に連結した行は語単位に分ける。
                spans = [s for s in spans if s[1] < y + 20 or s[0] < 125 or s[0] > 316]
                spans.extend([*(round(v, 1) for v in t[:4]), t[4]]
                             for t in page.get_text("words") if t[1] > y + 20 and 125 <= t[0] <= 316)
                bounds = sorted({round(d["rect"].y0, 2) for d in page.get_drawings()
                                 if d["rect"].height < 2 and d["rect"].width > 956
                                 and d["rect"].x0 < 74 and d["rect"].y0 > y + 21})
                yield spans, bounds
            elif city == "35206":
                # 長文で高さが変わる表は行罫線で区切る（防府市）。
                bounds = sorted({round(d["rect"].y0, 1) for d in page.get_drawings()
                                 if d["rect"].width > 1500 and d["rect"].height < 0.12})
                yield spans, bounds
            else:
                yield spans


def rotate_kaizu(spans):
    return [[842 - d, a, 842 - b, c, t] for a, b, c, d, t in spans]


def cell(page, x1, x2, top, bottom, sep=""):
    """Use the horizontal midpoint and text top to keep adjacent cells separate."""
    spans = [s for s in page if x1 <= (s[0] + s[2]) / 2 < x2 and top <= s[1] < bottom]
    spans.sort(key=lambda s: (s[1], s[0]))
    # 同じ行の異なるフォントの原点は僅かにずれる。左から読む。
    lines = []
    for s in spans:
        if not lines or s[1] - lines[-1][0][1] > 1.25:
            lines.append([])
        lines[-1].append(s)
    spans = [s for line in lines for s in sorted(line, key=lambda t: t[0])]
    return sep.join(s[4] for s in spans).strip()


def has(page, text):
    return any(norm(s[4]) == text for s in page)


def number(raw):
    value = norm(raw)
    require(re.fullmatch(r"(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)", value), f"Not an amount: {raw!r}")
    return int(value.replace(",", ""))


def optional(raw):
    return None if norm(raw) in ("", "-", "―", "—", "ー", "‐", "–", "−") else raw


def total(parts, raw):
    # 財源内訳には調整の負数がある。事業費本体には負数を許さない。
    def signed(value):
        return -number(value[1:]) if value.startswith("-") else number(value)
    return sum(signed(t) for t in parts if optional(t)) == number(raw)


def special(label):
    if not label:
        return None
    if label == "一般会計":
        return "general", label
    if label in ("水道事業会計", "下水道事業会計", "市立病院事業会計"):
        return "enterprise", label
    return "special", label


def record(page, name, department, raw, *, label, unit="千円", code=None, account=None,
           budget=None, purpose=None, activities=None, outcomes=None, ratings=(),
           indicators=(), extra=None, note=None):
    """Represent an individual sheet, including a printed zero. Never infer a blank."""
    require(name and len(name) <= 180 and page > 0, ("Name/page", page, name))
    for val in (raw, budget):
        if val is not None:
            number(val)
    return dict(page=page, name=name, department=department or None, actual=raw, unit=unit,
                label=label, code=code, account=account, budget=budget,
                purpose=purpose or None, activities=activities or None, outcomes=outcomes or None,
                ratings=list(ratings), indicators=list(indicators), extra=extra, note=note)
