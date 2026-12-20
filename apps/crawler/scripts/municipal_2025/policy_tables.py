"""Annual programme and policy tables with separate outputs and self-assessment."""
from collections import Counter
import re

from core import norm, number, record, require


def yokkaichi(pages):
    # 取組番号の枝番は担当課ごとの独立した報告。No.36 は施設の指定管理料、
    # No.43 は図書費の一部等で、いずれも当該事業の額を特定できない。
    require(len(pages) == 44, "四日市市こども計画 資料2")
    cols = (18, 48, 145, 284, 500, 556, 586, 727, 789)
    ids, grades = set(), Counter()
    groups = {"65": ["・居宅介護", "・短期入所", "・日中一時支援"],
              "234": ["住み替え", "近居"]}
    for page, (_, grid) in enumerate(pages, 1):
        rows = {}
        for x, top, _, bottom, text in grid:
            if round(x) in cols:
                group = rows.setdefault((top, bottom), {})
                require(round(x) not in group, ("四日市市 列重複", page, top))
                group[round(x)] = text
        lines = [row for row in rows.values() if 48 in row]
        header = lines[0]
        require(norm(header[48]) == "取組・事業" and norm(header[500]) == "R7決算額(千円)" and
                norm(header[556]) == "R7評価" and norm(header[284]).startswith("R7取組結果(実績)"), page)
        for row in lines[1:]:
            require(tuple(row) == cols, (page, list(row)))
            seq, title, summary, results, raw, grade, future, office, _ = row.values()
            require(re.fullmatch(r"[1-9]\d*(?:-[1-3])?", seq) and seq not in ids, (page, seq))
            require(grade in ("A", "B", "C", "D"), (page, grade))
            ids.add(seq)
            grades[grade] += 1
            note = None
            breakdown = None
            if seq in groups:
                # 欄内で金額が費目別に排他的に列記された2事業だけを加算。
                parts = re.findall(r"([^:0-9,]+):([0-9,]+)", norm(raw))
                require([k for k, _ in parts] == groups[seq] and
                        "".join(k + ":" + v for k, v in parts) == norm(raw), seq)
                value = f"{sum(number(v) for _, v in parts):,}"
                breakdown = raw
                note = "当年度決算欄に列挙された内訳の合計。各内訳は別途加算しません。"
            elif seq == "218":
                require(raw.startswith("0\n(R7は在庫の"), seq)
                value = "0"
            elif seq in {"36", "43"}:
                value = None
                note = "他の経費を含むため、この事業に限った決算額は集計対象外です。"
            elif raw in ("ー", "指定管理者事業", "各事業費に含む", "福祉総務課と共\n同して対応"):
                value = None
            else:
                value = raw
            item = record(page, title.replace("\n", ""), office.replace("\n", ""), value,
                          label="R7決算額", code=seq, activities=summary, outcomes=results,
                          ratings=[("R7評価", grade)], extra=(future, "R8の取組に向けた方向性"), note=note)
            if breakdown:
                item["actualBreakdown"] = breakdown
            elif value != raw:
                item["repeated"] = [(raw, "R7決算額（千円）原欄")]
            yield item
    require({int(i.split("-")[0]) for i in ids} == set(range(1, 236)), "四日市市の事業番号")
    require(grades == {"A": 4, "B": 246, "C": 2, "D": 2}, "四日市市 R7評価")


def hirosaki(pages):
    # 様式3の計画事業だけを扱う。冒頭のリーディングプロジェクトでの再掲、
    # 施策全体の評価と計画事業合計は除く。決算欄に金額単位の明記がない。
    require(len(pages) == 479 and "令和8年度" in norm("".join(q[4] for q in pages[0][0])), "弘前市")
    projects, policies = {}, set()
    previous = None
    for n, (_, grid) in enumerate(pages, 1):
        if n < 44:
            continue
        marks = [(x, y, z, b, norm(t)) for x, y, z, b, t in grid
                 if norm(t) in ("活動結果", "活動結果活動結果")]
        if not marks:
            continue
        field, = [t for x, y, z, b, t in grid if x < 215 and y < 76 and z > 190
                  and re.match(r"^\d+[一-龠ぁ-んァ-ヶ]", norm(t))]
        policy, = [t for x, y, z, b, t in grid if x < 196 and y < 100 and z-x > 228
                   and re.match(r"^\d+\)", norm(t))]
        policies.add((field, policy))
        if not any(norm(t) == "3か年の総括" for *_, t in grid):
            require(previous == (field, policy, n-1), ("継続表", n))
        previous = field, policy, n
        # 主管課は施策の所管。計画事業ごとの担当課としては使わない。
        office_box, = [(z, y) for _, y, z, _, t in grid if norm(t) == "主管課名"]
        dept, = [t for x, y, z, b, t in grid if (x, y) == office_box]
        for left, top, right, bottom, label in marks:
            # PDF 144ページの「活動結果」見出しだけが上下二つの事業でつながる。
            results = [(y, t) for x, y, z, b, t in grid if x == right and top <= y < bottom]
            require(len(results) == label.count("活動結果"), (n, top))
            for y, description in results:
                # 番号と事業名の開始高さが数ポイント異なる継続ページがある。
                texts = sorted((x, t) for x, a, z, b, t in grid
                               if a < y+20 < b and abs(a-y) <= 18 and norm(t) != "施策に紐づく計画事業" and
                               (43 < x < 171 and 64 < z < 248 or x > right))
                seq, title, kind, grade = [t for _, t in texts]
                require(norm(seq).isdigit() and norm(kind) in ("評価", "成果")
                        and grade in ("◎", "○", "△"), (n, y, title))
                key = norm(title).replace("(再掲)", "")
                projects.setdefault(key, []).append((n, title.replace("\n", ""), description,
                                                      field, policy, dept, grade))
    require(len(policies) == 80 and sum(map(len, projects.values())) == 497, "弘前市の施策数と延べ事業行")
    for entries in projects.values():
        entries.sort(key=lambda v: "再掲" in v[1])
        page, title, result, *_ = entries[0]
        require("再掲" not in title, title)
        row = record(page, title, None, None, label="計画事業", unit=None, outcomes=result)
        quotes = []
        for i, (at, name, text, field, policy, department, grade) in enumerate(entries):
            caption = field + " " + policy
            quotes.append((department, caption + "（施策の主管課）", at))
            if i:
                quotes.extend([(name, "同名事業の関連記載", at), (text, caption + "（活動結果）", at)])
            row["ratings"].append((caption + "（3か年の総括）", grade, at))
        if len(entries) > 1:
            row["note"] = "複数の施策に載る同名の事業をまとめ、評価は施策別に掲載しています。"
        row["repeated"] = quotes
        yield row
