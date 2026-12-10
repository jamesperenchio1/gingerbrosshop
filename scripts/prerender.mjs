// Build-time prerender (SSG). Runs after `vite build` (client -> dist) and
// `vite build --ssr` (server entry -> dist-ssr). For every storefront route it
// renders the React tree to HTML and writes dist/<route>/index.html, so the
// first byte the browser gets is a fully painted page instead of an empty
// <div id="root">. The client then hydrates it (src/main.tsx).
//
// The route list, Thai pages and sitemap rules come from src/seo/routes.ts via
// the SSR bundle, so adding a page there is the only step.
//
// Failure policy:
//   - Local/preview builds: a route that fails keeps serving the SPA shell.
//   - Strict builds (Vercel production, or SEO_STRICT=1): any failed route or a
//     missing catalog fails the build, so SEO can never regress silently.
//   - Catalog: live API first, then scripts/catalog.snapshot.json (refresh with
//     `node scripts/snapshot-catalog.mjs`), so a transient API blip does not
//     drop product pages.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const dist = path.join(root, 'dist');
const CATALOG_URL = process.env.CATALOG_URL || 'https://gingerbrosshop.com/api/products';
const STRICT = process.env.VERCEL_ENV === 'production' || process.env.SEO_STRICT === '1';

const SITE = 'https://gingerbrosshop.com';

async function loadCatalog() {
  try {
    // Unique query string bypasses the edge cache so a rebuild sees fresh data.
    const res = await fetch(`${CATALOG_URL}?build=${Date.now()}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data.products) || data.products.length === 0) throw new Error('empty catalog');
    return { products: data.products, source: 'live' };
  } catch (e) {
    console.warn(`[prerender] live catalog unavailable (${e.message}); trying scripts/catalog.snapshot.json`);
  }
  try {
    const data = JSON.parse(await readFile(path.join(root, 'scripts', 'catalog.snapshot.json'), 'utf8'));
    if (Array.isArray(data.products) && data.products.length > 0) {
      console.warn('[prerender] WARNING: using the committed catalog snapshot; prices in prerendered HTML may be stale');
      return { products: data.products, source: 'snapshot' };
    }
  } catch (e) {
    console.warn(`[prerender] snapshot unavailable (${e.message})`);
  }
  return null;
}

// Tags Helmet re-emits per page; drop the shell's generic copies first so the
// rendered page doesn't carry duplicates.
function stripShellSeo(html) {
  return html
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name="description"[^>]*>/gi, '')
    .replace(/<meta\s+name="keywords"[^>]*>/gi, '')
    .replace(/<meta\s+property="og:[^"]*"[^>]*>/gi, '')
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*>/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*>/gi, '');
}

// Route -> lazy page chunk, so the browser fetches it alongside the entry
// bundle instead of discovering it only after the entry has run.
const CHUNK_FOR = [
  [/^\/product\//, 'ProductDetail'], [/^\/guide/, 'BlogPage'], [/^\/faq/, 'FAQPage'],
  [/^\/shipping/, 'ShippingPage'], [/^\/returns/, 'ReturnsPage'], [/^\/privacy/, 'PrivacyPage'],
  [/^\/terms/, 'TermsPage'], [/^\/business/, 'WholesalePage'], [/^\/track/, 'TrackOrderPage'],
  [/^\/shop/, 'ShopPage'], [/^\/story/, 'StoryPage'], [/^\/find-us/, 'FindUsPage'], [/^\/orders/, 'OrdersPage'],
];

// The three faces that paint above the fold. The browser only discovers them
// after parsing the CSS bundle (HTML -> CSS -> font serial), which puts two
// round-trips in front of the LCP text, so preload them by name. Filenames are
// content-hashed by Vite, so resolve them from dist/assets at build time.
const LCP_FONTS = [
  'bricolage-grotesque-latin-wght-normal',
  'inter-latin-wght-normal',
  'anuphan-thai-wght-normal',
];
let fontPreloadCache = null;
async function fontPreloads() {
  if (fontPreloadCache !== null) return fontPreloadCache;
  let files = [];
  try {
    files = await readdir(path.join(dist, 'assets'));
  } catch {
    files = [];
  }
  fontPreloadCache = LCP_FONTS.flatMap((base) => {
    const hit = files.find((f) => f.startsWith(`${base}-`) && f.endsWith('.woff2'));
    return hit ? [`<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/${hit}">`] : [];
  }).join('\n');
  return fontPreloadCache;
}

