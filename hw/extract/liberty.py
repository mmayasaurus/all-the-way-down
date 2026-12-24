"""Reads what each standard cell is supposed to do from the kit's timing library."""
import re

def blocks(text, kind):
    for m in re.finditer(kind + r'\s*\(([^)]*)\)\s*\{', text):
        depth, i = 1, m.end()
        while depth:
            c = text[i]
            depth += (c == '{') - (c == '}')
            i += 1
        yield m[1].replace('"', '').strip(), text[m.end():i - 1]

def attr(body, name):
    m = re.search(r'\b' + name + r'\s*:\s*"?([^";]*)"?\s*;', body)
    return m[1].strip() if m else None

def parse_expr(s):
    """'(!A&B) | (C)' -> ['or', ['and', ['not', 'A'], 'B'], 'C']"""
    toks = re.findall(r'[A-Za-z_]\w*|[()!&|^*+\']|[01]', s)
    pos = 0
    def peek():
        return toks[pos] if pos < len(toks) else None
    def take():
        nonlocal pos
        pos += 1
        return toks[pos - 1]
    def atom():
        t = take()
        if t == '(':
            e = orx(); assert take() == ')'
        elif t == '!':
            return ['not', atom()]
        else:
            e = {'0': 0, '1': 1}.get(t, t)
        while peek() == "'":
            take(); e = ['not', e]
        return e
    def chain(sub, ops, name):
        e = [sub()]
        while peek() in ops:
            take(); e.append(sub())
        return e[0] if len(e) == 1 else [name] + e
    def andx(): return chain(atom, ('&', '*'), 'and')
    def xorx(): return chain(andx, ('^',), 'xor')
    def orx(): return chain(xorx, ('|', '+'), 'or')
    e = orx()
    assert pos == len(toks), s
    return e

def load(path, wanted):
    text = open(path).read()
    out = {}
    for m in re.finditer(r'\n\s*cell\s*\(\s*"?([^")]*)"?\s*\)\s*\{', text):
        name = m[1]
        if name not in wanted:
            continue
        depth, i = 1, m.end()
        for mm in re.finditer(r'[{}]', text[m.end():]):
            depth += 1 if mm[0] == '{' else -1
            if not depth:
                i = m.end() + mm.start(); break
        body = text[m.end():i]
        cell = {'name': name, 'area': float(attr(body, 'area')), 'pins': [], 'out': {}}
        for pin, pb in blocks(body, r'\bpin'):
            d = attr(pb, 'direction')
            cell['pins'].append([pin, 'i' if d == 'input' else 'o'])
            f = attr(pb, 'function')
            if f is not None and d == 'output':
                cell['out'][pin] = f
        ffs = list(blocks(body, r'\bff'))
        if ffs:
            q, fb = ffs[0]
            cell['ff'] = {'state': [x.strip() for x in q.split(',')],
                          'clock': attr(fb, 'clocked_on'), 'next': attr(fb, 'next_state'),
                          'clear': attr(fb, 'clear'), 'preset': attr(fb, 'preset')}
        if list(blocks(body, r'\blatch')):
            cell['latch'] = True
        out[name] = cell
    return out
