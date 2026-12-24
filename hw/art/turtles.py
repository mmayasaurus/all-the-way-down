"""Turtles, all the way down: a column of them in the chip's top metal, drawn in squares.

    python3 turtles.py show                          print the drawings
    python3 turtles.py add chip.gds out.gds boxes.json   put them on a finished chip

Chip designers have always hidden drawings in the metal. This one keeps to the factory's rules for the
top layer (nothing thinner or closer than 1.6 um, no corners that only just touch), stays 4 um away from
every working wire and is connected to nothing.
"""
import json, math, sys

GRID = 5          # nm
CLEAR = 4000      # nm to anything that does a job
X = 400_000       # nm, the middle of the column
STRIPES = 128_000 # nm between the power stripes; there is one turtle in each gap
FIRST = 1_365_500 # nm, the middle of the top gap


def ellipse(cx, cy, rx, ry, turn=0):
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    return lambda x, y: ((((x - cx) * c + (y - cy) * s) / rx) ** 2 + (((y - cy) * c - (x - cx) * s) / ry) ** 2) <= 1


def line(x0, y0, x1, y1, w):
    dx, dy = x1 - x0, y1 - y0; n = dx * dx + dy * dy
    def near(x, y):
        t = max(0, min(1, ((x - x0) * dx + (y - y0) * dy) / n)); return math.hypot(x - x0 - t * dx, y - y0 - t * dy) <= w
    return near


def turtle(n, detail):
    """An n by n picture, swimming down. Coordinates run from -1 to 1."""
    shell = ellipse(0, -.06, .56, .64); rim = ellipse(0, -.06, .56 + 2.2 / n, .64 + 2.2 / n)
    limbs = [ellipse(-.68, .42, .46, .19, -38), ellipse(.68, .42, .46, .19, 38), ellipse(-.56, -.70, .33, .16, 40), ellipse(.56, -.70, .33, .16, -40)]
    head, tail = ellipse(0, .84, .21, .2), ellipse(0, -.86, .07, .13)
    hexagon = [(0, -.40), (.29, -.22), (.29, .12), (0, .30), (-.29, .12), (-.29, -.22)]
    w = 1.02 / n
    lines = [line(*hexagon[i], *hexagon[(i + 1) % 6], w) for i in range(6)] + [line(*p, p[0] * 2.4, -.06 + (p[1] + .06) * 2.4, w) for p in hexagon] if detail else []
    a = [[0] * n for _ in range(n)]
    for j in range(n):
        for i in range(n):
            x, y = (i + .5) / n * 2 - 1, (j + .5) / n * 2 - 1; x = -abs(x)          # the same on both sides
            if shell(x, y): a[j][i] = int(not any(l(x, y) for l in lines))
            elif not rim(x, y): a[j][i] = int(any(l(x, y) for l in limbs) or head(x, y) or tail(x, y))
    for _ in range(9):                                       # no squares that touch only at a corner
        for j in range(n - 1):
            for i in range(n // 2):
                p, q, r, s = a[j][i], a[j][i + 1], a[j + 1][i], a[j + 1][i + 1]
                if p == s and q == r and p != q:             # inside the shell widen the groove, outside add metal
                    inside = shell((i + 1) / n * 2 - 1, (j + 1) / n * 2 - 1)
                    row = j if (j + 1) * 2 < n else j + 1
                    for k in (i, i + 1):
                        if a[row][k] == inside: a[row][k] = int(not inside); break
        for row in a: row[n // 2:] = row[:n // 2][::-1]
    return a


def boxes(a, px, cx, cy):
    """Rows of squares, joined up into as few rectangles as is easy. Down the picture is down the chip."""
    n, out, live = len(a), [], {}
    x0, y0 = cx - n * px // 2, cy + n * px // 2
    for j in range(n + 1):
        row, i = {}, 0
        while j < n and i < n:
            if a[j][i]:
                k = i
                while k < n and a[j][k]: k += 1
                row[i, k] = live.pop((i, k), j); i = k
            else: i += 1
        for (i, k), top in live.items(): out.append([x0 + i * px, y0 - j * px, x0 + k * px, y0 - top * px])
        live = row
    return out


def column():
    out, size = [], 112_000
    for i in range(9):
        n = 32 if size > 51_200 else 18 if size > 28_800 else 14
        px = max(1600, round(size / n / (2 * GRID)) * 2 * GRID)
        out += boxes(turtle(n, n > 14), px, X, FIRST - i * STRIPES); size *= .8
    return out


def add(src, dst, listing):
    import klayout.db as db
    ly = db.Layout(); ly.read(src); top = ly.top_cell(); met5 = ly.layer(72, 20)
    art = db.Region([db.Box(*b) for b in column()]).merged()
    near = db.Region(db.RecursiveShapeIterator(ly, top, met5, art.bbox().enlarged(20_000, 20_000)))
    if (near & art.sized(CLEAR)).count(): raise SystemExit(f'too close to a working wire: {(near & art.sized(CLEAR)).bbox()}')
    if (db.Region(top.begin_shapes_rec(ly.layer(71, 44))) & art).count(): raise SystemExit('a via would connect it to something')
    for what, bad in (('width', art.width_check(1600)), ('space', art.space_check(1600))):
        if bad.count(): raise SystemExit(f'{bad.count()} {what} violations, first at {bad[0]}')
    cell = ly.create_cell('turtles_all_the_way_down'); cell.shapes(met5).insert(art)
    top.insert(db.CellInstArray(cell.cell_index(), db.Trans()))
    ly.write(dst); json.dump(column(), open(listing, 'w'))
    print(f'{art.count()} pieces of metal, {len(column())} boxes, {art.area() / 1e6:.0f} um2, clear of everything by {CLEAR / 1000} um')


if __name__ == '__main__':
    if sys.argv[1] == 'show':
        for n in (32, 18, 14): print('\n'.join(''.join('##' if v else '  ' for v in r) for r in turtle(n, n > 14)), '\n')
    else: add(*sys.argv[2:])
