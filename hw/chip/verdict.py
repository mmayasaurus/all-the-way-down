"""Where are the rule violations? python3 verdict.py <output directory of finish.sh>"""
import glob, json, os, re, sys
import klayout.db as db

out = sys.argv[1]
ly = db.Layout(); ly.read(out + '/turtle_chip.gds')
foundry = [(i.cell.name, i.bbox()) for i in ly.top_cell().each_inst() if '_io__' in i.cell.name or '_sram_' in i.cell.name]


def owner(x0, y0, x1, y1):
    """The foundry cell that a box (in um) lies in or touches, within a micrometre."""
    b = db.DBox(x0, y0, x1, y1).to_itype(0.001).enlarged(1000, 1000)
    return next((n for n, c in foundry if c.touches(b)), None)


kl = json.load(open(glob.glob(out + '/klayout-drc/reports/*.json')[0]))
print('KLayout:', {k: v for k, v in kl.items() if v})
import klayout.rdb as rdb
r = rdb.ReportDatabase('x'); r.load(glob.glob(out + '/klayout-drc/reports/*.lyrdb')[0]); where = {}
for it in r.each_item(): n = r.cell_by_id(it.cell_id()).name(); where[n] = where.get(n, 0) + 1
print('   in cells:', where)
text = open(glob.glob(out + '/magic-drc/reports/*.rpt')[0]).read(); rule, seen = None, {}
for line in text.splitlines():
    m = re.match(r'\s*(-?[\d.]+)um (-?[\d.]+)um (-?[\d.]+)um (-?[\d.]+)um', line)
    if m: k = (rule, owner(*map(float, m.groups())) or 'MY OWN LAYOUT'); seen[k] = seen.get(k, 0) + 1
    elif line.strip() and not line.startswith('-') and not re.match(r'^\[?\w+\]?:', line): rule = line.strip()
print('Magic:', sum(seen.values()))
for (rule, cell), n in sorted(seen.items(), key=lambda v: -v[1]): print(f'   {n:4d}  {rule}  at {cell}')
