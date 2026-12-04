import { MessageCircle } from 'lucide-react';
import { openExternalLink } from '@/lib/inAppBrowser';

export default function LineWidget() {
  return (
    <a
      href="https://line.me/R/ti/p/@852nqred"
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => openExternalLink(e, 'https://line.me/R/ti/p/@852nqred')}
      className="fixed bottom-6 right-6 max-md:bottom-[calc(1.5rem_+_env(safe-area-inset-bottom,0px))] z-50 w-14 h-14 bg-[#047a37] text-white rounded-full shadow-lg flex items-center justify-center hover:scale-110 transition-transform"
      title="Chat with us on Line"
      aria-label="Chat with us on Line"
    >
      <MessageCircle className="w-7 h-7 fill-white" />
    </a>
  );
}
