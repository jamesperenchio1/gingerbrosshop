/**
 * Local end-to-end test for the LINE sales bot.
 *
 * Runs the real handler (real LLM) but fakes the two external services we
 * cannot reach from here: LINE (so the outgoing reply is printed instead of
 * sent) and Stripe (prices come from scripts/catalog.snapshot.json). Redis is
 * an in-memory fake so multi-turn slot filling behaves exactly as in prod.
 */
import { readFileSync } from 'node:fs';

const sent: any[] = [];
const realFetch = globalThis.fetch;
const store = new Map<string, string>();

function upstash(body: string) {
  const cmd = JSON.parse(body);
  const run = (c: any[]) => {
    const [op, k, v] = c as [string, string, string];
    const o = String(op).toUpperCase();
    if (o === 'GET') return store.get(k) ?? null;
    if (o === 'SET') { store.set(k, v); return 'OK'; }
    if (o === 'DEL') return store.delete(k) ? 1 : 0;
    return null;
  };
  const out = Array.isArray(cmd[0]) ? cmd.map((c: any[]) => ({ result: run(c) })) : { result: run(cmd) };
  return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
}

const snap = JSON.parse(readFileSync(new URL('../scripts/catalog.snapshot.json', import.meta.url), 'utf8'));
const prices = snap.products.flatMap((p: any) =>
  p.prices.map((pr: any) => ({
    id: pr.priceId,
    object: 'price',
    active: true,
    currency: pr.currency,
    unit_amount: pr.unitAmount,
    nickname: pr.nickname,
    type: pr.recurring ? 'recurring' : 'one_time',
    recurring: pr.recurring ? { interval: pr.recurring.interval } : null,
    product: {
      id: p.stripeProductId,
      object: 'product',
      active: true,
      deleted: false,
      name: p.name,
      metadata: p.metadata ?? {},
    },
  })),
);

globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.startsWith('https://api.line.me/')) {
    sent.push({ to: url.replace('https://api.line.me/v2/bot/message/', ''), body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response('{"ok":true}', { status: 200 });
  }
  if (url.includes('api.stripe.com/v1/prices')) {
    return new Response(JSON.stringify({ object: 'list', data: prices, has_more: false, url: '/v1/prices' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.startsWith('https://api.stripe.com/')) {
    return new Response(JSON.stringify({ id: 'plink_test', url: 'https://buy.stripe.com/test_link', object: 'payment_link' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.startsWith('http://fake-upstash')) {
    return upstash(String(init?.body ?? 'null'));
  }
  return realFetch(input, init);
}) as typeof fetch;

const { handleText } = await import('../api/_lib/line/bot.js');

const USER = 'U2aaa' + '0'.repeat(27);
const OWNER = process.env.LINE_OWNER_USER_ID || 'Uac919588f6a726ce00204289ddd97ecc';

async function say(who: string, text: string) {
  sent.length = 0;
  const started = Date.now();
  try {
    await handleText(who, 'test-token', text);
  } catch (err) {
    console.log(`\n> ${text}\n  THREW ${(err as Error).message}`);
    return;
  }
  const ms = Date.now() - started;
  if (!sent.length) return console.log(`\n> ${text}\n  (no reply) ${ms}ms`);
  for (const m of sent) {
    for (const x of m.body?.messages ?? []) {
      const quick = x.quickReply?.items?.map((i: any) => i.action.label).join(' / ');
      console.log(`\n> ${text}\n  ${m.to} ${ms}ms\n  ${x.text}${quick ? `\n  [${quick}]` : ''}`);
    }
  }
}

console.log('--- questions');
await say(USER, 'ราคา 6 ขวดเท่าไหร่');
await say(USER, 'ส่งฟรีไหม');
await say(USER, 'มีเก็บเงินปลายทางไหม');

console.log('\n--- full order');
const BUYER = 'U2bbb' + '0'.repeat(27);
for (const t of ['เอาขวด 6 ขวด', 'กรุงเทพ', 'สมชาย ใจดี', '0812345678', '123 ถนนสุขุมวิท เขตคลองเตย 10110']) await say(BUYER, t);

console.log('\n--- wants a human');
await say('U2ccc' + '0'.repeat(27), 'ขอคุยกับคน');

console.log('\n--- owner');
for (const cmd of ['สถานะ', 'หยุด', 'สถานะ', 'เปิด']) await say(OWNER, cmd);
