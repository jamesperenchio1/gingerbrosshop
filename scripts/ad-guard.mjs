#!/usr/bin/env node
/**
 * Daily ad + site guard.
 *
 * Runs the seven rules we agreed on, once a day, and changes as little as it can:
 * it may pause an ad, nudge a budget by at most 20%, or send an alert. It never
 * deletes anything, never touches creative, targeting or schedules, and never
 * spends more than the daily cap.
 *
 *   node scripts/ad-guard.mjs            # dry run: reports what it would do
 *   node scripts/ad-guard.mjs --apply    # really pause / nudge
 *
 * Inputs:
 *   ~/.config/gingerbros-meta-token         Meta system-user token (Graph v26.0)
 *   ~/.config/gingerbros/posthog-personal-key  PostHog personal API key (read)
 *   ~/cyber-substack/notify_url             optional ntfy topic URL for alerts
 *
 * Rules:
 *   1  ad spends >= 150 THB with 0 add-to-cart in 3 days      -> pause ad
 *   2  ad has >= 3 add-to-cart and CPA <= 150 in 3 days       -> ad set budget +20%
 *   3  campaign spends and has 0 purchases for 10 days        -> pause campaign, propose Conversations
 *   4  product_page_missing > 0 in 24h                        -> alert (site bug)
 *   5  >= 3 real checkouts and 0 purchases in 48h             -> alert (checkout may be broken)
 *   6  any $exception signature > 20 in 24h                   -> alert
 *   7  ad CTR < 1% (>= 1000 impressions) or CPM > 2x baseline -> pause ad
 */
import { readFileSync, appendFileSync, mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ACCOUNT = 'act_2925961247554141';
const PIXEL = '927558480333349';
const DAILY_CAP = 350; // THB across all ad sets we may raise
const GRAPH = 'https://graph.facebook.com/v26.0';
// us.i.posthog.com resolves to 0.0.0.0 on this Mac (DNS blocker), so use the
// app host, which serves the same query API.
const POSTHOG_HOST = 'https://us.posthog.com';
const PROJECT = '767811';

const APPLY = process.argv.includes('--apply');
const home = homedir();
const META_TOKEN = readFileSync(join(home, '.config/gingerbros-meta-token'), 'utf8').trim();
const PH_KEY_FILE = join(home, '.config/gingerbros/posthog-personal-key');
const PH_KEY = existsSync(PH_KEY_FILE) ? readFileSync(PH_KEY_FILE, 'utf8').trim() : null;
const NOTIFY = (() => {
  const p = join(home, 'cyber-substack/notify_url');
  return existsSync(p) ? readFileSync(p, 'utf8').trim() : null;
})();

const log = [];
const say = (line) => { log.push(line); console.log(line); };

async function graph(path, params = {}) {
  const url = new URL(`${GRAPH}/${path}`);
  for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, String(v));
  url.searchParams.set('access_token', META_TOKEN);
  const res = await fetch(url);
  const json = await res.json();
  if (json.error) throw new Error(`Graph ${path}: ${json.error.message}`);
  return json;
}

async function graphPost(path, body) {
  const url = new URL(`${GRAPH}/${path}`);
  url.searchParams.set('access_token', META_TOKEN);
  const res = await fetch(url, { method: 'POST', body: new URLSearchParams(body) });
  const json = await res.json();
  if (json.error) throw new Error(`Graph POST ${path}: ${json.error.message}`);
  return json;
}

async function hogql(query) {
  if (!PH_KEY) return null;
  const res = await fetch(`${POSTHOG_HOST}/api/projects/${PROJECT}/query/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${PH_KEY}` },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
  });
  const json = await res.json();
  if (json.detail) throw new Error(`PostHog: ${json.detail}`);
  return json.results ?? [];
}

function num(actions, type) {
  const hit = (actions ?? []).find((a) => a.action_type === type);
  return hit ? Number(hit.value) || 0 : 0;
}

async function notify(title, body) {
  if (!NOTIFY) return;
  try {
    await fetch(NOTIFY, { method: 'POST', body: `${title}\n${body}` });
  } catch { /* alerts must never break the run */ }
}

