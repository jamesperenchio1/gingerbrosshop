import { complete, parseJsonObject } from './llm.js';
import { allowedAmounts, shopItems, type ShopItem } from './catalogue.js';
import { FACTS, POLICY, TONE, currency } from './policy.js';
import { loadState, saveState, isBotOff, setBotOff, type ChatState, type Slots } from './state.js';
import { notifyOwner, push, reply as lineReply } from './client.js';
import { createPaymentLink, quoteFromSlots, type OrderQuote } from './order.js';

/**
 * The router. A message is classified, the slots it fills are recorded, and the
 * answer is either a template over live facts or one short persuasive line.
 * Whatever the model writes is checked against the catalogue before it is sent,
 * so the worst case is a boring correct answer, never a wrong price.
 */

export const INTENTS = [
  'price', 'stock', 'shipping', 'payment', 'promo', 'objection',
  'order', 'complaint', 'human', 'other',
] as const;
export type Intent = (typeof INTENTS)[number];

interface Plan {
  intent?: string;
  slots?: Partial<Record<keyof Slots, unknown>>;
  reply?: string;
  offer?: { discountPct?: number; freeShipping?: boolean } | null;
  escalate?: boolean;
  reason?: string;
}

const BANNED = [
  'probiotic', 'fermented', 'gut', 'immunity', 'immune', 'cure', 'treats', 'prevents',
  'โพรไบโอติก', 'ลำไส้', 'ภูมิคุ้มกัน', 'รักษา', 'หมัก', ' probiotics',
];

const SLOT_ORDER: Array<keyof Slots> = ['product', 'qty', 'area', 'name', 'phone', 'address'];

function priceBlock(items: ShopItem[]): string {
  // Drinks only. Equipment prices (a ฿159 tap, a ฿659 keg) once leaked into a
  // drinks answer and the numeric validator happily accepted them.
  items = items.filter((i) => i.kind === 'drinks');
  if (items.length === 0) return 'LIVE PRICES: unavailable right now — do not quote any price.';
  const lines = items.slice(0, 12).map((item) => {
    const one = item.prices.find((p) => !p.interval);
    const subs = item.prices.filter((p) => p.interval).map((p) => `${p.interval} ${currency(p.baht)}`);
    return `- ${item.name} [id: ${item.id}] ${one ? currency(one.baht) : 'n/a'}${subs.length ? ` | sub: ${subs.join(', ')}` : ''}${item.stock ? ` | stock: ${item.stock}` : ''}`;
  });
  return `LIVE PRICES (the only prices you may say):\n${lines.join('\n')}`;
}

function slotBlock(state: ChatState): string {
  const known = Object.entries(state.slots).filter(([, v]) => v !== undefined && v !== '');
  const knownText = known.length ? known.map(([k, v]) => `${k}=${String(v)}`).join(', ') : 'nothing yet';
  const missing = SLOT_ORDER.filter((k) => !state.slots[k]);
  return `ORDER SLOTS filled: ${knownText}\nStill missing: ${missing.length ? missing.join(', ') : 'none — ready to send a payment link'}`;
}

function buildMessages(state: ChatState, items: ShopItem[], text: string) {
  const system = `${TONE}

${FACTS}

${priceBlock(items)}

SALES ENVELOPE (hard limits, never breach):
- Maximum discount you may offer on your own: ${POLICY.maxDiscountPct}%.
- Free shipping at ${currency(POLICY.freeShippingThreshold)} or more. Below that shipping is ${currency(POLICY.flatShippingBaht)}.
- Never offer cash on delivery.
- Never discount an order that is already at a discount.

${slotBlock(state)}

Reply with JSON only:
{"intent":"price|stock|shipping|payment|promo|objection|order|complaint|human|other",
 "slots":{"product":"product id from LIVE PRICES","qty":number,"area":"province","name":"","phone":"","address":""},
 "reply":"the message to send, Thai unless the customer writes English",
 "offer":{"discountPct":0,"freeShipping":false},
 "escalate":false,"reason":""}

Rules:
- Only include slot keys the customer actually gave or clearly implied.
- offer must be null unless you are choosing to concede something to close this sale.
- escalate true only for complaints, refunds, a person being asked for, abuse, or an order above ${currency(POLICY.maxAutoOrderBaht)}.
- If the customer is ordering, ask for the single next missing slot, in one question.`;

  const history = state.history.slice(-10).map((t) => ({
    role: t.role === 'user' ? ('user' as const) : ('assistant' as const),
    content: t.text,
  }));

  return [{ role: 'system' as const, content: system }, ...history, { role: 'user' as const, content: text }];
}

function extractNumbers(text: string): number[] {
  const cleaned = text
    .replace(/0\d{2}-\d{3}-\d{4}/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\d{1,2}:\d{2}/g, ' ');
  const out: number[] = [];
  for (const m of cleaned.matchAll(/(\d+(?:\.\d+)?)/g)) out.push(Number(m[1]));
  return out;
}

