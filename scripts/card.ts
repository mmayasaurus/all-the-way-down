// node scripts/card.ts out.jpg still-0.png still-1.png ... : the picture that stands in for the page when somebody shares a link to it.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
const [, , out, ...stills] = process.argv,
  n = stills.length,
  W = 1200,
  H = 630,
  SLANT = 70,
  first = 330,
  last = 230,
  each = (W - first - last) / (n - 2);
const data = (f: string, type: string) => `data:${type};base64,${readFileSync(f).toString('base64')}`;
const font = data('node_modules/@fontsource-variable/recursive/files/recursive-latin-full-normal.woff2', 'font/woff2');
const slices = stills
  .map((f, i) => {
    const x = i ? first + (i - 1) * each - SLANT / 2 : -SLANT,
      w = i === n - 1 ? last + SLANT * 1.6 : i ? each + SLANT : first + SLANT * 1.5,
      s = i ? SLANT : 0;
    return `<div style="left:${x}px;width:${w}px;z-index:${n - i};clip-path:polygon(${s}px 0, 100% 0, calc(100% - ${SLANT}px) 100%, 0 100%)"><img src="${data(f, 'image/png')}"></div>`;
  })
  .join('');
const browser = await chromium.launch({ channel: 'chrome' }),
  page = await browser.newPage({ viewport: { width: W, height: H } });
await page.setContent(`<style>@font-face{font-family:R;src:url(${font});font-weight:300 1000}*{margin:0}body{width:${W}px;height:${H}px;position:relative;overflow:hidden;background:#0a1a20}
div{position:absolute;top:0;height:${H}px;overflow:hidden}img{position:absolute;height:${H}px;left:50%;transform:translateX(-50%)}
h1{position:absolute;z-index:99;left:44px;bottom:40px;font:900 92px/0.92 R;letter-spacing:-0.035em;font-variation-settings:"CASL" 1,"CRSV" 1,"slnt" -8;color:#fff;text-shadow:0 3px 34px rgb(0 20 30 / .75),0 1px 3px rgb(0 20 30 / .6)}</style>${slices}<h1>All the<br>way down</h1>`);
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
await browser.close();
