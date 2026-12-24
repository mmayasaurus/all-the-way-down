"""Exports the finished netlist as compact JSON for the browser: python3 logic.py netlist.v out.json"""
import json, os, re, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import liberty
from sky130 import SC_LIB, SRAM

def main(nl, out, placement=None):
    here = os.path.dirname(os.path.abspath(__file__))
    tmp = tempfile.mkdtemp() + '/n.json'
    subprocess.run(['yosys', '-q', '-p', f'read_liberty -lib -ignore_miss_func {SC_LIB}; read_verilog -lib '
                    f'{here}/../rtl/blackbox/{SRAM}.v; read_verilog {nl}; hierarchy -top turtle; write_json {tmp}'], check=True)
    mod = json.load(open(tmp))['modules']['turtle']
    used = sorted({c['type'] for c in mod['cells'].values()})
    lib = liberty.load(SC_LIB, set(used))
    # Net names: prefer the friendliest alias for each bit.
    name = {}
    for n, v in mod['netnames'].items():
        for i, b in enumerate(v['bits']):
            if isinstance(b, str): continue
            label = f'{n}[{i + v.get("offset", 0)}]' if len(v['bits']) > 1 else n
            score = (bool(v['hide_name']) or bool(re.search(r'_\d+_$', n)) or n.startswith('net'), n.startswith('clknet'), len(label))
            if b not in name or score < name[b][0]: name[b] = (score, label)
    ids, nets = {}, ['0', '1']            # nets 0 and 1 are the constants
    def net(b):
        if b in ('0', 'x'): return 0
        if b == '1': return 1
        if b not in ids:
            ids[b] = len(nets); nets.append(name[b][1] if b in name else f'n{b}')
        return ids[b]
    types, modules, cells = [], [], []
    for t in used:
        if t == SRAM:
            types.append({'name': t, 'sram': True, 'pins': [], 'out': {}}); continue
        c = lib.get(t) or {'pins': [], 'out': {}}
        e = {'name': t, 'pins': c['pins'], 'out': {p: liberty.parse_expr(f) for p, f in c['out'].items()}}
        if 'ff' in c:
            f = c['ff']; assert not f['clear'] and not f['preset'], t
            e['ff'] = {'q': f['state'][0], 'qn': f['state'][1], 'clock': f['clock'], 'next': liberty.parse_expr(f['next'])}
        assert 'latch' not in c, t
        types.append(e)
    tid = {t: i for i, t in enumerate(used)}
    for cname, c in mod['cells'].items():
        if c['type'] != SRAM and not types[tid[c['type']]]['pins']: continue      # filler: nothing but wells
        inst = cname.lstrip('\\')
        m = inst.rsplit('.', 1)[0] if '.' in inst else 'top'
        if m not in modules: modules.append(m)
        conn = c['connections']
        rec = {'n': inst, 't': tid[c['type']], 'm': modules.index(m)}
        if c['type'] == SRAM:
            rec['sram'] = {p: [net(b) for b in bits] for p, bits in conn.items() if not p.startswith('v')}
        else:
            rec['p'] = [net(conn[p][0]) if p in conn and conn[p] else -1 for p, _ in types[tid[c['type']]]['pins']]
        cells.append(rec)
    ports = {p: {'dir': v['direction'], 'nets': [net(b) for b in v['bits']]} for p, v in mod['ports'].items() if not re.match(r'v(cc|ss)', p)}
    json.dump({'nets': nets, 'types': types, 'modules': modules, 'cells': cells, 'ports': ports}, open(out, 'w'), separators=(',', ':'))
    print(f'{len(cells)} cells, {len(nets)} nets, {len(types)} types, {len(modules)} blocks -> {os.path.getsize(out) / 1e6:.2f} MB')
    # Every alias of every wire, so that the layout's net names can be matched up.
    by_name = {}
    for n, v in mod['netnames'].items():
        for i, b in enumerate(v['bits']):
            if isinstance(b, int) and b in ids:
                by_name[f'{n}[{i + v.get("offset", 0)}]' if len(v['bits']) > 1 else n] = ids[b]
    return by_name, {c['n']: i for i, c in enumerate(cells)}

if __name__ == '__main__':
    main(*sys.argv[1:])