function validateReply(text: string, items: ShopItem[], quote: OrderQuote | null): string | null {
  if (!text || text.trim().length < 2) return 'empty';
  if (text.length > 600) return 'too long';

  // Thai or English only. One reply came back half in Chinese.
  if (/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/.test(text)) return 'wrong-script';

  const lower = text.toLowerCase();
  for (const word of BANNED) if (lower.includes(word)) return `banned:${word}`;

  const drinks = items.filter((i) => i.kind === 'drinks');
  const allowed = new Set<number>([
    0, 1, 2, 3, 4, 5, 6, 7, 10, 12, 15, 25, 30, 35, 40, 50, 65, 100, 330, 500, 2000, 3.5,
    ...allowedAmounts(drinks),
  ]);
  // A 10%-off quote is a real price the bot may offer, so those figures have
  // to pass too — otherwise every discount answer is thrown away.
  for (const item of drinks) {
    for (const p of item.prices) {
      for (let n = 1; n <= 12; n += 1) {
        const gross = p.baht * n;
        allowed.add(gross);
        for (let pct = 1; pct <= POLICY.maxDiscountPct; pct += 1) {
          allowed.add(Math.round(gross * (1 - pct / 100)));
        }
      }
    }
  }
  if (quote) {
    allowed.add(quote.unitBaht);
    allowed.add(quote.subtotal);
    allowed.add(quote.shipping);
    allowed.add(quote.total);
  }

  for (const n of extractNumbers(text)) {
    if (!allowed.has(n)) return `number:${n}`;
  }
  return null;
}

function nextSlotQuestion(state: ChatState): { text: string; quick?: Array<{ label: string; text: string }> } {
  const s = state.slots;
  if (!s.product) return { text: 'สนใจแบบไหนดีครับ — 6 ขวดคุ้มที่สุด 🥤', quick: [{ label: '6 ขวด', text: 'เอา 6 ขวด' }, { label: '3 ขวด', text: 'เอา 3 ขวด' }] };
  if (!s.qty) return { text: 'เอากี่ชุดครับ?', quick: [{ label: '1 ชุด', text: '1 ชุด' }, { label: '2 ชุด', text: '2 ชุด' }] };
  if (!s.area) return { text: 'ส่งจังหวัดไหนครับ?' };
  if (!s.name) return { text: 'ขอชื่อผู้รับด้วยครับ' };
  if (!s.phone) return { text: 'ขอเบอร์โทรด้วยครับ' };
  if (!s.address) return { text: 'ขอที่อยู่จัดส่ง (บ้านเลขที่ / ถนน / เขต / รหัสไปรษณีย์) ครับ' };
  return { text: 'ครบแล้วครับ' };
}

function fallback(intent: Intent, state: ChatState, items: ShopItem[]): string {
  switch (intent) {
    case 'shipping':
      return `ค่าส่ง ${currency(POLICY.flatShippingBaht)} ครับ สั่งครบ ${currency(POLICY.freeShippingThreshold)} ส่งฟรี ถึงภายใน 2–4 วันทำการครับ`;
    case 'payment':
      return 'ระบบยืนยันการชำระเงินอัตโนมัติครับ ไม่ต้องส่งสลิป เดี๋ยวมีอีเมลยืนยันคำสั่งซื้อตามมาครับ';
    case 'promo':
      return `ตอนนี้ส่งฟรีเมื่อสั่งครบ ${currency(POLICY.freeShippingThreshold)} ครับ`;
    case 'stock':
      return 'มีของพร้อมส่งวันนี้ครับ';
    case 'price': {
      const single = items.find((i) => i.id === 'ginger-fizz');
      const six = items.find((i) => i.id === 'ginger-fizz-6pack');
      const parts: string[] = [];
      if (single) parts.push(`ขวดละ ${currency(single.prices.find((p) => !p.interval)?.baht ?? 0)}`);
      if (six) parts.push(`6 ขวด ${currency(six.prices.find((p) => !p.interval)?.baht ?? 0)}`);
      return parts.length ? `${parts.join(' · ')} ครับ` : 'เดี๋ยวเช็กให้ครับ';
    }
    case 'order':
      return nextSlotQuestion(state).text;
    default:
      return 'ขอโทษครับ ขอเช็กแล้วตอบกลับนะครับ';
  }
}

const OWNER_HELP = [
  'คำสั่งของเจ้าของร้าน:',
  '• หยุด — ปิดบอท ตอบเองทุกแชท',
  '• เปิด — ให้บอทกลับมาทำงาน',
  '• ปล่อย <userId> — คืนแชทที่ถูกส่งต่อให้บอท',
  '• สถานะ — ดูสถานะตอนนี้',
].join('\n');

