"""防府市・八潮市の令和7年度決算の会計を、保管した原本から照合する。"""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re

import fitz

from core import cell, norm, number, pdf_pages, require
from extract import read_raw

# 評価票のNo.と一般会計事業一覧の対応。改称、表記違い、複数行をまとめた票は
# 担当課・事業内容・円単位の合計も照合。欄の近さや部分一致だけで会計を推測しない。
HOFU_GENERAL = {
    6: ["秘書室管理経費"],
    11: ["くらし安全課諸費"],
    18: ["入札検査室管理経費"],
    61: ["中山間地域振興事業"],
    122: ["高齢者日常生活用具給付等事業", "寝具乾燥事業", "福祉電話貸与事業"],
    168: ["子どもの誕生・成長サポート事業"],
    233: ["シルバー人材センター助成事業", "シルバー人材センター施設修復事業"],
    241: ["農地集積加速化支援事業"],
    257: ["集落営農法人連合体形成加速化事業"],
    280: ["２０５０年の森づくりプロジェクト", "佐波川流域の絆・森と水と人づくり事業"],
    344: ["開発建築指導課管理経費"],
    388: ["がんばる子どもたち応援事業"],
    401: ["防府市教育“夢”プロジェクト事業"],
    439: ["子ども安全安心対策事業"],
}
HOFU_SPECIAL = {557: "介護給付費等適正化事業", 565: "基金積立金"}
HOFU_DEPARTMENTS = {
    51: "政策推進課・地域振興課", 158: "子育て推進課", 208: "健康増進課・こども相談支援課",
    351: "河川港湾課・上下水道局", 403: "教育総務課・学校教育課", 411: "教育総務課・学校教育課",
    498: "保険年金課・収納課", 499: "保険年金課・収納課", 500: "保険年金課・収納課",
}


def match(row, index, document, label, lines, department=None):
    # 各行は [PDFページ, 事業名, 決算額（円）]。千円単位への丸めは合算後に一度だけ。
    yen = sum(number(money) for _, _, money in lines)
    value = (yen + 500) // 1000 if row["unit"] == "千円" else yen
    require(value == number(row["actual"]), ("決算額", row["name"], yen))
    result = dict(index=index, name=row["name"], page=row["page"], actual=row["actual"],
                  document=document, label=label, lines=lines)
    if department:
        expected = department.replace("・", "") if row["code"] != "158" else department * 2
        require(row["department"] == expected, ("複数行の担当部署", row["department"]))
        result["department"] = department
    return result


