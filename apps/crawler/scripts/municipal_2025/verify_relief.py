"""Replay municipal report inputs against archived files or captured public text.

Use the parent of the named archive batches, or a flat directory of <sha256>.bin
files. Text offsets count Unicode code points after NFKC and whitespace removal.
Image-only transcriptions require human review. Their source page is pinned here
by both the file and its rendered pixel hash.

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
    for field in ("name", "implementer", "parentName", "otherName", "number", "department", "allocation", "repeatedAmount"):
        if field in item:
            yield item[field]
    for field in ("overview", "results", "dates"):
        yield from item.get(field, [])
    for rating in item.get("ratings", []):
        yield rating["value"]
    if "cost" in item:
        yield item["cost"]["value"]
        yield item["cost"]["heading"]
        for field in ("yearColumn", "phase", "totalLabel", "annualRow"):
            if field in item["cost"]:
                yield item["cost"][field]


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
            # The nationwide prevention survey has one row per municipality.
            # Only the first 35 columns contain the reviewed activities and counts.
            survey = title == "市町村Ⅱ" and doc["sourceUrl"] == "https://www.mhlw.go.jp/content/12300000/001730266.xlsx"
            max_row, max_col = (1751, 35) if survey else (600, 360)
            for row in workbook[title].iter_rows(max_row=max_row, max_col=max_col):
                for cell in row:
                    if cell.value is not None:
                        values[cell.coordinate] = value_string(cell.value)
            for address, original in cells[number]:
                require(original == values.get(address), ("Source cell", doc["sha256"], title, address))
            for note in notes[number]:
                require(note and any(note in norm(value) for value in values.values()), ("Note", title, note))
    finally:
        workbook.close()


def verify_text(page, cells, notes, location):
    compact = norm(page)
    for index, value in cells:
        require(type(index) is int and 0 <= index < len(compact)
                and norm(value) and compact.startswith(norm(value), index),
                ("Source text", location, index, value[:32]))
    for note in notes:
        require(note and note in compact, ("Printed note", location, note))


def verify_report(doc, code, items, archive, municipality_name=None):
    captured = doc.get("hashBasis") == "document-text"
    magic = b"PK\x03\x04" if "sheets" in doc else b"%PDF"
    raw = read_raw(archive, doc, b"" if captured else magic)
    ledger = receipts(archive / doc["archive"])
    if ledger is not None:
        receipt = ledger[doc["sourceUrl"], doc["sha256"]]
        source = receipt["source"]
        require(receipt.get("hashBasis") == doc.get("hashBasis"), ("Digest basis", code))
        if source["municipalityCode"] != code:
            # A municipality may host a joint report. Bind every project to the named
            # implementer on its summary page before replaying the original PDF.
            require(not captured and "sheets" not in doc and doc.get("locator") == "text"
                    and municipality_name and items and all(
                        item.get("implementer") and item["implementer"][0] == item["name"][0]
                        and norm(item["implementer"][2]) == norm(municipality_name)
                        for item in items), ("Joint report implementer", code))
        require(source["title"] == doc["title"]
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
        for page, index, value, *offset in locations(item):
            if offset:
                require(len(offset) == 1 and type(offset[0]) is int and offset[0] >= 0
                        and "locator" not in doc and "sheets" not in doc, ("Table excerpt", code, page))
                cells[page].add((index, value, offset[0]))
            else:
                cells[page].add((index, value))
        if "unitEvidence" in item.get("cost", {}):
            page, excerpt = item["cost"]["unitEvidence"]
            notes[page].add(excerpt)

    if captured:
        require(doc.get("locator") == "text" and "sheets" not in doc, ("Text format", code))
        pages = raw.decode("utf-8").split("\f")
        if doc.get("format") == "html":
            require(len(pages) == 1, ("HTML pagination", code))
        for item in items:
            cost = item.get("cost", {})
            if "annualRow" in cost:
                p, index, row = cost["annualRow"]
                start, pos, name = item["name"]
                require(1 <= start <= p <= min(len(pages), start + 2), ("Annual table pages", code, p))
                body = "".join(map(norm, pages[start - 1:p]))
                end = len(body) - len(norm(pages[p - 1])) + index
                section = body[pos:end]
                require(section.startswith(norm(name)) and "事業名" not in section
                        and "年度予算額(千円)決算額(千円)" in section
                        and any(line.startswith(row) for line in pages[p - 1].splitlines()),
                        ("Annual expense table", code, p))
        for number in sorted(set(cells) | set(notes)):
            require(1 <= number <= len(pages), ("Captured page", code, number))
            verify_text(pages[number - 1], cells[number], notes[number], (code, number))
        return sum(len(v) for v in cells.values())

    if "sheets" in doc:
        verify_workbook(raw, doc, cells, notes)
        return sum(len(v) for v in cells.values())

    with fitz.open(stream=raw, filetype="pdf") as pdf:
        require(not pdf.needs_pass, ("Protected report", code))
        for number in sorted(set(cells) | set(notes)):
            require(1 <= number <= len(pdf), ("Page", code, number))
            page = pdf[number - 1]
            if doc.get("locator") == "text":
                for item in items:
                    if "implementer" in item and item["implementer"][0] == number:
                        body = norm(page.get_text())
                        entity = item["implementer"]
                        require("交付金事業者名" in body and item["name"][1] + len(norm(item["name"][2])) == entity[1]
                                and norm(entity[2]) == norm(municipality_name), ("Implementer cell", code, number))
                verify_text(page.get_text(), cells[number], notes[number], (code, number))
                continue
            if doc.get("locator") == "image":
                image = page.get_pixmap(dpi=144)
                require(sha256(image.samples).hexdigest() == doc["pageImages"][str(number)],
                        ("Rendered page", code, number))
                # Scanned tables can have a separate unit caption on the same page verified above.
                require(all(note in {"(円)", "単位:円", "単位:千円"} for note in notes[number])
                        and all(value.strip() for _, value in cells[number]), ("Unverified image note", code, number))
                continue
            grid = table(page)
            for item in items:
                cost = item.get("cost", {})
                if cost and cost["heading"][:2] == cost["value"][:2] and cost["value"][0] == number:
                    _, idx, heading, start = cost["heading"]
                    end = cost["value"][3]
                    require(norm(heading) == "決算額" and norm(grid[idx][4][start:end]) in ("決算額", "決算額:"),
                            ("Inline actual expense", code, number, idx))
                if "totalLabel" in cost and cost["value"][0] == number:
                    first = cost["heading"][1]
                    total = cost["totalLabel"][1]
                    if cost["totalLabel"][2] == "事業費合計":
                        require(0 <= first < cost["value"][1] < total < len(grid)
                                and re.fullmatch(r"令和[67]年度\(実績\)", norm(grid[first][4])),
                                ("Actual fiscal year", code, number))
                        continue
                    require(0 <= first < total < len(grid) and norm(grid[first][4]) == "歳出内訳"
                            and norm(grid[total][4]) == "計" and total + 1 == cost["value"][1]
                            and all(norm(c[4]) != "計" for c in grid[first:total]), ("Expense subtotal", code, number))
            for index, original, *offset in cells[number]:
                location = ("Source cell", code, doc["sha256"], number, index)
                require(0 <= index < len(grid), location)
                source = grid[index][4]
                if offset:
                    start = offset[0]
                    end = start + len(original)
                    if re.fullmatch(r"[0-9,]+(?:千?円)?", norm(original)):
                        require(not re.search(r"[0-9,０-９，]\Z", source[:start])
                                and not re.match(r"[0-9,０-９，]", source[end:]), location)
                    source = source[start:end]
                require(original and original == source, location)
            if notes[number]:
                texts = list(excerpts(page, grid))
                for note in notes[number]:
                    require(note and any(note in text for text in texts), ("Printed note", code, number, note))
    return sum(len(v) for v in cells.values())


def verify(plan_path, archive):
    require(fitz.VersionBind == "1.23.6", "Reproduce with PyMuPDF==1.23.6")
    plan = json.loads(plan_path.read_bytes())
    require(plan["schemaVersion"] == 1, "Unknown schema")
    series = plan.get("series", "price-relief")
    require(series in ("price-relief", "municipal-reports", "municipal-results"), "Report series")
    reports = projects = cells = workbooks = captures = images = 0
    for entry in plan["municipalities"]:
        code = entry["code"]
        require(re.fullmatch(r"[0-9]{5}", code), "Municipality code")
        raw = (plan_path.parent / series / (code + ".json")).read_bytes()
        require(sha256(raw).hexdigest() == entry["rowsSha256"], ("Input", code))
        city = json.loads(raw)
        require(city["code"] == code and len(city["projects"]) == entry["records"], ("Project count", code))
        groups = defaultdict(list)
        for item in city["projects"]:
            for part in [item, *item.get("related", [])]:
                if "resultsSource" in part:
                    other = part["resultsSource"]
                    require(city["documents"][other]["reportYear"] == part["year"], ("Results year", code))
                    groups[other].append({"results": part["results"]})
                    part = {**part, "results": []}
                groups[part["source"]].append(part)
        require(sorted(groups) == list(range(len(city["documents"]))), ("Report count", code))
        for index, doc in enumerate(city["documents"]):
            cells += verify_report(doc, code, groups[index], archive, city.get("name"))
            reports += 1
            workbooks += int("sheets" in doc)
            captures += int(doc.get("hashBasis") == "document-text")
            images += int(doc.get("locator") == "image")
        projects += len(city["projects"])
    print(f'{len(plan["municipalities"])} municipalities, {reports - captures - workbooks} PDFs '
          f'({images} image transcriptions), {workbooks} workbooks, {captures} text captures, '
          f'{projects} projects, {cells} source references')


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    verify(args.plan, args.archive)