/**
 * Commands from the shop owner's own LINE account (LINE_OWNER_USER_ID). This is
 * the takeover that actually works: the Messaging API never reports messages
 * an operator sends from the OA manager, so "a human replied" has to be
 * something the owner tells the bot.
 */
async function handleOwner(text: string, replyToken: string): Promise<boolean> {
  const trimmed = text.trim();
  const command = trimmed.toLowerCase();

  if (/^(หยุด|ปิดบอท|pause|stop)$/.test(command)) {
    await setBotOff(true);
    await lineReply(replyToken, 'ปิดบอทแล้วครับ 🙋 ตอบเองได้เลย — พิมพ์ "เปิด" เมื่ออยากให้บอทกลับมาขาย');
    return true;
  }

  if (/^(เปิด|เปิดบอท|resume|start)$/.test(command)) {
    await setBotOff(false);
    await lineReply(replyToken, 'เปิดบอทแล้วครับ 🤖');
    return true;
  }

  const release = trimmed.match(/^ปล่อย\s+(U[0-9a-f]{32})$/i);
  if (release) {
    const userId = release[1];
    const state = await loadState(userId);
    state.paused = false;
    state.escalated = false;
    await saveState(userId, state);
    await lineReply(replyToken, `คืนแชท ${userId} ให้บอทแล้วครับ`);
    return true;
  }

  if (/^(สถานะ|status)$/.test(command)) {
    const off = await isBotOff();
    await lineReply(replyToken, `บอท: ${off ? 'ปิดอยู่ (ตอบเอง)' : 'ทำงานอยู่ 🤖'}`);
    return true;
  }

  if (/^(ช่วย|help|\?|\/help)$/i.test(command)) {
    await lineReply(replyToken, OWNER_HELP);
    return true;
  }

  // Not a command: the owner is also a customer. Let the sale flow answer.
  return false;
}

