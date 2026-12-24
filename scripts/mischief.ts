// node scripts/mischief.ts [url] : do things in an awkward order, the way real people do, and complain if the page loses track of what is broken.
import { chromium, type Page } from 'playwright';
const url = process.argv[2] ?? 'http://localhost:5199/', only = process.argv[3], browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
let bad = 0; const ok = (what: string, good: boolean, note = '') => { if (!good) bad++; process.stdout.write(`${good ? 'ok  ' : 'BAD '} ${what}${note ? `: ${note}` : ''}\n`); };
interface W { sim(): { px: Uint8Array; ready: boolean; halted: boolean; other?: { px: Uint8Array } }; program: { cart: { id: string; title: string } }; rig: { dist: number }; copied: string }
const open = async (hash = '', wait = 1500) => {
  const p = await browser.newPage({ viewport: { width: 1100, height: 760 } }); p.on('pageerror', (e) => ok('no errors', false, e.message));
  await p.addInitScript(() => { navigator.clipboard.writeText = (t: string) => { (window as never as W).copied = t; return Promise.resolve(); }; });
  await p.goto(url + hash); await p.waitForFunction(() => (window as never as W).sim?.(), undefined, { timeout: 60000 }); await p.waitForTimeout(wait); return p;
};
const press = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click();
const hang = async (p: Page, title: string) => { await press(p, 'Museum'); await p.getByRole('button', { name: new RegExp(`^${title}`) }).click(); };
const wounds = (p: Page, n: number, ms = 20000) => p.waitForFunction((n) => { const w = document.querySelector('.wounds') as HTMLElement; return (w.hidden ? 0 : w.children.length) === n; }, n, { timeout: ms }).then(() => true, () => false);
const state = (p: Page) => p.evaluate(() => { const g = window as never as W, s = g.sim(), w = document.querySelector('.wounds') as HTMLElement; return { cart: g.program.cart.id, title: g.program.cart.title, cuts: w.hidden ? 0 : w.children.length, story: document.querySelector('.breaker h3')!.textContent!, hash: location.hash, lit: s.px.reduce((n, v) => n + (v ? 1 : 0), 0), halted: s.halted, light: [...document.querySelectorAll<HTMLElement>('.breaker .row button')].some((b) => !b.hidden && /light/i.test(b.textContent!)), same: s.other ? s.other.px.every((v, i) => v === s.px[i]) : undefined, focus: document.activeElement?.textContent ?? '' }; });
/** The bytes in the chip's memory: the program, its variables, and whatever was there when the power came on. */
const memory = (p: Page) => p.evaluate(() => [...(window as never as { sim(): { ram: Uint8Array } }).sim().ram]);
const press_tour = async (p: Page) => { await press(p, 'Tour'); await p.getByRole('button', { name: /What happens/ }).click(); };
const code = (s: string) => { const b = new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('deflate-raw'))); return b.arrayBuffer().then((a) => `#code=${Buffer.from(a).toString('base64url')}`); };
const mine = '// Mine\nvoid main() { while (1) { cls(5); rect(20, 20, 30, 30, 9); wait(1); } }\n';

