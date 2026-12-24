"""Shared sky130 knowledge: mask layers, connectivity, and pulling circuits back out of drawn shapes.

The important function is `extract`: it looks only at the polygons in the layout, finds every place
where polysilicon crosses diffusion (that is a transistor), works out which shapes touch, and returns
the circuit. Nothing is taken from a schematic.
"""
import glob
import klayout.db as kdb

PDK = glob.glob('/hw/pdk/ciel/sky130/versions/*/sky130A')[0]
SC_GDS = PDK + '/libs.ref/sky130_fd_sc_hd/gds/sky130_fd_sc_hd.gds'
SC_LIB = PDK + '/libs.ref/sky130_fd_sc_hd/lib/sky130_fd_sc_hd__tt_025C_1v80.lib'
SRAM = 'sky130_sram_2kbyte_1rw1r_32x512_8'
SRAM_GDS = PDK + f'/libs.ref/sky130_sram_macros/gds/{SRAM}.gds'

# name -> (gds layer, datatype), bottom to top
MASKS = {
    'nwell': (64, 20), 'diff': (65, 20), 'tap': (65, 44), 'nsdm': (93, 44), 'psdm': (94, 20),
    'poly': (66, 20), 'licon': (66, 44), 'li1': (67, 20), 'mcon': (67, 44), 'met1': (68, 20),
    'via': (68, 44), 'met2': (69, 20), 'via2': (69, 44), 'met3': (70, 20), 'via3': (70, 44),
    'met4': (71, 20), 'via4': (71, 44), 'met5': (72, 20),
}
LABELS = {'li1': (67, 5), 'met1': (68, 5), 'met2': (69, 5), 'met3': (70, 5), 'met4': (71, 5),
          'poly': (66, 5), 'nwell': (64, 5), 'sub': (64, 59)}


def rects(region):
    """Every rectangle needed to cover a rectilinear region, without overlaps."""
    out = []
    for p in region.decompose_trapezoids_to_region(kdb.Polygon.TD_htrapezoids).each():
        b = p.bbox()
        out.append((b.left, b.bottom, b.right, b.top, p.is_box()))
    return out


def extract(layout, cell, flatten=True):
    """Returns (l2n, layers, circuit) for one cell, from its shapes alone."""
    l2n = kdb.LayoutToNetlist(kdb.RecursiveShapeIterator(layout, cell, []))
    l2n.threads = 8
    raw = {k: l2n.make_layer(layout.layer(*v), k) for k, v in MASKS.items()}
    text = {k: l2n.make_text_layer(layout.layer(*v), 't_' + k) for k, v in LABELS.items()}
    bulk = l2n.make_layer('bulk')
    active, poly, nwell = raw['diff'], raw['poly'], raw['nwell']
    gate = active & poly
    sd = active - poly
    pgate, ngate = gate & nwell, gate - nwell
    psd, nsd = sd & nwell, sd - nwell
    ntap, ptap = raw['tap'] & nwell, raw['tap'] - nwell
    L = {'nwell': nwell, 'ngate': ngate, 'pgate': pgate, 'nsd': nsd, 'psd': psd, 'ntap': ntap, 'ptap': ptap,
         'poly': poly, **{k: raw[k] for k in ('licon', 'li1', 'mcon', 'met1', 'via', 'met2', 'via2', 'met3',
                                             'via3', 'met4', 'via4', 'met5')}}
    for k in ('ngate', 'pgate', 'nsd', 'psd', 'ntap', 'ptap'):
        l2n.register(L[k], k)
    l2n.extract_devices(kdb.DeviceExtractorMOS4Transistor('p'), {'SD': psd, 'G': pgate, 'P': poly, 'W': nwell})
    l2n.extract_devices(kdb.DeviceExtractorMOS4Transistor('n'), {'SD': nsd, 'G': ngate, 'P': poly, 'W': bulk})
    for k in ('nwell', 'nsd', 'psd', 'ntap', 'ptap', 'poly', 'licon', 'li1', 'mcon', 'met1', 'via', 'met2',
              'via2', 'met3', 'via3', 'met4', 'via4', 'met5'):
        l2n.connect(L[k])
    for a, b in (('nwell', 'ntap'), ('nsd', 'licon'), ('psd', 'licon'), ('ntap', 'licon'), ('ptap', 'licon'),
                 ('poly', 'licon'), ('licon', 'li1'), ('li1', 'mcon'), ('mcon', 'met1'), ('met1', 'via'),
                 ('via', 'met2'), ('met2', 'via2'), ('via2', 'met3'), ('met3', 'via3'), ('via3', 'met4'),
                 ('met4', 'via4'), ('via4', 'met5')):
        l2n.connect(L[a], L[b])
    for k in ('li1', 'met1', 'met2', 'met3', 'met4', 'poly', 'nwell'):
        l2n.connect(L[k], text[k])
    l2n.connect_global(bulk, 'VNB')
    l2n.connect_global(ptap, 'VNB')
    l2n.extract_netlist()
    nl = l2n.netlist()
    if flatten:
        nl.flatten()
    return l2n, L, nl.circuit_by_name(cell.name)
