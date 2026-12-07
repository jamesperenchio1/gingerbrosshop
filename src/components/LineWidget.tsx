import { MessageCircle } from 'lucide-react';
import { useI18n } from '@/context/I18nContext';
import { openExternalLink } from '@/lib/inAppBrowser';
import { captureEvent } from '@/lib/posthog';

const LINE_URL = 'https://line.me/R/ti/p/@852nqred';

/**
 * Floating "chat with us on LINE" button. Many Thai shoppers in the Facebook
 * and Instagram in-app browsers would rather ask or order in LINE than fill in
 * a checkout. `raised` lifts it above a page's sticky mobile buy bar;
 * `hideOnMobile` keeps it off phones while the in-page buy button is on screen,
 * where it used to sit on top of "Add to cart".
 */
export default function LineWidget({ raised = false, hideOnMobile = false }: { raised?: boolean; hideOnMobile?: boolean }) {
  const { t } = useI18n();
  const label = t('lineChat');
  return (
    <a
      href={LINE_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        captureEvent('line_clicked', { path: window.location.pathname });
        openExternalLink(e, LINE_URL);
      }}
      className={`fixed right-4 md:bottom-6 md:right-6 z-50 w-14 h-14 bg-[#047a37] text-white rounded-full shadow-lg flex items-center justify-center hover:scale-110 transition-[transform,bottom] ${hideOnMobile ? 'max-md:hidden ' : ''}${
        raised
          ? 'max-md:bottom-[calc(5.5rem_+_env(safe-area-inset-bottom,0px))]'
          : 'max-md:bottom-[calc(1.5rem_+_env(safe-area-inset-bottom,0px))]'
      }`}
      title={label}
      aria-label={label}
    >
      <MessageCircle className="w-7 h-7 fill-white" />
    </a>
  );
}
