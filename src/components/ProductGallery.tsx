import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import ImageLightbox from '@/components/ImageLightbox';
import ResponsiveImage from '@/components/ResponsiveImage';
import { useI18n } from '@/context/I18nContext';
import { type CatalogProduct } from '@/lib/catalog';
import { drinkKind } from '@/lib/drinks';
import { optimizedImageUrl } from '@/lib/image';
import { getProductContent, IMAGE_ALT } from '@/lib/productContent';
import { thumbUrl } from '@/lib/productImages';
import { gallerySlides } from '@/lib/gallery';

/**
 * Product photo gallery (main image, arrows, thumbnails, lightbox), shared by
 * the English ProductDetail and the Thai product page so both show the same
 * photos. Remount it with `key={product.id}` to start a new product at photo 1.
 */
export default function ProductGallery({
  product,
  name = product.name,
  compact = false,
}: {
  product: CatalogProduct;
  name?: string;
  /** Shorter main image on phones, so name, price and buy button reach the first screen. */
  compact?: boolean;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  // The first photo is server-rendered on its own (fast first paint). Once the
  // page is up, the rest mount hidden behind it and download, so clicking a
  // thumbnail swaps instantly instead of starting a download.
  const [warm, setWarm] = useState(false);
  useEffect(() => {
    const go = () => setWarm(true);
    if (document.readyState === 'complete') {
      const id = window.setTimeout(go, 300);
      return () => window.clearTimeout(id);
    }
    window.addEventListener('load', go, { once: true });
    return () => window.removeEventListener('load', go);
  }, []);

  const content = getProductContent(product.id);
  const kind = drinkKind(product);
  const slides = gallerySlides(product);
  const images = slides.map((sl) => sl.src);
  const video = content.video;
  const slideCount = images.length + (video ? 1 : 0);
  const prev = () => setActive((i) => (i === 0 ? slideCount - 1 : i - 1));
  const next = () => setActive((i) => (i === slideCount - 1 ? 0 : i + 1));

  return (
    <>
      {/* The button must be `h-full`, not `max-h-full`: a percentage max-height
          resolves against an *auto*-height parent as `none`, so the image
          ignored it, rendered at its natural pixel size and got cropped by the
          container's `overflow-hidden`. A definite height makes `max-h-full`
          resolve, and `object-contain` does what it says. */}
      <div
        className={`relative rounded-[28px] overflow-hidden mb-3 aspect-square ${compact ? 'max-h-[34vh]' : 'max-h-[52vh]'} sm:aspect-[4/5] sm:max-h-[78vh] w-full flex items-center justify-center select-none ${kind === 'tea' ? 'bg-[radial-gradient(circle_at_50%_60%,#5C3D1E_0%,#1E1A17_100%)]' : 'bg-[radial-gradient(circle_at_50%_60%,#F2B632_0%,#D4A34B_60%,#C9963A_100%)]'}`}
      >
        {video && active === images.length ? (
          <video src={video} controls autoPlay muted loop playsInline className="max-h-full max-w-full object-contain" />
        ) : (
          <button
            onClick={() => setLightboxOpen(true)}
            className="absolute inset-0 cursor-zoom-in"
            aria-label={t('Open {name} image gallery', { name })}
          >
            {slides.map((sl, i) =>
              i === 0 || warm || i === active ? (
                <ResponsiveImage
                  key={i}
                  name={sl.name}
                  src={sl.src}
                  alt={i === 0 ? name : (sl.name && IMAGE_ALT[sl.name]) || `${name}, photo ${i + 1}`}
                  priority={i === 0}
                  loading="eager"
                  sizes="(min-width: 1024px) 600px, 100vw"
                  className={`absolute inset-0 h-full w-full pointer-events-none ${sl.name?.startsWith('life-') ? 'object-cover' : 'object-contain p-6 md:p-10'} ${i === active ? 'opacity-100' : 'opacity-0'}`}
                  aria-hidden={i !== active}
                  draggable={false}
                />
              ) : null,
            )}
          </button>
        )}
        {slideCount > 1 && (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation();
                prev();
              }}
              aria-label={t('Previous photo')}
              className="absolute left-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-white/80 text-deep-brown shadow-md hover:bg-white flex items-center justify-center transition-colors"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                next();
              }}
              aria-label={t('Next photo')}
              className="absolute right-2 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-white/80 text-deep-brown shadow-md hover:bg-white flex items-center justify-center transition-colors"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}
      </div>
      <div className={`flex overflow-x-auto pb-2 ${compact ? 'gap-2 max-sm:[&>button]:h-14 max-sm:[&>button]:w-14' : 'gap-3'}`}>
        {slides.length > 1 && slides.map((sl, i) => (
          <button key={i} onClick={() => setActive(i)} aria-label={t('View {name} photo {n}', { name, n: i + 1 })} aria-current={active === i} className={`flex-shrink-0 w-20 h-20 rounded-xl overflow-hidden border-2 bg-cream transition-all ${active === i ? 'border-charcoal' : 'border-transparent hover:border-soft-peach'}`}>
            <img src={sl.name ? thumbUrl(sl.name, sl.src) : optimizedImageUrl(sl.src, 160)} alt="" loading="lazy" decoding="async" className={`w-full h-full ${sl.name?.startsWith('life-') ? 'object-cover' : 'object-contain p-1'}`} />
          </button>
        ))}
        {video && (
          <button onClick={() => setActive(images.length)} aria-label={t('Play video')} className={`flex-shrink-0 w-20 h-20 rounded-xl overflow-hidden border-2 transition-all relative ${active === images.length ? 'border-amber' : 'border-transparent hover:border-soft-peach'}`}>
            <video src={video} preload="metadata" className="w-full h-full object-cover" muted />
            <div className="absolute inset-0 bg-deep-brown/40 flex items-center justify-center">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="white"><polygon points="5,3 19,12 5,21" /></svg>
            </div>
          </button>
        )}
      </div>

      {/* Portalled: the gallery sits in a reveal-animated (transformed)
          wrapper, which would trap a position:fixed overlay inside it. */}
      {lightboxOpen && createPortal(
        <ImageLightbox
          images={slides}
          activeIndex={active}
          productName={name}
          isOpen
          onClose={() => setLightboxOpen(false)}
          onChange={setActive}
        />,
        document.body,
      )}
    </>
  );
}
