"""One- or two-page municipal assessment sheets for the FY2025 accounts."""
import re
from core import cell, has, norm, optional, record, require, special, total


def tomakomai(pages, title):
    # 市の「土木費」分冊は「商工費」と同一。土木費だけは一括版の款08を参照する。
    combined = "暫定版" in title
    account = special(title if title.endswith("会計") else "一般会計")
    for page, p in enumerate(pages, 1):
        if combined and norm(cell(p, 85, 182, 65, 74)) != "款08土木費":
            continue
        code = norm(cell(p, 450, 521, 64, 74))
        require(has(p, "R7年度決算") and has(p, "予算・決算額(A)") and
                re.fullmatch(r"\d{8}", code), ("苫小牧市", page, code))

        def column(x):
            amount, grants, bonds, other, local, staff, full = [
                optional(cell(p, x, x + 75, y - 4, y + 5))
                for y in (132, 145, 157, 170, 183, 195, 207)]
            if amount is not None:
                require(total([grants, bonds, other, local], amount), (code, "財源", amount))
                require(total([amount, staff], full), (code, "人件費込", amount, staff, full))
            return amount

        indicators = []
        for y in (488, 501, 514):
            indicator = cell(p, 160, 341, y - 5, y + 6)
            if indicator and indicator != "0":
                unit = cell(p, 341, 373, y - 5, y + 6)
                indicators.append((indicator, None if unit == "0" else unit, None,
                                   optional(cell(p, 464, 513, y - 5, y + 6))))
        yield record(page, cell(p, 160, 520, 75, 90), cell(p, 160, 520, 91, 104),
                     column(229), code=code, account=account, budget=column(304),
                     label="予算・決算額(A)", purpose=cell(p, 160, 519, 218, 254),
                     activities=cell(p, 160, 519, 254, 467),
                     outcomes=cell(p, 160, 440, 665, 739) if cell(p, 160, 440, 665, 739) != "0" else None,
                     indicators=indicators,
                     extra=(cell(p, 42, 546, 37, 104, "\n"), "会計・事務事業番号・事業名・担当部署")
                     if account[0] != "general" else None,
                     ratings=[("総合評価", cell(p, 465, 517, 127, 157)),
                              ("事業継続・終了等", cell(p, 440, 520, 682, 744))],
                     note="土木費は市の一括版（暫定版）の決算欄を収録。" if combined else None)


def shimotsuma(pages, title):
    accounts = {"下水道事業会": "下水道事業会計", "介護特会": "介護特会", "国保特会": "国保特会",
                "後期特会": "後期特会", "介護サ特会": "介護サ特会"}
    for page, p in enumerate(pages, 1):
        require(has(p, "R7決算額") and has(p, "R8予算額") and has(p, "事業費(千円)"),
                ("年度・単位", title, page))
        y = next(t[1] for t in p if t[4] == "事業経費")
        x = next(t[0] for t in p if norm(t[4]) == "R7決算額")
        sy, sx = (0.969 if y < 384 else 1), (0.979 if x < 213 else 1)

        def get(left, right, top, bottom):
            return cell(p, left * sx, right * sx, top * sy, bottom * sy)

        def cost(left):
            raw = optional(get(left, left + 74, 384, 397))
            full = get(left, left + 74, 366, 380)
            staff = get(left, left + 74, 457, 471)
            if raw is not None:
                require(total([raw, staff], full), ("総事業費", page, full, raw, staff))
            return raw

        name = get(120, 455, 66, 85)
        dept = get(455, 551, 69, 87)
        require(dept and name, ("事業名・担当課", page, name, dept))
        account = get(145, 201, 326, 344)
        require(account in {"", "一般会計", "水道事業会計", "下水道事業会計", *accounts},
                ("会計", page, account))
        indicators = []
        for y1, y2 in ((236, 275), (291, 330)):
            ind = get(123, 200, y1, y2)
            unit = optional(get(500, 545, y1, y2))
            target = optional(get(424, 463, y1, y1 + 15))
            actual = optional(get(424, 463, y1 + 16, y2))
            if ind and actual:
                indicators.append((ind, unit, target, actual))
        yield record(page, name, dept, cost(201), budget=cost(275), label="事業経費",
                     account=special(accounts.get(account, account)),
                     purpose=get(122, 550, 138, 159), activities=get(122, 550, 159, 180),
                     outcomes=get(122, 549, 681, 730), indicators=indicators,
                     ratings=[("事業の方針", get(205, 312, 642, 657)),
                              ("今後の取組み", get(122, 549, 731, 785))])


