"""Annual reports with variable-length project cost worksheets."""
import re
from core import cell, has, norm, number, optional, record, require, special, total


def position(p, name):
    return next(t[1] for t in p if norm(t[4]) == name)


def kaizu(pages, title):
    for page, (p, bounds) in enumerate(pages, 1):
        if not has(p, "決算額"):
            require(not has(p, "会計名"), ("決算額欄のない個票", page))
            continue
        y = position(p, "会計名")
        require(has(p, "単位:千円") and has(p, "前年度決算額"), ("海津市", title, page))
        label = cell(p, 114, 296, y - 5, y + 6)
        header = cell(p, 330, 526, y - 5, y + 6)
        # 公営企業2会計の会計総額には事業名・番号がない。
        if label in ("水道事業会計", "下水道事業会計"):
            require(header == "事業名ー", header)
            continue
        match = re.fullmatch(r"(\d+(?:-\d+)?)\s*(.+)", header)
        require(match and (label == "一般会計" or "特別会計" in label or "財産区会計" in label),
                (page, label, header))
        name = match[2]
        dept = cell(p, 552, 802, y - 25, y - 7)
        keys = [position(p, t) for t in ("款", "項", "目")]
        ids = [norm(cell(p, 115, 139, t - 6, t + 7)) for t in keys]
        require(all(k.isdigit() for k in ids), (page, ids))
        code = "-".join([label, *ids, match[1]])
        item = cell(p, 139, 241, keys[2] - 9, keys[2] + 9)
        z = position(p, "決算額")
        amount = cell(p, 123, 177, z - 6, z + 6)
        sources = [cell(p, x, x + 58, z - 6, z + 6) for x in (178, 236, 294, 352, 410)]
        require(total(sources, amount), ("海津市財源内訳", page, amount, sources))
        # 国保・介護の一部は評価欄を共用。款項目単位の決算欄ごとに残し、別ページの評定は転用しない。
        ratings = []
        if dept:
            rp, at = (p, page) if has(p, "区分") else (pages[page][0], page + 1)
            y1 = position(rp, "区分")
            value = cell(rp, 566, 808, y1 - 9, y1 + 7)
            require(value in ("拡充", "現状維持", "縮小", "統合", "廃止・終了"), (code, value))
            ratings.append(("来年度（R9）の方向性", value, at))
        else:
            require(("特別会計" in label or "財産区会計" in label) and not has(p, "区分"), ("共用", label, name))
        purpose_y = position(p, "事業目的")
        content_y = position(p, "事業内容")
        results_y = position(p, "事業成果") if has(p, "事業成果") else 543
        start = max(t for t in bounds if t < purpose_y)
        sep1 = min(t for t in bounds if purpose_y < t < content_y)
        sep2 = min(t for t in bounds if content_y < t < results_y)
        # 説明が次のページへ続く場合はこの個票で確認できる内容だけを収録。
        detail = cell(p, 114, 525, y + 8, keys[0] - 7, "　")
        row = record(page, name, dept, amount, label="決算額", code=code, account=special(label),
                     purpose=cell(p, 114, 402, start - 1, sep1 - 1),
                     activities=cell(p, 114, 402, sep1 - 1, sep2 - 1) or detail,
                     outcomes=cell(p, 114, 402, sep2 - 1, 539) if results_y != 543 else None,
                     ratings=ratings,
                     extra=(label + "\n" + header + "\n" + "\n".join(ids) + "\n" + item,
                            "会計名・事業番号と事業名・款項目番号・目の名称"),
                     note="事業評価欄を他の事業と共有。評定は同じ票に明記された場合のみ収録。" if not dept else None)
        yield row

