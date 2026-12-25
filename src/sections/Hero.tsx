import { useEffect, useState } from 'react';
import NoiseCanvas from '@/components/NoiseCanvas';
import BubbleCanvas from '@/components/BubbleCanvas';
import { Link } from 'react-router';
import { useI18n } from '@/context/I18nContext';
import ResponsiveImage from '@/components/ResponsiveImage';
import { useCatalog } from '@/lib/catalog';
import { packOptions } from '@/lib/drinks';

export default function Hero() {
  const { t } = useI18n();
  const { products } = useCatalog();
  const single = packOptions(products, 'fizz').find(pack => pack.bottles === 1);

  const [showDecor, setShowDecor] = useState(false);
  useEffect(() => {
    const ric = window.requestIdleCallback as typeof window.requestIdleCallback | undefined;
    if (ric) {
      const id = ric(() => setShowDecor(true), { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => setShowDecor(true), 300);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <section id="hero" aria-labelledby="hero-title" className="relative overflow-hidden text-deep-brown" style={{ background: 'linear-gradient(135deg, #E8C97A 0%, #D4A34B 40%, #C9963A 100%)' }}>
      {showDecor && <><NoiseCanvas /><BubbleCanvas /></>}
      <div className="relative z-10 mx-auto grid max-w-[1120px] items-center gap-6 px-6 pb-12 pt-24 md:min-h-[min(100svh,890px)] md:grid-cols-2 md:py-28">
        <div className="relative z-10 order-2 md:order-1 text-center md:text-left">
          <p className="mb-4 inline-block rounded-full bg-cream px-5 py-2 font-body text-xs font-bold uppercase tracking-[0.13em]">{t('heroBadge')}</p>
          <h1 id="hero-title" className="font-display font-bold text-[clamp(2.6rem,7vw,5.5rem)] leading-[1.05]">
            {t('heroHeadline1')} <span className="inline">{t('heroHeadline2')}</span>
          </h1>
          <p className="mx-auto mt-4 max-w-sm font-body text-lg font-medium leading-snug md:mx-0 md:text-xl">{t('heroSub')}</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 md:justify-start">
            <Link to="/product/ginger-fizz" className="rounded-full bg-deep-brown px-6 py-4 font-body text-sm font-bold text-white transition hover:bg-rust">
              {t('heroCtaShop')}{single && ` · ฿${single.price}`} →
            </Link>
            <Link to="/product/ginger-tea" className="rounded-full border-2 border-deep-brown px-5 py-3 font-body text-sm font-bold hover:bg-cream">{t('heroCtaStory')}</Link>
          </div>
        </div>
        <div className="hero-float order-1 flex items-end justify-center gap-2 md:order-2 md:gap-5">
          <ResponsiveImage src="/images/hero-mug.webp" alt="" priority className="w-[27%] max-w-[120px] -rotate-6 drop-shadow-xl md:w-[49%] md:max-w-[240px]" />
          <ResponsiveImage name="bottle-fizz" alt={t('heroBottleAlt')} priority sizes="(min-width: 768px) 170px, 95px"
            className="w-[20%] max-w-[88px] rotate-3 drop-shadow-2xl md:w-[31%] md:max-w-[150px]" />
        </div>
      </div>
    </section>
  );
}
