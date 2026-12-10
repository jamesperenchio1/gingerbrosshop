#!/usr/bin/env node
/**
 * Render WITHOUT the network — the regression test for the December 2026
 * "no product on the product page" incident.
 *
 * What went wrong: /th/product/<id> was prerendered with the product in its
 * HTML, but the app rendered from client state instead. That state only fills
 * in after a catalogue request, so a slow or failed request replaced a correct
 * page with "กำลังโหลด…" and then with "ไม่พบสินค้า". A third of paid visitors
 * saw a dead page.
 *
 * A unit test cannot catch that: the bug only appears once real JS boots
 * against real HTML. So this boots the real bundle against the real prerendered
 * HTML with the catalogue made unavailable — the exact conditions — and asserts
 * the page still shows its product.
 *
 * Run: npm run verify:offline   (needs `npm run build` first, or use the script)
 */
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const DIST = new URL('../dist/', import.meta.url).pathname;
const PORT = 4181;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
};

/**
 * Strip the catalogue seed, exactly as if the page had been served from
 * shell.html (the fallback that has no seed). The product seed is deliberately
 * LEFT IN: a product page is allowed to rely on its own data, never on the
 * shared catalogue.
 */
function stripCatalogSeed(html) {
  return html.replace(/<script id="__catalog__"[^>]*>[\s\S]*?<\/script>/g, '');
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = decodeURIComponent(url.pathname);

  // The catalogue API is unavailable — this is the condition being tested.
  if (path.startsWith('/api/')) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'offline' }));
    return;
  }

  const candidates = path.endsWith('/')
    ? [join(DIST, path, 'index.html')]
    : [join(DIST, path), join(DIST, path, 'index.html'), join(DIST, `${path}.html`)];

  for (const candidate of candidates) {
    const file = normalize(candidate);
    if (!file.startsWith(normalize(DIST)) || !existsSync(file)) continue;
    const ext = extname(file);
    let body = await readFile(file);
    if (ext === '.html') body = stripCatalogSeed(body.toString('utf8'));
    res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
    res.end(body);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

/** Each prerendered product page must show its product with no network at all. */
const PAGES = [
  '/th/product/ginger-fizz-6pack/',
  '/th/product/ginger-fizz-3pack/',
  '/product/ginger-fizz-6pack/',
];

/** Copy that only exists once the product has actually rendered. */
const expectFor = (route) => {
  const id = route.split('/product/')[1].replace(/\/$/, '');
  const thai = route.startsWith('/th/');
  return {
    heading: thai ? /Ginger Fizz/i : /Ginger Fizz/i,
    price: /฿\s?\d/,
    cta: thai ? /ใส่ตะกร้า/ : /Add to Cart/i,
    id,
  };
};

const FORBIDDEN = [
  { name: 'spinner', re: /กำลังโหลด|Loading…/ },
  { name: 'not-found', re: /ไม่พบสินค้า|Product not found/i },
  { name: 'error panel', re: /โหลดหน้านี้ไม่สำเร็จ|couldn't load|Couldn't load/i },
];

async function main() {
  if (!existsSync(join(DIST, 'th/product/ginger-fizz-6pack/index.html'))) {
    console.error('✗ dist not found. Run `npm run build` first.');
    process.exit(1);
  }

  await new Promise((resolve) => server.listen(PORT, resolve));
  const browser = await chromium.launch();
  const failures = [];

  try {
    for (const route of PAGES) {
      const page = await browser.newPage();
      const consoleErrors = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      // Fail any attempt to reach the catalogue, even one the app makes later.
      await page.route('**/api/**', (r) => r.abort());

      await page.goto(`http://localhost:${PORT}${route}`, { waitUntil: 'networkidle' });
      const text = await page.locator('body').innerText();
      const expected = expectFor(route);

      const checks = [
        ['heading', expected.heading.test(text)],
        ['price', expected.price.test(text)],
        ['call to action', expected.cta.test(text)],
      ];
      for (const bad of FORBIDDEN) checks.push([`no ${bad.name}`, !bad.re.test(text)]);

      const addButton = await page
        .locator('[data-testid="add-to-cart"], [data-testid="buy-now"], [data-early-action="add"]')
        .count();
      checks.push(['add to cart button present', addButton > 0]);

      for (const [name, ok] of checks) {
        if (!ok) failures.push(`${route} — ${name}`);
      }
      const status = checks.every(([, ok]) => ok) ? '✓' : '✗';
      console.log(`${status} ${route}`);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }

  if (failures.length) {
    console.error('\n✗ Renders broke without the catalogue:');
    for (const f of failures) console.error(`  - ${f}`);
    console.error('\nA product page must render from its own `__product__` seed. It must never');
    console.error('trade visible HTML for a spinner, a not-found screen or an error panel.');
    process.exit(1);
  }
  console.log('\n✓ All product pages render their product with no catalogue and no network.');
}

main().catch((err) => {
  console.error(err);
  server.close();
  process.exit(1);
});
