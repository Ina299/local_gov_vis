"""2025年度の主要施策成果説明書などの、照合済みの事業別決算欄。"""
import re

from core import cell, has, norm, number, optional, record, require, special, total


def honjo(pages):
    """2段組の各段を単独で検算。同じ見出しで金額表のない続きページは除く。"""
    require(len(pages) == 210 and "令和7年度" in "".join(norm(t[4]) for t in pages[0]), "本庄市")
    for n, page in enumerate(pages[8:194], 9):
        for dx in (0, 421):
            half = [(x - dx, y, r - dx, b, t) for x, y, r, b, t in page if dx < x < dx + 421]
            anchors = [s[1] for s in half if norm(s[4]) == "支出済額"]
            if not anchors:
                continue
            y, = anchors

            def at(x0, x1, a, b):
                return cell(half, x0, x1, y + a, y + b)

            name = at(100, 398, -37, -21)
            dept = at(13, 405, -90, -65)
            code = optional(at(100, 180, -62, -48))
            account = norm(at(227, 392, -63, -50))
            require(name and dept and (not code or re.fullmatch(r"[0-9]{8}", code)) and
                    (account == "一般会計" or account.endswith("特別会計")), (n, name, dept, code, account))
            require(has(half, "(単位:円)") and has(half, "予算事業名"), (n, name, "表頭"))
            budget, raw, carry, unused = (at(l, r, 7, 21) for l, r in
                                          [(20, 135), (135, 234), (234, 320), (320, 400)])
            require(number(budget) == sum(number(v) for v in (raw, carry, unused) if v),
                    (n, name, budget, raw, carry, unused))
            parts = [t[4] for t in half if y + 32 < t[1] < y + 45]
            require(total(parts, raw), (n, name, parts, raw))
            start, = [s[1] for s in half if norm(s[4]) == "事業の概要"]
            end, = [s[1] for s in half if norm(s[4]) == "事業の詳細説明"]
            summary = cell(half, 20, 399, start + 5, end - 2)
            yield record(n, name, dept, raw, code=code, account=special(account), unit="円",
                         label="支出済額", activities=summary)



def kuwana(pages):
    require(len(pages) == 110, "桑名市")
    for n, p in enumerate(pages[21:], 22):
        require(has(p, "中事業") and has(p, "令和7年度決算額") and
                has(p, "事業費(単位:千円)※繰越含む"), n)
        title, = [norm(t[4]) for t in p if "決算成果報告書" in t[4] and t[1] < 70]
        account = re.fullmatch("令和7年度決算成果報告書【(.+会計)】", title)
        require(account, title)
        name = cell(p, 136, 320, 102, 132)
        dept = cell(p, 423, 548, 43, 75)
        raw = cell(p, 313, 424, 561, 578)
        parts = [cell(p, 313, 424, y - 6, y + 7) for y in (586, 607, 628, 649, 670)]
        require(dept and total(parts, raw), (n, name, dept, parts, raw))
        yield record(n, name, dept, raw, account=special(account[1]), label="令和７年度決算額",
                     purpose=cell(p, 62, 535, 224, 287),
                     activities=cell(p, 62, 535, 300, 405),
                     outcomes=cell(p, 62, 535, 418, 522))