def hofu(pages, title):
    require("千円" in norm(cell(pages[0][0], 1600, 1750, 145, 180)), "単位")
    last = 0
    for page, (p, bounds) in enumerate(pages, 1):
        require(has(p, "R7年度") and has(p, "R8年度") and has(p, "事業費(決算額)"), "決算")
        anchors = sorted((s[1], s[4]) for s in p if s[0] < 160 and s[4].isdigit())
        require(len(bounds) == len(anchors) + 2, ("罫線", page))
        for i, (y, code) in enumerate(anchors):
            top, bottom = bounds[i + 1:i + 3]
            require(top < y < bottom, (page, code))
            # 公表表は7ページの96番の次が98番。欠番は補わない。
            last += 2 if last == 96 else 1
            require(int(code) == last, ("連番", page, code, last))

            def get(x, z):
                return cell(p, x, z, top - 2, bottom - 2)

            cells = [code, get(164, 290), get(480, 730), get(1208, 1263), get(1263, 1319)]
            yield record(page, cells[2], cells[1], optional(cells[3]),
                         code=code, label="事業費", budget=optional(cells[4]),
                         extra=("\n".join(cells), "No.・担当課・事業名・R7決算・R8予算（千円）"),
                         activities=get(730, 1208), ratings=[("今後の方向性・取組", get(1319, 1755))])
    require(last == 576, last)


def akashi(pages, title):
    require(len(pages) % 2 == 0, ("表裏", title))
    for i in range(0, len(pages), 2):
        (p, bounds), (back, _) = pages[i:i + 2]
        page = i + 1
        require(has(p, "令和8年度事務事業点検シート") and has(p, "07決算")
                and has(p, "08当初予算") and has(p, "(単位:千円)"), ("明石市", page))
        y = next(b for a, b, _, _, text in p if norm(text) == "会計" and a < 94)
        name = cell(p, 95, 303, y - 42, y - 6)
        account = cell(p, 95, 294, y - 5, y + 6)
        dept = cell(p, 355, 560, y + 6, y + 19)
        code = "".join(t for a, b, _, _, t in sorted(p) if a > 447 and 27 < b < 43)
        require(re.fullmatch(r"(?:\d{10}|上水道|下水道)-\d{3}", code), ("番号", page, code))
        require(account and dept and "078" not in dept, ("担当", code, account, dept))

        def cost(year):
            top = next(t[1] for t in p if norm(t[4]) == year)
            cells = [cell(p, start, start + 46, top - 4, top + 5)
                     for start in (112, 158, 204, 250, 296, 342, 388)]
            direct, staff, full, *funding = cells
            if optional(direct):
                require(total([direct, staff], full), ("事業費", page, code, cells))
                require(total(funding, full), ("財源", page, code, cells))
            return optional(direct)

        purpose_y = next((t[1] for t in p if norm(t[4]).startswith("目的(誰を")), None)
        require(len(bounds) == 1 and purpose_y, ("境界", code, bounds))
        indicator_y = next(t[1] for t in p if norm(t[4]) == "成果指標")
        purpose = cell(p, 51, 570, purpose_y + 5, indicator_y - 1)
        bottom = next((t[1] for t in p if norm(t[4]) == "SDGs(17の目標)"), None)
        content = cell(p, 52, 569, bounds[0] - 1, (bottom or 511) - 1)
        result_y = next((t[1] for t in back if "現状の課題・今後の事業展開方針" in t[4]), None)
        info = cell(back, 51, 570, result_y + 6, result_y + 136) if result_y else None
        label = account if account in {"一般会計", "水道事業会計", "下水道事業会計"} else account + "特別会計"
        yield record(page, name, dept, cost("07決算"), label="事業費", code=code,
                     budget=cost("08当初予算"), account=special(label), purpose=purpose,
                     activities=content,
                     extra=("\n".join([code, name, account, cost("07決算") or ""]), "整理番号・事業名・会計・07決算（千円）")
                     if name in ("介護報酬審査支払手数料支払事業", "公共用地先行取得事業") else None,
                     ratings=[("現状の課題・今後の事業展開方針等", info, page + 1)])


