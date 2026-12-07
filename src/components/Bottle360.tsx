import { useEffect, useRef, useState } from 'react';
import { FIZZ_360 } from '@/lib/bottle360';

/** Gallery key that shows this viewer instead of a picture. */
export const SPIN_KEY = 'spin-fizz';

const { bottle: B, band: BAND, label: L } = FIZZ_360;
const R = (BAND.right - BAND.left) / 2; // body radius, bottle-image px
const CX = BAND.left + R;
const CIRC = 2 * Math.PI * R;
const START = L.front * L.len; // front panel faces the camera
const TEX = L.imgW / L.len; // texture px per bottle px
const PAD = 0.9; // share of the box the bottle fills

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Light across the label as it curves away: brighter front-left, falling off to the edges. */
function shade(t: number): number {
  return 0.5 + 0.5 * Math.sqrt(Math.max(0, 1 - t * t)) - 0.06 * t;
}

/**
 * Ginger Fizz turntable: the bottle render with the flat print label wrapped
 * round it as a cylinder. Drag (or arrow keys) to turn; turns slowly by itself
 * until touched, unless the visitor prefers reduced motion.
 */
export default function Bottle360({ productName }: { productName: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgs = useRef<{ bottle: HTMLImageElement; label: HTMLImageElement } | null>(null);
  const offRef = useRef<HTMLCanvasElement | null>(null);
  const offset = useRef(START); // arc length of label under the front, bottle px
  const auto = useRef(true);
  const drag = useRef<{ x: number; o: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [touched, setTouched] = useState(false);

  const draw = () => {
    const canvas = canvasRef.current, box = boxRef.current, im = imgs.current;
    if (!canvas || !box || !im) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(box.clientWidth * dpr), ch = Math.round(box.clientHeight * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const s = Math.min(cw / B.w, ch / B.h) * PAD;
    const ox = (cw - B.w * s) / 2, oy = (ch - B.h * s) / 2;
    ctx.clearRect(0, 0, cw, ch);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(im.bottle, ox, oy, B.w * s, B.h * s);

    // Build the label band off-screen, then lay it on the bottle with 'source-atop' so the
    // bottle's own anti-aliased silhouette is kept.
    const EDGE = 6; // render rows either side of the band that still carry old label paper
    const x0 = Math.floor(ox + BAND.left * s) - 1, x1 = Math.ceil(ox + BAND.right * s) + 1;
    const y0 = Math.floor(oy + (BAND.top - EDGE) * s), y1 = Math.ceil(oy + (BAND.bottom + EDGE) * s);
    const bw = x1 - x0, bh = y1 - y0;
    const ly = oy + L.top * s - y0, lh = L.h * s; // label rows inside the band canvas
    const off = (offRef.current ??= document.createElement('canvas'));
    if (off.width !== bw || off.height !== bh) { off.width = bw; off.height = bh; }
    const o = off.getContext('2d');
    if (!o) return;
    o.imageSmoothingQuality = 'high';
    o.clearRect(0, 0, bw, bh);
    // Glass above and below the label: continue the render's own glass 1:1 from just
    // outside the band (no stretching, so no streaks).
    const gTop = BAND.top - EDGE, gBot = BAND.bottom + EDGE; // band canvas covers these, bottle px
    const hTop = L.top - gTop, hBot = gBot - (L.top + L.h);
    const srcX = (x0 - ox) / s, srcW = bw / s;
    o.drawImage(im.bottle, srcX, gTop - hTop, srcW, hTop, 0, oy + gTop * s - y0, bw, hTop * s);
    o.drawImage(im.bottle, srcX, gBot, srcW, hBot, 0, ly + lh, bw, hBot * s);
    const a = ((offset.current % CIRC) + CIRC) % CIRC;
    for (let i = 0; i < bw; i++) {
      const bx = (x0 + i + 0.5 - ox) / s;
      const t = (bx - CX) / R;
      if (t <= -1 || t >= 1) continue;
      const arcPerPx = 1 / (s * Math.sqrt(1 - t * t));
      const u = (a + Math.asin(t) * R) % CIRC;
      if (u >= L.len) {
        // Gap where the label ends meet (none when the label spans the circumference).
        o.drawImage(im.bottle, bx, gTop - hTop, 1 / s, hTop, i, ly, 1, lh);
        continue;
      }
      const sw = Math.max(0.5, Math.min(arcPerPx, L.len - u));
      o.drawImage(im.label, u * TEX, 0, sw * TEX, L.imgH, i, ly, 1, lh);
    }

    // Light on the paper: roll-off as it curves away, then a soft-box highlight.
    const lx0 = ox + BAND.left * s - x0, lw = (BAND.right - BAND.left) * s;
    o.save();
    o.globalCompositeOperation = 'multiply';
    const g = o.createLinearGradient(lx0, 0, lx0 + lw, 0);
    for (let k = 0; k <= 24; k++) {
      const t = -1 + (2 * k) / 24;
      const v = Math.round(255 * shade(t));
      g.addColorStop(k / 24, `rgb(${v},${Math.round(v * 0.97)},${Math.round(v * 0.92)})`);
    }
    o.fillStyle = g;
    o.fillRect(0, ly, bw, lh);
    o.globalCompositeOperation = 'screen';
    const h = o.createLinearGradient(lx0, 0, lx0 + lw, 0);
    h.addColorStop(0, 'rgba(255,248,235,0)');
    h.addColorStop(0.2, 'rgba(255,248,235,0)');
    h.addColorStop(0.27, 'rgba(255,248,235,0.2)');
    h.addColorStop(0.34, 'rgba(255,248,235,0)');
    h.addColorStop(1, 'rgba(255,248,235,0)');
    o.fillStyle = h;
    o.fillRect(0, ly, bw, lh);
    o.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    ctx.drawImage(off, x0, y0);
    ctx.restore();
  };

  useEffect(() => {
    let alive = true;
    Promise.all([loadImage(B.src), loadImage(L.src)])
      .then(([bottle, label]) => {
        if (!alive) return;
        imgs.current = { bottle, label };
        setReady(true);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!ready) return;
    draw();
    const ro = new ResizeObserver(() => draw());
    if (boxRef.current) ro.observe(boxRef.current);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0, last = 0;
    const tick = (now: number) => {
      if (auto.current && !still && !document.hidden) {
        if (last) offset.current += ((now - last) / 1000) * (CIRC / 14); // one turn per 14 s
        draw();
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [ready]);

  const stopAuto = () => { auto.current = false; setTouched(true); };
  const scaleCss = () => {
    const box = boxRef.current;
    return box ? Math.min(box.clientWidth / B.w, box.clientHeight / B.h) * PAD : 1;
  };

  return (
    <div
      ref={boxRef}
      className="absolute inset-0 touch-pan-y select-none cursor-grab active:cursor-grabbing focus:outline-none focus-visible:ring-2 focus-visible:ring-charcoal rounded-[28px]"
      role="img"
      tabIndex={0}
      aria-label={`${productName}, 360° view. Drag or use the arrow keys to turn the bottle.`}
      onPointerDown={(e) => {
        stopAuto();
        drag.current = { x: e.clientX, o: offset.current };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        offset.current = drag.current.o - (e.clientX - drag.current.x) / scaleCss();
        draw();
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        stopAuto();
        offset.current += (e.key === 'ArrowRight' ? -1 : 1) * CIRC / 24;
        draw();
      }}
    >
      <canvas ref={canvasRef} className="h-full w-full" />
      {!ready && <div className="absolute inset-0 flex items-center justify-center text-sm text-charcoal/70">Loading 360° view…</div>}
      <div
        className={`pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-charcoal/80 px-3 py-1 text-xs font-medium text-cream transition-opacity duration-500 ${touched || !ready ? 'opacity-0' : 'opacity-100'}`}
      >
        ← Drag to spin →
      </div>
    </div>
  );
}
