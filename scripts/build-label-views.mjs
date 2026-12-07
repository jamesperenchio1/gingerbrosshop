#!/usr/bin/env node
/**
 * Renders the bottle with its flat print label wrapped round it as a cylinder,
 * seen from chosen sides, for the product galleries.
 *
 *   Fizz  render  assets-src/bottles/ginger-fizz.png (already shows the current front)
 *         label   assets-src/label/ginger-fizz-label.png, 600 dpi from ownCloud
 *                 "Packaging and Labels/GingerBros-Ginger-Fizz-label-updated.pdf"
 *         views   fizz-label-story.png (Our Story panel), fizz-label-back.png (facts panel)
 *   Tea   render  assets-src/bottles/render/ginger-tea-oldlabel.png (old white label)
 *         label   assets-src/label/ginger-tea-label.png, 600 dpi page 1 of ownCloud
 *                 "Packaging and Labels/Labels/Design form ready.pdf 21-48-37-875.pdf"
 *         views   ginger-tea.png (front: the main Tea bottle everywhere), tea-label-back.png
 *
 * Outputs go to assets-src/bottles/ (transparent, same size as the render); then run
 * `node scripts/build-images.mjs`.
 *
 * The label goes exactly once round the bottle at its true 2:1 shape (no stretching),
 * centred on the render's label band; the band's leftover rows are the render's own
 * glass, copied 1:1 from just outside the band. Rendered 3× and scaled down.
 *
 *   node scripts/build-label-views.mjs
 */
import sharp from 'sharp';
import path from 'node:path';

const root = process.cwd();
const B = (f) => path.resolve(root, 'assets-src/bottles', f);
const L = (f) => path.join(root, 'assets-src/label', f);
const SS = 3; // supersampling

/** `at`: where the view faces, as a fraction along the label (0 = its left edge). */
const JOBS = [
  {
    bottle: B('ginger-fizz.png'),
    label: L('ginger-fizz-label.png'),
    views: [
      { out: 'fizz-label-story.png', at: 0.128 }, // Our Story panel
      { out: 'fizz-label-back.png', at: 0.853 },  // keep-refrigerated, badges, ingredients
    ],
  },
  {
    bottle: B('render/ginger-tea-oldlabel.png'),
    label: L('ginger-tea-label.png'),
    // A real photo shot slightly from above: the label's edges are ellipses, not
    // straight rows. Fit them and lay the new label exactly over the old one.
    photo: true,
    views: [
      { out: 'ginger-tea.png', at: 0.25 }, // front panel
      { out: 'tea-label-back.png', at: 0.75 },   // ingredients and nutrition panel
    ],
  },
];

const lum = (d, i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];

async function geometry(BOTTLE) {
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

/**
 * Old label edges in a photo: per column the first/last label pixel, fitted as a
 * projected circle y = c + b·sqrt(1 - t²) over the well-lit middle of the body.
 */
async function photoEdges(BOTTLE, g) {
  const { data, info } = await sharp(BOTTLE).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const R = (g.right - g.left) / 2, CX = g.left + R;
  const isLabel = (x, y) => { const i = (y * W + x) * 4; return data[i + 3] > 200 && lum(data, i) > 80; };
  const pts = { top: [], bot: [] };
  for (let x = g.left; x < g.right; x++) {
    const t = (x + 0.5 - CX) / R;
    if (Math.abs(t) > 0.7) continue;
    let y0 = -1, y1 = -1;
    for (let y = Math.round(H * 0.45); y < H; y++) if (isLabel(x, y)) { if (y0 < 0) y0 = y; y1 = y; }
    if (y0 < 0) continue;
    const s = Math.sqrt(1 - t * t);
    pts.top.push([s, y0]); pts.bot.push([s, y1 + 1]);
  }
  const fit = (p) => { // least squares y = c + b·s
    const n = p.length, sx = p.reduce((a, q) => a + q[0], 0), sy = p.reduce((a, q) => a + q[1], 0);
    const sxx = p.reduce((a, q) => a + q[0] * q[0], 0), sxy = p.reduce((a, q) => a + q[0] * q[1], 0);
    const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return { c: (sy - b * sx) / n, b };
  };
  return { top: fit(pts.top), bot: fit(pts.bot) };
}

async function render({ bottle: BOTTLE, label: LABEL, views: VIEWS, photo = false }) {
  const g = await geometry(BOTTLE);
  if (photo) return renderPhoto(BOTTLE, LABEL, VIEWS, g);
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
    const file = B(v.out);
    await sharp(out, { raw: { width: W, height: H, channels: 4 } }).resize(g.W, g.H, { kernel: 'lanczos3' }).png().toFile(file);
    console.log('wrote', path.relative(root, file));
  }
}

async function renderPhoto(BOTTLE, LABEL, VIEWS, g) {
  const e = await photoEdges(BOTTLE, g);
  const W = g.W * SS, H = g.H * SS;
  const R = ((g.right - g.left) / 2) * SS, CX = g.left * SS + R;
  const LW = Math.round(2 * Math.PI * R);
  const PAD = 2.5; // px past the fitted edge, to cover the old label's soft edge
  const edge = (f, s) => (f.c + f.b * s) * SS;
  const { data: bot } = await sharp(BOTTLE).resize(W, H, { kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const lm = await sharp(LABEL).metadata();
  const LH = Math.round(LW * lm.height / lm.width);
  const { data: lab } = await sharp(LABEL).resize(LW, LH, { kernel: 'lanczos3' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const fitH = (e.bot.c + e.bot.b) - (e.top.c + e.top.b);
  console.log(`  label ${(LH / SS).toFixed(0)} px tall at true shape, old label ${fitH.toFixed(0)} px at centre`);

  for (const v of VIEWS) {
    const out = Buffer.from(bot);
    const a = v.at * LW;
    for (let x = 0; x < W; x++) {
      const t = (x + 0.5 - CX) / R;
      const tc = Math.max(-0.999, Math.min(0.999, t));
      const s = Math.sqrt(1 - tc * tc);
      const y0 = edge(e.top, s) - PAD * SS, y1 = edge(e.bot, s) + PAD * SS;
      const u = Math.floor((((a + Math.asin(tc) * R) % LW) + LW) % LW);
      const sh = shade(tc), sp = spec(tc);
      for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++) {
        const oi = (y * W + x) * 4;
        if (bot[oi + 3] === 0) continue;
        // Partial coverage on the first/last row keeps the edge anti-aliased.
        const cov = Math.min(1, y + 1 - y0, y1 - y);
        const vv = Math.min(LH - 1, Math.max(0, Math.floor(((y + 0.5 - y0) / (y1 - y0)) * LH)));
        const li = (vv * LW + u) * 3;
        for (let c = 0; c < 3; c++) {
          const tint = c === 0 ? 1 : c === 1 ? 0.97 : 0.92;
          let val = lab[li + c] * sh * tint;
          val = 255 - (255 - val) * (1 - sp);
          out[oi + c] = Math.round(out[oi + c] * (1 - cov) + Math.max(0, Math.min(255, val)) * cov);
        }
      }
    }
    const file = B(v.out);
    await sharp(out, { raw: { width: W, height: H, channels: 4 } }).resize(g.W, g.H, { kernel: 'lanczos3' }).png().toFile(file);
    console.log('wrote', path.relative(root, file));
  }
}

async function main() {
  for (const job of JOBS) await render(job);
}

main().catch((e) => { console.error(e); process.exit(1); });
