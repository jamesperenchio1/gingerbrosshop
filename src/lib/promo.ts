import { useEffect, useState } from 'react';

const STORAGE_KEY = 'gbros-promo';
const CHANGE_EVENT = 'gbros-promo-change';

export interface PromoInfo {
  code: string;
  percentOff: number | null;
  /** Fixed amount off, in baht. */
  amountOff: number | null;
}

export function getStoredPromo(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredPromo(code: string) {
  try {
    localStorage.setItem(STORAGE_KEY, code.trim().toUpperCase());
  } catch {
    // storage unavailable: the code just won't persist
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function clearStoredPromo() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Saves `?promo=CODE` from the landing URL and strips it from the address bar. */
export function capturePromoFromUrl() {
  try {
    const url = new URL(window.location.href);
    const promo = url.searchParams.get('promo');
    if (!promo) return;
    if (/^[A-Za-z0-9_-]{3,40}$/.test(promo)) setStoredPromo(promo);
    url.searchParams.delete('promo');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  } catch {
    // ignore malformed URLs
  }
}

/** What a percentage or fixed promo takes off a subtotal, in baht. */
export function promoDiscount(promo: PromoInfo | null, subtotal: number): number {
  if (!promo) return 0;
  if (promo.percentOff) return Math.round((subtotal * promo.percentOff) / 100);
  if (promo.amountOff) return Math.min(promo.amountOff, subtotal);
  return 0;
}

type PromoCheck = { status: 'valid'; info: PromoInfo } | { status: 'invalid' } | { status: 'unknown' };

// One lookup per code per page load, shared by every component that shows the
// promo (product page, drawer, notice). Three parallel lookups per page used to
// trip the per-IP rate limit on shared mobile-carrier IPs.
const checks = new Map<string, Promise<PromoCheck>>();

function checkPromo(code: string): Promise<PromoCheck> {
  let pending = checks.get(code);
  if (!pending) {
    pending = fetch(`/api/promo?code=${encodeURIComponent(code)}`)
      .then(async (r): Promise<PromoCheck> => {
        // A rate limit or server error says nothing about the code itself.
        if (!r.ok) return { status: 'unknown' };
        const d = await r.json();
        if (d?.valid) {
          return { status: 'valid', info: { code: d.code ?? code, percentOff: d.percentOff ?? null, amountOff: d.amountOff ?? null } };
        }
        return { status: 'invalid' };
      })
      .catch((): PromoCheck => ({ status: 'unknown' }));
    checks.set(code, pending);
    // Let an unknown result be retried on the next mount.
    void pending.then((c) => {
      if (c.status === 'unknown') checks.delete(code);
    });
  }
  return pending;
}

/** The shopper's stored promo, checked against Stripe. Null when none or invalid. */
export function usePromo(): PromoInfo | null {
  const [code, setCode] = useState<string | null>(null);
  const [info, setInfo] = useState<PromoInfo | null>(null);

  useEffect(() => {
    const sync = () => setCode(getStoredPromo());
    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    void checkPromo(code).then((result) => {
      if (cancelled) return;
      if (result.status === 'valid') setInfo(result.info);
      else {
        setInfo(null);
        // Only a definite "no such code" clears it: expired or used, stop advertising it.
        if (result.status === 'invalid') clearStoredPromo();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [code]);

  return code ? info : null;
}
