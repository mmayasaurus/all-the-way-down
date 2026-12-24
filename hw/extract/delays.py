"""How long does each gate take? python3 delays.py chip.sdf logic.json out.bin

After routing, the timing tool works out the delay through every gate and along every wire from their
real shapes. This boils that down to one byte per input pin, in units of 10 picoseconds: the time from
that input changing to the output following, averaged over rising and falling.
"""
import json, re, sys, collections
from logic import clean

def main(sdf, logic, out):
    chip = json.load(open(logic)); un = lambda s: clean(s.replace('\\', ''))
    gate, wire = collections.defaultdict(float), collections.defaultdict(float)
    num = lambda s: float(s.split(':')[-1] or 0) if s else 0.0
    inst, top = '', True
    for l in open(sdf):
        m = re.match(r'\s*\(INSTANCE ?(\S*?)\)', l)
        if m: inst = un(m[1]); continue
        m = re.match(r'\s*\(INTERCONNECT (\S+) (\S+) \(([^)]*)\)(?: \(([^)]*)\))?', l)
        if m:
            a, b = num(m[3]), num(m[4]) if m[4] else num(m[3]); path = m[2]
            if '.' not in path: continue                  # ends at one of the chip's own pins
            i, p = re.match(r'(.*)\.([^.]+)$', path).groups(); wire[un(i), p] = max(wire[un(i), p], (a + b) / 2); continue
        m = re.match(r'\s*\(IOPATH (?:\((?:pos|neg)edge )?(\w+(?:\[\d+\])?)\)? \S+ \(([^)]*)\)(?: \(([^)]*)\))?', l)
        if m:
            a, b = num(m[2]), num(m[3]) if m[3] else num(m[2]); gate[inst, m[1]] = max(gate[inst, m[1]], (a + b) / 2)
    d, missing = bytearray(), 0
    for c in chip['cells']:
        if 'p' not in c: continue
        for p, way in chip['types'][c['t']]['pins']:
            t = gate.get((c['n'], p), 0) + wire.get((c['n'], p), 0) if way == 'i' else 0
            if way == 'i' and (c['n'], p) not in gate: missing += 1
            d.append(min(255, max(1, round(t * 100))) if way == 'i' else 0)
    open(out, 'wb').write(d)
    v = sorted(x for x in d if x)
    print(f'{len(v)} input pins, median {v[len(v) // 2] * 10} ps, slowest {v[-1] * 10} ps, {missing} with no gate delay (flip-flop data, antennas, pads)')

if __name__ == '__main__': main(*sys.argv[1:])
