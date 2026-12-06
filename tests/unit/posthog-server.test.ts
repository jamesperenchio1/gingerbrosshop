/**
 * Server analytics must finish before the response does.
 *
 * Vercel freezes a function once the response is sent, so a fire-and-forget
 * capture is routinely dropped. That is why /api/checkout reported eleven
 * checkout sessions but PostHog never saw a single `purchase`: the money events
 * were fired through `void captureServerEvent(...)` and the function was frozen
 * underneath them.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

describe('server-side PostHog capture', () => {
  it('has no fire-and-forget helper left', () => {
    expect(read('api/_lib/posthog.ts')).not.toContain('captureServerEventSoon');
  });

  it('awaits the purchase and subscription events before responding', () => {
    const fulfil = read('api/_lib/fulfil.ts');
    expect(fulfil).toContain("await captureServerEvent('purchase'");
    expect(fulfil).toContain("await captureServerEvent('subscription_created'");
  });

  it('awaits the webhook events it emits', () => {
    const webhook = read('api/webhook.ts');
    expect(webhook).not.toContain('captureServerEventSoon');
    expect(webhook).toMatch(/await captureServerEvent\(\s*'/);
  });

  it('awaits exception reports instead of dropping them at freeze time', () => {
    const posthog = read('api/_lib/posthog.ts');
    expect(posthog).toContain('export async function captureServerException');
    expect(posthog).toContain("await captureServerEvent('$exception'");
  });
});
