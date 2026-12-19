"""Assessment, education board and regional strategy reports."""
import re
from core import cell, has, norm, optional, record, require, total
from book import position


def ishigaki(pages, title):
    for page, p in enumerate(pages, 1):
        if not has(p, "事業費(単位:千円)"):
            continue
        require(has(p, "行政評価シート(令和7年度実施事業)"), (page, "石垣市"))
        y = position(p, "事業名")
        name = cell(p, 238, 550, y - 10, y + 11)
        dept = cell(p, 240, 357, y - 35, y - 15)
        code = cell(p, 110, 199, y - 35, y - 15)
        z = position(p, "合計")

        note = None

        def cost(x, year, label):
            nonlocal note
            require(norm(cell(p, x, x + 71, z - 32, z - 22)) == year and
                    norm(cell(p, x, x + 71, z - 22, z - 9)) == label, ("石垣市", page, year))
            raw = optional(cell(p, x, x + 71, z - 8, z + 8))
            funds = [cell(p, x, x + 71, b - 7, b + 7) for b in
                     [position(p, h) for h in ("国庫支出金", "県支出金", "地方債", "その他", "一般財源")]]
            if raw and not total(funds, raw):
                require((page, year, raw, funds) == (69, "R7年度", "101", ["-"] * 5),
                        (page, year, raw, funds))
                note = "財源内訳は全て「-」。決算額の合計欄にある101千円を採用。"
            return raw

        require(dept and code, (page, name, dept, code))
        yield record(page, name, dept, cost(339, "R7年度", "決算額"), code=code,
                     budget=cost(411, "R8年度", "予算額"), label="事業費・合計",
                     purpose=cell(p, 105, 555, y + 82, y + 130),
                     activities=cell(p, 105, 555, y + 130, z - 35), note=note)


def kaiyo(pages, title):
    for page, (p, lines) in enumerate(pages, 1):
        if not has(p, "事業費"):
            continue
        y = position(p, "事業費")
        require(has(p, "令和8年度(令和7年度決算)事務事業評価シート") and has(p, "(千円)") and
                norm(cell(p, 301, 340, y - 3, y + 13)) == "R7", (page, "海陽町"))
        code = norm(cell(p, 515, 585, y - 101, y - 78))
        require(code.isdigit(), (page, code))
        name = cell(p, 73, 566, y - 29, y - 7)
        raw = optional(cell(p, 340, 406, y - 3, y + 13))
        ratings = []
        for x, top, _, _, mark in sorted(p, key=lambda t: t[1]):
            if 88 < x < 118 and top > 495 and norm(mark) in ("○", "〇"):
                value = norm(cell(p, 127, 184, top - 10, top + 10))
                if not ratings:
                    value = norm(cell(p, 127, 550, top - 10, top + 10))[:1]
                    require(value in ("A", "B", "C", "D"), (page, top, value))
                    ratings.append(("一次評価", value))
                else:
                    require(value in ("拡充", "継続", "縮小", "見直し", "休廃止"), (page, top, value))
                    ratings.append(("今後の取り組みの方向性", value))
        require(len(ratings) == 2, (page, ratings))
        borders = [b for b, outer in lines if outer and b > y + 9]
        require(len(borders) >= 5, ("海陽町の区切り", page, borders))
        start, content, indicators_top, results, end = borders[:5]
        year = cell(p, 516, 571, indicators_top - 1, indicators_top + 22)
        require(norm(year) == "R7", (page, indicators_top, year))
        bars = [b for b, outer in lines if not outer and indicators_top < b < results] + [results]
        require(len(bars) in (3, 5, 7), (page, bars))
        indicators = []
        for k in range(0, len(bars) - 1, 2):
            top, mid, bottom = bars[k:k + 3]
            indicator = cell(p, 75, 295, top - 1, bottom - 1)
            target = optional(cell(p, 517, 572, top - 1, mid - 1))
            actual = optional(cell(p, 517, 572, mid - 1, bottom - 1))
            if indicator and (target or actual):
                indicators.append((indicator, None, target, actual))
        note = None
        extra = None
        if page in (22, 54):
            require(name == "子どもあゆみ活用事業", name)
            note = "同名の2票は評価番号・施策・内容・事業費が異なる。名称は評価表の表記のまま収録。"
        if page in (53, 55):
            history = cell(p, 75, 408, y - 7, y + 14, " ")
            require(norm(history) == "R560R642R7102", history)
            # 避難訓練の経費が重なっている可能性がある。
            note = "53・55ページは防災教育の活動内容と3年度の金額が重なるため、53ページで1回だけ集計。"
            if page == 55:
                extra = (history, "事業費（重複の可能性により集計外）")
                raw = None
        yield record(page, name, None, raw, code=code, label="事業費", note=note, extra=extra,
                     purpose=cell(p, 74, 571, start - 1, content - 1),
                     activities=cell(p, 74, 571, content - 1, indicators_top - 1),
                     outcomes=cell(p, 74, 571, results - 1, end - 1),
                     indicators=indicators, ratings=ratings)


