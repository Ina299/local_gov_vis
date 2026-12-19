"""長門市の画像評価票を、議会の施策報告書（文字層あり）で照合する。"""
from collections import Counter
from hashlib import sha256
import json
import re

import fitz

from core import cell, norm, number, pdf_pages, record, require, special


# 画像の個票から確認した [PDFページ, 事業名, 主管課／班名, 決算額の原表記] の順序付き照合値。
# 事業名と主管課は NFKC 後に空白を除去。画像の総合評価はページ別に転記。
REVIEWED = "500f44c72b31d58628467348c0b724d4026619382c9bd905a341a748826b0a76"
RATINGS = {
    "拡充（段階的な場合も含む）": [10, 16, 96, 158],
    "縮小（段階的な場合も含む）": [20],
    "見直し（将来的な方向性）": [33, 34, 66, 113],
    "見直し（事業の内容）": [35, 117, 122, 134],
    "見直し（事務改善）": [116],
    "休止・廃止（段階的な場合も含む）": [76, 133],
    "完了": [23, 26, 27, 31, 43, 44, 47, 48, 49, 50, 73, 75, 77, 97, 109, 121, 123,
           129, 130, 132, 146, 147, 148, 159, 160, 163],
}


def location(sheet):
    # 報告書では小学校統廃合と小中学校情報機器等の順番が逆。会計の扉・収支表等も除外。
    if sheet <= 164:
        return {159: 177, 160: 176}.get(sheet, sheet + 17), "一般会計"
    if sheet <= 166:
        return sheet + 22, "国民健康保険事業特別会計"
    return sheet + (26 if sheet == 167 else 27), "介護保険事業特別会計"


def excerpt(page, heading):
    """冒頭の文章が読めるときだけ、最初の文末のある行まで。表・項目列挙・欄外は除く。"""
    y = next(s[1] for s in page if re.fullmatch(heading, norm(s[4])))
    text = ""
    for x, top, _, _, line in sorted(page, key=lambda v: (v[1], v[0])):
        if x < 85 or top <= y:
            continue
        if top > y + 19 or line.startswith("【") or (not text and re.match("[○・（①②③■●※]", line)):
            break
        text += line
        if re.search("。(?:（[^（）]*）)?$", text):
            return text
        y = top
    return None


def nagato(scan, report):
    with fitz.open("pdf", scan) as original:
        require(len(original) == 172 and not original.needs_pass, "長門市評価票の版")
    pages = list(pdf_pages(report))
    require(len(pages) == 207 and "令和7年度" in norm(cell(pages[0], 0, 620, 0, 850)), "施策報告書の版")
    for page, name in [(21, "一般会計"), (183, "国民健康保険事業特別会計"), (189, "介護保険事業特別会計")]:
        require(norm(cell(pages[page - 1], 0, 620, 0, 850)) == name, ("会計区分", page))

    ratings = {sheet: label for label, sheets in RATINGS.items() for sheet in sheets}
    require(len(ratings) == sum(map(len, RATINGS.values())), "総合評価の重複")
    keys, result = [], []
    for sheet in range(7, 172):
        page, account = location(sheet)
        p = pages[page - 1]
        require(norm(cell(p, 82, 164, 113, 133)) == "事業名", ("事業名", page))
        require(norm(cell(p, 420, 496, 179, 197)) == "決算額(円)", ("決算額", page))
        name = cell(p, 168, 572, 107, 142)
        department = cell(p, 168, 421, 55, 82)
        amount = cell(p, 497, 590, 180, 197)
        keys.append([sheet, norm(name), norm(department), amount])
        row = record(sheet, name, department, amount, unit="円", label="決算額",
                     account=special(account), ratings=[("総合評価", ratings.get(sheet, "継続"))],
                     activities=excerpt(p, "【事業の?概要】"), outcomes=excerpt(p, "【事業の成果.*】"))
        row["report"] = [1, page]
        result.append((0, row))

    data = json.dumps(keys, ensure_ascii=False, separators=(",", ":")).encode()
    require(sha256(data).hexdigest() == REVIEWED, "評価票と施策報告書の事業・部署・金額不一致")
    require(sum(number(v[3]) for v in keys) == 15_250_936_495, "個票の円単位の合計")
    require(Counter(row["ratings"][0][1][:2] for _, row in result) ==
            {"継続": 123, "拡充": 4, "縮小": 1, "見直": 9, "休止": 2, "完了": 26}, "評価の内訳")
    return result
