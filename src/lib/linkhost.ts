// Tiny module on purpose: App.tsx needs the link-host check on every route, and
// importing it from `@/lib/linkpage` pulled the whole zod schema graph (≈66 KB
// raw) into the entry chunk. Keep this file dependency-free.
export const LINK_HOST_PREFIX = 'link.';

/** True on link.gingerbrosshop.com (or link.localhost for local testing). */
export function isLinkHost(): boolean {
  return typeof window !== 'undefined' && window.location.hostname.startsWith(LINK_HOST_PREFIX);
}