def togane(pages, title):
    require("令和7年度の実績" in norm(cell(pages[0], 0, 600, 0, 850)), "東金市")
    seen = {}
    for page, p in enumerate(pages, 1):
        for y in sorted(t[1] for t in p if norm(t[4]) == "事業名"):
            name = cell(p, 115, 371, y - 13, y + 12)
            dept = cell(p, 409, 558, y - 14, y + 13).removeprefix("担当課").strip()
            header = min(t[1] for t in p if norm(t[4]) == "決算額" and t[1] > y)
            # 東金市子ども・子育て支援事業計画は実績欄が次ページに続く。
            on = page + int(page == 15 and header > 700)
            at = header + 4 if on == page else 0
            ry, printed = min((b, t) for a, b, _, _, t in pages[on - 1] if 448 < a < 511 and
                              b > at and ("円" in t or not optional(t)))
            require(norm(cell(pages[on - 1], 116, 149, ry - 8, ry + 8)) == "実績",
                    ("実績行", page, name, printed))
            amount = optional(printed)
            if amount:
                require(amount.endswith("円"), printed)
                amount = amount[:-1].strip()
            key = norm(name.removeprefix("【再掲】"))
            if name.startswith("【再掲】"):
                original = seen[key]
                require(original["actual"] == amount and original["department"] == dept, name)
                original.update(extra=(name, "再掲・事業名", page), note=f"同じ資料の{page}ページに再掲。1回のみ集計。")
                continue
            require(key not in seen and dept, (page, name))
            row = record(page, name, dept, amount, label="事業計画及び実績・決算額", unit="円")
            row["actual_page"] = on
            seen[key] = row
    require(len(seen) == 44 and sum(bool(v["extra"]) for v in seen.values()) == 7, "東金市の再掲")
    yield from seen.values()


def izumi(pages, title):
    for page, p in enumerate(pages, 1):
        if not has(p, "決算額"):
            continue
        y = position(p, "決算額")
        z = position(p, "事業名")
        require("点検・評価報告書(令和7年度事業)" in norm(cell(p, 21, 761, 15, 47))
                and cell(p, 402, 458, y - 5, y + 6) == "百万円", (page, "和泉市"))
        code = norm(cell(p, 140, 183, z - 6, z + 7))
        name = cell(p, 234, 470, z - 17, z + 17)
        dept = cell(p, 534, 820, z - 1, y - 7)
        require(code.isdigit() and dept, (page, code, name, dept))
        amount = optional(cell(p, 332, 401, y - 4, y + 6))
        yield record(page, name, dept, amount, unit="百万円", label="決算額", code=code)


