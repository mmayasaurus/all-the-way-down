"""Exports the finished layout for drawing: python3 geometry.py final.def netlist.v out_dir

Everything is measured in units of 5 nm, the grid the masks are drawn on. Shapes carry the wire they
belong to. Inside cells that comes from tracing which polygons touch (see sky130.extract).
"""
import json, os, re, struct, sys, collections
from array import array
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import logic
from sky130 import *

LAYERS = ['nwell', 'nsd', 'psd', 'ntap', 'ptap', 'ngate', 'pgate', 'poly', 'licon', 'li1', 'mcon', 'met1', 'via', 'met2',
          'via2', 'met3', 'via3', 'met4', 'via4', 'met5']
LI = {n: i for i, n in enumerate(LAYERS)}
G = 5  # nm per unit
CUTS = ('licon', 'mcon', 'via', 'via2', 'via3', 'via4')
POWER = {'VPWR': 1, 'VPB': 1, 'vccd1': 1, 'vdd': 1, 'VGND': 0, 'VNB': 0, 'vssd1': 0, 'gnd': 0}


class Out:
    """A JSON header followed by typed arrays."""
    def __init__(self): self.head, self.parts, self.at = {'arrays': {}}, [], 0
    def add(self, name, code, values):
        a = array(code, values); b = a.tobytes()
        pad = -len(b) % 4
        self.head['arrays'][name] = [{'B': 'u8', 'H': 'u16', 'h': 'i16', 'i': 'i32', 'I': 'u32'}[code], self.at, len(a)]
        self.parts.append(b + b'\0' * pad); self.at += len(b) + pad
    def save(self, path):
        h = json.dumps(self.head, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<I', len(h))); f.write(h)
            for p in self.parts: f.write(p)
        print(f'{path}: {os.path.getsize(path) / 1e6:.2f} MB')


def u(v):
    assert v % G == 0, v
    return v // G


class CellBook:
    """Shapes and transistors of each distinct cell, stored once."""
    def __init__(self): self.meta, self.box, self.layer, self.net, self.tbox, self.tinfo, self.runs = [], [], [], [], [], [], []

    def add(self, layout, cell, pins=(), traced=True):
        nets, s0, t0 = list(pins), len(self.layer), len(self.tinfo) // 5
        def local(name):
            if name not in nets: nets.append(name)
            return nets.index(name)
        if traced:
            l2n, L, circ = extract(layout, cell)
            if circ is not None:
                gates = {k: [p.bbox() for p in L[k].each_merged()] for k in ('ngate', 'pgate')}
                for net in circ.each_net():
                    n = local(net.expanded_name())
                    for lname in LAYERS:
                        if lname in ('ngate', 'pgate'): continue
                        for x0, y0, x1, y1, _ in rects(l2n.shapes_of_net(net, L[lname], True)):
                            self.shape(lname, x0, y0, x1, y1, n)
                for d in circ.each_device():
                    kind = d.device_class().name
                    c = d.trans.disp; cx, cy = round(c.x * 1000), round(c.y * 1000)
                    g = next(b for b in gates[kind + 'gate'] if b.contains(kdb.Point(cx, cy)))
                    t = [local(d.net_for_terminal(x).expanded_name()) for x in ('G', 'S', 'D')]
                    self.tbox += [u(g.left), u(g.bottom), u(g.right), u(g.top)]
                    self.tinfo += [int(kind == 'p'), *t, 0]
                    self.shape(kind + 'gate', g.left, g.bottom, g.right, g.top, t[0])
        else:
            for k, spec in MASKS.items():
                if k in ('nsdm', 'psdm'): continue
                li = layout.find_layer(*spec)
                if li is None: continue
                reg = kdb.Region(cell.begin_shapes_rec(li)).merged()
                for x0, y0, x1, y1, _ in rects(reg): self.shape({'diff': 'nsd', 'tap': 'ptap'}.get(k, k), x0, y0, x1, y1, 255)
        b = cell.bbox()
        self.meta.append({'name': cell.name, 'nets': nets, 'shapes': [s0, len(self.layer) - s0], 'fets': [t0, len(self.tinfo) // 5 - t0], 'box': [b.left, b.bottom, b.right, b.top]})
        return len(self.meta) - 1

    def add_pad(self, layout, cell):
        """Pad cells: full shapes, contacts as grids, and names only for the few wires that matter."""
        l2n, L, circ = pad_nets(layout, cell)
        nets, s0, r0 = ['PAD', 'IN', 'OUT', 'high', 'low', 'other'], len(self.layer), len(self.runs) // 10
        high, low = re.compile(r'V(CCD|DDIO|DDA|SWITCH|CCHIB|DDIO_Q)'), re.compile(r'V(SSD|SSIO|SSA|SSIO_Q)')
        named = {k: [kdb.Region() for _ in nets] for k in L}
        for net in circ.each_net() if circ else ():
            words = net.expanded_name().split(',')
            n = next((i for i, w in enumerate(nets[:3]) if w in words), 3 if any(high.match(w) for w in words) else 4 if any(low.match(w) for w in words) else None)
            if n is None: continue
            for k in L:
                if k not in ('nwell', 'ngate', 'pgate', 'nsd', 'psd', 'ntap', 'ptap'): named[k][n] += l2n.shapes_of_net(net, L[k], True)
        for k in LAYERS:
            rest = L[k].dup().merged()
            for n, reg in enumerate(named[k][:5]):
                reg = reg.merged(); rest = rest - reg if reg.count() else rest
                self.put(k, reg, n)
            self.put(k, rest, 5)
        b = cell.bbox()
        self.meta.append({'name': cell.name, 'nets': nets, 'shapes': [s0, len(self.layer) - s0], 'runs': [r0, len(self.runs) // 10 - r0], 'fets': [0, 0], 'box': [b.left, b.bottom, b.right, b.top]})
        return len(self.meta) - 1
    def put(self, k, reg, n):
        if k in CUTS:
            for r in runs([(p.bbox().left, p.bbox().bottom, p.bbox().right, p.bbox().top) for p in reg.each_merged()]): self.runs += [LI[k], n, *(round(v / G) if i not in (4, 6) else v for i, v in enumerate(r))]
        else:
            for x0, y0, x1, y1, _ in rects(reg): self.shape(k, x0, y0, x1, y1, n)

    def shape(self, lname, x0, y0, x1, y1, n):
        self.box += [round(x0 / G), round(y0 / G), round(x1 / G), round(y1 / G)]
        self.layer.append(LI[lname]); self.net.append(min(n, 255))

    def write(self, out, prefix):
        out.head[prefix] = self.meta
        out.add(prefix + 'Box', 'i' if max(map(abs, self.box)) > 32767 else 'h', self.box); out.add(prefix + 'Layer', 'B', self.layer); out.add(prefix + 'Net', 'B', self.net)
        out.add(prefix + 'FetBox', 'h', self.tbox); out.add(prefix + 'Fet', 'B', self.tinfo)
        if self.runs: out.add(prefix + 'Run', 'i', self.runs)


def runs(boxes):
    """Contacts come in regular grids. Describe each grid once: [x0, y0, w, h, columns, column step, rows, row step]."""
    by_row = collections.defaultdict(list)
    for x0, y0, x1, y1 in boxes: by_row[y0, x1 - x0, y1 - y0].append(x0)
    lines = collections.defaultdict(list)
    for (y, w, h), xs in by_row.items():
        xs.sort(); i = 0
        while i < len(xs):
            j = i + 1; step = xs[j] - xs[i] if j < len(xs) else 0
            while j < len(xs) and xs[j] - xs[j - 1] == step: j += 1
            if j - i == 2 and j < len(xs): j = i + 1; step = 0
            lines[xs[i], w, h, j - i, step].append(y); i = j
    out = []
    for (x, w, h, nx, dx), ys in lines.items():
        ys.sort(); i = 0
        while i < len(ys):
            j = i + 1; step = ys[j] - ys[i] if j < len(ys) else 0
            while j < len(ys) and ys[j] - ys[j - 1] == step: j += 1
            out.append([x, ys[i], w, h, nx, dx, j - i, step]); i = j
    return out


def pad_nets(layout, cell):
    """Which shapes of a pad cell hang together, named by the label on them. No transistors: just metal."""
    l2n = kdb.LayoutToNetlist(kdb.RecursiveShapeIterator(layout, cell, [])); l2n.threads = 8
    raw = {k: l2n.make_layer(layout.layer(*v), k) for k, v in MASKS.items()}
    text = {k: l2n.make_text_layer(layout.layer(*v), 't_' + k) for k, v in LABELS.items()}
    gate = raw['diff'] & raw['poly']; sd = raw['diff'] - raw['poly']
    L = {'nwell': raw['nwell'], 'ngate': gate - raw['nwell'], 'pgate': gate & raw['nwell'], 'nsd': sd - raw['nwell'], 'psd': sd & raw['nwell'],
         'ntap': raw['tap'] & raw['nwell'], 'ptap': raw['tap'] - raw['nwell'], **{k: raw[k] for k in ('poly', *LAYERS[LI['licon']:])}}
    for k in ('ngate', 'pgate', 'nsd', 'psd', 'ntap', 'ptap'): l2n.register(L[k], k)
    chain = ['li1', 'mcon', 'met1', 'via', 'met2', 'via2', 'met3', 'via3', 'met4', 'via4', 'met5']
    for k in ('poly', 'licon', *chain): l2n.connect(L[k])
    l2n.connect(L['poly'], L['licon']); l2n.connect(L['licon'], L['li1'])
    for a, b in zip(chain, chain[1:]): l2n.connect(L[a], L[b])
    for k in ('li1', 'met1', 'met2', 'met3', 'met4', 'poly'): l2n.connect(L[k], text[k])
    l2n.extract_netlist()
    return l2n, L, l2n.netlist().circuit_by_name(cell.name)


def morton(x, y):
    r = 0
    for i in range(12): r |= (x >> i & 1) << 2 * i | (y >> i & 1) << 2 * i + 1
    return r


def main(def_path, nl, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    top_name, net_id, cell_id = logic.main(nl, out_dir + '/logic.json')
    o = kdb.LoadLayoutOptions(); c = o.lefdef_config
    c.dbu, c.net_property_name, c.instance_property_name, c.read_lef_with_def = 0.001, 'net', 'inst', False
    lib = PDK + '/libs.ref'
    c.lef_files = [lib + '/sky130_fd_sc_hd/techlef/sky130_fd_sc_hd__nom.tlef', lib + '/sky130_fd_sc_hd/lef/sky130_fd_sc_hd.lef',
                   lib + '/sky130_fd_sc_hd/lef/sky130_ef_sc_hd.lef', lib + f'/sky130_sram_macros/lef/{SRAM}.lef']
    if top_name == 'turtle_chip':
        import glob
        c.lef_files += sorted(glob.glob(lib + '/sky130_fd_io/lef/sky130_ef_io*.lef'))
    c.macro_resolution_mode = 1
    for k in ('produce_lef_pins', 'produce_obstructions', 'produce_blockages', 'produce_pins', 'produce_labels', 'produce_cell_outlines'): setattr(c, k, False)
    ly = kdb.Layout(); ly.read(def_path, o)
    top = next(t for t in ly.top_cells() if t.name == top_name)
    out = Out()
    die = [int(v) for v in next(l for l in open(def_path) if l.startswith('DIEAREA')).replace('(', '').replace(')', '').split()[1:5]]
    out.head['die'] = die

    # --- routed wires, each tagged with its net ---
    unknown = collections.Counter()
    def nid(name):
        if name in POWER: return POWER[name]
        n = net_id.get(name)
        if n is None: unknown[name] += 1
        return 65535 if n is None else n
    wires, lookup = [], {}
    layer_of = {}
    for li in ly.layer_indexes():
        name = ly.get_info(li).name
        if name in LI: layer_of[li] = LI[name]
    cell = 20000  # nm, spatial hash
    for li, code in layer_of.items():
        grid = lookup.setdefault(code, collections.defaultdict(list))
        for s in top.shapes(li).each():
            b = s.bbox(); n = nid(dict(ly.properties(s.prop_id)).get('net', '?') if s.prop_id else '?')
            wires.append((code, morton(b.left // 40000, b.bottom // 40000), n, b.left, b.bottom, b.right, b.top))
            for gx in range(b.left // cell, b.right // cell + 1):
                for gy in range(b.bottom // cell, b.top // cell + 1): grid[gx, gy].append((b, n))
    art = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../art/turtles.json')
    if top_name == 'turtle_chip' and os.path.exists(art):       # drawings in the top metal, connected to nothing
        for b in json.load(open(art)): wires.append((LI['met5'], morton(b[0] // 40000, b[1] // 40000), 65535, *b))
    wires.sort()
    out.add('wireLayer', 'B', [w[0] for w in wires]); out.add('wireNet', 'H', [w[2] for w in wires])
    out.add('wireBox', 'i', [round(v / G) for w in wires for v in w[3:]])

    # --- vias, and cells ---
    kinds, vias, insts, blocks, pads = {}, [], [], [], []
    layout_types = {}
    for i in top.each_inst():
        name, t = i.cell.name, i.trans
        if name.startswith('VIA'):
            if name not in kinds:
                kinds[name] = [[layer_of[li], round(b.left / G), round(b.bottom / G), round(b.right / G), round(b.top / G)]
                               for li in layer_of for b in (s.bbox() for s in i.cell.shapes(li).each())]
                kinds[name].sort()
            p, n = kdb.Point(t.disp.x, t.disp.y), None
            for lay in sorted({k[0] for k in kinds[name]}):
                for b, m in lookup.get(lay, {}).get((p.x // cell, p.y // cell), ()):
                    if b.contains(p): n = m; break
                if n is not None: break
            if n is None:             # a power stack can meet its rail inside a cell rather than on a wire
                near = [m for g in lookup.values() for b, m in g.get((p.x // cell, p.y // cell), ()) if m < 2 and b.enlarged(400, 400).contains(p)]
                n = near[0] if near else None
            if n is None: unknown['(via)'] += 1; n = 65535
            vias.append((list(kinds).index(name), morton(p.x // 40000, p.y // 40000), p.x, p.y, n))
        else:
            inst = dict(ly.properties(i.prop_id)).get('inst', '')
            rec = (name, t.disp.x, t.disp.y, t.rot, cell_id.get(logic.clean(inst), -1))
            (blocks if name == SRAM else pads if '_io__' in name else insts).append(rec)
    vias.sort()
    out.head['viaKinds'] = list(kinds.values())
    out.add('viaKind', 'B', [v[0] for v in vias]); out.add('viaAt', 'i', [round(q / G) for v in vias for q in v[2:4]]); out.add('viaNet', 'H', [v[4] for v in vias])

    # --- standard cells ---
    sc = kdb.Layout(); sc.read(SC_GDS)
    pins = {t['name']: [p[0] for p in t['pins']] for t in json.load(open(out_dir + '/logic.json'))['types']}
    book, index = CellBook(), {}
    for name in sorted({i[0] for i in insts}):
        cc = sc.cell(name)
        if cc is None: raise SystemExit('no layout for ' + name)
        index[name] = book.add(sc, cc, pins.get(name, ()))
    book.write(out, 'cells')
    insts.sort(key=lambda i: (index[i[0]], morton(i[1] // 40000, i[2] // 40000)))
    out.add('instType', 'H', [index[i[0]] for i in insts]); out.add('instAt', 'i', [round(q / G) for i in insts for q in i[1:3]])
    out.add('instRot', 'B', [i[3] for i in insts]); out.add('instCell', 'i', [i[4] for i in insts])

    # --- the ring of pads ---
    io = CellBook(); io_index = {}
    if pads:
        import glob
        lyi = kdb.Layout()
        for f in glob.glob(PDK + '/libs.ref/sky130_fd_io/gds/*.gds'): lyi.read(f)
        for name in sorted({p[0] for p in pads}): io_index[name] = io.add_pad(lyi, lyi.cell(name)); print('pad cell', name, len(io.layer), 'shapes', len(io.runs) // 10, 'grids', flush=True)
    io.write(out, 'io')
    if not pads: out.add('ioRun', 'i', [])
    out.add('ioType', 'B', [io_index[p[0]] for p in pads]); out.add('ioAt', 'i', [round(q / G) for p in pads for q in p[1:3]])
    out.add('ioRot', 'B', [p[3] for p in pads]); out.add('ioCell', 'i', [p[4] for p in pads])

    # --- memory block: its own small library of cells, placed many times ---
    sr = kdb.Layout(); sr.read(SRAM_GDS)
    top_s = sr.cell(SRAM); origin = top_s.bbox()
    own = [sr.find_layer(*v) for k, v in MASKS.items() if k not in ('nsdm', 'psdm')]
    own = [x for x in own if x is not None]
    sbook, sidx, place = CellBook(), {}, []
    def leaf(cl):          # keep small cells whole: a bit cell reads better as one piece
        return not any(True for _ in cl.each_inst()) or cl.name.startswith('sky130_fd_bd_sram__openram_dp_cell')
    def down(cl, trans):
        flat = leaf(cl)
        if flat or any(cl.shapes(li).size() for li in own):
            if cl.name not in sidx:
                if flat: sidx[cl.name] = sbook.add(sr, cl, (), 'dp_cell' in cl.name)
                else:
                    tmp = kdb.Layout(); tmp.dbu = sr.dbu; tc = tmp.create_cell(cl.name)
                    for li in own: tc.shapes(tmp.layer(sr.get_info(li))).insert(cl.shapes(li))
                    sidx[cl.name] = sbook.add(tmp, tc, (), False)
            place.append((sidx[cl.name], trans.disp.x, trans.disp.y, trans.rot))
        if flat: return
        for i in cl.each_inst():
            for a in range(max(1, i.na)):
                for b in range(max(1, i.nb)):
                    down(i.cell, trans * kdb.Trans(i.a * a + i.b * b) * i.trans)
    down(top_s, kdb.Trans())
    place.sort()
    # Which bit does each cell hold? The macro's netlist says column = bit * 4 + the two low address bits and
    # row = the rest of the address, counted from the corner nearest the first data pin. In the cell, the
    # stored value is the node that the first port reaches through its bit line.
    bitk = next(i for i, m in enumerate(sbook.meta) if m['name'].endswith('openram_dp_cell'))
    m = sbook.meta[bitk]; t0, tn = m['fets']; N = list(m['nets'])
    for line, name in (('bl0', 'Q'), ('br0', 'Qn')):
        for t in range(t0, t0 + tn):
            _, g, s1, d1, _ = sbook.tinfo[t * 5:t * 5 + 5]
            if N[g] == 'wl0' and line in (N[s1], N[d1]): m['nets'][d1 if N[s1] == line else s1] = name
    def centre(p):
        q = kdb.Trans(p[3] % 4, p[3] >= 4, 0, 0) * kdb.Point(1560, 988)
        return p[1] + q.x, p[2] + q.y
    at = {i: centre(p) for i, p in enumerate(place) if p[0] == bitk}
    group = lambda v: {x: k for k, g in enumerate(sorted({round(x / 400) for x in v})) for x in v if round(x / 400) == g}
    cols, rows_ = group({c[0] for c in at.values()}), group({c[1] for c in at.values()})
    assert len(set(cols.values())) == 128 and len(set(rows_.values())) == 128, (len(set(cols.values())), len(set(rows_.values())))
    bit = [-1] * len(place)
    for i, (x, y) in at.items(): c, r = cols[x], rows_[y]; bit[i] = (r << 2 | c & 3) * 32 + (c >> 2)
    assert sorted(b for b in bit if b >= 0) == list(range(16384))
    sbook.write(out, 'sram'); out.add('sramBit', 'h', bit)
    out.add('sramType', 'H', [p[0] for p in place]); out.add('sramAt', 'i', [round(q / G) for p in place for q in p[1:3]]); out.add('sramRot', 'B', [p[3] for p in place])
    out.head['blocks'] = [{'x': b[1], 'y': b[2], 'rot': b[3], 'cell': b[4], 'w': origin.width(), 'h': origin.height()} for b in blocks]
    out.head['layers'] = LAYERS
    out.save(out_dir + '/layout.bin')
    print(f'{len(wires)} wires, {len(vias)} vias, {len(insts)} cells of {len(index)} kinds, {len(book.layer)} cell shapes, '
          f'{sum(book.meta[index[i[0]]]["fets"][1] for i in insts)} transistors in logic; '
          f'SRAM: {len(sidx)} kinds, {len(place)} placements, {len(sbook.layer)} shapes')
    if unknown: print('unmatched:', sum(unknown.values()), unknown.most_common(8))


if __name__ == '__main__':
    main(*sys.argv[1:])
