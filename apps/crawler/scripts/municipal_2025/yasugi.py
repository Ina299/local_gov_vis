"""安来市の既存33票に対応するセルを、前年度版の決算額とも照合して再現する。"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re

import fitz

from core import cell, has, norm, number, pdf_pages, require, total
from extract import read_raw


def locate(p, label, top, bottom):
    (match,) = [s for s in p if top < s[1] < bottom and norm(s[4]) == label]
    return match[:4]


def figures(p):
    _, y, _, _ = locate(p, "総事業費(千円)", 123, 215)
    x7, top, right, _ = locate(p, "R7", y - 28, y - 14)
    x6, _, _, _ = locate(p, "R6", y - 28, y - 14)
    step, height, mid = x7 - x6, (y - top) / 2, (x7 + right) / 2

    def column(index):
        amounts = [cell(p, mid - (index + .5) * step, mid - (index - .5) * step,
                        y + (k - .42) * height, y + (k + .42) * height) for k in range(5)]
        require(total(amounts[1:], amounts[0]), ("財源内訳", amounts))
        return amounts
    return column(0), column(1)


def last_year(p):
    # 令和6年度版は縦長で座標が異なる。過年度レコードの決算額は置き換えない。
    _, y, _, _ = locate(p, "総事業費(千円)", 180, 300)
    x, _, right, _ = locate(p, "R6", y - 42, y - 18)
    mid = (x + right) / 2
    return cell(p, mid - 22, mid + 24, y - 4, y + 4)


def sheet(p, old, page):
    require(has(p, "決算額") and has(p, "内部評価(Check)") and has(p, "外部評価(Check)"), page)
    x, y, _, _ = locate(p, "事業名", 49, 99)
    name = cell(p, x + 31, 381, y - 5, y + 8)
    u, v, _, _ = locate(p, "担当課", 46, 81)
    dept = cell(p, u + 21, 398, v - 3, v + 4)
    left, purpose_top, _, _ = locate(p, "目的", 81, 146)
    _, plan_top, _, _ = locate(p, "手段(Plan)", 90, 181)
    _, policy, _, _ = locate(p, "施策", 60, 106)
    _, year_row, _, _ = locate([s for s in p if s[0] < 260], "R2", 117, 184)
    split = (purpose_top + plan_top) / 2
    purpose = cell(p, left + 30, 390, policy + 5, split)
    plan = cell(p, left + 30, 390, split, year_row - 4)
    current, previous = figures(p)
    # 右側の令和7年の行のみ。グラフ目盛りや過去の自己評価を拾わない。
    ((rx, ry),) = [(x, y) for x, y, _, _, t in p if x > 390 and y > 348 and norm(t) == "R7"]
    grades = sorted((x - rx, t) for x, y, _, _, t in p
                    if rx < x < rx + 204 and ry - 32 < y < ry + 23 and re.fullmatch("[A-D]", t))
    scale = sorted(t for _, y, _, _, t in p if y > 435 and re.match("[A-D]：目[標的]達成", t))
    require(len(grades) == 2 and grades[0][0] < 15 and grades[1][0] > 115, ("評価", page))
    require([s[0] for s in scale] == list("ABCD"), ("評価基準", page))
    require(all((name, dept, purpose, plan)), ("事業欄", page))
    require(norm(name) in norm(cell(old, 120, 552, 68, 114)), ("前年度名", page))
    return dict(page=page, name=name, department=dept, purpose=purpose, plan=plan, costs=current,
                previous=previous[0], priorPublication=last_year(old), internal=grades[0][1],
                external=grades[1][1], scale=scale)


def build(documents, archive):
    pages, old = [list(pdf_pages(read_raw(archive, doc))) for doc in documents]
    require(len(pages) == len(old) == 34, "表紙と33票")
    require("令和7年度総括表" in norm(cell(pages[0], 0, 830, 0, 74)), "表紙年度")
    rows = [sheet(p, old[j - 1], j) for j, p in enumerate(pages[1:], 2)]
    differences = [(r["page"], r["previous"], r["priorPublication"]) for r in rows
                   if number(r["previous"]) != number(r["priorPublication"])]
    require(differences == [(7, "759", "2,453")], ("令和6年度額の版間差", differences))
    require(sum(number(r["costs"][0]) for r in rows) == 1_934_803, "千円合計")
    return (json.dumps(dict(documents=documents, rows=rows), ensure_ascii=False, indent=2) + "\n").encode()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    require(fitz.VersionBind == "1.23.6", "Reproduce with PyMuPDF==1.23.6")
    original = args.snapshot.read_bytes()
    raw = build(json.loads(original)["documents"], args.archive)
    require(raw == original, "Reviewed source cells changed")
    print("32206 安来市", sha256(raw).hexdigest())
