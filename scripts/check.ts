// node scripts/check.ts [url] : use the page the way a visitor would, and complain about anything that does not happen.
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
const url = process.argv[2] ?? 'http://localhost:5199/', browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] }), page = await context.newPage();
let bad = 0; const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const ok = (what: string, good: boolean, note = '') => { if (!good) bad++; process.stdout.write(`${good ? 'ok  ' : 'BAD '} ${what}${note ? `: ${note}` : ''}\n`); };
interface W { sim(): { px: Uint8Array; clocks: number; history: number } }
const px = () => page.evaluate(() => [...(window as unknown as W).sim().px].join(''));
const differ = (a: string, b: string) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
const press = (name: string) => page.getByRole('button', { name, exact: true }).click();

// Listen to the loudspeaker by standing in its way.
await page.addInitScript(() => {
  const heard: number[] = []; (window as never as { heard: number[] }).heard = heard;
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (this: MessagePort, m: unknown, ...r: unknown[]) { if (m instanceof Float32Array) for (const v of m) heard.push(v); return (post as (...a: unknown[]) => void).call(this, m, ...r); } as never;
});
await page.goto(url); await page.waitForFunction(() => (window as unknown as W).sim?.(), undefined, { timeout: 60000 }); await page.waitForTimeout(2500);

const a = await px(); await page.waitForTimeout(1200); const b = await px(); ok('the game moves by itself', differ(a, b) > 40, `${differ(a, b)} pixels changed`);
await press('Sound'); await page.keyboard.down('z'); await page.waitForTimeout(200); await page.keyboard.up('z'); await page.waitForTimeout(3500);
const heard = await page.evaluate(() => { const h = (window as never as { heard: number[] }).heard, max = h.reduce((m, v) => Math.max(m, Math.abs(v)), 0); let flips = 0; for (let i = 1; i < h.length; i++) if ((h[i] > 0.12) !== (h[i - 1] > 0.12)) flips++; return { n: h.length, max, flips, h }; });
if (process.argv[3]) writeFileSync(process.argv[3], Buffer.from(new Float32Array(heard.h).buffer));
ok('sound reaches the speaker', heard.n > 48000 * 2 && heard.max > 0.05 && heard.flips > 200, `${heard.n} samples, loudest ${heard.max.toFixed(2)}, ${heard.flips} crossings`);
await press('Sound');

// Rewinding: write down every picture and its clock for a few seconds, hold the button, and compare.
const watchFor = (ms: number) => page.evaluate((ms) => new Promise<[number, string][]>((done) => { const m = new Map<number, string>(), end = performance.now() + ms; const f = () => { const s = (window as unknown as W).sim(); if (!m.has(s.clocks)) m.set(s.clocks, s.px.join('')); if (performance.now() < end) requestAnimationFrame(f); else done([...m]); }; f(); }), ms);
const past = new Map(await watchFor(4000)); await page.keyboard.down('r'); const again = await watchFor(1600); await page.keyboard.up('r');
const seen = again.filter(([c]) => past.has(c)), same = seen.filter(([c, p]) => past.get(c) === p), backwards = again.every(([c], i) => i < 3 || c < again[i - 1][0]);
ok('rewind goes back through the past', seen.length > 10 && same.length === seen.length && backwards, `${seen.length} earlier moments met again, ${same.length} exactly the same, ${((again[0][0] - again[again.length - 1][0]) / 245760).toFixed(1)} s back in 1.6 s`);
await page.waitForTimeout(700); const c = await px(); await page.waitForTimeout(1000); ok('and then carries on', differ(c, await px()) > 20);

// Share a program and open it as somebody else.
await press('Code'); await page.waitForSelector('.cm-content'); await page.waitForTimeout(600);
await page.getByRole('button', { name: 'Copy link' }).click(); await page.waitForTimeout(600); const link = await page.evaluate(() => navigator.clipboard.readText());
ok('Copy link copies a link', link.includes('#code='), `${link.length} characters`);
const other = await context.newPage(); other.on('pageerror', (e) => errors.push(e.message)); await other.goto(link); await other.waitForFunction(() => (window as unknown as W).sim?.(), undefined, { timeout: 60000 }); await other.waitForSelector('.cm-content', { timeout: 10000 }).catch(() => undefined); await other.waitForTimeout(1500);
const mineText = await page.evaluate(() => document.querySelector('.cm-content')!.textContent), theirs = await other.evaluate(() => document.querySelector('.cm-content')?.textContent);
ok('the link opens the same program', !!theirs && theirs === mineText); await other.close();
await press('Code');

for (const name of ['Games', 'Break', 'About']) { await press(name); await page.waitForTimeout(400); const open = await page.locator('.panel:not([hidden])').count(); await press(name); await page.waitForTimeout(300); const shut = await page.locator('.panel:not([hidden])').count(); ok(`${name} opens and closes`, open === 1 && shut === 0, `${open}, ${shut}`); }
await press('Pause'); await page.waitForTimeout(500); const p1 = await page.evaluate(() => (window as unknown as W).sim().clocks); await page.waitForTimeout(500); const p2 = await page.evaluate(() => (window as unknown as W).sim().clocks); ok('Pause stops the clock', p1 === p2, `${p2 - p1} ticks went by`);
ok('no errors', !errors.length, errors.join(' | ').slice(0, 400));
await browser.close(); process.exitCode = bad ? 1 : 0;