def kuji(pages, title):
    require("令和8年度" in title and any(has(p, "【令和7年度の取組】") for p in pages),
            "久慈市・実施年度")
    header = None
    for page, p in enumerate(pages, 1):
        for x, y, _, _, t in sorted(p, key=lambda v: v[1]):
            if x < 126 and "〔" in t and re.match(r"^\(\d+\)", norm(t)):
                header = page, y, t
            if norm(t) != "決算額":
                continue
            start, top, text = header
            header = None
            name = re.sub(r"^[（(][０-９0-9]+[)）]\s*", "", text.split("〔")[0]).strip()
            units = norm(cell(p, 457, 551, y - 44, y - 12))
            require(units.endswith("単位:円") or (page == 14 and name == "小・中学校統合経費" and not units),
                    (page, units))
            raw = cell(p, 147, 225, y + 14, y + 41)
            funds = cell(p, 225, 524, y + 14, y + 41, " ").split()
            require(len(funds) == 4 and total(funds, raw), (page, name, raw, funds))
            content = cell(pages[start - 1], 65, 550, top + 14, y - 37 if start == page else 760)
            row = record(start, name, None, raw, unit="円", label="決算額", extra=(text, "事業名・款項目"),
                         outcomes=content, note="同ページの上段と同じ財源内訳表の円単位で収録。"
                         if not units else None)
            row["actual_page"] = page
            yield row


def hirakawa(pages, title):
    ordinal = 0
    for page, p in enumerate(pages, 1):
        if not has(p, "事務事業名") and not (page == 17 and has(p, "事務事業")):
            continue
        y = position(p, "事務事業" if page == 17 else "事務事業名")
        header = norm(cell(p, 334, 553, 45, y - 18)).replace("事業", "")
        code = re.search(r"No\.(\d+)", header)
        ordinal += 1
        require(code and int(code[1]) == ordinal and "令和7年度" in norm(cell(p, 50, 554, 120, 787)),
                (page, header, ordinal))
        name = cell(p, 134, 362, y - 11, y + 12)
        dept = cell(p, 396, 560, y - 14, y + 13)
        z = next(t[1] for t in p if "【事業費】" in t[4])
        line = "".join(t[4] for t in sorted(p) if abs(t[1] - z) < 5)
        value = re.match(r"【事業費】(事業費総額|講師謝金他)([\d,]+)千円", norm(line))
        require(value and dept, (page, name, line))
        at = page + int(page in (28, 30))
        mark = [t[4] for t in pages[at - 1] if t[0] < 122 and norm(t[4]) in ("S", "A", "B", "C", "D")]
        require(len(mark) == 1, (page, mark))
        yield record(page, name, dept, value[2], code=code[1], label=value[1],
                     extra=(line, "事業費"), ratings=[("評価", mark[0], at)])
    require(ordinal == 22, ordinal)


def saikai(pages, title):
    require("令和7年度事業分" in norm(cell(pages[0], 0, 600, 0, 841)), "西海市")
    # 事業名が異なっても同じ大会・文化協会・史跡等の経費に言及している4組。
    linked = {"3-1-3-(3)": "2-3-1-(1)", "5-1-2-(2)": "5-1-2-(1)",
              "5-2-2-(2)": "5-2-1-(1)", "5-3-2-(2)": "5-3-2-(1)"}
    seen = {}
    for page, p in enumerate(pages, 1):
        for y in sorted(t[1] for t in p if norm(t[4]) == "決算額"):
            def get(x, z, top, bottom):
                return cell(p, x, z, y + top, y + bottom)

            require(norm(get(455, 555, 7, 22)) == "(千円)" and
                    norm(get(283, 376, 1, 14)) == "R7年度", (page, y))
            code = norm(get(462, 555, -165, -138))
            name = get(131, 373, -88, -64)
            dept = get(456, 555, -137, -117)
            raw = optional(get(467, 567, 24, 70))
            indicator = get(131, 549, -34, -6)
            require(code not in seen and indicator and name and dept, (page, code, name))
            seen[code] = raw
            note = None
            if code in linked:
                require(raw and raw == seen[linked[code]], (code, raw))
                note = f"{linked[code]}の評価と内容・金額の重なりがあるため、この決算額は集計外。"
                raw = None
            elif code in linked.values():
                note = "複数の評価指標に重なりのある同額の経費は1回だけ集計。"
            yield record(page, name, dept, raw, label="成果指標欄の決算額", code=code,
                         purpose=get(131, 554, -64, -34), outcomes=get(128, 554, 68, 134),
                         ratings=[("評価", get(486, 553, 121, 162))],
                         extra=(name + "\n" + indicator + "\n" + get(467, 567, 24, 70),
                                "主要事業・成果指標・決算額（千円）"), note=note)
    require(len(seen) == 98 and linked.keys() <= seen.keys(), "西海市の指標数")
