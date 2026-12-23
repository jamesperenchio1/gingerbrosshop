import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());
vi.mock('posthog-node', () => ({
  PostHog: class {
    captureImmediate = send;
    shutdown = async () => {};
  },
}));

describe('server analytics delivery', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('POSTHOG_API_KEY', 'test');
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  it('does not acknowledge a timeout or transport error', async () => {
    const { captureServerEvent } = await import('../../api/_lib/posthog');
    send.mockImplementationOnce(() => new Promise(() => {}));
    const pending = captureServerEvent('purchase', 'test');
    await vi.advanceTimersByTimeAsync(1600);
    expect(await pending).toBe(false);
    send.mockRejectedValueOnce(new Error('offline'));
    expect(await captureServerEvent('purchase', 'test')).toBe(false);
    send.mockResolvedValueOnce(undefined);
    expect(await captureServerEvent('purchase', 'test')).toBe(true);
  });
});