const cases: Record<string, () => Promise<void>> = {
  async tour() {
    const p = await open(); await press(p, 'Break'); await hang(p, 'Picket'); await wounds(p, 1); await p.waitForTimeout(2500); const before = await state(p);
    await press_tour(p); await p.waitForTimeout(3000); const during = await state(p); await p.keyboard.press('r'); await press(p, 'Break'); const back = await wounds(p, 1); await p.waitForTimeout(2500); const after = await state(p);
    ok('a museum piece comes back alive after a tour', during.cuts === 0 && back && after.cart === before.cart && after.lit > before.lit * 0.5 && !after.halted && after.story === before.story, `${before.lit} dots, then ${after.lit}; ${after.story}`); await p.close();
  },
  async deep() {
    const p = await open('#game=blocks&cut=38869.0', 0); await p.mouse.move(550, 380); for (let i = 0; i < 40; i++) { await p.mouse.wheel(0, -100); await p.waitForTimeout(12); }
    const there = await wounds(p, 1, 9000); await p.waitForTimeout(1800); const s = await state(p); ok('diving at once does not lose the cut from a link', there && s.hash.includes('cut=38869.0') && s.hash.includes('game=blocks'), s.hash); await p.close();
  },
  async link() {
    const p = await open(); await press(p, 'Break'); await hang(p, 'QAMPE'); await wounds(p, 1); await p.evaluate(() => { location.hash = '#cut=38793.0'; }); await p.waitForTimeout(6500); const s = await state(p);
    ok('a link replaces what was there', s.cart === 'dive' && s.cuts === 1 && s.hash === '#cut=38793.0', `${s.cart}, ${s.cuts} cut, ${s.hash}`); await p.close();
  },
  async own() {
    const p = await open(await code(mine)); await p.waitForTimeout(1500); await press(p, 'Break'); await press(p, 'Cut one for me'); await wounds(p, 1); await press(p, 'Copy link'); await p.waitForTimeout(500); const link = await p.evaluate(() => (window as never as W).copied);
    ok('a link to a broken program has the program in it', /#code=[\w-]+&(at=[^&]+&)?cut=\d+\.\d+$/.test(link), link.slice(-60)); await p.close();
    const q = await open(new URL(link).hash), there = await wounds(q, 1, 9000), s = await state(q); ok('and brings both along', there && s.title === 'Mine', `${s.title}, ${s.cuts} cut`);
    await press(q, 'Games'); await q.getByRole('button', { name: 'Bricks', exact: true }).click(); await q.waitForTimeout(1200); const away = await state(q); await q.getByRole('button', { name: 'Mine', exact: true }).click(); await q.waitForTimeout(1200); const home = await state(q);
    ok('your own program stays on the shelf', away.cart === 'bricks' && home.title === 'Mine', `${away.title}, then ${home.title}`); await q.close();
  },
  async paused() {
    const p = await open(); let alike = 0; for (let i = 0; i < 6; i++) { await p.waitForTimeout(700 + i * 37); await press(p, 'Pause'); await press(p, 'Break'); await press(p, 'Cut one for me'); await p.waitForFunction(() => (window as never as W).sim().other, undefined, { timeout: 5000 }); await p.waitForTimeout(200); if ((await state(p)).same) alike++; await press(p, 'Mend everything'); await press(p, 'Break'); await press(p, 'Play'); }
    ok('a healthy console starts with the same picture', alike === 6, `${alike} of 6`); await p.close();
  },
  async light() {
    const p = await open(); await press(p, 'Break'); await press(p, 'Cut one for me'); await wounds(p, 1); let shown = 0; for (let i = 0; i < 8; i++) { await press_tour(p); await p.waitForTimeout(700 + i * 90); await p.keyboard.press('r'); await press(p, 'Break'); await wounds(p, 1); await p.waitForTimeout(600); if ((await state(p)).light) shown++; await press(p, 'Break'); await press(p, 'Break'); }
    ok('the damage can be lit up after a tour', shown === 8, `${shown} of 8`); await p.close();
  },
  async mend() {
    const p = await open(); await press(p, 'Break'); await press(p, 'Cut one for me'); await wounds(p, 1); await p.waitForTimeout(1500); await p.evaluate(() => { location.hash += ',38793.0'; }); await p.waitForTimeout(300); await press(p, 'Mend everything'); await p.waitForTimeout(5000); const s = await state(p);
    ok('mending also stops a cut that is on its way', s.cuts === 0, `${s.cuts} cuts, ${s.story}`);
    await hang(p, 'Butterfly'); await p.waitForTimeout(400); await press(p, 'Games'); await p.getByRole('button', { name: 'Bricks', exact: true }).click(); await p.waitForTimeout(300); await press(p, 'Break'); const t = await state(p); ok('another game ends the story of the last', t.story === 'Break something', t.story); await p.close();
  },
  async again() {
    const p = await open(); await press(p, 'Break'); await press(p, 'Cut one for me'); await wounds(p, 1); await p.waitForTimeout(1200); await press(p, 'Games'); await p.getByRole('button', { name: 'Dive', exact: true }).click(); await p.waitForTimeout(2000); const s = await state(p);
    ok('the address still knows what is broken', s.cuts === 1 && s.hash.includes('cut='), s.hash); await p.close();
  },
  async quick() {
    const p = await open(); await press(p, 'Games'); const bricks = async () => { await p.getByRole('button', { name: 'Bricks', exact: true }).click(); await p.waitForTimeout(2500); return memory(p); }, one = await bricks(), two = await bricks(); await press(p, 'Games');
    const fixed = one.flatMap((v, i) => (v === two[i] ? [i] : []));                    // what two goes at the same game have in common is the game
    await press_tour(p); await p.waitForTimeout(2500); await press(p, 'Tour'); await press_tour(p); await p.waitForTimeout(60); await press(p, 'Tour'); await p.waitForTimeout(3500); const s = await state(p), now = await memory(p), same = fixed.filter((i) => now[i] === two[i]).length / fixed.length; ok('the game under the label is the one that runs', s.cart === 'bricks' && same > 0.9, `${s.cart}, ${Math.round(same * 100)}% of the program is there`); await p.close();
  },
  async focus() {
    const p = await open(); await press(p, 'Break'); await p.getByRole('button', { name: 'Museum', exact: true }).focus(); await p.keyboard.press('Enter'); const piece = p.getByRole('button', { name: /^Butterfly/ }); await piece.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(200); const s = await state(p); ok('the keyboard keeps its place', s.focus === 'Museum', s.focus.slice(0, 30)); await p.close();
  },
  async fix() {
    const p = await open('#fix=2'), panel = () => p.evaluate(() => { const e = document.querySelector('.repair') as HTMLElement; return e.hidden ? 'closed' : e.querySelector('h3')!.textContent!; }), twin = () => p.evaluate(() => !!(window as never as W).sim().other), stop = async () => { await p.getByRole('button', { name: 'Stop at the first mistake' }).click({ timeout: 20000 }); await p.getByRole('button', { name: 'Show me where' }).waitFor({ timeout: 20000 }); };
    await stop(); const lit = await p.evaluate(() => (window as never as { sim(): { other: { odd: Uint8Array } } }).sim().other.odd.reduce((n, v) => n + (v ? 1 : 0), 0)); ok('a link to a repair stops at the first mistake', lit > 0 && lit < 9, `${lit} wires`);
    const tap = async () => { await p.evaluate(() => { const g = window as never as { find: { cellBox(i: number): number[] }; atlas: { place(x: number, y: number): unknown }; dive: { visit(a: unknown, d: number): void } }, b = g.find.cellBox(38869); g.dive.visit(g.atlas.place((b[0] + b[2]) / 2, (b[1] + b[3]) / 2), 2.2e-5); }); await p.waitForTimeout(3500); const q = await p.evaluate(() => { const g = window as never as { find: { cellBox(i: number): number[] }; atlas: { project(x: number, y: number): { x: number; y: number } } }, b = g.find.cellBox(38869); return g.atlas.project((b[0] + b[2]) / 2, (b[1] + b[3]) / 2); }); await p.mouse.click(q.x, q.y); await p.waitForTimeout(500); };
    await tap(); const found = await panel(); await press(p, 'Mend it'); await p.waitForTimeout(1500); const s = await state(p); ok('the broken gate can be found and mended', found === 'That is the one' && (await panel()).startsWith('Mended in') && s.cuts === 0 && !(await twin()) && s.hash === '#game=blocks', `${found}, ${await panel()}, ${s.hash}`);
    await press(p, 'Next in line'); await stop(); await press_tour(p); await p.waitForTimeout(3000); const tour = await panel(); await p.keyboard.press('r'); await press(p, 'Tour').catch(() => {}); await p.waitForTimeout(1200); const t = await state(p); ok('a tour puts the repair away', tour === 'closed' && t.cuts === 0 && t.hash === '', `${tour}, ${t.hash}`);
    await press(p, 'Fix'); await p.getByRole('button', { name: /Next in line|Take the first one/ }).click(); await stop(); await press(p, 'Break'); await p.waitForTimeout(800); ok('so does breaking something else', (await panel()) === 'closed' && !(await twin())); await press(p, 'Cut one for me'); await wounds(p, 1); await press(p, 'Fix'); await p.waitForTimeout(400); await p.getByRole('button', { name: /Next in line|Take the first one/ }).click(); await stop(); const u = await state(p); ok('a repair begins with a whole chip', u.cuts === 0, `${u.cuts} cuts`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(700); const v = await state(p); ok('closing the shop gives the console back', (await panel()) === 'closed' && !(await twin()) && v.hash === '', v.hash); const clocks = () => p.evaluate(() => (window as never as { sim(): { clocks: number } }).sim().clocks), a = await clocks(); await p.waitForTimeout(600); ok('and time goes on', (await clocks()) !== a); await p.close();
  },
  async guest() {
    const p = await open(), h = await code(mine); await press_tour(p); await p.waitForTimeout(3000); await p.evaluate((h) => { location.hash = h; }, h); await p.waitForTimeout(3000); const s = await state(p); ok('a program link beats a tour', s.title === 'Mine', s.title); await p.close();
  },
};
for (const [name, run] of Object.entries(cases)) if (!only || only === name) await run().catch((e: unknown) => ok(name, false, (e instanceof Error ? e.message : String(e)).split('\n')[0]));
await browser.close(); process.exitCode = bad ? 1 : 0;
