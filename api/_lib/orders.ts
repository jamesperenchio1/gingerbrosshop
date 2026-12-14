import { Redis } from '@upstash/redis';

export interface Order {
  sessionId: string;
  paymentIntentId: string | null;
  subscriptionId: string | null;
  customerEmail: string | null;
  customerName: string | null;
  customerPhone: string | null;
  shippingAddress: Record<string, unknown> | null;
  items: Array<{ id: string; description: string; quantity: number; amountTotal: number }>;
  amountTotal: number;
  currency: string;
  status: string;
  mode?: string;
  isGift?: boolean;
  recipientEmail?: string | null;
  recipientName?: string | null;
  giftMessage?: string | null;
  referralCode?: string;
  createdAt: string;
  trackingNumber: string | null;
  trackingCarrier: string | null;
  orderNote?: string | null;
  source?: string | null;
  /**
   * When the post-delivery review-request email went out. Absent means it never
   * has, which is what the review-request cron keys off.
   */
  reviewRequestedAt?: string | null;
  /**
   * Set when `reconcileOrders` found a settled Stripe session that the webhook
   * never recorded and wrote the order from Stripe. Absent on every order the
   * webhook delivered normally, so this is the flag that says "this record came
   * from the safety net, not from Stripe's event".
   */
  recovered?: boolean;
  recoveredAt?: string | null;
  /**
   * `'historical'` when a recovered order was written without its customer /
   * seller emails and analytics, because a backfill of old sessions must not
   * email anyone. Later runs with `applyEffects` can clear it.
   */
  effectsSkipped?: string | null;
  /**
   * Reserved: the Checkout Session exposes no distinct paid-at timestamp, so
   * nothing writes this today. `createdAt` is when the record was written.
   */
  paidAt?: string | null;
}

/**
 * Orders are stored one key per order, with a sorted-set index for listing.
 *
 * The previous design kept every order in a single JSON array under `orders`:
 * each save was a read-modify-write of the whole blob (so two webhooks landing
 * together could lose one order), every write failure was swallowed (so a paid
 * order silently vanished from the admin), and the value grew without bound.
 *
 * Reads and writes now throw when Redis fails. That matters: the webhook must
 * return 5xx so Stripe retries rather than treating a lost order as delivered,
 * and the admin should show an error instead of an empty order list.
 */
const ORDER_PREFIX = 'order:';
const ORDER_INDEX = 'orders:index';
const LEGACY_KEY = 'orders';
const MIGRATION_KEY = 'orders:migrated:v2';

let client: Redis | null = null;
let clientResolved = false;

function redis(): Redis | null {
  if (clientResolved) return client;
  clientResolved = true;
  // Redis.fromEnv() throws when neither the Upstash nor the Vercel KV
  // variables are present (local dev, preview without the integration).
  try {
    client = Redis.fromEnv();
  } catch {
    client = null;
  }
  return client;
}

function requireRedis(): Redis {
  const r = redis();
  if (!r) throw new Error('Order store is not configured (missing Upstash/KV credentials)');
  return r;
}

const orderKey = (sessionId: string) => `${ORDER_PREFIX}${sessionId}`;

function score(createdAt: string | undefined): number {
  const t = createdAt ? Date.parse(createdAt) : NaN;
  return Number.isFinite(t) ? t : Date.now();
}

/**
 * Move the old single-blob array into per-order keys, once.
 * Safe to run concurrently: it only writes keys and deletes the legacy blob at
 * the end, so a partial run just means the next read migrates again.
 */
async function migrateLegacy(r: Redis): Promise<void> {
  if (await r.get(MIGRATION_KEY)) return;
  const legacy = await r.get<Order[]>(LEGACY_KEY);
  if (!Array.isArray(legacy) || legacy.length === 0) {
    await r.set(MIGRATION_KEY, '1');
    return;
  }
  const pipeline = r.pipeline();
  for (const order of legacy) {
    if (!order?.sessionId) continue;
    pipeline.set(orderKey(order.sessionId), order);
    pipeline.zadd(ORDER_INDEX, { score: score(order.createdAt), member: order.sessionId });
  }
  await pipeline.exec();
  await r.del(LEGACY_KEY);
  await r.set(MIGRATION_KEY, '1');
  console.log(`[orders] migrated ${legacy.length} legacy orders to per-order keys`);
}

async function ensureMigrated(r: Redis): Promise<void> {
  try {
    await migrateLegacy(r);
  } catch (err) {
    // A failed migration must not take down order reads and writes.
    console.error('[orders] legacy migration failed:', err);
  }
}

/** Newest first. Throws if the store is unavailable. */
export async function getOrders(): Promise<Order[]> {
  const r = requireRedis();
  await ensureMigrated(r);
  const ids = await r.zrange<string[]>(ORDER_INDEX, 0, -1, { rev: true });
  if (!ids || ids.length === 0) return [];
  const rows = await r.mget<(Order | null)[]>(...ids.map(orderKey));
  return (rows ?? []).filter((row): row is Order => !!row);
}

export async function getOrderBySessionId(sessionId: string): Promise<Order | undefined> {
  const r = requireRedis();
  const order = await r.get<Order>(orderKey(sessionId));
  if (order) return order;
  // The index may not have been migrated on a read-through path yet.
  await ensureMigrated(r);
  return (await r.get<Order>(orderKey(sessionId))) ?? undefined;
}

/**
 * Insert or replace an order. Existing values are merged so a later webhook
 * (async payment confirmation, tracking update) never erases fields it does not
 * carry, and `createdAt` stays at the original purchase time.
 */
export async function saveOrder(order: Order): Promise<Order> {
  const r = requireRedis();
  await ensureMigrated(r);
  const previous = await r.get<Order>(orderKey(order.sessionId));
  const merged: Order = { ...previous, ...order, createdAt: previous?.createdAt ?? order.createdAt };
  const pipeline = r.pipeline();
  pipeline.set(orderKey(order.sessionId), merged);
  pipeline.zadd(ORDER_INDEX, { score: score(merged.createdAt), member: order.sessionId });
  await pipeline.exec();
  return merged;
}

export async function updateTracking(
  sessionId: string,
  trackingNumber: string,
  trackingCarrier?: string
): Promise<Order | null> {
  return updateOrder(sessionId, {
    trackingNumber,
    ...(trackingCarrier ? { trackingCarrier } : {}),
  });
}

/**
 * Merge a partial patch into an existing order (never changes the sessionId).
 * Used by admin actions such as adding a note or marking an order cancelled /
 * refunded. Returns the updated order, or null if it isn't in the local store.
 */
export async function updateOrder(sessionId: string, patch: Partial<Order>): Promise<Order | null> {
  const r = requireRedis();
  const previous = await r.get<Order>(orderKey(sessionId));
  if (!previous) return null;
  const next: Order = { ...previous, ...patch, sessionId, createdAt: previous.createdAt };
  await r.set(orderKey(sessionId), next);
  return next;
}

/** Used by the webhook to tell "first save" from a redelivery of the same event. */
export async function orderExists(sessionId: string): Promise<boolean> {
  const r = requireRedis();
  return (await r.exists(orderKey(sessionId))) === 1;
}
