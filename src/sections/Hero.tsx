import { Link } from 'react-router';
import { useI18n } from '@/context/I18nContext';
import ResponsiveImage from '@/components/ResponsiveImage';
import { useCatalog } from '@/lib/catalog';
import { packOptions } from '@/lib/drinks';

export default function Hero() {
  const { t } = useI18n();
  const { products } = useCatalog();
  const single = packOptions(products, 'fizz').find(pack => pack.bottles === 1);

  return (
    <section id="hero" aria-labelledby="hero-title" className="overflow-hidden bg-[#ffbe29] text-charcoal">
      <div className="mx-auto grid max-w-[1216px] items-center gap-4 px-6 pb-9 pt-24 md:grid-cols-[1.1fr_1fr] md:py-28">
        <div className="relative z-10 text-center md:text-left">
          <p className="mb-3 font-body text-xs font-bold uppercase tracking-[0.13em]">{t('heroBadge')}</p>
          <h1 id="hero-title" className="font-poster text-[clamp(3rem,13vw,7.6rem)] leading-[0.96] md:text-[8vw] xl:text-[7rem]">
            {t('heroHeadline1')} <span className="md:block">{t('heroHeadline2')}</span>
          </h1>
          <p className="mx-auto mt-4 max-w-sm font-body text-lg font-medium leading-snug md:mx-0 md:text-xl">{t('heroSub')}</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 md:justify-start">
            <Link to="/product/ginger-fizz" className="rounded-full bg-charcoal px-6 py-4 font-body text-sm font-bold text-white transition hover:bg-deep-brown">
              {t('heroCtaShop')}{single && ` · ฿${single.price}`} →
            </Link>
            <Link to="/product/ginger-tea" className="py-2 font-body text-sm font-semibold underline underline-offset-4">{t('heroCtaStory')}</Link>
          </div>
        </div>
        <div className="relative isolate grid h-[min(42svh,375px)] min-h-[250px] place-items-center md:h-[min(67svh,600px)]">
          <div aria-hidden="true" className="absolute -z-10 aspect-square w-[min(78vw,36svh)] rounded-full bg-[#ff632b] shadow-[0_0_0_10px_#ffbe29,0_0_0_12px_#fff1b0,0_0_0_26px_#ffbe29,0_0_0_28px_#fff1b0] md:w-[82%]" />
          <ResponsiveImage name="bottle-fizz" alt={t('heroBottleAlt')} priority sizes="(min-width: 768px) 210px, 130px"
            className="absolute inset-0 m-auto h-[95%] w-auto rotate-[10deg] drop-shadow-[18px_22px_12px_rgba(88,39,5,.32)]" />
        </div>
      </div>
    </section>
  );
}