def inami(pages):
    """当年度決算額を採用。上部の事業費は複数の予算科目に分かれることがある。"""
    require(len(pages) == 81, "稲美町")
    for n, (p, grid) in enumerate(pages[3:78], 4):
        if n in (43, 44, 46):
            require(not has(p, "当年度"), n)
            continue
        header = norm(cell(p, 45, 356, 70, 98))
        dept = cell(p, 403, 549, 70, 98)
        require(header.startswith("事業名") and dept and has(p, "当年度"), (n, header, dept))
        name = header[3:]
        y, = [s[1] for s in p if norm(s[4]) == "決算額" and s[1] > 730 and s[0] < 100]
        raw = cell(p, 148, 251, y - 5, y + 5)
        unit = cell(p, 251, 272, y - 5, y + 5)
        require(norm(unit) == "円", (n, raw, unit))
        ends = {10: 245, 60: 191, 69: 191}
        bottom = ends.get(n, 145)
        parts = [s[4].rstrip(" 円") for s in p if 432 < (s[0]+s[2])/2 < 515
                 and 120 <= s[1] < bottom and re.fullmatch(r"[0-9,]+(?: *円)?", s[4])]
        require(total(parts, raw), (n, parts, raw))
        anchor, = [s for s in grid if norm(s[4]) == "事業目的"]
        purpose, = [clean(t[4]) for t in grid if abs(t[0] - anchor[2]) < 2 and abs(t[1] - anchor[1]) < 2]
        yield record(n, name, dept, raw, unit="円", label="当年度決算額", purpose=purpose)


def gotsu(pages):
    """一般会計の個票のみ。巻末にある会計全体の決算は事業に含めない。"""
    require(len(pages) == 217, "江津市")
    for n, p in enumerate(pages[20:210], 21):
        anchors = [s[1] for s in p if 90 < s[0] < 141 and s[1] < 145 and norm(s[4]) == "事業費"]
        if not anchors:
            require(not has(p, "担当部署"), n)
            continue
        y, = anchors
        account = cell(p, 429, 547, y - 72, y - 59)
        name = cell(p, 123, 359, y - 74, y - 43)
        dept = cell(p, 135, 250, y - 39, y - 23)
        require(has(p, "事業名") and has(p, "担当部署") and norm(account) == "一般会計" and dept,
                (n, name, dept, account))
        raw = cell(p, 214, 318, y - 5, y + 6)
        unit = cell(p, 318, 335, y - 5, y + 6)
        parts = [t[4] for t in p if 209 <= (t[0] + t[2])/2 < 318 and y + 8 < t[1] < y + 90]
        require(norm(unit) == "円" and total(parts, raw), (n, name, parts, raw, unit))
        yield record(n, name, dept, raw, unit="円", account=special("一般会計"),
                     label="事業費", purpose=cell(p, 353, 544, y - 9, y + 91))


def ujitawara(pages):
    require(len(pages) == 65, "宇治田原町")
    labels = {54: "国民健康保険特別会計", 57: "後期高齢者医療特別会計",
              59: "水道事業会計", 61: "下水道事業会計"}
    account = None
    for n, p in enumerate(pages[1:], 2):
        if n in labels:
            require(labels[n] in norm(cell(p, 0, 860, 0, 600)), n)
            account = special(labels[n])
            continue
        require(has(p, "事業の名称") and has(p, "予算現額(千円)"), n)
        for y in (s[1] for s in p if norm(s[4]) == "決算額(円)"):
            name = cell(p, 58, 185, y + 13, y + 66)
            dept = cell(p, 726, 806, y + 12, y + 66)
            raw = cell(p, 274, 382, y + 13, y + 44)
            require(dept and name and raw, (n, name, dept, raw))
            category = cell(p, 35, 805, y - 37, y - 8)
            require(norm(category).startswith("(款)"), (n, category))
            # 最初の文だけを抜き出し、表組みの「内容」や補助区分は連結しない。
            paragraph = cell(p, 383, 726, y + 10, y + 77)
            first, dot, _ = paragraph.partition("。")
            yield record(n, name, dept, raw, unit="円", account=account, label="決算額",
                         outcomes=first + dot if dot else None, extra=[category, "款・項・目"])


TABLES = {"01235", "28381", "01555", "05202", "11342", "21521", "10421"}


def rows(grid):
    result = {}
    for x, y, r, b, text in grid:
        result.setdefault(y, []).append((x, y, r, b, text))
    return result


def clean(t):
    return t.replace("\n", "").strip()