def yashio(pages, title):
    require(len(pages) % 2 == 0, ("表裏", title))
    for i in range(0, len(pages), 2):
        p, back = pages[i:i + 2]
        require(has(p, "R7決算") and has(p, "R8予算") and has(p, "単位:円") and
                any("令和7年度実施事業" in norm(t[4]) for t in p), ("八潮市", i))
        name = cell(p, 109, 335, 31, 51)
        dept = cell(p, 375, 533, 50, 67)
        wide = next(t[0] for t in p if t[-1] == "R7決算") < 293
        middle = 274 if wide else 281

        warnings = []

        def cost(x, z):
            raw = optional(cell(p, x, z, 209, 221))
            staff = cell(p, x, z, 420, 433)
            full = cell(p, x, z, 435, 448)
            if raw is not None:
                detail = [cell(p, x, z, y - 5, y + 6) for y in (229, 244, 259, 274, 289, 304, 319)]
                funding = [cell(p, x, z, y - 5, y + 6) for y in (334, 350, 365, 380, 395)]
                matches = (total([raw, staff], full), total(funding, raw), total(detail, raw))
                require(any(matches), ("財源・人件費・内訳", name))
                if not all(matches):
                    year = "決算" if x == middle else "予算"
                    which = "・".join(label for label, ok in zip(
                        ["人件費込み総額", "財源", "事業費内訳"], matches) if not ok)
                    warnings.append(f"{year}は個票の{which}と不一致のため、事業費（A）記載額を使用。")
            return raw

        split = 334 if wide else 339
        rating = cell(back, 432, 502, 280, 381)
        choices = []
        for x, y, _, _, mark in back:
            if mark == "●" and x > 490 and 402 <= y <= 423:
                labels = [t for a, b, _, _, t in back if x < a < x + 30 and abs(b - y) < 3]
                if labels:
                    choices.append(labels[0].lstrip("："))
        yield record(i + 1, name, dept, cost(middle, split), unit="円",
                     budget=cost(split, 402), label="事業費（A）",
                     purpose=cell(p, 110, 414, 119, 191),
                     activities=cell(p, 485, 819, 119, 191),
                     outcomes=cell(p, 429, 818, 303, 397),
                     ratings=[("総合評価", rating, i + 2),
                              ("今後の方向性", "・".join(choices), i + 2)],
                     note=("市の「対象外事業」分冊に掲載された事業。" if "対象外事業" in title else "") +
                     "".join(warnings))


def check_yashio(overview, projects):
    """独立した全事業一覧で照合。空欄を0円の出典には使わない。"""
    table = {}
    for p in overview:
        for a, b, _, _, text in p:
            if a < 101 and text.split()[0].isdigit():
                index = int(text.split()[0])
                require(index not in table, ("一覧番号の重複", index))
                table[index] = (norm(cell(p, 345, 593, b - 16, b + 16)),
                                optional(cell(p, 928, 1005, b - 13, b + 11)))
    require(len(projects) == len(table) == 373 and set(table) == set(range(1, 374)), "八潮市一覧")
    for index, row in enumerate(projects, 1):
        name, amount = table[index]
        require(name == norm(row["name"]) and
                (amount == row["actual"] or (amount is None and row["actual"] == "0")),
                ("八潮市一覧と不一致", index, name, row["name"], amount, row["actual"]))
