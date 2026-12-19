"""Municipal tables containing multiple projects per page."""
import re
from core import cell, has, norm, number, optional, record, require, special, total


def abashiri(pages, title):
    require(has(pages[0], "令和7年度"), "決算年度")
    seen = None
    for page, p in enumerate(pages, 1):
        for y in sorted(t[1] for t in p if norm(t[4]) == "事業名:"):
            def get(x, z, top, bottom):
                return cell(p, x, z, y + top, y + bottom)

            name = get(90, 289, -10, 10)
            dept = get(343, 554, -10, 10)
            require(get(163, 228, 12, 27) == "決算額" and
                    norm(get(442, 553, 8, 21)) == "(単位:千円)" and
                    norm(get(52, 98, 33, 44)) == "R7", ("年度・単位", page, name))
            amount = get(163, 228, 33, 45)
            funding = [get(x, x + 64, 33, 45) for x in (228, 292, 356, 420, 484)]
            require(total(funding, amount), (page, name, amount, funding))
            row = record(page, name, dept, amount, label="決算額",
                         purpose=get(223, 555, 58, 99),
                         activities=get(76, 555, 99, 131),
                         outcomes=get(76, 555, 131, 191),
                         ratings=[("今後の方向性", get(76, 555, 191, 238))])
            # 同じ補助金が二つの取組分野に再掲されている。本文を含め同一の場合に限り1件。
            if name == "地場産品生産性向上設備整備事業補助金":
                if seen:
                    require(seen["page"] == 53 and page == 56 and {**seen, "page": page} == row,
                            "網走市の再掲箇所を再確認")
                    seen["extra"] = (name, "再掲・事業名", page)
                    seen["note"] = "53・56ページの同一事業を1件として集計。"
                    continue
                seen = row
            yield row
    require(seen and seen["extra"], "網走市の再掲箇所")


def nasu(pages, title):
    for page, p in enumerate(pages, 1):
        for y in sorted(t[1] for t in p if norm(t[4]) == "支出済額"):
            def get(x, z, top, bottom):
                return cell(p, x, z, y + top, y + bottom)

            require(norm(get(125, 200, -21, -6)) == "令和7年度" and
                    norm(get(709, 800, -21, -6)) == "円、%" and
                    get(195, 245, 24, 32) == "当該年度", ("年度・単位", page))
            account = get(238, 319, -21, -6)
            code = norm(get(514, 649, -21, -6))
            dept = get(382, 454, -21, -6)
            name = get(50, 194, 9, 40)
            require(account == "一般会計" and dept and re.fullmatch(r"\d\d-\d\d-\d\d-\d\d", code),
                    ("事業名・担当課", page, name, account, code, dept))
            cells = sorted(t for t in p if 518 <= (t[0] + t[2]) / 2 < 794 and y + 23 <= t[1] < y + 33)
            current, spent, unused, rate = " ".join(t[4] for t in cells).split()
            budget, paid = number(current), number(spent)
            gap = budget - paid - number(unused)
            pct = not budget or abs(paid * 100 / budget - float(rate)) < .0101
            warning = None
            if name == "放射能対策事業費":
                require(gap == number(get(450, 518, 23, 33)) == 169541000, (name, spent))
                warning = "支出済額に繰越額・不用額を加えると予算現額に一致。執行率の表記とは不一致。"
            elif name == "地域応援商品券事業費":
                corrected = get(250, 386, 23, 33).split()[-1]
                require(number(corrected) == paid + number(unused) == 242500000 and
                        round(100 * paid / number(corrected), 2) == float(rate), (name, spent))
                warning = "予算現額欄は支出済額と同じ表記。補正予算額・不用額・執行率で支出済額を確認。"
            elif gap:
                require(pct, (page, name, current, spent, unused, rate))
                warning = "予算現額と支出済額・不用額の合計に差があるため、執行率でも支出済額を確認。"
            elif not pct:
                warning = "原表の執行率と相違。予算現額から不用額を引いた額と一致する支出済額を採用。"
            yield record(page, name, dept, optional(spent), unit="円", label="支出済額",
                         code=code, account=special(account), note=warning, activities=get(194, 787, 40, 69),
                         outcomes=get(194, 720, 69, 122),
                         ratings=[("翌年度の方向性", get(720, 793, 93, 123))])


def sapporo(pages, title):
    # 市の外部評価報告書は令和6・7年度が左右、予算・決算が上下。
    for page, p in enumerate(pages, 1):
        if not has(p, "予算・決算額"):
            continue
        header = next(t[1] for t in p if norm(t[4]) == "事業名<所管部>")
        end = next(t[1] for t in p if norm(t[4]) == "R7目標R7実績")
        year = next(t[1] for t in p if norm(t[4]) == "令和7年度" and t[0] > 325)
        label = norm(cell(p, 171, 538, header - 5, header + 6))
        pair = re.fullmatch("(.+)<(.+)>", label)
        cost = norm(cell(p, 407, 536, year + 4, year + 16))
        value = re.fullmatch(r"決算額([\d,]+)千円", cost)
        require(pair and value, ("札幌市", page, label, cost))
        yield record(page, pair[1], pair[2], value[1], label="評価対象事業の決算額",
                     activities=norm(cell(p, 171, 537, header + 7, end - 4)))