// Preload the above-the-fold image(s) so they download in parallel with the JS.
async function resourceHints(route, html, manifest) {
  const tags = [];
  const bare = route.replace(/^\/th(?=\/|$)/, '') || '/';
  const chunk = CHUNK_FOR.find(([re]) => re.test(bare))?.[1];
  const entryKey = chunk && Object.keys(manifest).find((k) => k.endsWith(`/pages/${chunk}.tsx`));
  if (entryKey) {
    // The route chunk plus everything it statically imports (minus what the
    // shell already preloads), so the whole tree downloads in parallel.
    const shell = new Set(Object.values(manifest).filter((m) => m.isEntry).flatMap((m) => [m.file, ...(m.imports ?? []).map((k) => manifest[k].file)]));
    const seen = new Set();
    const walk = (k) => {
      if (seen.has(k)) return;
      seen.add(k);
      (manifest[k].imports ?? []).forEach(walk);
    };
    walk(entryKey);
    for (const k of seen) {
      const file = manifest[k].file;
      if (!shell.has(file)) tags.push(`<link rel="modulepreload" crossorigin href="/${file}">`);
    }
  }
  // The first high-priority <picture>: preload its AVIF set responsively.
  const pic = html.match(/<picture[^>]*>\s*<source type="image\/avif" srcSet="([^"]+)" sizes="([^"]+)"/i);
  if (pic) {
    tags.push(`<link rel="preload" as="image" type="image/avif" imagesrcset="${pic[1]}" imagesizes="${pic[2]}" fetchpriority="high">`);
  } else {
    const img = html.match(/<img\b[^>]*fetchpriority="high"[^>]*>/i)?.[0];
    const src = img?.match(/\ssrc="([^"]+)"/)?.[1];
    if (src) tags.push(`<link rel="preload" as="image" href="${src}" fetchpriority="high">`);
  }
  return [await fontPreloads(), ...tags].filter(Boolean).join('\n');
}

const escapeJson = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c');

/**
 * React renders each page's <title>/<meta>/<link>/JSON-LD (from
 * react-helmet-async) where the component sits, i.e. inside #root. Crawlers
 * only trust them in <head>, so lift them out.
 *
 * Every hoisted tag is stamped with data-rh="true". Helmet v3 does not adopt
 * prerendered tags (it re-renders them as React elements and lets React 19
 * hoist), so src/main.tsx removes the marked copies just before hydrating;
 * crawlers still get them in the delivered HTML.
 */
/**
 * JSON-LD scripts stay where React rendered them. Unlike title/meta/link, React
 * does not hoist a <script>, so moving it breaks hydration (error #418) and the
 * whole page is rebuilt in the browser. Search engines read it in the body.
 *
 * Stamp the marker on the OPENING tag only. A naive "insert before the final
 * >" corrupts elements that wrap content (<title>…</title>) and breaks the
 * JSON-LD script close, which the SEO audit then reads as invalid JSON.
 */
const markManaged = (tag) => {
  if (tag.startsWith('<title>')) return tag.replace('<title>', '<title data-rh="true">');
  return tag.replace(/\s*\/?>$/, (end) => ` data-rh="true"${end}`);
};

