"""School board results with explicit FY2025 settlement columns."""
import re

from core import cell, has, norm, record, require, total


def inami(pages, title):
    require("令和7年度事務事業分" in norm(cell(pages[0][0], 0, 610, 0, 842)), title)
    for page, (p, boxes) in enumerate(pages, 1):
        if not has(p, "金額(円)"):
            continue
        require(has(p, "令和7年度印南町教育委員会事業評価調書"), page)
        y = sorted({b for a, b, c, d in boxes if a < 56 and c > 450 and d - b < 1.4})
        x, left, right = sorted({a for a, b, c, d in boxes if c - a < 2 and 100 < a < 330
                                 and abs(b - y[4]) < 2})
        department = next(t.split("：", 1)[1] for *_, t in p if t.startswith("担当係名："))

        # セル境界で左右の文字がつながることがある。見出しの字数と内容を突合する。
        def field(index, caption):
            label = norm(cell(p, 45, x, y[index], y[index + 1]))
            text = cell(p, x, 565, y[index], y[index + 1])
            if sorted(label) != sorted(caption):
                require(caption.startswith(label), (page, caption, label))
                rest = caption[len(label):]
                split = re.match(r"\s*".join(rest) + r"\s+", text)
                require(split, (page, caption, label, text[:25]))
                text = text[split.end():]
            require(text, (page, caption))
            return text

        name = field(0, "事務事業名")
        require(norm(cell(p, 35, left, y[5], y[6])) == "事業コスト決算額", (page, "事業コスト"))
        amount = cell(p, left, right, y[5], y[6])
        funds = cell(p, left, right, y[6], y[7], sep=" ").split()
        require(len(funds) == (2 if page == 29 else 4) and total(funds, amount), (page, amount, funds))
        yield record(page, name, department, amount, unit="円", label="事業コスト",
                     purpose=field(1, "目的"), activities=field(2, "事業内容"), outcomes=field(8, "実績・成果"))


def minamikyushu(pages, title):
    require("令和7年度事務事業対象" in norm(cell(pages[0], 0, 610, 0, 842)), title)
    for page in (10, 14, 18, 22, 26):
        p, q = pages[page - 1:page + 1]
        y = next(b for a, b, _, _, t in p if norm(t) == "令和7年度" and b > 560)
        require(has(p, "(千円)") and norm(cell(p, 270, 421, y + 8, y + 26)) == "(決算額)"
                and norm(cell(p, 421, 580, y + 8, y + 26)) ==
                ("(当初予算額)" if page == 14 else "(当初予算額繰越含む)")
                and norm(cell(p, 420, 580, y - 5, y + 8)) == "令和8年度", (page, "費用の表頭"))
        name = cell(p, 130, 390, 66, 114)
        dept = next(b for a, b, _, _, t in p if norm(t) == "作成部署")
        department = cell(p, 456, 580, dept - 10, dept + 10)
        require(department.endswith(("課", "係")), (page, department))
        actual = cell(p, 270, 421, y + 26, y + 47).removesuffix("千円")
        budget = cell(p, 421, 590, y + 26, y + 47).removesuffix("千円")
        purpose = next(b for a, b, _, _, t in p if t.startswith("・意図"))
        actions = next(b for a, b, _, _, t in p if "どのような活動" in t)
        end = next(b for a, b, _, _, t in p if norm(t) == "活動指標")
        check = next(b for a, b, _, _, t in q if norm(t).startswith("(3)有効性:事務事業"))
        act = next(b for a, b, _, _, t in q if "事務事業の改革・改善の方向性" in norm(t))
        selected, = [b for a, b, _, _, t in q if a < 43 and check < b < act and t == "☑"]
        grade = cell(q, 45, 106, selected - 5, selected + 5)
        require(grade in ("有効", "概ね有効", "課題有り"), (page, grade))
        row = record(page, name, department, actual, label="事業費" if page == 14 else "事業費（予算は繰越含む）",
                     budget=budget,
                     purpose=cell(p, 115, 580, purpose + 8, actions - 3),
                     activities=cell(p, 115, 580, actions + 8, end - 13),
                     outcomes=cell(q, 220, 580, check + 23, act - 5),
                     ratings=[("有効性", grade, page + 1)])
        row["outcomes_page"] = page + 1
        yield row


def ogata(pages, title):
    cover = norm(cell(pages[0], 0, 610, 0, 842))
    require("令和7年度" in cover and "大潟村教育委員会" in cover, title)
    for page, y, count, left in ((16, 566, 8, 394), (23, 689, 2, 362)):
        p = pages[page - 1]
        require(has(p, "補助金名") and has(p, "決算額"), (page, title))
        lines = sorted((b, t) for a, b, c, d, t in p if a > left and b > y and t.endswith("千円"))
        require(len(lines) == count + 1, (page, lines))
        amounts = [t.removesuffix("千円") for _, t in lines]
        require(total(amounts[:-1], amounts[-1]), (page, "補助金合計"))
        names = [cell(p, 210, left, b - 5, b + 5) for b, _ in lines]
        require(names[-1] == "計" and all(v.endswith("補助金") for v in names[:-1]), names)
        if page == 16:
            # 8団体は一つの評価項目。各補助先の決算と合計を重ねて数えない。
            name = cell(p, 50, 186, 510, 528).removeprefix("(1)")
            require(name == "各種団体補助金" and cell(p, 483, 545, 510, 528) == "Ａ", name)
            yield record(page, name, None, amounts[-1], label="各種団体補助金 計",
                         outcomes=cell(p, 187, 483, 510, 556), ratings=[("総合", "Ａ")],
                         extra=("\n".join(n + t for n, (_, t) in zip(names, lines)), "補助金名・決算額"))
        else:
            require(names[:-1] == ["スポーツ協会補助金", "スポーツ少年団補助金"], names)
            # 評価欄は2項目一括、決算表は2行。個々の評価は推定しない。
            for name, amount in zip(names[:-1], amounts[:-1]):
                yield record(page, name, None, amount, label="スポーツ団体育成の補助金",
                             note="決算表の補助金名。評価欄では体育協会とスポーツ少年団を一括評価。")
