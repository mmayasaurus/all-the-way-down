import type { Cart } from '../games/index.ts';
import type { MemoryMap } from '../data/memory.ts';
import { CompileError, type Compiled, compile } from '../lang/index.ts';
import { disasm } from '../lang/disasm.ts';
import type { SimFrame } from '../sim/messages.ts';
import { sheet } from './sheet.ts';

/** Write a program, watch it run. The heavy text editor is only fetched when somebody opens this. */

export interface EditorHooks {
  /** put this program in the console */
  run(program: Compiled): void;
  /** go and look at a variable in the memory */
  visit(address: number, size: number): void;
  close(): void;
}
type View = import('@codemirror/view').EditorView;

const b64 = (b: Uint8Array) =>
  btoa(Array.from(b, (c) => String.fromCharCode(c)).join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const through = async (data: Uint8Array<ArrayBuffer>, s: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(s)).arrayBuffer());
/** Programs travel inside the link itself; nothing is stored anywhere. */
export async function toLink(source: string): Promise<string> {
  return `#code=${b64(await through(new TextEncoder().encode(source), new CompressionStream('deflate-raw')))}`;
}
export async function fromLink(hash: string): Promise<string | undefined> {
  const m = /^#code=([\w-]+)(?:&|$)/.exec(hash);
  if (!m || m[1].length > 60000) return undefined;
  try {
    const s = new TextDecoder().decode(await through(unb64(m[1]), new DecompressionStream('deflate-raw')));
    return s.length > 200_000 ? undefined : s;
  } catch {
    return undefined;
  }
}
/** The first comment names the program. */
export const titleOf = (source: string): string => (/^\s*\/\/\s*([^\n:.,]{1,18})/.exec(source)?.[1] ?? 'yours').trim();

export class Editor {
  readonly panel = document.createElement('section');
  private readonly host = document.createElement('div');
  private readonly status = document.createElement('p');
  private readonly vars = document.createElement('div');
  private readonly now = document.createElement('code');
  private readonly hooks: EditorHooks;
  private readonly memory: MemoryMap;
  private view: View | undefined;
  private setSource: ((s: string) => void) | undefined;
  private mark: ((line: number, message: string | undefined, col: number) => void) | undefined;
  private highlight: ((line: number) => void) | undefined;
  private timer = 0;
  private quiet = false;
  source = '';
  program: Compiled | undefined;

  constructor(parent: HTMLElement, memory: MemoryMap, hooks: EditorHooks) {
    this.hooks = hooks;
    this.memory = memory;
    this.panel.className = 'panel editor';
    this.panel.hidden = true;
    this.panel.setAttribute('aria-label', 'Code');
    this.host.className = 'code';
    this.status.className = 'status';
    this.vars.className = 'vars';
    this.now.className = 'now';
    const bar = document.createElement('div');
    bar.className = 'row';
    const btn = (t: string, f: () => void) => {
      const b = document.createElement('button');
      b.textContent = t;
      b.addEventListener('click', f);
      bar.append(b);
      return b;
    };
    btn('Start again', () => this.build(true));
    const share = btn('Copy link', () => {
      toLink(this.source)
        .then(async (h) => {
          history.replaceState(null, '', h);
          await navigator.clipboard.writeText(location.href);
          share.textContent = 'Copied';
        })
        .catch(() => {
          share.textContent = 'It is in the address bar';
        })
        .finally(() =>
          setTimeout(() => {
            share.textContent = 'Copy link';
          }, 1800),
        );
    });
    const help = sheet(),
      ask = btn('Cheat sheet', () => {
        help.hidden = !help.hidden;
        this.host.hidden = !help.hidden;
        ask.textContent = help.hidden ? 'Cheat sheet' : 'Back to the code';
        if (!help.hidden) help.focus({ preventScroll: true });
      });
    btn('Close', () => hooks.close());
    this.panel.append(this.host, help, this.status, this.now, this.vars, bar);
    parent.append(this.panel);
  }

  /** what was last put in the editor, or last ran from it */
  private settled: string | undefined;
  /** Show a program without running it (it already is). Half-finished work on the same program is left alone. */
  open(source: string): void {
    if (source === this.settled) return;
    this.settled = this.source = source;
    this.quiet = true;
    this.setSource?.(source);
    this.quiet = false;
    this.build(false);
  }

