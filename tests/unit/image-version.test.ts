import { describe, expect, it } from 'vitest';
import { IMAGE_MANIFEST } from '@/lib/imageManifest';
import { genVersion, manifestJpg, thumbUrl } from '@/lib/productImages';
import { manifestNameForUrl } from '@/lib/image';

// Generated images are cached for a week under fixed filenames, so every URL
// carries a content hash that changes whenever the picture does.
describe('generated image cache-busting', () => {
  it('every manifest image has a content version', () => {
    for (const [name, e] of Object.entries(IMAGE_MANIFEST)) expect(e.v, name).toMatch(/^[0-9a-f]{10}$/);
  });

  it('URLs carry the version', () => {
    const v = IMAGE_MANIFEST['fizz-turn-3'].v;
    expect(genVersion('fizz-turn-3')).toBe(`?v=${v}`);
    expect(manifestJpg('fizz-turn-3')).toBe(`/images/gen/fizz-turn-3.jpg?v=${v}`);
    expect(thumbUrl('fizz-turn-3', 'x')).toContain(`?v=${v}`);
  });

  it('versioned URLs still map back to their manifest key', () => {
    expect(manifestNameForUrl(manifestJpg('fizz-turn-3'))).toBe('fizz-turn-3');
  });
});
