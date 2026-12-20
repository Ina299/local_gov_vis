"""Replay the reviewed price relief cells against the original PDFs and workbooks, offline.

python -B apps/crawler/scripts/municipal_2025/verify_relief.py data/evaluations/price-relief.json ARCHIVE
The archive can also be a flat directory of <sha256>.bin files.
"""
import argparse
from collections import defaultdict
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path
import re

import fitz

from core import norm, require
from extract import read_raw
from ruled import table


def excerpts(page, cells):
    """Outside table rules the title and unit note may be separate print runs."""
    spans = []
    for block in page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)["blocks"]:
        for line in block["lines"]:
            for span in line["spans"]:
                x, y, _, bottom = fitz.Rect(span["bbox"]) * page.rotation_matrix
                if span["text"].strip():
                    spans.append((round((y + bottom) / 2, 1), round(x, 1), span["text"].strip()))
    yield norm("".join(s[2] for s in sorted(spans)))
    yield norm(page.get_text())
    for cell in cells:
        yield norm(cell[4])


def locations(item):
    """All source cells, including records represented by a single project on the map."""
    for field in ("name", "otherName", "number", "department", "allocation", "repeatedAmount"):
        if field in item:
            yield item[field]
    for field in ("overview", "results", "dates"):
        yield from item.get(field, [])
    if "cost" in item:
        yield item["cost"]["value"]
        yield item["cost"]["heading"]
        if "phase" in item["cost"]:
            yield item["cost"]["phase"]


@lru_cache(maxsize=32)
def receipts(folder):
    path = folder / "manifest.json"
    if not path.exists():
        return None
    entries = json.loads(path.read_bytes())["entries"].values()
    return {(e["source"]["url"], e["sha256"]): e for e in entries if e["state"] == "fetched"}


def verify_workbook(raw, doc, cells, notes):
    """Read cached results in the reviewed visible sheets only. Never evaluate formulas."""
    from datetime import datetime
    from io import BytesIO
    from zipfile import ZipFile

    import openpyxl

    def value_string(value):
        if isinstance(value, datetime):
            return value.date().isoformat()
        if isinstance(value, float) and value.is_integer():
            return str(int(value))
        return str(value)

    require(openpyxl.__version__ == "3.1.5", "Reproduce with openpyxl==3.1.5")
    with ZipFile(BytesIO(raw)) as zipped:
        entries = zipped.infolist()
        require(len(entries) < 2000 and sum(entry.file_size for entry in entries) < 50_000_000
                and not any(entry.flag_bits & 1 for entry in entries), "Invalid workbook")
    workbook = openpyxl.load_workbook(BytesIO(raw), read_only=True, data_only=True, keep_links=False)
    try:
        numbers = set(cells) | set(notes)
        require(set(doc["sheets"]) == {str(i) for i in numbers}, "Worksheet list")
        for number in numbers:
            title = doc["sheets"][str(number)]
            require(1 <= number <= len(workbook.sheetnames) and workbook.sheetnames[number - 1] == title
                    and workbook[title].sheet_state == "visible", ("Worksheet", title))
            values = {}
            # The widest report has merged cells through column LW. Keep both bounds finite.
            for row in workbook[title].iter_rows(max_row=600, max_col=360):
                for cell in row:
                    if cell.value is not None:
                        values[cell.coordinate] = value_string(cell.value)
            for address, original in cells[number]:
                require(original == values.get(address), ("Source cell", doc["sha256"], title, address))
            for note in notes[number]:
                require(note and any(note in norm(value) for value in values.values()), ("Note", title, note))
    finally:
        workbook.close()


def verify_report(doc, code, items, archive):
    raw = read_raw(archive, doc, b"PK\x03\x04" if "sheets" in doc else b"%PDF")
    ledger = receipts(archive / doc["archive"])
    if ledger is not None:
        receipt = ledger[doc["sourceUrl"], doc["sha256"]]
        source = receipt["source"]
        require(source["municipalityCode"] == code and source["title"] == doc["title"]
                and source["sourcePageUrl"] == doc["sourcePageUrl"]
                and receipt["fetchedAt"] == doc["fetchedAt"], ("Receipt", code, doc["sourceUrl"]))

    cells, notes = defaultdict(set), defaultdict(set)
    if "yearEvidence" in doc:
        page, excerpt = doc["yearEvidence"]
        if isinstance(page, int):
            notes[page].add(excerpt)
        else:
            require(page in ("heading", "title") and excerpt in norm(doc[page]), ("Report year", code))
    for item in items:
        for page, index, value in locations(item):
            cells[page].add((index, value))
        if "unitEvidence" in item.get("cost", {}):
            page, excerpt = item["cost"]["unitEvidence"]
            notes[page].add(excerpt)

    if "sheets" in doc:
        verify_workbook(raw, doc, cells, notes)
        return sum(len(v) for v in cells.values())

    with fitz.open(stream=raw, filetype="pdf") as pdf:
        require(not pdf.needs_pass, ("Protected report", code))
        for number in sorted(set(cells) | set(notes)):
            require(1 <= number <= len(pdf), ("Page", code, number))
            page = pdf[number - 1]
            grid = table(page)
            for index, original in cells[number]:
                require(0 <= index < len(grid) and original == grid[index][4],
                        ("Source cell", code, doc["sha256"], number, index))
            if notes[number]:
                texts = list(excerpts(page, grid))
                for note in notes[number]:
                    require(note and any(note in text for text in texts), ("Printed note", code, number, note))
    return sum(len(v) for v in cells.values())


def verify(plan_path, archive):
    require(fitz.VersionBind == "1.23.6", "Reproduce with PyMuPDF==1.23.6")
    plan = json.loads(plan_path.read_bytes())
    require(plan["schemaVersion"] == 1, "Unknown schema")
    reports = projects = cells = workbooks = 0
    for entry in plan["municipalities"]:
        code = entry["code"]
        require(re.fullmatch(r"[0-9]{5}", code), "Municipality code")
        raw = (plan_path.parent / "price-relief" / (code + ".json")).read_bytes()
        require(sha256(raw).hexdigest() == entry["rowsSha256"], ("Input", code))
        city = json.loads(raw)
        require(city["code"] == code and len(city["projects"]) == entry["records"], ("Project count", code))
        groups = defaultdict(list)
        for item in city["projects"]:
            for part in [item, *item.get("related", [])]:
                groups[part["source"]].append(part)
        require(sorted(groups) == list(range(len(city["documents"]))), ("Report count", code))
        for index, doc in enumerate(city["documents"]):
            cells += verify_report(doc, code, groups[index], archive)
            reports += 1
            workbooks += int("sheets" in doc)
        projects += len(city["projects"])
    print(f'{len(plan["municipalities"])} municipalities, {reports - workbooks} PDFs, {workbooks} workbooks, '
          f'{projects} projects, {cells} source cells')


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    verify(args.plan, args.archive)
