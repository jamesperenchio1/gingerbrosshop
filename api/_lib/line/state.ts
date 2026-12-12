import { Redis } from '@upstash/redis';

/**
 * Per-chat state for the LINE sales bot.
 *
 * The bot is not a free-running conversation: every chat is a small set of
 * slots that must be filled before an order can be quoted. Keeping that list
 * here means the bot always knows what it has and what is missing, so it can
 * never stall waiting for the model to decide what to do next.
 */

let client: Redis | null = null;
let resolved = false;

function redis(): Redis | null {
  if (resolved) return client;
  resolved = true;
  try {
    client = Redis.fromEnv();
  } catch {
    client = null;
  }
  return client;
}

export interface Slots {
  product?: string;
  pack?: string;
  qty?: number;
  area?: string;
  payment?: string;
  name?: string;
  phone?: string;
  address?: string;
}

export interface Turn {
  role: 'user' | 'bot';
  text: string;
}

export interface ChatState {
  turns: number;
  slots: Slots;
  history: Turn[];
  /** The single concession the bot is allowed to reuse in this chat. */
  offer?: { discountPct: number; freeShipping: boolean } | null;
  escalated?: boolean;
  paused?: boolean;
  updatedAt: number;
}

const TTL_SECONDS = 60 * 60 * 24 * 7;
const key = (userId: string) => `line:chat:${userId}`;

export function emptyState(): ChatState {
  return { turns: 0, slots: {}, history: [], offer: null, updatedAt: Date.now() };
}

export async function loadState(userId: string): Promise<ChatState> {
  const r = redis();
  if (!r) return emptyState();
  try {
    const stored = await r.get<ChatState>(key(userId));
    if (!stored || typeof stored !== 'object') return emptyState();
    return { ...emptyState(), ...stored, slots: stored.slots ?? {} };
  } catch (err) {
    console.error('[line] state read failed', err);
    return emptyState();
  }
}

export async function saveState(userId: string, state: ChatState): Promise<void> {
  const r = redis();
  if (!r) return;
  try {
    state.updatedAt = Date.now();
    // Keep the prompt small: the model only ever needs the last few turns.
    state.history = state.history.slice(-10);
    await r.set(key(userId), state, { ex: TTL_SECONDS });
  } catch (err) {
    console.error('[line] state write failed', err);
  }
}

const OFF_KEY = 'line:bot:off';

/**
 * The owner's kill switch. LINE never tells us when a human answers a chat from
 * the OA manager, so the only honest takeover is explicit: while this flag is
 * set the bot stays silent and every chat is answered by hand.
 */
export async function setBotOff(off: boolean): Promise<void> {
  const r = redis();
  if (!r) return;
  try {
    if (off) await r.set(OFF_KEY, 1, { ex: 60 * 60 * 24 });
    else await r.del(OFF_KEY);
  } catch (err) {
    console.error('[line] kill switch failed', err);
  }
}

export async function isBotOff(): Promise<boolean> {
  const r = redis();
  if (!r) return false;
  try {
    return (await r.get(OFF_KEY)) !== null;
  } catch {
    return false;
  }
}

/**
 * LINE redelivers a webhook when our function is slow or returns non-2xx. One
 * claim per event id keeps a shopper from being answered twice.
 */
export async function claimEvent(eventId: string): Promise<boolean> {
  const r = redis();
  if (!r) return true;
  try {
    const ok = await r.set(`line:evt:${eventId}`, 1, { nx: true, ex: 60 * 60 });
    return ok === 'OK';
  } catch {
    return true;
  }
}
