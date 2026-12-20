"""Rebuild reviewed FY2025 source cells from the downloaded municipal documents.

Requires Python >=3.10 and PyMuPDF 1.23.6. No network requests or public writes.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re

import fitz

from aisho import aisho
from audit import crosscheck
from book import higashihiroshima, kaizu, nakano, natori, sanuki
from core import cell, pdf_pages, require
from edu import hirakawa, ishigaki, izumi, kaiyo, kuji, saikai, togane
from nagato import nagato
from policy_tables import hirosaki, yokkaichi
from additional import ADDITIONAL, TABLES, additional_rows
from schools import inami, minamikyushu, ogata
from sheets import akashi, hofu, shimotsuma, tomakomai, yashio
from tables import abashiri, ashibetsu, nasu, sapporo
from toyota_report import toyota_report

MUNICIPAL = {
    "01100": sapporo, "01211": abashiri, "01213": tomakomai, "01216": ashibetsu,
    "02210": hirakawa, "03207": kuji, "04207": natori, "08210": shimotsuma,
    "09407": nasu, "11234": yashio, "12213": togane, "13114": nakano,
    "21221": kaizu, "27219": izumi, "28203": akashi, "34212": higashihiroshima,
    "35206": hofu, "36388": kaiyo, "37206": sanuki, "42212": saikai, "47207": ishigaki,
}
EDUCATION = {"05368": ogata, "30390": inami, "46223": minamikyushu}
POLICY = {"02202": hirosaki, "24202": yokkaichi}
ADAPTERS = {**MUNICIPAL, **EDUCATION}


def read_raw(archive, doc, magic=b"%PDF"):
    digest = doc["sha256"]
    require(re.fullmatch(r"[0-9a-f]{64}", digest), "Invalid source SHA-256")
    folders = [archive, archive / "objects", archive / "new-pages" / "objects"]
    if doc.get("archive"):
        # 一部は過去の収集分。検証済みの相対パスに限り、原本のハッシュも照合する。
        require(re.fullmatch(r"[a-z0-9-]+(?:/[a-z0-9-]+)?", doc["archive"]), "Archive batch")
        folders.append(archive / doc["archive"] / "objects")
    for folder in folders:
        path = folder / (digest + ".bin")
        if not path.is_file():
            continue
        require(path.stat().st_size == doc["bytes"] <= 128 * 1024 * 1024, ("Source size", digest))
        data = path.read_bytes()
        require(sha256(data).hexdigest() == digest and data.startswith(magic), ("Source hash or format", digest))
        return data
    raise FileNotFoundError(f"{digest}.bin ({doc['sourceUrl']})")


def extract(muni, archive):
    city = muni["code"]
    docs = [{**d, "sourcePageUrl": muni["sourcePageUrl"]} for d in muni["documents"]]
    require(len({d["sha256"] for d in docs}) == len(docs), ("Duplicate document", city))
    if city in ("23211", "25425"):
        require(len(docs) == 1, (city, "決算資料"))
        raw = read_raw(archive, docs[0])
        reader = toyota_report(raw, muni["transcription"]) if city == "23211" else aisho(raw, muni["glyphs"])
        rows = list(reader)
        require(len(rows) == docs[0]["projects"] == muni["expected"]["sheets"], (city, "執行経費"))
        return rows
    if city == "35211":
        require(len(docs) == 2 and docs[1].get("reference"), "評価結果と施策報告書")
        return nagato(*(read_raw(archive, d) for d in docs))
    if "excludedDuplicate" in muni:
        dup = muni["excludedDuplicate"]
        require(any(d["sha256"] == dup["sha256"] and d["title"] == "商工費" for d in docs)
                and all(d["sourceUrl"] != dup["sourceUrl"] for d in docs), "分冊の重複確認")
    items = []
    references = []
    reference_pages = []
    printed = []
    combined = None
    for index, doc in enumerate(docs):
        raw = read_raw(archive, doc)
        pages = list(pdf_pages(raw, None if doc.get("reference") else city, with_tables=city in TABLES or city in POLICY))
        if doc.get("reference"):
            require(doc["projects"] == 0, doc["title"])
            references.append(doc)
            reference_pages.append(pages)
            continue
        if city == "21221":
            printed.extend(int(cell(p, 11, 45, 219, 370)) for p, _ in pages)
        if city == "01213" and "暫定版" in doc["title"]:
            combined = pages
        if city in POLICY:
            rows = list(POLICY[city](pages))
        elif city in ADDITIONAL:
            rows = list(additional_rows(city, pages))
        else:
            rows = list(ADAPTERS[city](pages, doc["title"]))
        require(len(rows) == doc["projects"], ("個票数", city, doc["title"], len(rows), doc["projects"]))
        for row in rows:
            require(1 <= row["page"] <= len(pages), "PDF page")
            items.append((index, row))

    crosscheck(city, references, reference_pages, [r for _, r in items], combined, printed)
    # 参照資料へのリンクは計画ファイル内の添字で固定する。出典情報を行ごとに複製しない。
    for _, row in items:
        if row.get("listing"):
            ref, page = row["listing"]
            row["listing"] = docs.index(ref), page
    require(len(items) == muni["expected"]["sheets"], ("年間照合値", city))
    return items


def encode(rows):
    lines = [json.dumps([index, {k: v for k, v in row.items() if v is not None and v != []}],
                        ensure_ascii=False, separators=(",", ":"), allow_nan=False) for index, row in rows]
    return ("[\n" + ",\n".join(lines) + "\n]\n").encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    require(fitz.VersionBind == "1.23.6", "Reproduce with PyMuPDF==1.23.6")
    plan = json.loads(args.plan.read_bytes())
    require(plan["schemaVersion"] == 1 and plan["fiscalYear"] == 2025, "Unexpected plan")
    codes = [m["code"] for m in plan["municipalities"]]
    valid = (sorted(MUNICIPAL), sorted(EDUCATION), sorted(ADDITIONAL), ["35211"], sorted([*POLICY, "23211", "25425"]))
    require(codes in valid, "Unexpected city list")
    results = {}
    for muni in plan["municipalities"]:
        rows = extract(muni, args.archive)
        raw = encode(rows)
        require(sha256(raw).hexdigest() == muni["rowsSha256"], ("Source cells hash", muni["code"]))
        results[muni["code"]] = raw
        print(muni["code"], muni["name"], len(rows), flush=True)
    args.output.mkdir(parents=True, exist_ok=True)
    require(not any(args.output.iterdir()), "Use an empty directory for reviewed inputs")
    for code, raw in results.items():
        with (args.output / (code + ".json")).open("xb") as stream:
            stream.write(raw)


if __name__ == "__main__":
    main()