def engaru(pages):
    require(len(pages) == 281 and has(pages[6][0], "一般会計"), "遠軽町")
    for n, (p, grid) in enumerate(pages[7:274], 8):
        if n in (56, 57):
            require(not has(p, "事業名"), n)
            continue
        require(has(p, "支出済額") and has(p, "(単位:円)") and has(p, "事業名"), n)
        name = cell(p, 480, 773, 73, 112)
        dept = cell(p, 292, 426, 73, 112)
        line, = [[clean(k[4]) for k in row] for y, row in rows(grid).items() if 162 < y < 170]
        require(len(line) == 12, (n, line))
        budget, raw, carry, unused = line[4:8]
        require(number(budget) == sum(number(v) for v in (raw, carry, unused)), (n, line))
        require(total(line[8:], raw), (n, line))
        summary = cell(p, 81, 774, 213, 265)
        yield record(n, name, dept, raw, label="支出済額", unit="円",
                     account=special("一般会計"), activities=summary)


def noshiro(pages):
    require(len(pages) == 71, "能代市")
    for n in range(18, 55, 2):
        p, grid = pages[n-1]
        require(has(p, "事業名") and has(p, "決算額") and has(p, "一般財源"), n)
        require("単位:千円" in norm(cell(pages[18][0], 0, 600, 0, 150)), (n, "単位"))
        for row in rows(grid).values():
            line = [clean(k[4]) for k in row if k[0] > 190]
            if len(line) < 4:
                continue
            name, raw, specific, general = line
            require(total([specific, general], raw), (n, line))
            # 見開きの次頁にある「事業説明」は上下両方の罫線が対応する行だけを結びつける。
            left = next(t for t in row if t[0] > 190)
            matches = [t for t in pages[n][1] if 58 < t[0] < 68 and t[2] > 510 and
                       abs(t[1] - left[1]) < 2 and abs(t[3] - left[3]) < 2]
            item = record(n, name, None, raw, label="決算額")
            if len(matches) == 1:
                item.update(activities=matches[0][4], activities_page=n+1)
            yield item


def ranzan(pages):
    """同一課・同一事業名の再掲をまとめ、異なる決算額を合算しない。"""
    by_name = {}
    for row in ranzan_entries(pages):
        key = norm(row["name"]), norm(row["department"])
        by_name.setdefault(key, []).append(row)
    for copies in by_name.values():
        first = next((v for v in copies if v["actual"]), copies[0])
        values = {number(t["actual"]) for t in copies if t["actual"]}
        if len(copies) > 1:
            note = "複数の施策に再掲。"
            first["repeated"] = [[t["name"] + (" " + t["actual"] if t["actual"] else ""), "同名・同課の掲載箇所", t["page"]]
                                 for t in copies if t is not first]
            if len(values) > 1:
                require(values == {437, 438} and first["name"] == "交通安全施策推進事業", first)
                first["extra"] = [first["actual"], "決算額（再掲箇所と不一致）"]
                first["actual"] = None
                note += "決算額が掲載箇所によって異なるため、金額の集計対象外。"
            first["note"] = note
        yield first


def ranzan_entries(pages):
    require(len(pages) == 100, "嵐山町")
    for n, (p, grid) in enumerate(pages[6:], 7):
        if not has(p, "事務事業名"):
            continue
        require(has(p, "事業費") and has(p, "R7"), n)
        lines = list(rows(grid).values())
        for i, row in enumerate(lines):
            if not any(norm(t[4]) == "R7" and t[0] > 470 for t in row):
                continue
            line = [clean(t[4]) for t in row]
            require(len(line) == 8 and list(map(norm, line[-5:])) == ["R3", "R4", "R5", "R6", "R7"], (n, line))
            _, name, dept = line[:3]
            actual = [clean(t[4]) for t in lines[i+1] if t[0] > 470]
            require(len(actual) == 1, (n, name, actual))
            yield record(n, name, dept, optional(actual[0]), label="事業費 R7 決算額")



