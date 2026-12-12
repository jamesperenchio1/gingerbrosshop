import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { claimEvent } from './_lib/line/state.js';
import { handleText } from './_lib/line/bot.js';
import { reply } from './_lib/line/client.js';

/**
 * LINE webhook. Its own function (like the Stripe one) because the signature is
 * computed over the raw body, which the JSON body parser would destroy.
 */

export const config = {
  api: { bodyParser: false },
};

async function buffer(req: VercelRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

function validSignature(raw: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const digest = createHmac('sha256', secret).update(raw).digest('base64');
  const a = Buffer.from(digest);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface LineEvent {
  type: string;
  webhookEventId?: string;
  replyToken?: string;
  source?: { userId?: string };
  message?: { type?: string; text?: string };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret) {
    res.status(500).json({ error: 'LINE_CHANNEL_SECRET not configured' });
    return;
  }

  const raw = await buffer(req);
  const signature = req.headers['x-line-signature'] as string | undefined;
  if (!validSignature(raw, signature, secret)) {
    res.status(401).json({ error: 'Bad signature' });
    return;
  }

  let events: LineEvent[] = [];
  try {
    events = (JSON.parse(raw.toString('utf8')) as { events?: LineEvent[] }).events ?? [];
  } catch {
    res.status(400).json({ error: 'Bad payload' });
    return;
  }

  // LINE redelivers on non-2xx. Claim each event so a customer is never
  // answered twice, and ack only after the work is done so retries stay useful.
  for (const event of events) {
    const id = event.webhookEventId ?? `${event.type}:${event.replyToken ?? ''}`;
    const first = await claimEvent(id);
    if (!first) continue;

    const userId = event.source?.userId;
    if (!userId) continue;

    try {
      if (event.type === 'follow') {
        if (event.replyToken) {
          await reply(
            event.replyToken,
            'ยินดีต้อนรับค่ะ 🍺 สนใจ Ginger Fizz หรือ Ginger Tea ดีคะ',
            [
              { label: 'Ginger Fizz', text: 'สนใจ Ginger Fizz' },
              { label: 'Ginger Tea', text: 'สนใจ Ginger Tea' },
            ],
          );
        }
        continue;
      }

      if (event.type === 'message' && event.message?.type === 'text' && event.replyToken) {
        await handleText(userId, event.replyToken, event.message.text ?? '');
      } else if (event.type === 'message' && event.replyToken) {
        await reply(event.replyToken, 'พิมพ์เป็นข้อความได้เลยค่ะ 🙏');
      }
    } catch (err) {
      console.error('[line] event failed', err);
    }
  }

  res.status(200).json({ ok: true });
}
