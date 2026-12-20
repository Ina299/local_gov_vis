"""愛荘町の一般会計歳出。決算・財源は円、同じ行の予算現額だけ千円。"""
from collections import defaultdict
from hashlib import sha256
import re

import fitz

from core import norm, number, record, require, special
from ruled import bounds, lines_of

DIGEST = "c4ee012af112d8bfd9ab175248b499e2403a5f6efbea5ec412dd85d0e731fd24"
EDGES = (60, 157, 252, 309, 366, 423, 480, 546)
SOURCES = ["国庫支出金", "県支出金", "地方債", "その他", "一般財源"]


def page_cells(page, mapping):
    # この版は ToUnicode がなく、通常のテキスト抽出は置換文字になる。
    # 原本のハッシュで固定した文字番号の対応を、対象範囲の文字だけに適用する。
    chars = []
    for block in page.get_texttrace():
        if not block["font"].startswith("CIDFont+F") or block["type"] != 0:
            continue
        for _, glyph, _, (x, y, r, b) in block["chars"]:
            chars.append(((x+r)/2, (y+b)/2, block["size"], mapping[str(glyph)]))

    def cell(x, y, r, b):
        values = [q for q in chars if x < q[0] < r and y < q[1] < b]
        return "\n".join(filter(None, lines_of(values))).strip()

    def columns(top):
        return [norm(cell(l + .7, top, r + .7, top + 16)) for l, r in zip(EDGES, EDGES[1:])]

    require(norm(cell(54, 20, 552, 52)).startswith("一般会計(歳出)"), page.number+1)
    h, _ = bounds(page)
    titles, summaries = set(), defaultdict(list)
    for x, y, _, char in chars:
        if 59 < x < 191:
            summaries[round(y, 1)].append((x, char))
        if 60 < x < 118 and char == "細":
            top, bottom = h(y, x)
            if norm(cell(60, top, 118, bottom)) == "細事業":
                titles.add((top, bottom))
    starts = [v for v, line in summaries.items() if "主要な事業内容と成果" in
              norm("".join(char for _, char in sorted(line)))]
    titles = sorted(titles)
    require(len(titles) == len(starts) > 0, page.number+1)
    for i, ((top, bottom), pos) in enumerate(zip(titles, sorted(starts))):
        following = titles[i+1][0] - 16 if i+1 < len(titles) else 775
        require(bottom < pos < following, (page.number+1, i))
        code = cell(115, top, 155, bottom)
        name = cell(155, top, 403, bottom).replace("\n", "")
        office = cell(460, top, 544, bottom).replace("\n", "")
        require(re.fullmatch(r"\d{4,5}", code) and name and office and
                norm(cell(403, top, 460, bottom)) == "担当", (code, name))
        labels = columns(bottom)
        heading = "充当額" if code == "6999" else "決算額"
        require(labels == ["予算現額", heading, *SOURCES], (code, labels))
        budget, actual, *parts = columns(bottom + 16.1)
        require(budget.endswith("千円") and actual.endswith("円") and not actual.endswith("千円"), code)
        value = number(actual[:-1])
        require(sum(funding(part) for part in parts) == value, (code, parts, value))
        results = cell(59, pos + 7, 541, following - .4)
        require(results, (code, name))
        yield code, name, office, actual, parts, results


def funding(raw):
    require(raw.endswith("円") and not raw.endswith("千円"), raw)
    # 226ページの前年度繰越分は、一般財源を括弧で減額表示している。
    return -number(raw[1:-2]) if raw.startswith("(") and raw.endswith(")円") else number(raw[:-1])


def aisho(raw, glyphs):
    require(sha256(raw).hexdigest() == DIGEST, "愛荘町 令和7年度決算")
    count = total = 0
    with fitz.open("pdf", raw) as pdf:
        require(len(pdf) == 346 and not pdf.needs_pass, "愛荘町 決算の概要")
        for n in range(74, 285):
            for code, name, office, actual, parts, results in page_cells(pdf[n-1], glyphs):
                count += 1
                total += number(actual[:-1])
                if name.endswith("人件費") or n >= 279:
                    # 独立した人件費、公債費、基金、予備費は検算のみ。
                    continue
                detail = " ".join(k + " " + v for k, v in zip(SOURCES, parts))
                entry = record(n, name, office, actual[:-1], code=code, unit="円", label="細事業 決算額",
                               account=special("一般会計"), outcomes=results,
                               extra=(detail, "決算の財源内訳"))
                entry["repeated"] = [(f"{code} {name} {office} {actual}", "細事業番号・名称・担当・決算額")]
                yield 0, entry
    require(count == 406 and total == 12_249_472_466 and (total+500)//1000 == 12_249_472,
            "愛荘町 一般会計歳出総額（3ページ・千円）")
