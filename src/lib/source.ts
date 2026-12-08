const STORAGE_KEY = 'gbros-source';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// Ad platforms append these click ids on their own, so an ad link is
// recognised even when nobody tagged it with ?src=.
const CLICK_ID_SOURCES: Array<[param: string, source: string]> = [
  ['fbclid', 'meta'],
  ['ttclid', 'tiktok'],
  ['gclid', 'google'],
];

function clean(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48);
}

/** Remembers where the visitor came from (`?src=`, `?utm_source=`, or an ad click id).
 *  Last tagged visit wins; a plain return visit keeps the earlier source. */
export function captureSourceFromUrl() {
  try {
    const params = new URL(window.location.href).searchParams;
    let source = clean(params.get('src') ?? params.get('utm_source') ?? '');
    if (!source) {
      source = CLICK_ID_SOURCES.find(([p]) => params.has(p))?.[1] ?? '';
    }
    if (!source) return;
    // The ad variant (utm_content, e.g. "3pack"/"6pack" in the pack-size A/B
    // test) travels with the source so an order can say which ad sold it.
    const content = clean(params.get('utm_content') ?? '');
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ source, at: Date.now(), ...(content ? { content } : {}) }));
  } catch {
    // storage unavailable: the order just won't carry a source
  }
}

const PAID_SOCIAL_SOURCES = new Set(['meta', 'fb', 'facebook', 'ig', 'instagram', 'tiktok']);

/**
 * True when this visit came from a paid social ad: a `utm_medium=paid` link or
 * an ad click id on the current URL, or a remembered Meta/TikTok source.
 * Client-only (reads the URL and localStorage): call it from an effect, never
 * during render, so prerendered HTML and hydration stay identical.
 */
export function isPaidSocialVisit(): boolean {
  try {
    const params = new URL(window.location.href).searchParams;
    if (params.get('utm_medium') === 'paid' || params.has('fbclid') || params.has('ttclid')) return true;
    const source = getStoredSource();
    return !!source && PAID_SOCIAL_SOURCES.has(source);
  } catch {
    return false;
  }
}

export function getStoredSource(): string | undefined {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const { source, at } = JSON.parse(raw) as { source?: string; at?: number };
    if (!source || !at || Date.now() - at > MAX_AGE_MS) return undefined;
    return source;
  } catch {
    return undefined;
  }
}

/** The utm_content of the visit that set the stored source (the ad variant), if any. */
export function getStoredUtmContent(): string | undefined {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return undefined;
    const { content, at } = JSON.parse(raw) as { content?: string; at?: number };
    if (!content || !at || Date.now() - at > MAX_AGE_MS) return undefined;
    return content;
  } catch {
    return undefined;
  }
}
