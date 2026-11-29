import { useEffect, useState } from 'react';
import { useI18n } from '@/context/I18nContext';
import { isInAppBrowser } from '@/lib/inAppBrowser';

/**
 * A one-line nudge shown only inside a social app's in-app browser (Instagram,
 * Facebook, LINE, TikTok…), where the WebView can stall on the Stripe
 * hand-off. Opening the shop in the real browser is the fix, so say so instead
 * of leaving the shopper stuck.
 *
 * The user agent is read in an effect, never during render, so the prerendered
 * HTML and the first client render still match.
 */
export default function InAppBrowserHint({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  const [inApp, setInApp] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the user agent only exists on the client
    setInApp(isInAppBrowser());
  }, []);

  if (!inApp) return null;

  return (
    <p role="note" className={`font-body text-[12px] leading-relaxed text-earth/80 ${className}`}>
      {t('inAppBrowserHint')}
    </p>
  );
}
