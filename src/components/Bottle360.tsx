import { useEffect, useRef, useState } from 'react';
import { FIZZ_360 } from '@/lib/bottle360';

/** Gallery key that shows this viewer instead of a picture. */
export const SPIN_KEY = 'spin-fizz';

const { bottle: B, band: BAND, label: L } = FIZZ_360;
const R = (BAND.right - BAND.left) / 2; // body radius, bottle-image px
const CX = BAND.left + R;
const CIRC = 2 * Math.PI * R;
const START = L.front * L.w; // front panel faces the camera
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
 * Ginger Fizz turntable: the bottle render with the real unwrapped label wrapped
 * round it as a cylinder. Drag (or arrow keys) to turn; turns slowly by itself
 * until touched, unless the visitor prefers reduced motion.
 */
export default function Bottle360({ productName }: { productName: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgs = useRef<{ bottle: HTMLImageElement; label: HTMLImageElement } | null>(null);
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

    const x0 = Math.ceil(ox + BAND.left * s), x1 = Math.floor(ox + BAND.right * s);
    const y0 = oy + BAND.top * s, bh = (BAND.bottom - BAND.top) * s;
    const glassTop = BAND.top - 90, glassH = 70; // plain glass just above the label
    const a = ((offset.current % CIRC) + CIRC) % CIRC;
    for (let dx = x0; dx < x1; dx++) {
      const bx = (dx + 0.5 - ox) / s;
      const t = Math.max(-0.9999, Math.min(0.9999, (bx - CX) / R));
      const arcPerPx = 1 / (s * Math.sqrt(1 - t * t));
      const u = (a + Math.asin(t) * R) % CIRC;
      if (u < L.w) {
        const sw = Math.max(0.5, Math.min(arcPerPx, L.w - u));
        ctx.drawImage(im.label, u, 0, sw, L.h, dx, y0, 1, bh);
      } else {
        ctx.drawImage(im.bottle, bx, glassTop, 1 / s, glassH, dx, y0, 1, bh);
      }
    }

    // Light: roll-off across the curve, then a soft-box highlight.
    const w = x1 - x0;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    for (let i = 0; i <= 24; i++) {
      const t = -1 + (2 * i) / 24;
      const v = Math.round(255 * shade(t));
      g.addColorStop(i / 24, `rgb(${v},${Math.round(v * 0.97)},${Math.round(v * 0.92)})`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(x0, y0, w, bh);
    ctx.globalCompositeOperation = 'screen';
    const h = ctx.createLinearGradient(x0, 0, x1, 0);
    h.addColorStop(0, 'rgba(255,248,235,0)');
    h.addColorStop(0.2, 'rgba(255,248,235,0)');
    h.addColorStop(0.27, 'rgba(255,248,235,0.22)');
    h.addColorStop(0.34, 'rgba(255,248,235,0)');
    h.addColorStop(1, 'rgba(255,248,235,0)');
    ctx.fillStyle = h;
    ctx.fillRect(x0, y0, w, bh);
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
