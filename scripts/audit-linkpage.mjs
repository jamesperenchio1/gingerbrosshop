#!/usr/bin/env node
/**
 * Audits the *live* link page for brand claims and withdrawn content.
 *
 * The link page is stored in Redis and served as-is, so nothing in the repo —
 * including `npm run check:claims` — can see the copy that actually ships. That
 * is how a bio reading "3.5g of prebiotics" stayed live for weeks while the
 * source file was clean. This fetches the public JSON and applies the same
 * rules as tests/unit/brand-claims.test.ts.
 *
 *   node scripts/audit-linkpage.mjs                     # production
 *   node scripts/audit-linkpage.mjs http://localhost:3000/api/links
 *
 * Exits 1 on a violation. Deliberately NOT part of `npm run build`: a bad bio
 * in production must never be able to block the deploy that fixes it.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const TARGET = process.argv[2] || process.env.LINKPAGE_URL || 'https://gingerbrosshop.com/api/links';

const RULES = JSON.parse(readFileSync(path.join(root, 'scripts/claims-rules.json'), 'utf8'));
const BANNED = RULES.banned.map((r) => new RegExp(r.source, r.flags));
const ALLOWED = RULES.allowed.map((r) => new RegExp(r.source, r.flags));

/**
 * Ids withdrawn in code. Read out of the schema rather than duplicated here, so
 * adding one there also covers the live page. Parsed instead of imported
 * because that file is TypeScript and this script runs under plain node.
 */
function retiredIds(kind) {
  const source = readFileSync(path.join(root, 'api/_lib/linkpageSchema.ts'), 'utf8');
  const block = new RegExp(`RETIRED_${kind}_IDS[^=]*=\\s*new Set(?:<string>)?\\(\\[([^\\]]*)\\]`).exec(source);
  if (!block) return [];
  return [...block[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2]);
}

function stringsIn(value, at = '', out = []) {
  if (typeof value === 'string') out.push([at, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => stringsIn(v, `${at}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) stringsIn(v, at ? `${at}.${key}` : key, out);
  }
  return out;
}

function report(problems, checked) {
  if (problems.length === 0) {
    console.log(`✓ ${TARGET} — ${checked} strings, no banned claims, no retired content.`);
    return 0;
  }
  console.error(`✗ ${TARGET} — ${problems.length} problem(s) in ${checked} strings:`);
  for (const p of problems) console.error(`  ${p.where}: ${p.why}\n    ${p.text}`);
  return 1;
}

let config;
try {
  const res = await fetch(TARGET, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const payload = await res.json();
  // The endpoint answers { config } (wrapped so it can also carry meta), but the
  // bare config is accepted too so this keeps working if that ever changes.
  config = payload?.config ?? payload;
} catch (error) {
  console.error(`Could not read ${TARGET}: ${error.message}`);
  process.exit(1);
}

const problems = [];

for (const [where, text] of stringsIn(config)) {
  const hits = BANNED.filter((re) => re.test(text) && !ALLOWED.some((ok) => ok.test(text)));
  if (hits.length > 0) {
    problems.push({ where, why: `banned claim (${hits.map((re) => re.source).join(', ')})`, text: text.slice(0, 160) });
  }
}

for (const kind of ['STICKER', 'BLOCK']) {
  const retired = new Set(retiredIds(kind));
  const list = config[kind === 'STICKER' ? 'stickers' : 'blocks'] ?? [];
  for (const item of list) {
    if (retired.has(item?.id)) {
      problems.push({
        where: `${kind.toLowerCase()}s`,
        why: `retired id "${item.id}" is still served`,
        text: JSON.stringify(item).slice(0, 160),
      });
    }
  }
}

process.exit(report(problems, stringsIn(config).length));
