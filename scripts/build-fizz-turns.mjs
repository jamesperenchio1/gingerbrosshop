#!/usr/bin/env node
/**
 * Renders still "turned" views of the Ginger Fizz bottle for the product gallery:
 * the bottle render with the flat print label wrapped round it as a cylinder.
 *
 *   assets-src/bottles/ginger-fizz.png      the bottle render (main product image)
 *   assets-src/label/ginger-fizz-label.png  the flat print label (17 × 8.5 cm), rasterised at
 *                                           600 dpi from ownCloud "Packaging and Labels/
 *                                           GingerBros-Ginger-Fizz-label-updated.pdf"
 *                                           (pdftoppm -r 600 -png; 8 px white edge trimmed)
 *
 * Output: assets-src/bottles/fizz-turn-<n>.png (transparent, same size as the render).
 * Then run `node scripts/build-images.mjs`, which publishes them as `fizz-turn-<n>`.
 *
 * The label goes exactly once round the bottle at its true 2:1 shape (no stretching),
 * centred on the render's label band; the band's leftover rows are the render's own
 * glass, copied 1:1 from just outside the band. Rendered 3× and scaled down.
 *
 *   node scripts/build-fizz-turns.mjs
 */
import sharp from 'sharp';
import path from 'node:path';

const root = process.cwd();
const BOTTLE = path.join(root, 'assets-src/bottles/ginger-fizz.png');
const LABEL = path.join(root, 'assets-src/label/ginger-fizz-label.png');
const SS = 3; // supersampling

/** Where each view faces, as a fraction along the label (0 = its left edge). */
const VIEWS = [
  // Only turns from the front (0.478) towards the back. The Our Story panel
  // (0.015-0.24 along the label) still carries gut/immune claims, so no view may
  // show it: a view shows at most 0.243 either side of its centre, so centres
  // stay within 0.483-0.77.
  { n: 1, at: 0.575 }, // a quarter turn: front panel to the left, facts coming round
  { n: 2, at: 0.672 }, // half way: front edge and the facts panel
  { n: 3, at: 0.77 },  // back panel; stops just before the Our Story box
];

const lum = (d, i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];

async function geometry() {
  const { data, info } = await sharp(BOTTLE).raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const cx0 = Math.round(W * 0.28), cx1 = Math.round(W * 0.72);
  const paper = (y) => {
    let n = 0;
    for (let x = cx0; x < cx1; x++) { const i = (y * W + x) * C; if (data[i + 3] > 200 && lum(data, i) > 140) n++; }
    return n / (cx1 - cx0);
  };
  let top = -1, bottom = -1;
  for (let y = Math.round(H * 0.4); y < H; y++) if (paper(y) > 0.95) { top = y; break; }
  for (let y = H - 1; y > top; y--) if (paper(y) > 0.95) { bottom = y + 1; break; }
  const ym = Math.round((top + bottom) / 2);
  let left = -1, right = -1;
  for (let x = 0; x < W; x++) if (data[(ym * W + x) * C + 3] > 128) { if (left < 0) left = x; right = x + 1; }
  if (top < 0 || bottom < 0 || left < 0) throw new Error('could not find the label band on the bottle');
  return { W, H, top, bottom, left, right };
}

/** Light on the paper as it curves away: brighter front-left, rolling off to the edges. */
const shade = (t) => 0.5 + 0.5 * Math.sqrt(Math.max(0, 1 - t * t)) - 0.06 * t;
/** Soft-box highlight, screen-blended. t runs -1..1 across the body. */
const spec = (t) => 0.2 * Math.exp(-(((t + 0.46) / 0.09) ** 2));

async function main() {
  const g = await geometry();
  const W = g.W * SS, H = g.H * SS;
  const R = ((g.right - g.left) / 2) * SS, CX = g.left * SS + R;
  const circ = 2 * Math.PI * R;
  const lm = await sharp(LABEL).metadata();
  const lh = circ * lm.height / lm.width; // label height at true aspect
  const bandTop = g.top * SS, bandBot = g.bottom * SS;
  if (lh > bandBot - bandTop) throw new Error('label taller than the band');
  const lTop = Math.round(bandTop + (bandBot - bandTop - lh) / 2), lBot = Math.round(lTop + lh);
  const EDGE = 6 * SS; // render rows either side of the band that still carry the old label

  const { data: bot } = await sharp(BOTTLE).resize(W, H, { kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const LW = Math.round(circ), LH = lBot - lTop;
  const { data: lab } = await sharp(LABEL).resize(LW, LH, { kernel: 'lanczos3' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  for (const v of VIEWS) {
    const out = Buffer.from(bot);
    const a = v.at * LW;
    const gTop = bandTop - EDGE, gBot = bandBot + EDGE;
    const hTop = lTop - gTop, hBot = gBot - lBot;
    for (let x = 0; x < W; x++) {
      const t = (x + 0.5 - CX) / R;
      // Glass above and below the label: the render's own glass, continued 1:1.
      for (let y = gTop; y < lTop; y++) bot.copy(out, (y * W + x) * 4, ((y - hTop) * W + x) * 4, ((y - hTop) * W + x) * 4 + 3);
      for (let y = lBot; y < gBot; y++) bot.copy(out, (y * W + x) * 4, ((y + hBot) * W + x) * 4, ((y + hBot) * W + x) * 4 + 3);
      // Anti-aliased edge columns just past the body keep their alpha but take the
      // label's edge colour, so no old-label paper shows round the silhouette.
      const tc = Math.max(-0.999, Math.min(0.999, t));
      const u = Math.floor((((a + Math.asin(tc) * R) % LW) + LW) % LW);
      const sh = shade(tc), sp = spec(tc);
      for (let y = lTop; y < lBot; y++) {
        const li = ((y - lTop) * LW + u) * 3, oi = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) {
          const tint = c === 0 ? 1 : c === 1 ? 0.97 : 0.92;
          let val = lab[li + c] * sh * tint;
          val = 255 - (255 - val) * (1 - sp);
          out[oi + c] = Math.max(0, Math.min(255, val));
        }
      }
    }
    const file = path.join(root, 'assets-src/bottles', `fizz-turn-${v.n}.png`);
    await sharp(out, { raw: { width: W, height: H, channels: 4 } }).resize(g.W, g.H, { kernel: 'lanczos3' }).png().toFile(file);
    console.log('wrote', path.relative(root, file));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
