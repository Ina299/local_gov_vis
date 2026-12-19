"""Match individual 2025 evaluation sheets to their printed account field.

With PyMuPDF 1.23.6, run from the repo root. Pass one or more directories
containing the evaluation PDFs, named by SHA-256 (.bin or .pdf), or their
original filenames. A source is read only after checking its pinned digest.
The Chitose account statement is separately reviewed because its text is
stored as drawing paths and the evaluation list has no account column.
"""
import argparse
import hashlib
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path

import fitz

CITIES = ["08205", "11243", "14100", "20202"]


def compact(value):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value)).replace("−", "-")


def sheet_pages(code, pages):
    found = []
    for number, text in enumerate(pages, 1):
        if code == "14100":
            if "歳出予算科目" not in text:
                continue
            labels = [x.strip() for x in text.splitlines() if x.strip().endswith("会計") and len(x.strip()) < 25]
        elif code == "20202":
            labels = [x.strip() for x in text.splitlines()
                      if re.search(r"会計(?:（.{1,12}）)?$", x.strip()) and x.strip() != "会計" and len(x) < 23]
        else:
            if "事務事業評価シート" not in compact(text):
                continue
            labels = re.findall(r"(?:\n会計区分|\n会計)\n([^\n]+)", text)
        if len(labels) == 1:
            found.append((number, compact(text), labels[0]))
    return found


def locate(code, record, candidates):
    name = compact(record["name"])
    dept = compact((record["dept"] or "").split("歳出予算科目")[0])
    if code == "08205":
        name = re.sub(r"\((小|中)学校費\)$", "", name)
    matches = [(k, p, label) for k, p, label in candidates if name in p]
    if record["page"]:
        matches = [m for m in matches if m[0] == record["page"]]
    elif code == "11243":
        matches = [m for m in matches if record["code"] in m[1]]
    else:
        matches = [m for m in matches if dept in m[1]]
    if len(matches) > 1:
        amount = next(x for year, x in record["amounts"] if year == 2025)
        matches = [m for m in matches if f"{int(amount):,}" in m[1]]
    if len(matches) != 1:
        raise ValueError((code, record["name"], record["page"], len(matches)))
    k, text, label = matches[0]
    return k, label


def read_source(folders, evidence):
    digest = evidence["sha256"]
    for folder in folders:
        for name in (digest + ".pdf", digest + ".bin", evidence["sourceUrl"].split("/")[-1]):
            path = folder / name
            if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == digest:
                with fitz.open(path, filetype="pdf") as pdf:
                    return [page.get_text() for page in pdf]
    raise FileNotFoundError(digest)


def collect(folders):
    public = Path("apps/web/public")
    index = json.loads((public / "evaluations-index.json").read_text("utf8"))
    datasets = {m["municipalityCode"]: m["datasetPath"] for m in index["municipalities"]}
    results = {}
    for code in CITIES:
        records = json.loads((public / datasets[code]).read_text("utf8"))["projects"]
        sources = {}
        matches = {}
        for project in records:
            amounts = [(a["fiscalYear"], a["amountYen"] // 1000) for a in project["amounts"]
                       if a["kind"] == "actual" and a["amountYen"] is not None]
            if not any(year == 2025 for year, _ in amounts):
                continue
            evidence = project["evidence"][0]
            digest = evidence["sha256"]
            if digest not in sources:
                sources[digest] = sheet_pages(code, read_source(folders, evidence))
            record = dict(name=project["projectName"], code=project["projectCode"], dept=project["department"],
                          page=evidence["page"], amounts=amounts)
            page, label = locate(code, record, sources[digest])
            if page in matches.setdefault(digest, {}):
                raise ValueError("Duplicate sheet")
            matches[digest][page] = [project["id"], page, label]
        results[code] = {digest: list(m.values()) for digest, m in matches.items()}
        print(code, Counter(r[2] for rows in results[code].values() for r in rows))
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directories", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    text = json.dumps(collect(args.directories), ensure_ascii=False, separators=(",", ":"))
    args.output.write_bytes((text + "\n").encode("utf8"))
