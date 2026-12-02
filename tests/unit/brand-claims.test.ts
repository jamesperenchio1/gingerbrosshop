/**
 * GingerBros drinks are not fermented. The one allowed health-adjacent claim
 * is prebiotic fibre (owner-confirmed), in the exact phrasings listed under
 * ALLOWED below. `npm run build` runs this first
 * (`check:claims`), so any of that copy creeping back into storefront source,
 * meta or public files fails the deploy.
 *
 * KegLand equipment content talks about brewing, so
 * the equipment entries in productContent.ts are excluded.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '../..');

// The rules live in scripts/claims-rules.json so the live link-page audit
// (scripts/audit-linkpage.mjs) can apply exactly the same ones to the copy that
// is stored in Redis and never passes through this file.
const RULES = JSON.parse(readFileSync(path.join(root, 'scripts/claims-rules.json'), 'utf8')) as {
  banned: { source: string; flags: string }[];
  allowed: { source: string; flags: string }[];
};

/** Words and phrases that must not appear. */
const BANNED: RegExp[] = RULES.banned.map((r) => new RegExp(r.source, r.flags));

/** Lines that may mention these words for a legitimate reason. */
const ALLOWED: RegExp[] = RULES.allowed.map((r) => new RegExp(r.source, r.flags));

function files(dir: string, exts: string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === 'admin' || name === 'linkpage' ? [] : files(full, exts);
    return exts.some((e) => name.endsWith(e)) ? [full] : [];
  });
}

function equipmentFree(file: string, text: string): string {
  if (!file.endsWith('productContent.ts')) return text;
  // Keep only the drink section (everything after the drinks marker).
  const i = text.indexOf('// ─── Drink products');
  const shared = text.indexOf('/** Shared by Ginger Fizz');
  return (shared >= 0 ? text.slice(shared, text.indexOf('export const PRODUCT_CONTENT')) : '') + (i >= 0 ? text.slice(i) : '');
}

const TARGETS = [
  ...files(path.join(root, 'src'), ['.ts', '.tsx']).filter((f) => !f.includes(`${path.sep}pages${path.sep}Admin`)),
  path.join(root, 'index.html'),
  path.join(root, 'middleware.ts'),
  path.join(root, 'public/site.webmanifest'),
  path.join(root, 'public/llms.txt'),
  path.join(root, 'api/_lib/linkpageSchema.ts'),
  path.join(root, 'api/_lib/email.ts'),
  ...files(path.join(root, 'api/_lib/handlers'), ['.ts']),
  path.join(root, 'scripts/update-drink-listings.js'),
];

describe('brand claims', () => {
  it.each(TARGETS.map((f) => [path.relative(root, f), f]))('%s has no fermentation or health claims', (_rel, file) => {
    const text = equipmentFree(file, readFileSync(file, 'utf8'));
    const hits = text
      .split('\n')
      .map((line, n) => ({ line, n: n + 1 }))
      .filter(({ line }) => !line.includes('brand-claims') && BANNED.some((re) => re.test(line)) && !ALLOWED.some((re) => re.test(line)))
      .map(({ line, n }) => `${n}: ${line.trim().slice(0, 140)}`);
    expect(hits).toEqual([]);
  });
});
