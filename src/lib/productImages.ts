import { IMAGE_MANIFEST } from '@/lib/imageManifest';

/** Where scripts/build-images.mjs writes its output. */
export const GEN_BASE = '/images/gen';

/** `?v=<hash>` cache-buster for a manifest image, so a changed picture gets a new URL. */
export function genVersion(name: string): string {
  const v = IMAGE_MANIFEST[name]?.v;
  return v ? `?v=${v}` : '';
}

/** Full-size JPEG of a manifest image — for Stripe, OG tags and email. */
export function manifestJpg(name: string): string | null {
  return IMAGE_MANIFEST[name] ? `${GEN_BASE}/${name}.jpg${genVersion(name)}` : null;
}

/** Small image URL for thumbnails (cart lines, emails) with a fallback. */
export function thumbUrl(appId: string | null | undefined, fallback: string): string {
  const e = appId ? IMAGE_MANIFEST[appId] : undefined;
  if (e) return `${GEN_BASE}/${appId}-${e.widths[0]}.webp${genVersion(appId!)}`;
  // Equipment photos are raw Cloudinary originals. A 44px thumbnail must not
  // download the full 1200px JPEG, so ask Cloudinary for a square 128px crop.
  if (/\/image\/upload\/v\d+\//.test(fallback)) {
    return fallback.replace('/image/upload/', '/image/upload/w_128,h_128,c_fill,f_auto,q_auto/');
  }
  return fallback;
}
