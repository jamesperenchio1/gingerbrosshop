#!/usr/bin/env node
/**
 * Ginger Tea subscription prices.
 *
 * Adds weekly / every-2-weeks / monthly recurring prices to the two tea
 * listings, mirroring the discounts already live on Ginger Fizz:
 *
 *   single   ฿119 one-time → 101 weekly / 107 every 2 weeks / 113 monthly
 *   6-pack   ฿600 one-time → 520 weekly / 550 every 2 weeks / 585 monthly
 *
 * Nothing else needs changing: the PDP renders a plan card for every recurring
 * price on a product (see src/pages/ProductDetail.tsx), and /api/products
 * exposes them as `recurring: { interval, intervalCount }`.
 *
 * Idempotent: a price is skipped when the product already has a recurring
 * price with the same interval + amount. Dry run by default; --apply writes.
 *
 * Usage:
 *   STRIPE_SECRET_KEY=sk_live_... node scripts/setup-tea-subscriptions.js           # dry run
 *   STRIPE_SECRET_KEY=sk_live_... node scripts/setup-tea-subscriptions.js --apply
 */

import Stripe from 'stripe';

const KEY = process.env.STRIPE_SECRET_KEY;
if (!KEY) { console.error('STRIPE_SECRET_KEY required'); process.exit(1); }
const APPLY = process.argv.includes('--apply');
const stripe = new Stripe(KEY);

const PLANS = [
  { nickname: 'Single bottle — Weekly', interval: 'week', intervalCount: 1, thb: 101 },
  { nickname: 'Single bottle — Every 2 weeks', interval: 'week', intervalCount: 2, thb: 107 },
  { nickname: 'Single bottle — Monthly', interval: 'month', intervalCount: 1, thb: 113 },
];

const PACK_PLANS = [
  { nickname: '6-Pack — Weekly', interval: 'week', intervalCount: 1, thb: 520 },
  { nickname: '6-Pack — Every 2 weeks', interval: 'week', intervalCount: 2, thb: 550 },
  { nickname: '6-Pack — Monthly', interval: 'month', intervalCount: 1, thb: 585 },
];

const TARGETS = [
  { appId: 'ginger-tea', label: 'Ginger Tea · Thai Spice', plans: PLANS },
  { appId: 'ginger-tea-6pack', label: 'Ginger Tea 6-Pack', plans: PACK_PLANS },
];

const samePlan = (price, plan) =>
  price.recurring &&
  price.recurring.interval === plan.interval &&
  price.recurring.interval_count === plan.intervalCount;

async function run() {
  console.log(`\n=== GingerBros: Ginger Tea subscriptions ${APPLY ? '' : '(dry run — pass --apply to write)'} ===\n`);

  const products = await stripe.products.list({ active: true, limit: 100 }).autoPagingToArray({ limit: 1000 });

  for (const target of TARGETS) {
    const product = products.find((p) => p.metadata?.app_id === target.appId);
    if (!product) {
      console.log(`⚠️  ${target.appId} not found — skipping`);
      continue;
    }

    const prices = await stripe.prices.list({ product: product.id, active: true, limit: 100 }).autoPagingToArray({ limit: 100 });
    console.log(`${target.label} (${product.id})`);

    for (const plan of target.plans) {
      const existing = prices.find((p) => samePlan(p, plan));
      if (existing) {
        const amount = (existing.unit_amount ?? 0) / 100;
        const drift = amount !== plan.thb ? `  ← live is ฿${amount}, script wants ฿${plan.thb}` : '';
        console.log(`  = ${plan.nickname} already exists at ฿${amount}${drift}`);
        continue;
      }
      console.log(`  ${APPLY ? '→' : '[dry run]'} create ${plan.nickname} — ฿${plan.thb} every ${plan.intervalCount} ${plan.interval}`);
      if (APPLY) {
        await stripe.prices.create({
          product: product.id,
          currency: 'thb',
          unit_amount: plan.thb * 100,
          nickname: plan.nickname,
          recurring: { interval: plan.interval, interval_count: plan.intervalCount },
        });
      }
    }
    console.log('');
  }

  console.log(APPLY ? 'Done.\n' : 'Dry run only — nothing written.\n');
}

run().catch((err) => { console.error(err); process.exit(1); });
