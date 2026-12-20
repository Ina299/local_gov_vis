"""Verified transcription of 豊田市 第13表 (image-only PDF).

The source is a scan. Keep the reviewed cells in the plan, including the
personnel rows needed to reconcile every section. Never use OCR as money.
"""
from hashlib import sha256

import fitz

from core import number, record, require, special

PDF_DIGEST = "7c69cbe64c6ab24eef29dab9df8daa9f4506083410f98637aa717ef1d6b2df63"

# 款、開始ページ、目の数、決算（円）、第11表の款別計（PDF 57ページ、千円）
CHECKS = [
    ("9款 消防費", 277, 5, 12_082_092_708, 12_082_093),
    ("10款 教育費", 289, 33, 34_285_950_592, 34_285_951),
]


def toyota_report(raw, chapters):
    require(sha256(raw).hexdigest() == PDF_DIGEST, "豊田市 令和7年度予算執行実績報告書")
    with fitz.open("pdf", raw) as pdf:
        require(not pdf.needs_pass and len(pdf) == 406, "豊田市 詳細版")
    require(len(chapters) == len(CHECKS), "豊田市 消防費・教育費")
    previous = 276
    for chapter, (title, start, count, total, rounded) in zip(chapters, CHECKS):
        sections = chapter["sections"]
        require((chapter["name"], chapter["page"], len(sections), number(chapter["actual"])) ==
                (title, start, count, total), title)
        subtotal = sum(number(section["actual"]) for section in sections)
        require(subtotal == total and (subtotal + 500) // 1000 == rounded, title)
        require(len({section["code"] for section in sections}) == count, "目番号")
        for section in sections:
            code, label, at = section["code"], section["name"], section["page"]
            require(code.split("-")[0] + "款" == title.split()[0] and start <= at <= 337, code)
            caption = f"{code}目 {label}"
            items = section["rows"]
            require(items and previous <= at, caption)
            previous = at
            require(sum(number(item[4]) for item in items) == number(section["actual"]), caption)
            for index, (seq, page, name, office, amount, *results) in enumerate(items, 1):
                require(previous <= page <= 337 and seq == index and office, (code, seq))
                previous = page
                if name.startswith("人件費"):
                    # 人件費の独立行は款別・目別決算の照合にのみ使う。
                    continue
                quote = f"{seq} {name}【{office}】{amount}円"
                row = record(page, name, office, amount, label="執行経費（決算額の内訳）",
                             unit="円", account=special("一般会計"),
                             extra=(caption, "款・項・目", at))
                row["amountDetail"] = caption
                row["repeated"] = [(quote, "執行経費の番号・名称・所管課・決算額")]
                if results:
                    ((location, text),) = results
                    require(page <= location <= 337 and text, (code, seq))
                    row.update(outcomes=text, outcomes_page=location)
                yield 0, row