def sanuki(pages, title):
    require("令和7年度" in norm(title) and len(pages) % 2 == 0, title)
    # 同一事業の別観点の調書。決算・当初予算・会計の一致を個別に確認した組だけを対象にする。
    common = {"企画事業": 2, "防災支援事業": 4, "プロジェクト推進事業": 2,
              "男女共同参画推進事業": 3, "社会福祉総務事業": 4, "介護保険事業特別会計": 2,
              "地域就職サポートセンター事業": 2, "観光事業": 3, "学校教育活動支援事業": 2, "病院事業会計": 4}
    shared = {}
    lunch = None
    for i in range(0, len(pages), 2):
        p, back = pages[i:i + 2]
        page = i + 1
        require(has(p, "事業費計(千円)"), ("単位", title, page))
        y = position(p, "事業名")
        name = cell([t for t in p if norm(t[4]) != "事業名"], 58, 593, y - 9, y + 9)
        dept = cell(p, 465, 603, 30, y - 11)
        header = next(t for t in p if norm(t[4]).startswith("会計") and t[0] < 85 and 178 < t[1] < 275)
        a = header[1]
        label = cell(p, 110 if header[0] > 70 else 85, 208, a - 7, a + 6)
        if label == "病院事業会計":
            account = ("enterprise", label)
        else:
            require(label.endswith("会計") or label == "一般管理", label)
            account = special(label) if label != "一般管理" else None
        require(name and dept and "事業名" not in name, (page, name, dept))
        warnings = []

        def cost(year, heading):
            ty = position(p, year)
            top = max(t[1] for t in p if norm(t[4]) == heading and t[1] < ty)
            require(0 < ty - top < 66, (page, year, top, ty))
            raw = optional(cell(p, 492, 582, top - 5, top + 5))
            funds = [cell(p, x, x + 79, top - 5, top + 5) for x in (174, 253, 332, 411)]
            if raw is None:
                require(not any(funds), (page, year, funds))
            elif not total(funds, raw):
                require((name, year, raw, funds) == ("社会教育事業", "R7", "3,187", ["0", "0", "4", "3,083"]),
                        (page, name, year, raw, funds))
                warnings.append("決算の財源内訳が事業費計より10万円少ないため、事業費計の記載額を使用。")
            return raw, funds

        actual, funding = cost("R7", "決算額")
        budget, _ = cost("R8", "当初予算額")
        match = re.match(r"(.+?)([①②③④])", name)
        if match and match[1] in common:
            group = match[1]
            size = common[group]
            seq = ord(match[2]) - ord("①")
            if not seq:
                require(group not in shared, group)
                shared[group] = page, label, actual, budget, funding
                warnings.append(f"同じ事業の{size}票に共通の金額。①の票で1回だけ集計。")
            else:
                require(shared[group] == (page - 2 * seq, label, actual, budget, funding) and seq < size,
                        ("共通額", name, page))
                warnings.append(f"決算・予算は「{group}①」と共通のため、①の票でのみ集計。")
                actual = budget = None
        if name == "学校給食事業":
            if dept == "学校教育課":
                lunch = page, actual, funding
                warnings.append("決算は学校給食課の同名事業と同じため、学校給食課の票でのみ集計。")
                actual = budget = None
            else:
                require(lunch == (53, actual, funding) and page == 59 and dept == "学校給食課", lunch)
                warnings.append("学校教育課の同名事業と決算が同じため、1回だけ集計。予算も学校給食課の票を使用。")
        next_y = position(p, "R7")
        end = min(t[1] for t in p if norm(t[4]) == "計画額" and t[1] > next_y)
        ratings = []
        if has(back, "方向性"):
            ry = position(back, "方向性")
            rating = cell(back, 343, 576, ry - 14, ry + 7)
            if rating:
                ratings.append(("今後の方向性", rating, page + 1))
        x = 94 if header[0] > 70 else 66
        yield record(page, name, dept, actual, label="事業費計", account=account, budget=budget,
                     activities=cell(p, x, 329, a - 85, a - 7),
                     outcomes=cell(p, 345, 588, next_y + 4, end - 5),
                     ratings=ratings, note="".join(warnings),
                     extra=(cell(p, 45, 585, a - 5, a + 7, " "), "会計・款・項・目")
                     if name == "公共施設一括LED化事業" else None)


def higashihiroshima(pages, title):
    """事務事業に限定し、戦略や目的別事業群の合計を重ねて足さない。"""
    index = []
    details = []
    for page, p in enumerate(pages, 1):
        if has(p, "人役") and any(norm(t[4]).startswith("6戦略を構成") for t in p):
            require(has(p, "(単位:千円)") and "R7決算額" in norm(cell(p, 452, 536, 45, 56)),
                    (title, page, "年度"))
            for x, y, _, _, key in sorted(p, key=lambda t: t[1]):
                if x < 99 and y < 465 and re.fullmatch(r"\d+-\d+", norm(key)):
                    name = cell(p, 94, 257, y + 1, y + 9.3)
                    dept = cell(p, 257, 345, y - 5, y + 5)
                    cost = cell(p, 460, 536, y + 1, y + 9.3)
                    index.append((page, norm(key), name, dept, cost))
        for _, y, _, _, text in sorted(p, key=lambda t: t[1]):
            if norm(text) != "事務事業":
                continue
            line = cell(p, 60, 555, y - 7, y + 7)
            m = re.fullmatch(r"事務事業(\d+-\d+)(.*?)予算([\d,]+)千円決算([\d,]+)千円", norm(line))
            require(m, (title, page, line))
            details.append((page, m[1], m[2], m[4], line))
    require(len(index) == len(details) > 0, (title, len(index), len(details)))
    for (page, key, name, dept, cost), (at, other_key, detail_name, value, line) in zip(index, details):
        short = norm(name).split("【")[0]
        # 概要シートの2行折り返し事業名は金額行に載らない。番号、掲載順、金額を照合。
        require(key == other_key and name and dept and number(cost) == number(value) and
                detail_name in ("", short, norm(name)) and page < at, (key, page, name, value))
        account = None
        if "【" in name:
            tag = name.split("【")[-1].rstrip("】")
            if tag == "下水道事業":
                require(any("下水道事業会計" in t[4] for t in pages[at - 1]), (title, at))
                account = special("下水道事業会計")
            else:
                require(tag.endswith("特会"), tag)
                account = special(tag)
        yield record(page, name, dept, cost, label="戦略を構成する事務事業（繰越を含む）",
                     code=key + "：" + name, account=account, extra=(line, "概要シート・事務事業", at))


