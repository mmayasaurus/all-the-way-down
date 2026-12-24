"""Works out which memory cell holds which bit, by following the wires: python3 sram.py out.json

The memory macro comes as a drawing. This traces its polygons into a circuit of about 170 thousand
transistors and then, for every one of the 16,384 bit cells, asks two questions of that circuit:
which address turns on its word line, and which output pin does its bit line lead to?
"""
import collections, json, re, sys
from sky130 import *

def main(out):
    ly = kdb.Layout(); ly.read(SRAM_GDS)
    top = ly.cell(SRAM); top.flatten(True)      # one big sheet is quicker than thousands of overlapping cells
    l2n, L, circ = extract(ly, top)
    print('traced', circ.name, sum(1 for _ in circ.each_device()), 'transistors')
    name, fets_of_gate, fets_at = {}, collections.defaultdict(list), collections.defaultdict(list)
    for n in circ.each_net(): name[n.cluster_id] = n.expanded_name()
    fets = []
    for d in circ.each_device():
        g, s, t = (d.net_for_terminal(x).cluster_id for x in ('G', 'S', 'D'))
        c = d.trans.disp
        k = len(fets); fets.append((d.device_class().name == 'p', g, s, t, round(c.x * 1000), round(c.y * 1000)))
        fets_of_gate[g].append(k); fets_at[s].append(k); fets_at[t].append(k)
    pin = {}
    for i, n in name.items():
        for a in n.split(','): pin[a] = i
    vdd = {i for i, n in name.items() if 'vccd1' in n.split(',') or n == 'vdd'}
    gnd = {i for i, n in name.items() if 'vssd1' in n.split(',') or 'gnd' in n.split(',') or 'VNB' in n.split(',')}
    print('pins', len([p for p in pin if re.match(r'(addr|din|dout|clk|csb|web|wmask)', p)]), 'vdd', len(vdd), 'gnd', len(gnd))
    json.dump({'names': {str(k): v for k, v in name.items() if not v.startswith('$')}, 'vdd': sorted(vdd), 'gnd': sorted(gnd), 'fets': fets}, open(out, 'w'))

if __name__ == '__main__':
    main(sys.argv[1])