def hofu(raw, rows):
    pages = list(pdf_pages(raw[0]))
    require(len(pages) == 441 and "一般会計事業一覧" in norm(cell(pages[27], 0, 590, 70, 120)), "一般会計目次")
    general = []
    for page, p in enumerate(pages[27:38], 28):
        for x, y, _, _, t in p:
            if x >= 432 and re.fullmatch(r"[0-9,]+円", t):
                name = cell(p, 170, 313, y - 3, y + 3)
                dept = cell(p, 344, 450, y - 3, y + 3)
                general.append((page, name, t[:-1], dept, "一般会計"))
    special = []
    for page, p in enumerate(pages[362:421], 363):
        label = next((t for _, y, _, _, t in p if y < 54 and "特別会計" in t), None)
        if not label:
            continue
        for x, y, _, _, t in p:
            if 246 < x < 353 and norm(t) == "支出額":
                amount = cell(p, 266, 354, y + 8, y + 21)
                name = cell(p, 57, 542, y - 54, y - 38)
                dept = cell(p, 300, 546, y + 22, y + 34)
                special.append((page, name, amount, dept, label))
    require((len(general), len(special)) == (528, 93), "決算書行数")
    for index, row in enumerate(rows):
        if "actual" not in row:
            continue
        key, name, cost = int(row["code"]), row["name"], number(row["actual"])
        if key in HOFU_GENERAL:
            lines = []
            for heading in HOFU_GENERAL[key]:
                (line,) = [v for v in general if v[1] == heading and row["department"] in v[3]]
                lines.append(line)
        else:
            heading = HOFU_SPECIAL.get(key, name)
            (line,) = [v for v in general + special
                       if norm(v[1]) == norm(heading) and (number(v[2]) + 500) // 1000 == cost]
            lines = [line]
        yield match(row, index, 0, lines[0][4], [v[:3] for v in lines], HOFU_DEPARTMENTS.get(key))


# 八潮市は決算書の明細のうち、備考欄の太字（事業）を採用。節・細節は足さない。
# 特別会計PDFの文字コードが未割当のため、同年度の一般会計の同じフォントの文字表を
# 使い、残った文字は原本で確認した。各冊の事業合計を会計別決算総括表と円単位で照合。
YASHIO_LABELS = [
    "", "一般会計", "国民健康保険特別会計", "稲荷伊草第二土地区画整理事業特別会計",
    "鶴ヶ曽根・二丁目土地区画整理事業特別会計", "大瀬古新田土地区画整理事業特別会計",
    "西袋上馬場土地区画整理事業特別会計", "八潮南部東一体型特定土地区画整理事業特別会計",
    "介護保険特別会計", "後期高齢者医療特別会計",
]


def characters(p):
    for span in p.get_texttrace():
        font = span["font"].split("+")[-1].split("-90")[0].replace("-", "")
        for code, glyph, (x, y), _ in span["chars"]:
            yield font, glyph, code, round(x, 1), round(y, 1)


def character_map(data):
    chars = defaultdict(set)
    with fitz.open("pdf", data) as doc:
        for page in doc:
            for font, glyph, code, *_ in characters(page):
                if code > 0 and code != 65533:
                    chars[font, glyph].add(chr(code))
    return {key: next(iter(values)) for key, values in chars.items() if len(values) == 1}


def headings(data, mapping):
    with fitz.open("pdf", data) as doc:
        for page in doc:
            lines = defaultdict(list)
            for font, glyph, code, x, y in characters(page):
                if x <= 314 or y < 169 or font != "MSGothic":
                    continue
                value = chr(code) if code != 65533 else mapping.get((font, glyph), mapping.get(("MSMincho", glyph), "?"))
                lines[y].append((x, value))
            pending = ""
            for y in sorted(lines):
                pending += norm("".join(t for _, t in sorted(lines[y])))
                m = re.fullmatch(r"\d\d(.+?)([0-9][0-9,]*)", pending)
                if m:
                    name = m[1].replace("??普及事業", "趣旨普及事業").replace("支?手数料", "支払手数料")
                    name = name.replace("???草第二", "稲荷伊草第二")
                    require("?" not in name, ("文字未確認", page.number + 1))
                    yield (page.number + 1, name, m[2])
                    pending = ""
            require(not pending, ("事業名の折返し", page.number + 1, pending))


def yashio(raw, rows):
    (summary,) = list(pdf_pages(raw[0]))
    totals = [number(t) for x, y, _, _, t in sorted(summary, key=lambda z: z[1])
              if x > 350 and re.fullmatch(r"[0-9,]+", t)]
    mapping = character_map(raw[1])
    entries = [[]] + [list(headings(data, mapping)) for data in raw[1:]]
    require(len(entries) == 10 and len(entries[1]) == 408, "決算書の会計・事業数")
    for i, lines in enumerate(entries[1:], 1):
        require(sum(number(v) for _, _, v in lines) in totals, ("会計別決算額", i))

    # 地区名の同じ「促進事業」は一般会計の別事業。国保は3票に分かれており、
    # 介護保険では金額が一致した地域支援事業だけを対応付ける。
    special = {
        "国民健康保険保健事業": (2, [19, 20, 21]),
        "国民健康保険税賦課事務": (2, [3, 4, 5, 23]),
        "国民健康保険医療費給付事業": (2, [i for i in range(25) if i not in (3, 4, 5, 19, 20, 21, 23)]),
        "後期高齢者医療保険事務": (9, list(range(6))),
        "地域支援事業": (8, [i for i, (pg, title, _) in enumerate(entries[8])
                          if (26 <= pg <= 32 or (pg == 34 and "支払" in title)) and "年度任用" not in title]),
    }
    for i in range(3, 8):
        special[YASHIO_LABELS[i].removesuffix("特別会計")] = (
            i, [n for n, (_, title, _) in enumerate(entries[i]) if title != "職員人件費"])
    for index, row in enumerate(rows):
        if "actual" not in row:
            continue
        name = row["name"]
        if name in special:
            doc, selected = special[name]
            yield match(row, index, doc, YASHIO_LABELS[doc], [entries[doc][j] for j in selected])
            continue
        exact = [v for v in entries[1] if norm(name) == norm(v[1]) and row["actual"] == v[2]]
        if len(exact) == 1:
            yield match(row, index, 1, YASHIO_LABELS[1], exact)


def build(documents, archive, directory):
    cities = {}
    for code, fn, count in [("11234", yashio, 304), ("35206", hofu, 542)]:
        data = (directory / "settlement-rows-2025" / (code + ".json")).read_bytes()
        rows = [v for _, v in json.loads(data)]
        raw = [read_raw(archive, doc) for doc in documents[code]]
        matched = list(fn(raw, rows))
        require(len(matched) == count, ("照合件数", code, len(matched)))
        used = [(m["document"], *line) for m in matched for line in m["lines"]]
        require(len(used) == len(set(used)), "決算書の二重使用")
        cities[code] = dict(rowsSha256=sha256(data).hexdigest(), matches=matched)
    return (json.dumps(dict(documents=documents, municipalities=cities), ensure_ascii=False, indent=2) + "\n").encode()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    require(fitz.VersionBind == "1.23.6", "Reproduce with PyMuPDF==1.23.6")
    original = args.snapshot.read_bytes()
    raw = build(json.loads(original)["documents"], args.archive, args.snapshot.parent)
    require(raw == original, "Reviewed account matches changed")
    print("11234 八潮市・35206 防府市", sha256(raw).hexdigest())
