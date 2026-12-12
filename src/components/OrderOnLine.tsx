import { MessageCircle } from 'lucide-react';
import { useI18n } from '@/context/I18nContext';
import { lineOrderUrl, openLine } from '@/lib/inAppBrowser';
import { captureEvent } from '@/lib/posthog';

/**
 * "Order on LINE" — the second way to buy, next to the pay button.
 *
 * On 2026-12-11 the only shopper who ever reached Stripe left at the address
 * form: seven fields of Thai address on a phone keyboard, inside Facebook's
 * browser, before payment methods even render. Thai buyers in this category
 * message before they type a card, and the Messenger campaign has already
 * produced 12 conversations for ฿245 while ~1,000 paid web sessions produced
 * no orders at all.
 *
 * The message is built on click, never during render: the page is prerendered
 * and must not read `window.location` before hydration. `href` is a valid
 * fallback for a normal browser; `openLine` takes over inside Facebook,
 * Instagram and LINE's own WebViews, where a line.me link would otherwise load
 * a web page instead of the app.
 */
function buildMessage(lines: string[], thai: boolean, url?: string): string {
  const head = thai ? 'สนใจสั่งซื้อ:' : "Hi! I'd like to order:";
  const body = lines.map((line) => `• ${line}`).join('\n');
  return [head, body, url].filter(Boolean).join('\n');
}

export default function OrderOnLine({
  lines,
  label,
  value,
  productId,
  testId = 'order-on-line',
  className = '',
}: {
  lines: string[];
  label: string;
  value?: number;
  productId?: string;
  testId?: string;
  className?: string;
}) {
  // The greeting follows the page's language, not the ad's: the fallback href
  // is built during render, where reading the URL is not allowed.
  const { locale } = useI18n();
  const thai = locale === 'th';
  return (
    <a
      href={lineOrderUrl(buildMessage(lines, thai))}
      target="_blank"
      rel="noopener noreferrer"
      data-testid={testId}
      onClick={(event) => {
        captureEvent('line_order_clicked', {
          product_id: productId ?? null,
          value: value ?? null,
          path: window.location.pathname,
        });
        openLine(event, buildMessage(lines, thai, window.location.href));
      }}
      className={`inline-flex w-full items-center justify-center gap-2 rounded-full border border-[#047a37] px-6 py-3 font-body font-semibold text-[#047a37] transition-colors hover:bg-[#047a37]/5 ${className}`}
    >
      <MessageCircle className="h-4 w-4" aria-hidden="true" />
      {label}
    </a>
  );
}