def mitake(pages):
    require(len(pages) == 67, "御嵩町")
    for n, (p, grid) in enumerate(pages[2:66], 3):
        if n in (10, 11, 12, 15):
            continue
        heads = [[k[0] for k in row] for row in rows(grid).values()
                 if any(norm(k[4]) == "7年度決算額" for k in row)]
        require(len(heads) == 1 and len(heads[0]) == 6 and has(p, "(単位:円)"), (n, heads))
        left, project, comment, current, prev, right = heads[0]
        top, = [k[1] for k in grid if norm(k[4]) == "7年度決算額"]
        for y, row in rows(grid).items():
            actual = [clean(t[4]) for t in row if abs(t[0] - current) < 1.8]
            if y <= top or not actual or norm(actual[0]) == "7年度決算額":
                continue
            raw, = actual
            name, = [clean(t[4]) for t in row if abs(t[0] - project) < 1.8]
            info = [clean(t[4]) for t in row if abs(t[0] - comment) < 1.8]
            require(raw, (n, name, raw, info))
            yield record(n, name, None, optional(raw), label="７年度決算額", unit="円",
                         outcomes=info[0] if len(info) == 1 else None)



def nakanojo(pages):
    """一般会計「予算の執行（単位：円）」の左右それぞれの事業名称・決算額。"""
    require(len(pages) == 73 and has(pages[32][0], "1)一般会計"), "中之条町")
    dept = None
    for n, (p, grid) in enumerate(pages[32:64], 33):
        order = list(rows(grid).items())
        sections = sorted((t[1], norm(t[4])) for t in p if norm(t[4]).startswith("☆"))
        for i, (y, row) in enumerate(order):
            header = [norm(t[4]) for t in row]
            if header[:2] != ["事業名称", "決算額"]:
                continue
            if not any("単位:円" in norm(t[4]) and 0 <= y - t[1] < 70 for t in p):
                continue
            last = next((v for top, v in reversed(sections) if top < y), dept)
            label = re.search(r"\(([^()]+)\)$", last or "")
            for j in range(0, len(row)-1, 2):
                if header[j:j+2] != ["事業名称", "決算額"]:
                    continue
                x1, x2 = row[j][0], row[j+1][0]
                bottom = row[j][3]
                for start, line in order[i+1:]:
                    if start - bottom > 1.8:
                        break
                    cells = [t for t in line if abs(t[0]-x1) < 1.8 or abs(t[0]-x2) < 1.8]
                    if len(cells) != 2 or norm(cells[1][4]) == "決算額":
                        break
                    name, raw = (clean(t[4]) for t in cells)
                    bottom = cells[-1][3]
                    require(not re.fullmatch("合?計|小計", norm(name)), (n, name))
                    if (n, raw) in {(53, "24.490.777"), (64, "8,389102")}:
                        yield record(n, name, label[1] if label else None, None, unit="円",
                                     label="決算額", account=special("一般会計"),
                                     extra=[raw, "決算額（区切りが他欄と異なる）"],
                                     note="原表の金額の表記が異なるため集計対象外。")
                        continue
                    yield record(n, name, label[1] if label else None, raw, unit="円",
                                 label="決算額", account=special("一般会計"))
        if sections:
            dept = sections[-1][1]


def goka(pages):
    """各課の一覧を除き、事業票の決算額（円）を採用。隣の【対前年度比】は除く。"""
    require(len(pages) == 77, "五霞町")
    for n, p in enumerate(pages[30:73], 31):
        if n == 46:
            require(has(p, "事業名") and has(p, "決算額"), n)
            for i, (ny, cy) in enumerate([(74, 141), (87, 155), (101, 168)], 1):
                name = norm(cell(p, 109, 336, ny - 4, ny + 4))
                cost = norm(cell(p, 106, 204, cy - 4, cy + 4))
                require(name.startswith(str(i)) and cost.startswith(str(i)) and cost.endswith("円"),
                        (n, name, cost))
                yield record(n, name[1:].split("(125ページ)")[0], cell(p, 395, 575, 40, 60),
                             cost[1:-1], unit="円", label="決算額")
            continue
        if "対前年度比" not in norm(cell(p, 125, 320, 130, 161)):
            continue
        require(has(p, "事業名") and has(p, "決算額"), n)
        name = cell(p, 109, 337, 69, 91)
        name = re.sub(r"[（(][\d、・～~ 　]+ページ[)）]$", "", name).strip()
        dept = cell(p, 304, 574, 45, 68)
        cost, = [s[4].split("【")[0].strip() for s in p
                 if 105 < s[0] < 151 and 113 <= s[1] < 144 and re.match(r"[0-9,]+円", norm(s[4]))]
        require(cost.endswith("円") and dept, (n, name, dept, cost))
        purpose = cell(p, 38, 338, 190, 262)
        if not purpose.endswith("。"):
            purpose = None
        yield record(n, name, dept, cost[:-1], unit="円", label="決算額", purpose=purpose)



