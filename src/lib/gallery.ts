import { bottleCounts, type CatalogProduct } from '@/lib/catalog';
import { drinkKind } from '@/lib/drinks';
import { IMAGE_MANIFEST } from '@/lib/imageManifest';
import { getProductContent } from '@/lib/productContent';
import { manifestJpg } from '@/lib/productImages';

/**
 * Manifest key of a product's main shot: the single-bottle render for a
 * one-bottle drink, the generated pack shot otherwise, or undefined for
 * products we didn't generate (equipment), which fall back to Stripe images.
 */
export function galleryHero(product: CatalogProduct): string | undefined {
  const kind = drinkKind(product);
  const { bottlesFizz, bottlesTea } = bottleCounts(product);
  if (bottlesFizz + bottlesTea === 1 && (kind === 'fizz' || kind === 'tea')) return `bottle-${kind}`;
  return IMAGE_MANIFEST[product.id] ? product.id : undefined;
}

/**
 * The gallery's photos: generated full-res images first (product shot, then
 * editorial shots from productContent), Stripe images only for products we
 * didn't generate. `name` is the manifest key when there is one.
 */
export function gallerySlides(product: CatalogProduct): { name?: string; src: string }[] {
  const hero = galleryHero(product);
  if (!hero) return product.images.map((src) => ({ src }));
  return [hero, ...(getProductContent(product.id).gallery ?? [])]
    .filter((n) => IMAGE_MANIFEST[n])
    .map((n) => ({ name: n, src: manifestJpg(n)! }));
}
