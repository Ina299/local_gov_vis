"""Independent indexes, duplicate copies and cross-page consistency checks."""
from collections import Counter
import re

from core import cell, has, norm, optional, require
from sheets import check_yashio, tomakomai
from tables import check_ashibetsu


def check_tomakomai(pages, projects):
    # 一括版冒頭の記載例には事務事業番号がない。分冊との照合には実際の個票だけを使う。
    forms = [p for p in pages if has(p, "R7年度決算") and has(p, "予算・決算額(A)")
             and re.fullmatch(r"\d{8}", norm(cell(p, 450, 521, 64, 74)))]

    def keys(rows):
        return Counter((t["code"], norm(t["name"]), t["actual"], t["budget"]) for t in rows)

    require(len(forms) == 388 and keys(tomakomai(forms, "一般会計")) == keys(projects),
            "苫小牧市の分冊と一括版が不一致")


def check_shimotsuma(pages, projects):
    entries = []
    for p in pages:
        for x, y, _, _, value in sorted(p, key=lambda t: t[1]):
            if 70 < x < 111 and value.isdigit():
                entries.append((int(value), norm(cell(p, 115, 380, y - 7, y + 8))))
    require(len(entries) == len(projects) == 506, "下妻市事業一覧")
    for i, (source, row) in enumerate(zip(entries, projects), 1):
        name = norm(row["name"])
        if i == 353:
            require(source == (353, "シン・いばらきメシ総選2024挙事業")
                    and name == "シン・いばらきメシ総選挙2024事業", (source, name))
        else:
            require(source == (i, name), (source, name))


def check_akashi(pages, projects):
    entries = {}
    for p in pages:
        require(has(p, "R7決算") and has(p, "R8当初予算"), "明石市一覧の年度")
        for x, y, _, _, text in p:
            code = norm(text)
            if 53 < x < 93 and re.fullmatch(r"(?:\d{10}|上水道|下水道)-\d{3}", code):
                require(code not in entries, ("一覧の番号重複", code))
                entries[code] = cell(p, 728, 765, y - 6, y + 7), cell(p, 765, 819, y - 6, y + 7)
    require(len(entries) == len(projects) == 757, "明石市の事業数")
    for row in projects:
        actual, budget = entries.pop(row["code"])
        require(actual == row["actual"] and
                (optional(budget) == row["budget"] or budget == "0" and row["budget"] is None),
                ("明石市の一覧と不一致", row["code"], actual, budget))


def crosscheck(city, references, pages, rows, combined, printed):
    """Reference books have no independent project counts."""
    if city == "01213":
        check_tomakomai(combined, rows)
    elif city == "01216":
        check_ashibetsu(rows, references, pages)
    elif city == "08210":
        check_shimotsuma(pages[0], rows)
    elif city == "11234":
        check_yashio(pages[0], rows)
    elif city == "21221":
        require("令和7年度実施分" in norm(cell(pages[0][0], 0, 851, 0, 845)), "海津市の対象年度")
        require(sorted(printed) == list(range(59, 407)), "海津市の通し番号に重複・欠落")
    elif city == "28203":
        check_akashi(pages[0], rows)