def ishikari(pages):
    """学校教育部。括弧内は前年度。各支出の財源内訳を照合する。"""
    require(len(pages) == 56, "石狩市")
    separate = {
        (46, 1): "教育振興会拠出金", (46, 2): "中学校体育連盟補助金",
        (46, 3): "中学校文化関係コンクール等参加費補助金",
        (49, 0): "学力向上推進事業費", (49, 1): "外部指導者活用事業費",
        (49, 2): "外部指導者活用交付金", (49, 3): "部活動地域展開事業",
    }
    for n, (_, grid) in enumerate(pages[45:52], 46):
        require(any(norm(t[4]) == "(千円)決算額" for t in grid), n)
        entries = [k for k in grid if k[1] > 85 and 287 < k[0] < 300 and k[2] > 390]
        for j, (_, y, _, bottom, val) in enumerate(entries):
            def col(x):
                parts = [clean(t[4]) for t in grid if abs(t[0]-x) < 1.5 and t[1] <= y < t[3]]
                require(len(parts) == 1, (n, j, x, parts))
                return parts[0]

            dept, name, desc, result = (col(x) for x in (31, 52, 155, 574))
            if (n, j) in separate:
                name = separate[n, j]
            else:
                name = re.sub(r"^[（(][0-9０-９・]+[)）]", "", name)
            require(norm(name) in norm(col(52)+desc), (n, name))
            raw = re.split("[（(]", clean(val))[0].strip()
            upper = entries[j+1][1] if j+1 < len(entries) else 550
            parts = [clean(t[4]) for t in grid if 350 < t[0] < 376 and bottom - .5 <= t[1] < upper]
            require(total(parts, raw), (n, j, name, parts, raw))
            yield record(n, name, dept, raw, label="決算額", activities=desc, outcomes=result)


ADDITIONAL = {
    "01235": ishikari, "01555": engaru, "05202": noshiro, "08542": goka,
    "10421": nakanojo, "11211": honjo, "11342": ranzan, "21521": mitake,
    "24205": kuwana, "26344": ujitawara, "28381": inami, "32207": gotsu,
}


def additional_rows(city, pages):
    """同名・同所管の独立した決算行。原表の内訳を比較用の事業名に併記する。"""
    for row in ADDITIONAL[city](pages):
        name, n = norm(row["name"]), row["page"]
        if city == "21521" and name == "町有林管理事業":
            row["amountDetail"], = [t for t in ("山林管理員", "水土里隊", "森林整備用備品", "下刈り", "林地台帳")
                                    if t in row["outcomes"]]
        elif city == "26344" and n in (41, 42, 43, 44, 45, 47):
            row["amountDetail"], = [t for t in ("小学校費", "中学校費") if t in row["extra"][0]]
        elif city == "24205" and name == "空調設備整備事業費":
            row["amountDetail"], = [t for t in ("小学校", "中学校") if t in row["activities"] + row["purpose"]]
        elif city == "32207" and name == "下水道事業会計補助金":
            row["amountDetail"], = [t for t in ("農業集落排水", "公共下水道") if t in row["purpose"]]
        yield row