function hoistHead(html) {
  const tags = [];
  const body = html.replace(
    /<title>[\s\S]*?<\/title>|<meta\b[^>]*\/?>|<link\b[^>]*rel="(?:canonical|alternate)"[^>]*\/?>/gi,
    (m) => {
      tags.push(markManaged(m));
      return '';
    },
  );
  return { body, head: tags.join('\n') };
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function sitemapXml(entries) {
  const urls = entries.map(({ loc, lastmod, alternates = [], images = [] }) => [
    '  <url>',
    `    <loc>${xml(loc)}</loc>`,
    ...(lastmod ? [`    <lastmod>${xml(lastmod)}</lastmod>`] : []),
    ...alternates.map((a) => `    <xhtml:link rel="alternate" hreflang="${xml(a.lang)}" href="${xml(a.href)}"/>`),
    ...images.map((img) => `    <image:image><image:loc>${xml(img)}</image:loc></image:image>`),
    '  </url>',
  ].join('\n'));
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.join('\n')}
</urlset>
`;
}

const baht = (n) => `฿${n}`;
const oneTimePrice = (p) => p?.prices?.find((x) => !x.recurring && x.unitAmount != null)?.unitAmount;

/** llms.txt, generated from the catalog and the guide metadata so it cannot drift. */
function llmsTxt(catalog, posts) {
  const drinks = (catalog ?? []).filter((p) => p.category === 'drinks');
  const byId = Object.fromEntries(drinks.map((p) => [p.id, p]));
  const fizz = oneTimePrice(byId['ginger-fizz']);
  const tea = oneTimePrice(byId['ginger-tea']);
  const lines = [
    '# GingerBros',
    '',
    `> GingerBros makes real ginger drinks in Thailand. Tagline: "Think Ginger. Drink Different." Two drinks: Ginger Fizz (sparkling, fresh Thai ginger and real lime, low sugar${fizz ? `, ${baht(fizz)} per 330ml bottle` : ''}) and Ginger Tea · Thai Spice (still, real ginger slowly simmered with lemongrass, lime and spices, no artificial colours or flavours${tea ? `, ${baht(tea)} per 330ml bottle` : ''}). The drinks are not fermented. Sold online at gingerbrosshop.com with delivery across Thailand, plus LINE and Shopee.`,
    '',
    '## Shop',
    `- [Shop all drinks](${SITE}/shop): singles, 2/3/6-packs, Fizz & Tea mixed bundles, subscriptions. Multi-buy deals apply automatically in the cart.`,
    `- [ภาษาไทย](${SITE}/th): the whole shop in Thai.`,
    `- [Full site as Markdown](${SITE}/llms-full.txt): every prerendered page in one file for agents that cannot crawl.`,
    ...drinks.map((p) => {
      const price = oneTimePrice(p);
      return `- [${p.name}](${SITE}/product/${p.id})${price ? `: ${baht(price)}` : ''}${p.description ? `. ${p.description.replace(/\s+/g, ' ').trim()}` : ''}`;
    }),
    '',
    '## Learn',
    ...posts.map((post) => `- [${post.title}](${SITE}/guide/${post.slug}): ${post.excerpt}`),
    `- [The Ginger Guide](${SITE}/guide) · [Our Story](${SITE}/story)`,
    `- [FAQ](${SITE}/faq) · [Shipping](${SITE}/shipping) · [Returns](${SITE}/returns)`,
    '',
    '## Business',
    `- [For cafés, bars & restaurants](${SITE}/business): wholesale pricing and the Signature Serve programme.`,
    '- Contact: order@gingerbrosshop.com',
    '',
  ];
  return lines.join('\n');
}

async function main() {
  const template = await readFile(path.join(dist, 'index.html'), 'utf8');
  const ssr = await import(pathToFileURL(path.join(root, 'dist-ssr', 'entry-server.js')).href);
  const { render, htmlToMarkdown, BLOG_SLUGS, BLOG_SEO_META, TH_PATHS, PRERENDER_PATHS, SITEMAP_PATHS, getProductContent } = ssr;
  // Untouched copy of the SPA shell: served for every route that isn't
  // prerendered (see the rewrite in vercel.json and middleware.ts).
  await writeFile(path.join(dist, 'shell.html'), template);
  const loaded = await loadCatalog();
  if (!loaded && STRICT) throw new Error('no catalog (live or snapshot) in a strict build');
  const catalog = loaded?.products ?? null;
  const manifest = JSON.parse(await readFile(path.join(dist, '.vite', 'manifest.json'), 'utf8'));

  const routes = [...PRERENDER_PATHS, ...BLOG_SLUGS.map((s) => `/guide/${s}`)];
  if (catalog) routes.push(...catalog.map((p) => `/product/${p.id}`));
  const thRoutes = TH_PATHS.map((p) => (p === '/' ? '/th' : `/th${p}`));
  routes.push(...thRoutes);
  // Thai product pages were SPA-only: no prerendered HTML, no sitemap entry and
  // empty markdown for agents. They now render through ThaiProductPage.
  if (catalog) routes.push(...catalog.filter((p) => p.category === 'drinks').map((p) => `/th/product/${p.id}`));

  const catalogTag = catalog ? `<script id="__catalog__" type="application/json">${escapeJson(catalog)}</script>` : '';
  const failures = [];
  const renderedPages = [];
  let ok = 0;
  for (const route of routes) {
    try {
      const rendered = await render(route, catalog);
      if (!rendered.html || rendered.html.length < 500) throw new Error('empty render');
      const { body: html, head } = hoistHead(rendered.html);
      const lang = route === '/th' || route.startsWith('/th/') ? 'th' : 'en';
      const hints = await resourceHints(route, html, manifest);
      // The product this page *is*, so a product page can render from its own
      // HTML instead of waiting for the catalogue. The catalogue tag covers the
      // pack/plan switcher; without this one, a product page whose catalogue
      // request failed (or hadn't resolved) rendered "Loading…" or "Product not
      // found." while the HTML below already showed the product. ~31% of paid
      // product-page sessions hit that in Nov–Dec 2026.
      const productId = /^\/(?:th\/)?product\/([^/]+)\/?$/.exec(route)?.[1];
      const pageProduct = productId ? catalog?.find((p) => p.id === productId) : null;
      const productTag = pageProduct
        ? `<script id="__product__" type="application/json">${escapeJson(pageProduct)}</script>`
        : '';
      let page = stripShellSeo(template)
        .replace('<html lang="en">', `<html lang="${lang}">`)
        .replace('</head>', `${rendered.head}${head}\n${hints}\n</head>`)
        .replace('<div id="root"></div>', `${productTag}${catalogTag}<div id="root" data-prerendered="${route}">${html}</div>`);
      const out = route === '/' ? path.join(dist, 'index.html') : path.join(dist, route, 'index.html');
      await mkdir(path.dirname(out), { recursive: true });
      await writeFile(out, page);
      renderedPages.push({ route, page });
      ok++;
    } catch (e) {
      failures.push(route);
      console.warn(`[prerender] skipped ${route}: ${e.message}`);
    }
  }
  console.log(`[prerender] wrote ${ok}/${routes.length} routes (catalog: ${loaded?.source ?? 'none'})`);
  if (STRICT && failures.length) throw new Error(`strict build: ${failures.length} route(s) failed to prerender: ${failures.join(', ')}`);

  // sitemap.xml: every indexable route, Thai alternates, product images.
  const genImage = (id) => `${SITE}/images/gen/${id}.jpg`;
  const indexable = new Set(SITEMAP_PATHS);
  const entries = routes
    .filter((r) => !r.startsWith('/th') && (indexable.has(r) || r.startsWith('/guide/') || r.startsWith('/product/')))
    .map((r) => {
      const loc = r === '/' ? SITE : `${SITE}${r}`;
      const slug = r.match(/^\/guide\/(.+)$/)?.[1];
      const lastmod = slug ? BLOG_SEO_META.find((p) => p.slug === slug)?.date : undefined;
      const id = r.match(/^\/product\/(.+)$/)?.[1];
      const product = id && catalog?.find((p) => p.id === id);
      const th = TH_PATHS.includes(r) || product?.category === 'drinks';
      const alternates = th
        ? [{ lang: 'en', href: loc }, { lang: 'th', href: `${SITE}/th${r === '/' ? '' : r}` }, { lang: 'x-default', href: loc }]
        : [];
      const gallery = product?.category === 'drinks' ? (getProductContent(id).gallery ?? []) : [];
      const images = product ? (product.category === 'drinks' ? [genImage(id), ...gallery.map(genImage)] : product.images.slice(0, 1)) : [];
      const pageImages = r === '/story' ? ['life-stoop', 'life-ice-stool'].map(genImage) : r === '/' ? ['life-booth-park-silom', 'life-hand-fizz'].map(genImage) : [];
      return { loc, lastmod, alternates, images: [...new Set([...images, ...pageImages])] };
    });
  for (const r of TH_PATHS) {
    const en = r === '/' ? SITE : `${SITE}${r}`;
    const loc = `${SITE}/th${r === '/' ? '' : r}`;
    entries.push({ loc, alternates: [{ lang: 'en', href: en }, { lang: 'th', href: loc }, { lang: 'x-default', href: en }] });
  }
  if (catalog) {
    for (const p of catalog.filter((x) => x.category === 'drinks')) {
      const en = `${SITE}/product/${p.id}`;
      const loc = `${SITE}/th/product/${p.id}`;
      entries.push({ loc, alternates: [{ lang: 'en', href: en }, { lang: 'th', href: loc }, { lang: 'x-default', href: en }] });
    }
  }
  await writeFile(path.join(dist, 'sitemap.xml'), sitemapXml(entries));
  console.log(`[prerender] sitemap.xml: ${entries.length} urls`);

  await writeFile(path.join(dist, 'llms.txt'), llmsTxt(catalog, BLOG_SEO_META));
  console.log('[prerender] llms.txt generated from the catalog');

  // One-file corpus for LLM crawlers that fetch llms.txt once and then want
  // the content without following 70 links. Uses the same HTML -> Markdown
  // converter as the edge content negotiation, so both stay consistent.
  const fullMarkdown = renderedPages
    .map(({ route, page }) => htmlToMarkdown(page, `${SITE}${route === '/' ? '' : route}`))
    .join('\n\n---\n\n');
  await writeFile(
    path.join(dist, 'llms-full.txt'),
    `# GingerBros — full site\n\nEvery prerendered English and Thai page in one Markdown file. Source: ${SITE}\n\n${fullMarkdown}\n`,
  );
  console.log(`[prerender] llms-full.txt: ${renderedPages.length} pages`);
}

main().catch((e) => {
  if (STRICT) {
    console.error('[prerender] FAILED (strict build):', e);
    process.exit(1);
  }
  // Local/preview builds never fail over prerendering: the SPA shell still works.
  console.warn('[prerender] failed, shipping SPA shell only:', e);
});
