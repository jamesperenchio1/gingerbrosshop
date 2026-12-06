/**
 * A plan URL (`?plan=weekly`) is a view of a product page, not a second page.
 * It must canonicalise to the product, with no query string, or search engines
 * index four near-duplicates per drink and the sitemap fills with plan links.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

describe('canonical URLs for plan views', () => {
  it('builds the client canonical from the route, never from the query string', () => {
    const seo = read('src/components/SEO.tsx');
    expect(seo).toContain('const routePath = pathProp || route || \'/\';');
    expect(seo).toContain('const canonical = `${SITE_URL}${localizedPath(routePath');
    expect(seo).not.toContain('location.search');
  });

  it('builds the server canonical from the pathname only', () => {
    const middleware = read('middleware.ts');
    const canonicalLine = middleware.split('\n').find((line) => line.includes('const canonical =')) ?? '';
    expect(canonicalLine).toContain('${SITE_URL}${pathname}');
    expect(canonicalLine).not.toContain('search');
  });

  it('keeps plan variants out of the sitemap', () => {
    const prerender = read('scripts/prerender.mjs');
    expect(prerender).not.toContain('plan=');
  });
});