def ashibetsu_index(general, other):
    # 目次の会計・番号を使い、担当部署と総合判定の出典は目次PDFに分ける。
    for ref, pages in enumerate((general, other)):
        label = "一般会計"
        for page, p in enumerate(pages, 1):
            if not has(p, "事務事業名"):
                continue
            for a, y, _, _, value in sorted(p, key=lambda t: t[1]):
                if ref and value.startswith("【") and value.endswith("特別会計】"):
                    label = value[1:-1]
                if a < 61 or a > 88 or not value.isdigit():
                    continue
                name = cell(p, 138 if ref else 150, 346, y - 8, y + 9)
                name = re.sub(r"^\d+ +", "", name)
                dept = cell(p, 346, 436 if ref else 447, y - 8, y + 9)
                rating = cell(p, 436 if ref else 447, 495, y - 7, y + 9)
                yield label, str(int(value)), name, dept, rating, page, ref


def ashibetsu(pages, title):
    label = title.split("会計")[0] + "会計"
    require(label in ("一般会計", "奨学資金特別会計", "国民健康保険特別会計", "介護保険事業特別会計",
                      "後期高齢者医療特別会計"), label)
    if label != "一般会計":
        yield from ashibetsu_special(pages, label)
        return

    for page, p in enumerate(pages, 1):
        if not has(p, "事務事業名"):
            continue
        y = next(t[1] for t in p if norm(t[4]) == "事務事業名")
        code = next(t[4] for t in p if re.fullmatch(r"No\d{3}", norm(t[4])) and t[1] < 70)
        k = str(int(norm(code)[2:]))
        require(has(p, "決算額(円)") and norm(cell(p, 50, 91, y + 50, y + 61)) == "R7",
                (page, k, "年度・単位"))
        name = cell(p, 160, 546, y - 12, y + 12)
        edges = (91, 168, 244, 320, 392, 469, 543)
        raw, *funding = [cell(p, x, z, y + 50, y + 61) for x, z in zip(edges, edges[1:])]
        require(total([n for v in funding for n in v.split()], raw), (name, raw, funding))
        top = next((t[1] for t in p if norm(t[4]) == "事業内容及び成果"), None)
        purpose = cell(p, 58, 550, y + 111, top - 2) if top else None
        yield record(page, name, None, raw, code=k, account=special(label), label="決算額",
                     unit="円", purpose=purpose)


def ashibetsu_special(pages, label):
    require(len(pages) % 2 == 0, label)
    sums = 0
    code = 0
    for i in range(0, len(pages), 2):
        p, back = pages[i:i + 2]
        require(has(p, "決算額") and has(p, "(千円)") and has(back, "財源内訳(千円)"), label)
        amounts = sorted(t[1] for t in p if t[0] > 450 and norm(t[4]) == "R7")
        for y in amounts:
            raw = cell(p, 480, 550, y - 4, y + 5)
            financing = [cell(back, x, x + 54, y - 4, y + 5) for x in (74, 128, 182)]
            require(total(financing, raw), (label, i + 1, y, raw, financing))
            if i == len(pages) - 2 and y == amounts[-1]:
                require(has(p, "合計") and sums == number(raw), (label, "合計", sums, raw))
                continue
            code += 1
            name = next(t[4] for t in sorted(p, key=lambda t: -t[1])
                        if 46 <= t[0] < 56 and 10.1 < t[3] - t[1] and t[1] <= y + 3)
            sums += number(raw)
            yield record(i + 1, name, None, raw, label="決算額", code=str(code), account=special(label))


def check_ashibetsu(rows, reference_docs, reference_pages):
    """Validate both annual indexes. Numbers restart for each special account."""
    index = {}
    for account, code, name, dept, rating, page, ref in ashibetsu_index(*reference_pages):
        key = (account, code)
        require(dept and key not in index and rating, key)
        index[key] = name, dept, rating, page, ref
    require(len(index) == len(rows) == 315, "芦別市の目次")
    counts = [0, 0]
    for row in rows:
        account = row["account"][1]
        name, dept, rating, page, ref = index.pop((account, row["code"]))
        # 目次では繰越明許の注記が省略される。2件の表記ゆれは個票を採用。
        short = re.sub(r"\(繰越明許分.*", "", norm(row["name"]))
        require(short == norm(name) or (account, row["code"], short, norm(name)) in {
            ("一般会計", "28", "広域行政業務", "広域行政事務"),
            ("一般会計", "179", "水道消火栓等新設・維持管理", "水道消火栓新設・維持管理")
        }, (account, row["code"], name, short))
        counts[ref] += rating == "継続"
        row.update(department=dept, listing=(reference_docs[ref], page), ratings=[("総合判定", rating)],
                   code=account + "-" + row["code"])
    require(not index and counts == [206, 57], "芦別市の継続件数")
