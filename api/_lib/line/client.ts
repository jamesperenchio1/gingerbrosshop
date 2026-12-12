/** LINE Messaging API calls plus the owner alert. */

const API = 'https://api.line.me/v2/bot';

function token(): string | undefined {
  return process.env.LINE_CHANNEL_ACCESS_TOKEN;
}

export interface QuickReply {
  label: string;
  text: string;
}

function message(text: string, quick?: QuickReply[]) {
  const msg: Record<string, unknown> = { type: 'text', text };
  if (quick?.length) {
    msg.quickReply = {
      items: quick.slice(0, 13).map((q) => ({
        type: 'action',
        action: { type: 'message', label: q.label.slice(0, 20), text: q.text },
      })),
    };
  }
  return msg;
}

/** Reply API is free and must be used within a minute of the event. */
export async function reply(replyToken: string, text: string, quick?: QuickReply[]): Promise<boolean> {
  const t = token();
  if (!t) return false;
  // Set LINE_DEBUG=1 to see exactly what a customer was sent in the logs; the
  // reply text is the only way to audit the bot without a transcript store.
  if (process.env.LINE_DEBUG) console.log('[line] reply ->', JSON.stringify({ text, quick: quick?.map((q) => q.label) }));
  try {
    const res = await fetch(`${API}/message/reply`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` },
      body: JSON.stringify({ replyToken, messages: [message(text, quick)] }),
    });
    if (!res.ok) {
      console.error('[line] reply failed', res.status, (await res.text()).slice(0, 200));
      return false;
    }
    return true;
  } catch (err) {
    console.error('[line] reply error', err);
    return false;
  }
}

/** Only used for owner alerts — push counts against the monthly quota. */
export async function push(userId: string, text: string): Promise<void> {
  const t = token();
  if (!t) return;
  if (process.env.LINE_DEBUG) console.log('[line] push ->', JSON.stringify({ userId, text }));
  try {
    await fetch(`${API}/message/push`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` },
      body: JSON.stringify({ to: userId, messages: [message(text)] }),
    });
  } catch (err) {
    console.error('[line] push error', err);
  }
}

/** Escalations go to the owner's phone. ntfy keeps this free and instant. */
export async function notifyOwner(title: string, body: string): Promise<void> {
  const url = process.env.NTFY_URL;
  if (!url) {
    console.warn('[line] NTFY_URL not set, escalation logged only');
    return;
  }
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Title': title, 'Priority': 'high', 'Tags': 'rotating_light' },
      body,
    });
  } catch (err) {
    console.error('[line] notify failed', err);
  }
}

/** A paid LINE sale: tell the owner in LINE (and on ntfy) what to ship. */
export async function notifyLineSale(session: {
  id: string;
  amount_total?: number | null;
  metadata?: Record<string, string> | null;
}): Promise<void> {
  const m = session.metadata ?? {};
  const baht = ((session.amount_total ?? 0) / 100).toLocaleString('en-US');
  const body = [
    '🛒 ออเดอร์ใหม่จาก LINE',
    `${m.product ?? 'สินค้า'} × ${m.qty ?? '1'} — ฿${baht}`,
    `ชื่อ: ${m.customer_name || '-'}`,
    `โทร: ${m.phone || '-'}`,
    `ที่อยู่: ${m.address || '-'}${m.area ? ` (${m.area})` : ''}`,
    `ออเดอร์: ${session.id.slice(-8).toUpperCase()}`,
  ].join('\n');
  const owner = process.env.LINE_OWNER_USER_ID;
  if (owner) await push(owner, body);
  await notifyOwner('ออเดอร์ใหม่จาก LINE', body);
}
