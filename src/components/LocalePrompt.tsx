import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import {
  LOCALE_PROMPT_KEY,
  browserPrefersThai,
  savedLocale,
  useI18n,
} from '@/context/I18nContext';
import { hasThai } from '@/lib/locale';
import { captureEvent } from '@/lib/posthog';

/**
 * Offered, never imposed. English is the default for every visitor; a browser
 * whose language is Thai gets this one-time bar instead of a redirect, so an
 * ad or a shared link always opens exactly where it points.
 *
 * The copy is bilingual on purpose and lives here rather than in the
 * translation map: the bar only ever renders on an English page, and it has to
 * read Thai to the person it is addressed to while still offering a way to
 * stay in English.
 */
const COPY = {
  title: 'มีเวอร์ชันภาษาไทย',
  body: 'คุณกำลังดูเว็บไซต์ภาษาอังกฤษ ต้องการดูภาษาไทยไหม?',
  accept: 'ดูภาษาไทย',
  dismiss: 'Stay in English',
};

/** Answered either way, so the bar never comes back. */
function remember() {
  try { localStorage.setItem(LOCALE_PROMPT_KEY, 'answered'); } catch { /* ignore */ }
}

export default function LocalePrompt() {
  const { locale, setLocale } = useI18n();
  const { pathname } = useLocation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    // Decided after paint, never during render: storage cannot be read while
    // prerendering and reading it in the first render would break hydration.
    const frame = requestAnimationFrame(() => {
      if (locale !== 'en') {
        setVisible(false);
        return;
      }
      // An explicit choice (or a previous answer) always wins over detection.
      if (savedLocale() !== null) {
        setVisible(false);
        return;
      }
      try {
        if (localStorage.getItem(LOCALE_PROMPT_KEY)) {
          setVisible(false);
          return;
        }
      } catch { /* storage unavailable */ }
      const path = pathname.replace(/\/$/, '') || '/';
      if (!hasThai(path) || !browserPrefersThai()) {
        setVisible(false);
        return;
      }
      setVisible(true);
      captureEvent('locale_prompt_shown', { path, surface: 'locale_prompt' });
    });
    return () => cancelAnimationFrame(frame);
  }, [locale, pathname]);

  if (!visible) return null;

  const chooseThai = () => {
    remember();
    setVisible(false);
    captureEvent('locale_prompt_accepted', { surface: 'locale_prompt' });
    setLocale('th');
  };

  const stayEnglish = () => {
    remember();
    setVisible(false);
    captureEvent('locale_prompt_dismissed', { surface: 'locale_prompt' });
    // Recording the choice, not just the dismissal, means asking once ever.
    setLocale('en');
  };

  return (
    <div
      role="region"
      aria-label={COPY.title}
      // Above the back-to-top button on phones (it sits 5.5rem up and is
      // 2.75rem tall), clear of the LINE button, and a centred card on desktop
      // where there is room for one. The wrapper is click-through so the card
      // only ever blocks the pixels it actually covers — it used to swallow
      // taps aimed at the buy button underneath it.
      className="pointer-events-none fixed bottom-[calc(9rem+env(safe-area-inset-bottom,0px))] left-4 right-4 z-40 md:bottom-6 md:left-1/2 md:right-auto md:w-[26rem] md:-translate-x-1/2"
    >
      <div className="pointer-events-auto flex items-start gap-3 rounded-2xl border border-soft-peach bg-warm-white p-3.5 shadow-card">
        <span
          aria-hidden="true"
          className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-deep-brown font-body text-[11px] font-bold uppercase tracking-[0.06em] text-cream"
        >
          TH
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-display text-[15px] font-semibold leading-snug text-deep-brown">{COPY.title}</p>
          <p className="mt-0.5 font-body text-[13px] leading-snug text-earth">{COPY.body}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={chooseThai}
              className="rounded-full bg-deep-brown px-4 py-2 font-body text-[13px] font-bold text-cream transition-transform hover:scale-[1.03] active:scale-[0.98]"
            >
              {COPY.accept}
            </button>
            <button
              type="button"
              onClick={stayEnglish}
              className="rounded-full px-2 py-2 font-body text-[13px] font-semibold text-earth underline underline-offset-4 hover:text-deep-brown"
            >
              {COPY.dismiss}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