  async show(on: boolean): Promise<void> {
    this.panel.hidden = !on;
    // Safari leaves the text cursor in a hidden editor, and the next key pressed would end up in the program.
    if (!on && this.panel.contains(getSelection()?.anchorNode ?? null)) {
      this.view?.contentDOM.blur();
      getSelection()?.removeAllRanges();
    }
    if (!on || this.view) return;
    const [
      { EditorView, Decoration, keymap, lineNumbers, drawSelection, highlightActiveLine },
      { EditorState, StateEffect, StateField },
      { defaultKeymap, history, historyKeymap, indentWithTab },
      { HighlightStyle, syntaxHighlighting, bracketMatching, indentUnit },
      { cpp },
      { setDiagnostics },
      { tags },
    ] = await Promise.all([
      import('@codemirror/view'),
      import('@codemirror/state'),
      import('@codemirror/commands'),
      import('@codemirror/language'),
      import('@codemirror/lang-cpp'),
      import('@codemirror/lint'),
      import('@lezer/highlight'),
    ]);
    const goto = StateEffect.define<number>(),
      running = Decoration.line({ class: 'running' });
    const field = StateField.define({
      create: () => Decoration.none,
      update(v, tr) {
        v = v.map(tr.changes);
        for (const e of tr.effects)
          if (e.is(goto))
            v =
              e.value > 0 && e.value <= tr.state.doc.lines
                ? Decoration.set([running.range(tr.state.doc.line(e.value).from)])
                : Decoration.none;
        return v;
      },
      provide: (f) => EditorView.decorations.from(f),
    });
    const style = HighlightStyle.define([
      { tag: [tags.keyword, tags.typeName, tags.controlKeyword], color: '#ffc45e', fontWeight: '650' },
      { tag: [tags.number, tags.string, tags.character], color: '#ff9c86' },
      { tag: tags.comment, color: '#7fb3a8', fontStyle: 'normal' },
      { tag: [tags.function(tags.variableName), tags.function(tags.definition(tags.variableName))], color: '#7fe3cf' },
      { tag: tags.operator, color: '#b9d9d0' },
    ]);
    this.view = new EditorView({
      parent: this.host,
      state: EditorState.create({
        doc: this.source,
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          bracketMatching(),
          highlightActiveLine(),
          indentUnit.of('  '),
          cpp(),
          syntaxHighlighting(style),
          field,
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.contentAttributes.of({ 'aria-label': 'Program', tabindex: '0' }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            this.source = u.state.doc.toString();
            if (this.quiet) return;
            clearTimeout(this.timer);
            this.timer = window.setTimeout(() => this.build(true), 650);
          }),
          EditorView.theme(
            {
              '&': { height: '100%', fontSize: '13.5px', color: '#eaf6ef' },
              '.cm-scroller': {
                fontFamily: '"Recursive Variable", monospace',
                fontVariationSettings: '"MONO" 1, "CASL" 0.3',
                lineHeight: '1.5',
              },
              '.cm-gutters': { background: 'transparent', color: '#6f9c93', border: '0' },
              '.cm-activeLine, .cm-activeLineGutter': { background: '#ffffff0d' },
              '.cm-content': { caretColor: '#ffc45e' },
              '.cm-cursor': { borderLeftColor: '#ffc45e' },
              '&.cm-focused': { outline: 'none' },
              '.running': { background: '#f7b63f3d' },
              '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { background: '#2f8f7e88 !important' },
              '.cm-tooltip': { background: '#0b2b29', border: '0', borderRadius: '8px' },
            },
            { dark: true },
          ),
        ],
      }),
    });
    const view = this.view;
    this.setSource = (s) =>
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: s }, selection: { anchor: 0 }, scrollIntoView: true });
    this.mark = (line, message, col) => {
      const l = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, line))),
        from = Math.min(l.to, l.from + col - 1);
      view.dispatch(
        setDiagnostics(view.state, message ? [{ from, to: Math.max(from, Math.min(l.to, from + 1)), severity: 'error', message }] : []),
      );
    };
    this.highlight = (line) => view.dispatch({ effects: goto.of(line) });
    this.build(false);
  }

  private build(run: boolean): void {
    const t0 = performance.now();
    try {
      const p = (this.program = compile(this.source));
      this.mark?.(1, undefined, 1);
      this.status.classList.remove('bad');
      this.status.textContent = `${p.bytes.length.toLocaleString('en')} of 8,192 bytes, compiled in ${Math.max(1, Math.round(performance.now() - t0))} ms.`;
      this.list(p);
      if (run) {
        this.settled = this.source;
        this.hooks.run(p);
      }
    } catch (e) {
      if (!(e instanceof CompileError)) throw e;
      this.status.classList.add('bad');
      this.status.textContent = `Line ${e.line}: ${e.message}.`;
      this.mark?.(e.line, e.message, e.col);
    }
  }
  private cells: { el: HTMLElement; at: number; size: number; was: number }[] = [];
  /** The program's variables, each one a door to the memory cells that hold it. */
  private list(p: Compiled): void {
    this.vars.replaceChildren();
    this.cells = [];
    const width = { char: 1, short: 2, int: 4 } as Record<string, number>,
      mine = p.symbols
        .filter((s) => s.t.k in width && !s.name.startsWith('__'))
        .map((s) => ({ name: s.name, at: s.addr, size: width[s.t.k] }))
        .slice(0, 14);
    if (!mine.length) return;
    const lead = document.createElement('span');
    lead.textContent = 'In memory now:';
    this.vars.append(lead);
    for (const s of mine) {
      const b = document.createElement('button'),
        v = document.createElement('b');
      b.append(`${s.name} `, v);
      b.title = `See the ${s.size * 8} cells that hold ${s.name}`;
      b.addEventListener('click', () => this.hooks.visit(s.at, s.size));
      this.vars.append(b);
      this.cells.push({ el: v, at: s.at, size: s.size, was: NaN });
    }
  }
  private lineShown = 0;
  update(f: SimFrame, slow: boolean): void {
    if (this.panel.hidden || !this.program) return;
    for (const c of this.cells) {
      const v = this.memory.read(f.ram, c.at, c.size);
      if (v !== c.was) {
        c.was = v;
        c.el.textContent = String(v);
      }
    }
    const l = slow ? this.program.lines[f.pc >> 2] : undefined,
      line = l && !l.lib ? l.line : 0;
    if (line !== this.lineShown && (line || !slow)) {
      this.lineShown = line;
      this.highlight?.(line);
    }
    this.now.hidden = !slow;
    if (slow && l)
      this.now.textContent = `${(f.pc & ~3).toString(16).padStart(4, '0')}  ${disasm(this.program.words[f.pc >> 2] ?? 0, f.pc & ~3)}`;
  }
}
export type { Cart };