def natori(pages, title):
    last = 0
    for page, (p, bounds) in enumerate(pages, 1):
        require(has(p, "令和7年度事業費") and has(p, "(人件費含む)") and has(p, "(千円)"), "名取市")
        for top, bottom in zip(bounds, bounds[1:]):
            def get(x, z):
                return cell(p, x, z, top - .5, bottom - .5)

            code = norm(get(27, 46))
            last += 1
            require(code == str(last), ("名取市の事業番号", page, code, last))
            name, department = get(46, 162), get(162, 227)
            if not department:
                require(name == "子どもの心のケアハウス運営事業 学校教育課", name)
                name, department = name.split()
            row = record(page, name, department, None, code=code, label="事業費（人件費含む）",
                         activities=get(227, 475), ratings=[("事業の方向性", get(767, 815)),
                                                         ("令和8年度行政評価", get(538, 767))])
            row["fullCost"] = optional(get(475, 538))
            if row["fullCost"]:
                number(row["fullCost"])
            yield row
    require(last == 47, last)


def nakano(pages, title):
    """照合できる施策の行を採用し、経費の重複が疑われる行は原文だけ残す。"""
    items = []
    groups = {}
    for page, (p, bounds) in enumerate(pages, 1):
        if not p:
            continue
        require(has(p, "主な事業") and has(p, "決算額(事業費ベース)") and
                any(195 < t[0] < 215 and norm(t[4]) == "2025年度" for t in p), ("中野区", page))
        summary = next((t[1] for t in p if norm(t[4]) == "事業費(千円)"), None)
        if summary:
            header = page
            groups[header] = [number(cell(p, 1037, 1121, summary - 6, summary + 7)), 0]
        for top, bottom in zip(bounds, bounds[1:]):
            def get(x, z):
                return cell(p, x, z, top - .3, bottom - .3)

            name = get(52, 129)
            raw = norm(get(194.8, 227.5))
            if not raw:
                require(not name or re.match("[①-⑳]", name), (page, name))
                continue
            require(name and get(1030, 1118), (page, top, name, raw))
            groups[header][1] += number(raw)
            trend = tuple(norm(get(a, b)) for a, b in ((129, 162), (162, 194.8))) + (raw,)
            direction = re.search(r"(拡充\(推進\)|継続\(改善\)|廃止|継続|縮小|拡充)", norm(get(819, 871)))
            row = record(page, name, get(1030, 1118), raw, label="決算額（事業費ベース）",
                         extra=("\n".join([name, *trend]), "主な事業・2023〜2025年度決算額（千円）"),
                         ratings=[("次年度の方向性", direction[1])] if direction else [])
            items.append((row, header, trend))
    require(len(items) == 455 and len(groups) == 56, "中野区の主な事業欄")
    seen = {}
    for row, header, trend in items:
        key = norm(row["name"]), norm(row["department"]), row["actual"]
        if key in seen:
            other = seen[key][0]
            other.setdefault("repeated", []).append((row["extra"][0], "他の指標・施策での掲載", row["page"]))
        else:
            seen[key] = row, header, trend
    from collections import Counter
    frequencies = Counter(t for _, _, t in seen.values())
    for row, header, trend in seen.values():
        notes = []
        if row.get("repeated"):
            notes.append("同じ主な事業名・所管課・決算額の複数掲載は1件として収録。")
        if number(row["actual"]) > 0:
            expected, actual = groups[header]
            if expected != actual:
                row["actual"] = None
                notes.append("施策全体と個別の事業費合計が一致せず、重複の有無を確認できないため集計外。")
            elif frequencies[trend] > 1:
                row["actual"] = None
                notes.append("他の事業と3年度の決算額が一致し、共通経費の可能性があるため集計外。")
        row["note"] = "".join(notes) or None
        yield row
