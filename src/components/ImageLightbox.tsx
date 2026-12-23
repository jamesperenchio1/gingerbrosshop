import { useEffect, useCallback, useRef } from 'react';
import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import ResponsiveImage from '@/components/ResponsiveImage';

interface ImageLightboxProps {
  /** Each photo: its manifest key (served as AVIF/WebP at screen size) or a plain URL. */
  images: { name?: string; src: string }[];
  activeIndex: number;
  productName: string;
  isOpen: boolean;
  onClose: () => void;
  onChange: (index: number) => void;
}

export default function ImageLightbox({
  images,
  activeIndex,
  productName,
  isOpen,
  onClose,
  onChange,
}: ImageLightboxProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (!isOpen || !el) return;
    el.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      el.close();
      document.body.style.overflow = previous;
    };
  }, [isOpen]);

  const handlePrev = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      onChange(activeIndex === 0 ? images.length - 1 : activeIndex - 1);
    },
    [activeIndex, images.length, onChange]
  );

  const handleNext = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      onChange(activeIndex === images.length - 1 ? 0 : activeIndex + 1);
    },
    [activeIndex, images.length, onChange]
  );

  useEffect(() => {
    if (!isOpen) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') handlePrev();
      if (e.key === 'ArrowRight') handleNext();
    };

    document.addEventListener('keydown', handleKey);

    return () => {
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose, handlePrev, handleNext]);

  if (!isOpen || images.length === 0) return null;

  return (
    <dialog ref={dialog}
      className="fixed inset-0 m-0 p-0 border-0 w-full h-full max-w-none max-h-none bg-deep-brown/95 flex items-center justify-center"
      onClick={onClose}
      aria-modal="true"
      aria-label={`${productName} gallery`}
    >
      {/* Close */}
      <button
        autoFocus
        onClick={onClose}
        aria-label="Close gallery"
        className="absolute top-4 right-4 z-10 w-11 h-11 rounded-full bg-white/10 text-cream hover:bg-white/20 flex items-center justify-center transition-colors"
      >
        <X className="w-6 h-6" />
      </button>

      {/* Prev */}
      {images.length > 1 && (
        <button
          onClick={handlePrev}
          aria-label="Previous image"
          className="absolute left-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-white/10 text-cream hover:bg-white/20 flex items-center justify-center transition-colors"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      )}

      <div className="relative h-[85vh] w-[90vw]" onClick={(e) => e.stopPropagation()}>
        <ResponsiveImage
          key={activeIndex}
          name={images[activeIndex].name}
          src={images[activeIndex].src}
          alt={`${productName} photo ${activeIndex + 1}`}
          sizes="90vw"
          priority
          className="h-full w-full object-contain select-none"
        />
      </div>

      {/* Next */}
      {images.length > 1 && (
        <button
          onClick={handleNext}
          aria-label="Next image"
          className="absolute right-4 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-white/10 text-cream hover:bg-white/20 flex items-center justify-center transition-colors"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      )}

      {/* Dots */}
      {images.length > 1 && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-2">
          {images.map((_, i) => (
            <button
              key={i}
              onClick={(e) => {
                e.stopPropagation();
                onChange(i);
              }}
              aria-label={`Go to image ${i + 1}`}
              aria-current={i === activeIndex ? 'true' : undefined}
              className={`w-2 h-2 rounded-full transition-colors ${
                i === activeIndex ? 'bg-amber' : 'bg-white/40 hover:bg-white/60'
              }`}
            />
          ))}
        </div>
      )}
    </dialog>
  );
}