export async function handleText(userId: string, replyToken: string, text: string): Promise<void> {
  const owner = process.env.LINE_OWNER_USER_ID;
  const isOwner = !!owner && userId === owner;
  // Owner commands first; any other message from the owner is a normal chat
  // with the bot (the shop owner tests it like a customer, and pays himself).
  if (isOwner && (await handleOwner(text, replyToken))) return;
  if (!isOwner && (await isBotOff())) return; // the team is answering by hand
  const state = await loadState(userId);
  if (state.paused && !isOwner) return; // a human owns this chat

  if (process.env.LINE_DEBUG) console.log('[line] in ->', JSON.stringify({ userId, text }));

  // The bot only ever sells drinks; equipment in the same Stripe account must
  // never reach a customer (2026-12-12: a tap was quoted as a 6-pack).
  const items = (await shopItems()).filter((i) => i.kind === 'drinks');
  const raw = await complete(buildMessages(state, items, text), {
    temperature: 0.35,
    maxTokens: 900,
    session: `line-${userId}`,
  });
  const plan = parseJsonObject<Plan>(raw);

  const intent = (INTENTS as readonly string[]).includes(plan?.intent ?? '')
    ? (plan!.intent as Intent)
    : 'other';

  // Merge only known slots, from what the customer said.
  if (plan?.slots) {
    for (const key of SLOT_ORDER) {
      const value = plan.slots[key];
      if (value === undefined || value === null || value === '') continue;
      if (key === 'qty') {
        const n = Number(value);
        if (Number.isFinite(n)) {
          const wanted = Math.round(n);
          if (wanted > 12) {
            // Not a retail order. Hand it to a human rather than quietly
            // selling them 12 and losing the wholesale lead.
            state.paused = true;
            state.escalated = true;
            await saveState(userId, state);
            await notifyOwner('LINE: bulk order', `${wanted} bottles
From: ${userId}
Last: ${text.slice(0, 200)}`);
            await lineReply(replyToken, `ได้เลยครับ ${wanted} ขวด เดี๋ยวทีมงานส่งราคาส่งให้ทางแชทนี้นะครับ 🙏`);
            return;
          }
          state.slots.qty = Math.min(Math.max(wanted, 1), 12);
        }
      } else {
        state.slots[key] = String(value).slice(0, 300);
      }
    }
  }

  // If they said a bottle count but never a product, sell the house drink
  // instead of asking "Fizz or Tea?" for the fourth time.
  if (!state.slots.product && state.slots.qty) state.slots.product = 'ginger-fizz';

  if (plan?.offer) {
    const pct = Math.min(Math.max(Number(plan.offer.discountPct ?? 0), 0), POLICY.maxDiscountPct);
    state.offer = { discountPct: pct, freeShipping: Boolean(plan.offer.freeShipping) };
  }

  state.turns += 1;
  state.history.push({ role: 'user', text });

  // Two flavours in one order cannot fit a single payment link yet, and a
  // mismatched answer here reads as "we ignored you". A person takes it.
  const healthAsk = /(เด็ก|ทารก|ขวบ)/.test(text);
  const twoFlavours = /fizz/i.test(text) && /tea/i.test(text);
  const escalate =
    Boolean(plan?.escalate) || intent === 'human' || intent === 'complaint' || twoFlavours || healthAsk;
  if (escalate) {
    state.paused = true;
    state.escalated = true;
    await saveState(userId, state);
    await notifyOwner(
      'LINE: needs you',
      `${plan?.reason || (healthAsk ? 'health question' : twoFlavours ? 'two flavours in one order' : intent)}\nFrom: ${userId}\nLast: ${text.slice(0, 200)}`,
    );
    const english = !/[\u0E00-\u0E7F]/.test(text) && /[a-zA-Z]{3,}/.test(text);
    await lineReply(replyToken, english ? 'Let me get the team to answer this one 🙏' : 'เดี๋ยวให้ทีมงานตอบกลับนะครับ 🙏');
    return;
  }

  if (process.env.LINE_DEBUG) {
    console.log('[line] plan ->', JSON.stringify({ intent: plan?.intent, esc: plan?.escalate, reason: plan?.reason }));
  }
  const quote = await quoteFromSlots(state.slots, state.offer);
  const ready = SLOT_ORDER.every((k) => state.slots[k]) && quote;

  if (ready && quote) {
    const link = await createPaymentLink(quote, state.slots);
    if (link) {
      const msg = `รวม ${currency(quote.total)} ครับ\n${quote.item.name} × ${quote.qty}${quote.shipping ? ` + ค่าส่ง ${currency(quote.shipping)}` : ' (ส่งฟรี)'}\nชำระผ่าน PromptPay หรือบัตรได้เลย 👉 ${link}`;
      state.history.push({ role: 'bot', text: msg });
      await saveState(userId, state);
      await lineReply(replyToken, msg);
      await notifyOwner('LINE order ready', `${state.slots.name} · ${quote.item.name} ×${quote.qty} · ${currency(quote.total)}\n${state.slots.phone} ${state.slots.address}`);
      return;
    }
  }

  let outgoing = plan?.reply ?? '';

  // A customer writing English must not get a Thai wall of text.
  const spokeEnglish = !/[\u0E00-\u0E7F]/.test(text) && /[a-zA-Z]{3,}/.test(text);
  if (spokeEnglish && /[\u0E00-\u0E7F]/.test(outgoing)) {
    const retry = await complete(
      [...buildMessages(state, items, text), { role: 'user', content: 'Reply again, in English only.' }],
      { temperature: 0.3, maxTokens: 700, session: `line-${userId}` },
    );
    const retryPlan = parseJsonObject<Plan>(retry);
    if (retryPlan?.reply && !/[\u0E00-\u0E7F]/.test(retryPlan.reply)) outgoing = retryPlan.reply;
  }
  const problem = validateReply(outgoing, items, quote)
    ?? (/[\u0E00-\u0E7F]/.test(outgoing) && !/ครับ[^\u0E00-\u0E7F]*$/.test(outgoing.trim())
      ? 'reply must end with ครับ'
      : null);
  let fixed = outgoing;
  if (problem === 'reply must end with ครับ') {
    const redo = await complete(
      [...buildMessages(state, items, text), { role: 'user', content: 'Rewrite that so the very last word is ครับ. Keep it the same length.' }],
      { temperature: 0.2, maxTokens: 500, session: `line-${userId}` },
    );
    const redoPlan = parseJsonObject<Plan>(redo);
    if (redoPlan?.reply && /ครับ[^\u0E00-\u0E7F]*$/.test(redoPlan.reply.trim())) fixed = redoPlan.reply;
  }
  if (problem && fixed === outgoing) {
    console.warn('[line] rejected reply', problem, outgoing.slice(0, 120));
    outgoing = fallback(intent, state, items);
    if (intent === 'objection') outgoing = fallback('price', state, items);
    if (spokeEnglish) {
      outgoing = 'Ginger Fizz is our best seller — 6 bottles for ฿780. Shall I set one up for you?';
    }
    // The model could not answer inside the rules, so a person should follow up.
    await notifyOwner('LINE: bot could not answer', `Rejected: ${problem}\nCustomer: ${text.slice(0, 200)}\nSent: ${outgoing}`);
  }

  if (problem === 'reply must end with ครับ' && fixed !== outgoing) outgoing = fixed;

  state.history.push({ role: 'bot', text: outgoing });
  await saveState(userId, state);

  const quick = !state.slots.product ? nextSlotQuestion(state).quick : undefined;
  const sent = await lineReply(replyToken, outgoing, quick);
  if (!sent) await push(userId, outgoing);
}
