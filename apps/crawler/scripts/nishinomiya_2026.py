"""西宮市 令和8年度「事務事業シート」から再検算可能な原表のセルを保存する。

python -m pip install PyMuPDF==1.23.6
python apps/crawler/scripts/nishinomiya_2026.py PDF_DIRECTORY OUTPUT.json
PDF_DIRECTORY に公式ページの R8jimujigyou2.pdf ～ R8jimujigyou4.pdf または SHA-256.bin を置く。
1冊目は目次と総論。施策ごとの「取組内容別評価シート」は事業費の再掲なので除く。
"""
import hashlib
import json
import re
import sys
from pathlib import Path

import fitz

BASE = "https://www.nishi.or.jp/shisei/gyoseikeiei/gyoseihyoka/hyokakekka"
# 取得時刻は公開日時ではない。同一のファイルだけを再処理する。
DOCUMENTS = [
    (2, "d5e2be3c451320a7006b13fb242ef103d3a8ee071a6e0aae83e13c25bc1b5665", "16:36:40", 116),
    (3, "e0668070a9ef3d5a6f0c41994a94c48e351fec27669effe432e97510f007f35c", "16:36:44", 157),
    (4, "06534e6cebecf374f4abae48252d07cdc2fda0237d33cbda77fe8d11b8d0f320", "16:36:49", 182),
]
# (left, top, right, bottom) in pt, normalized to the larger of the two page sizes.
CELLS = {
    "code": (530, 40, 580, 52),
    "name": (91, 63, 365, 90),
    "department": (91, 89, 580, 109),
    "account": (406, 120, 433, 136),
    "purpose": (59, 266, 578, 299),
    "activities": (45, 320, 578, 444),
    "indicator": (30, 665, 277, 681),
    "unit": (277, 665, 307, 681),
    "target": (308, 665, 378, 681),
    "actual": (478, 665, 528, 681),
    "targetYear": (409, 681, 482, 694),
    "rate": (524, 681, 578, 695),
    "results": (145, 708, 578, 761),
    "status": (147, 772, 319, 791),
    "policy": (394, 772, 578, 791),
}


def extract_page(page):
    scale = 607.35 / page.rect.width
    words = [(round((x0 + x1) * scale / 2, 2), round((y0 + y1) * scale / 2, 2), word)
             for x0, y0, x1, y1, word, *_ in page.get_text("words", sort=True)]
    labels = {w for _, _, w in words}
    if not any("事務事業シート" in w for w in labels):
        return None
    if "事業番号" not in labels:  # 第2分冊の中扉
        return None
    if not {"令和７年度実施事業", "事務事業名", "事業費", "正規職員人件費", "一般財源"} <= labels:
        raise ValueError(f"Unexpected sheet on p.{page.number + 1}")

    def cell(l, t, r, b):
        tokens = sorted(((x, y, word) for x, y, word in words if l <= x <= r and t <= y <= b),
                        key=lambda z: (round(z[1] / 2.5), z[0]))
        return "".join(word for _, _, word in tokens)

    def costs(left, right, heading):
        if cell(left, 456, right, 473) != heading:
            raise ValueError(f"Wrong column on p.{page.number + 1}")
        return [cell(left, 473 + n * 15.74, right, 488.6 + n * 15.74) for n in range(10)]

    sheet = {k: cell(*rect) for k, rect in CELLS.items()}
    if not re.fullmatch(r"\d{6}", sheet["code"]) or not all(v for k, v in sheet.items() if k != "account"):
        raise ValueError(f"Missing data on p.{page.number + 1}")
    return dict(page=page.number + 1, **sheet, actualCosts=costs(382, 479, "令和７年度決算"),
                budgetCosts=costs(479, 578, "令和８年度予算"))


def extract(directory):
    documents = []
    for part, expected_hash, time, count in DOCUMENTS:
        filename = f"R8jimujigyou{part}.pdf"
        path = directory / filename
        if not path.is_file():
            path = directory / (expected_hash + ".bin")
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected_hash:
            raise ValueError(f"Unexpected source: {path}")
        with fitz.open(path, filetype="pdf") as doc:
            sheets = [s for page in doc if (s := extract_page(page))]
        if len(sheets) != count:
            raise ValueError(f"Wrong sheet count in {path}")
        documents.append(dict(sourceUrl=f"{BASE}.files/{filename}", sha256=expected_hash,
                              fetchedAt=f"2026-12-19T{time}Z", sheets=sheets))
    return dict(sourcePageUrl=BASE + ".html", documents=documents)


if __name__ == "__main__":
    output = json.dumps(extract(Path(sys.argv[1])), ensure_ascii=False, separators=(",", ":")) + "\n"
    Path(sys.argv[2]).write_bytes(output.encode("utf8"))