async function main() {
  say(`# Ad guard ${new Date().toISOString()} — ${APPLY ? 'APPLY' : 'DRY RUN'}`);

  // ---- rules 1, 2, 7: ad level, last 3 days -------------------------------
  const ads = await graph(`${ACCOUNT}/insights`, {
    level: 'ad',
    date_preset: 'last_3d',
    fields: 'ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,clicks,ctr,cpm,actions',
    limit: 200,
  });

  const rows = (ads.data ?? []).map((r) => ({
    id: r.ad_id,
    name: r.ad_name,
    adset: r.adset_id,
    adsetName: r.adset_name,
    campaign: r.campaign_name,
    spend: Number(r.spend) || 0,
    impressions: Number(r.impressions) || 0,
    ctr: Number(r.ctr) || 0,
    cpm: Number(r.cpm) || 0,
    atc: num(r.actions, 'offsite_conversion.fb_pixel_add_to_cart'),
    purchases: num(r.actions, 'offsite_conversion.fb_pixel_purchase') + num(r.actions, 'omni_purchase'),
  }));

  const cpmBaseline = (() => {
    const live = rows.filter((r) => r.impressions > 0).map((r) => r.cpm).sort((a, b) => a - b);
    return live.length ? live[Math.floor(live.length / 2)] : 0;
  })();

  const adStatus = new Map();
  const statuses = await graph(`${ACCOUNT}/ads`, { fields: 'id,status,effective_status,adset_id', limit: 200 });
  for (const a of statuses.data ?? []) adStatus.set(a.id, a);

  for (const r of rows) {
    if (!r.spend) continue;
    const st = adStatus.get(r.id);
    if (!st || st.status !== 'ACTIVE') continue;

    if (r.spend >= 150 && r.atc === 0) {
      say(`RULE 1 · pause "${r.name}" — ฿${r.spend.toFixed(0)} spent, 0 add-to-cart in 3d`);
      if (APPLY) await graphPost(r.id, { status: 'PAUSED' });
      continue;
    }

    if (r.ctr < 1 && r.impressions >= 1000) {
      say(`RULE 7 · pause "${r.name}" — CTR ${r.ctr.toFixed(2)}% on ${r.impressions} impressions`);
      if (APPLY) await graphPost(r.id, { status: 'PAUSED' });
      continue;
    }

    if (cpmBaseline && r.cpm > cpmBaseline * 2) {
      say(`RULE 7 · pause "${r.name}" — CPM ฿${r.cpm.toFixed(0)} vs baseline ฿${cpmBaseline.toFixed(0)}`);
      if (APPLY) await graphPost(r.id, { status: 'PAUSED' });
      continue;
    }

    if (r.atc >= 3) {
      const cpa = r.spend / r.atc;
      if (cpa <= 150) {
        const adsets = new Map(rows.map((x) => [x.adset, x]));
        void adsets;
        const cur = await graph(r.adset, { fields: 'daily_budget,name' });
        const budget = Number(cur.daily_budget);
        const next = Math.round(budget * 1.2);
        if (budget && next <= DAILY_CAP * 100) {
          say(`RULE 2 · ad set "${cur.name}" ฿${budget / 100} → ฿${next / 100} (CPA ฿${cpa.toFixed(0)}, ${r.atc} ATC)`);
          if (APPLY) await graphPost(r.adset, { daily_budget: next });
        } else {
          say(`RULE 2 · skip "${cur.name}" — next budget ฿${next / 100} would exceed the ฿${DAILY_CAP}/day cap`);
        }
      }
    }
  }
  if (!rows.length) say('no ad spend in the last 3 days');

  // ---- rule 3: campaign with spend and no purchase for 10 days ------------
  // Graph has no `last_10d` preset, so ask for an explicit window.
  const until = new Date();
  const since = new Date(until.getTime() - 9 * 24 * 60 * 60 * 1000);
  const iso = (d) => d.toISOString().slice(0, 10);
  const ten = await graph(`${ACCOUNT}/insights`, {
    level: 'campaign',
    time_range: JSON.stringify({ since: iso(since), until: iso(until) }),
    fields: 'campaign_id,campaign_name,spend,actions',
    limit: 100,
  });
  for (const c of ten.data ?? []) {
    const spend = Number(c.spend) || 0;
    const purchases = num(c.actions, 'offsite_conversion.fb_pixel_purchase') + num(c.actions, 'omni_purchase');
    if (spend > 0 && purchases === 0) {
      say(`RULE 3 · "${c.campaign_name}" spent ฿${spend.toFixed(0)} in 10d with 0 purchases — pause and consider the Conversations objective`);
      if (APPLY) await graphPost(c.campaign_id, { status: 'PAUSED' });
    }
  }

  // ---- rules 4-6: the site, from PostHog ---------------------------------
  if (!PH_KEY) {
    say('RULES 4-6 · skipped — no PostHog personal API key at ~/.config/gingerbros/posthog-personal-key');
  } else {
    const missing = await hogql(
      "SELECT count() FROM events WHERE event = 'product_page_missing' AND timestamp > now() - INTERVAL 24 HOUR",
    );
    if (missing?.[0]?.[0] > 0) {
      say(`RULE 4 · ${missing[0][0]} product pages failed to render in 24h — the site is broken for shoppers`);
      await notify('GingerBros: product pages failing', `${missing[0][0]} product_page_missing events in 24h`);
    }

    const checkouts = await hogql(
      "SELECT count() FROM events WHERE event = 'checkout_session_created' AND properties.is_prefetch = false AND timestamp > now() - INTERVAL 48 HOUR",
    );
    const purchases = await hogql(
      "SELECT count() FROM events WHERE event IN ('purchase','subscription_created') AND timestamp > now() - INTERVAL 48 HOUR",
    );
    const c = checkouts?.[0]?.[0] ?? 0;
    const p = purchases?.[0]?.[0] ?? 0;
    if (c >= 3 && p === 0) {
      say(`RULE 5 · ${c} real checkouts and 0 purchases in 48h — checkout may be broken`);
      await notify('GingerBros: checkout may be broken', `${c} checkouts, 0 purchases in 48h`);
    }

    const errors = await hogql(
      "SELECT properties.$exception_values AS msg, count() AS n FROM events WHERE event = '$exception' AND timestamp > now() - INTERVAL 24 HOUR GROUP BY msg HAVING n > 20 ORDER BY n DESC LIMIT 5",
    );
    for (const [msg, n] of errors ?? []) {
      say(`RULE 6 · ${n}× ${String(msg).slice(0, 160)}`);
      await notify('GingerBros: new error signature', `${n}× ${String(msg).slice(0, 200)}`);
    }
    // Always show the numbers, so a quiet day is visibly quiet rather than
    // looking like the checks never ran.
    say(`site·24h/48h · missing ${missing?.[0]?.[0] ?? '?'}, checkouts ${c}, purchases ${p}, error signatures ${(errors ?? []).length}`);
  }

  // ---- digest: always push, so a quiet day is still a report --------------
  // Alerts above only fire on a problem; without this, "nothing arrived" is
  // indistinguishable from "the guard never ran". Same ntfy topic the site
  // alerts already use.
  const spend3d = rows.reduce((n, r) => n + r.spend, 0);
  const atc3d = rows.reduce((n, r) => n + r.atc, 0);
  const day = new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' });
  const body = [
    `${APPLY ? 'APPLIED' : 'DRY RUN'} · ฿${spend3d.toFixed(0)} spent in 3d · ${atc3d} add-to-cart`,
    ...log.filter((l) => l.startsWith('RULE') || l.startsWith('site·') || l.startsWith('note:') || l.startsWith('no ad spend')),
  ].join('\n');
  await notify(`GingerBros ad guard · ${day}`, body);
  say(NOTIFY ? 'digest pushed to ntfy' : 'digest not pushed — no ntfy url at ~/cyber-substack/notify_url');

  // ---- record ------------------------------------------------------------
  const dir = join(home, '.local/state/gb-ad-guard');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'log.md'), `\n${log.join('\n')}\n`);
  if (rows.some((r) => r.atc > 0)) {
    say(`note: ${rows.reduce((n, r) => n + r.atc, 0)} add-to-cart in the window (pixel ${PIXEL})`);
  }
}

main().catch((err) => {
  console.error(`ad-guard failed: ${err.message}`);
  notify('GingerBros: ad guard failed', err.message).finally(() => process.exit(1));
});
