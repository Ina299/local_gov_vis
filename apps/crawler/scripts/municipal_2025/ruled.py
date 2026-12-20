"""Read text in ruled municipal PDF tables. Retain sheet-relative bounds and printed text."""
from bisect import bisect_right
from collections import defaultdict
from functools import lru_cache

import fitz


def segment_index(lines, max_extent):
    """Merge double strokes and short adjoining segments. Do not extend dividers into merged cells."""
    grid = []
    for mid, start, stop in sorted(lines):
        if not grid or mid - grid[-1][0] > 1.25:
            grid.append([mid, []])
        grid[-1][1].append((start, stop))

    runs = []
    for mid, parts in grid:
        merged = []
        for start, stop in sorted(parts):
            if not merged or start - merged[-1][1] > 2.5:
                merged.append([start, stop])
            else:
                merged[-1][1] = max(stop, merged[-1][1])
        for start, stop in merged:
            if stop - start >= 4:
                runs.append((round(mid, 2), start, stop))

    @lru_cache(maxsize=16000)
    def divisions(offset):
        return [0, *(k for k, a, b in runs if a - .4 < offset < b + .4 and 0 < k < max_extent),
                round(max_extent, 2)]

    def locate(mid, offset):
        edges = divisions(round(offset, 1))
        index = min(max(1, bisect_right(edges, mid)), len(edges) - 1)
        return edges[index-1], edges[index]
    return locate


def bounds(page):
    """Excel/Word exports can draw rules as filled strips, stroked paths or both."""
    h, v = [], []
    m = page.rotation_matrix
    for path in page.get_cdrawings():
        for item in path["items"]:
            if item[0] == "re":
                rect = fitz.Rect(item[1]) * m
            elif item[0] == "l":
                rect = fitz.Rect(*item[1], *item[2]).normalize() * m
            else:
                continue
            x, y, r, b = rect
            if b - y <= 2.35 and r - x >= 1:
                h.append(((y + b) / 2, x, r))
            elif r - x <= 2.35 and b - y >= 1:
                v.append(((x + r) / 2, y, b))
            elif item[0] == "re" and "s" in path["type"]:
                h.extend(((y, x, r), (b, x, r)))
                v.extend(((x, y, b), (r, y, b)))
    return segment_index(h, page.rect.height), segment_index(v, page.rect.width)


def lines_of(chars):
    rows = []
    for item in sorted(chars, key=lambda t: (t[1], t[0])):
        if not rows or item[1] - rows[-1][0][1] > .3 * min(item[2], rows[-1][0][2]):
            rows.append([])
        rows[-1].append(item)
    return ["".join(t[3] for t in sorted(line, key=lambda c: c[0])).strip() for line in rows]


def table(page):
    h, v = bounds(page)
    m = page.rotation_matrix
    cells = defaultdict(list)
    for block in page.get_text("rawdict", flags=fitz.TEXTFLAGS_TEXT)["blocks"]:
        for line in block["lines"]:
            for span in line["spans"]:
                for c in span["chars"]:
                    left, top, right, bottom = c["bbox"]
                    x, y = fitz.Point((left+right) / 2, (top+bottom) / 2) * m
                    a, b = h(y, x)
                    l, r = v(x, y)
                    cells[(l, a, r, b)].append((x, y, span["size"], c["c"]))
    result = []
    for key, chars in cells.items():
        lines = list(filter(None, lines_of(chars)))
        if lines:
            result.append([*key, "\n".join(lines)])
    return sorted(result, key=lambda t: (t[1], t[0], t[3], t[2]))
