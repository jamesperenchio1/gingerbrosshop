#!/usr/bin/env node
/**
 * Prints the FIRST50 code onto the "Order now" Meta ad posters for the promo
 * A/B test (Ad 2). Ad 1 uses the posters as they are.
 *
 *   node scripts/build-ad-promo.mjs
 *
 * Reads assets-src/ads/order-now-{a,b}.png (the 1080×1350 English and Thai
 * posters downloaded from the ad account) and writes
 * assets-src/ads/order-now-{a,b}-first50.jpg, rendered with Playwright so the
 * badge uses the real brand fonts (Bricolage Grotesque + Anuphan).
 */
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const DIR = path.join(root, 'assets-src/ads');
const font = async (pkg, file) =>
  `data:font/woff2;base64,${(await readFile(path.join(root, 'node_modules/@fontsource-variable', pkg, 'files', file))).toString('base64')}`;

const POSTERS = [
  { id: 'order-now-a', top: 'Use code', bottom: '฿50 off' },
  { id: 'order-now-b', top: 'ใช้โค้ด', bottom: 'ลด ฿50' },
];

const display = await font('bricolage-grotesque', 'bricolage-grotesque-latin-wght-normal.woff2');
const thai = await font('anuphan', 'anuphan-thai-wght-normal.woff2');
const thaiLatin = await font('anuphan', 'anuphan-latin-wght-normal.woff2');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });

for (const p of POSTERS) {
  const bg = `data:image/png;base64,${(await readFile(path.join(DIR, `${p.id}.png`))).toString('base64')}`;
  await page.setContent(`<!doctype html><html><head><style>
    @font-face { font-family: 'Bricolage'; src: url(${display}); font-weight: 200 800; }
    @font-face { font-family: 'Anuphan'; src: url(${thai}); font-weight: 100 700; unicode-range: U+0E00-0E7F; }
    @font-face { font-family: 'Anuphan'; src: url(${thaiLatin}); font-weight: 100 700; }
    html, body { margin: 0; width: 1080px; height: 1350px; }
    body { background: url(${bg}) 0 0 / 1080px 1350px no-repeat; position: relative; }
    .badge {
      position: absolute; right: 52px; top: 318px; transform: rotate(-7deg);
      background: #F2B632; color: #1E1A17; border: 6px solid #1E1A17; border-radius: 34px;
      padding: 18px 34px 22px; text-align: center; box-shadow: 10px 10px 0 #1E1A17;
      font-family: 'Anuphan', sans-serif;
    }
    .top { font-size: 38px; font-weight: 600; line-height: 1.1; }
    .code { font-family: 'Bricolage', sans-serif; font-size: 78px; font-weight: 800; letter-spacing: 1px; line-height: 1; margin: 6px 0 4px; }
    .bottom { font-size: 46px; font-weight: 700; line-height: 1.1; }
  </style></head><body>
    <div class="badge"><div class="top">${p.top}</div><div class="code">FIRST50</div><div class="bottom">${p.bottom}</div></div>
  </body></html>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(DIR, `${p.id}-first50.jpg`), type: 'jpeg', quality: 92 });
  console.log(`wrote assets-src/ads/${p.id}-first50.jpg`);
}
await browser.close();
