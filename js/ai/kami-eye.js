// ARCHITECT — Kami's eye (Nov 29g).
// One canvas renderer for every place Kami is drawn: the floating button, the panel's eye and the voice button.
// A ring of light filaments (the iris) around an open pupil, with a few bright nodes strung together by curves.
// It beats with Kami's voice level, tightens while listening and spins faster while thinking.
// Cheap on purpose: one batched path per layer, DPR capped, paused when hidden, static under reduced motion.

const TAU = Math.PI * 2;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function fgColor(node) {
  const c = getComputedStyle(node || document.documentElement).getPropertyValue('--fg').trim();
  return c || '#ffffff';
}
// '#rgb' | '#rrggbb' | 'rgb(...)' → [r,g,b]
function rgbOf(c) {
  if (c.startsWith('#')) {
    const x = c.length === 4 ? c.slice(1).split('').map((v) => v + v).join('') : c.slice(1, 7);
    return [0, 2, 4].map((i) => { const v = parseInt(x.slice(i, i + 2), 16); return Number.isNaN(v) ? 255 : v; });
  }
  const m = c.match(/[\d.]+/g);
  return m ? m.slice(0, 3).map(Number) : [255, 255, 255];
}

/**
 * createEye(canvas, { mode: 'full' | 'mini' | 'wave', level: () => 0..1, state: () => 'idle'|'listening'|'thinking'|'speaking' })
 * Returns { start(), stop(), refresh(), destroy() }.
 */
export function createEye(canvas, { mode = 'full', level = () => 0, state = () => 'idle' } = {}) {
  const ctx = canvas.getContext('2d');
  const mini = mode === 'mini';
  const wave = mode === 'wave';
  const phone = matchMedia('(hover: none) and (pointer: coarse)').matches;
  const dpr = Math.min(window.devicePixelRatio || 1, phone ? 1.25 : 1.5);
  const COUNT = wave ? 0 : mini ? 60 : phone ? 260 : 420;
  const NODES = mini ? 7 : 20;
  const fps = mini ? 24 : 50;

  let W = 0, H = 0, raf = 0, last = 0, t = Math.random() * 100, running = false;
  let rgb = rgbOf(fgColor(canvas));
  let lv = 0; // smoothed level
  let gx = 0, gy = 0, tgx = 0, tgy = 0; // gaze

  const parts = Array.from({ length: COUNT }, () => ({
    a: Math.random() * TAU,
    b: (Math.random() * 2 - 1) ** 3, // most filaments hug the ring's centre line
    s: (0.12 + Math.random() * 0.25) * (Math.random() < 0.5 ? -1 : 1),
    k: Math.random() * 10,
    px: NaN, py: NaN,
  }));
  const nodes = Array.from({ length: NODES }, (_, i) => ({ a: (i / NODES) * TAU + Math.random() * 0.3, b: Math.random() * 1.6 - 0.8, k: Math.random() * 10 }));

  function size() {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    parts.forEach((p) => { p.px = NaN; });
  }
  const ro = new ResizeObserver(size);
  ro.observe(canvas);

  const onMove = (e) => {
    if (mini || wave) return;
    const r = canvas.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, d / 600);
    tgx = (dx / d) * k; tgy = (dy / d) * k;
  };
  window.addEventListener('pointermove', onMove, { passive: true });

  // smooth pseudo-noise (sum of sines — no tables, no allocation)
  const n2 = (x, y) => Math.sin(x * 1.7 + y * 0.9) * 0.5 + Math.sin(x * 0.6 - y * 1.3 + 1.7) * 0.35 + Math.sin(x * 2.9 + y * 2.1 + 4.1) * 0.15;

  function ringPos(a, b, k, R, beat, st) {
    const tight = st === 'listening' ? 0.75 : 1;
    const wob = n2(a * 3 + t * 0.35, k + t * 0.2) * (0.07 + beat * 0.12);
    const r = R * (1 + (0.16 * tight) * b + wob + beat * 0.07 * Math.sin(a * 5 + t * 6));
    return [Math.cos(a) * r, Math.sin(a) * r * 0.97];
  }

  function drawWave(dt) {
    const st = state();
    ctx.clearRect(0, 0, W, H);
    const [r, g, b] = rgb;
    const amp = (st === 'speaking' || st === 'listening' ? 0.12 + lv * 0.9 : 0.06) * H * 0.42;
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${r},${g},${b},0.55)`;
    ctx.beginPath();
    for (let line = 0; line < 7; line++) {
      const ph = line * 0.9 + t * (1.6 + line * 0.15);
      for (let x = 0; x <= W; x += 2) {
        const u = x / W;
        const env = Math.sin(u * Math.PI) ** 1.5;
        const y = H / 2 + env * amp * (Math.sin(u * 9 + ph) * 0.6 + Math.sin(u * 17 - ph * 1.3) * 0.4) * (1 - line * 0.09);
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  }

  // strands: long filaments that wander across the ring's width — together they weave the web
  const STRANDS = mini ? 34 : phone ? 90 : 140;
  const strands = Array.from({ length: STRANDS }, () => ({
    a: Math.random() * TAU, len: 0.5 + Math.random() * 1.4, b: Math.random() * 2 - 1,
    amp: 0.4 + Math.random() * 0.9, f: 1 + Math.random() * 3, s: (0.05 + Math.random() * 0.12) * (Math.random() < 0.5 ? -1 : 1), k: Math.random() * 10,
  }));
  const SEG = mini ? 6 : 10;

  function draw(dt) {
    const st = state();
    const target = Math.max(0, Math.min(1, level()));
    lv += (target - lv) * Math.min(1, dt * (target > lv ? 18 : 6));
    if (wave) { drawWave(dt); return; }

    gx += (tgx - gx) * Math.min(1, dt * 4); gy += (tgy - gy) * Math.min(1, dt * 4);
    const cx = W / 2, cy = H / 2;
    const R = Math.min(W, H) * (mini ? 0.3 : 0.3);
    const beat = lv;
    const spin = st === 'thinking' ? 2.6 : st === 'speaking' ? 1.5 : st === 'listening' ? 1.2 : 0.6;
    const [r, g, b] = rgb;
    ctx.clearRect(0, 0, W, H);

    // the web
    ctx.lineWidth = mini ? 0.55 : 0.5;
    ctx.strokeStyle = `rgba(${r},${g},${b},${mini ? 0.5 : 0.26 + beat * 0.2})`;
    ctx.beginPath();
    for (const sd of strands) {
      sd.a += sd.s * dt * spin;
      for (let j = 0; j <= SEG; j++) {
        const u = j / SEG;
        const a = sd.a + sd.len * u;
        const bb = Math.max(-1.4, Math.min(1.4, sd.b + sd.amp * Math.sin(u * Math.PI * sd.f + t * 0.4 + sd.k)));
        const [x, y] = ringPos(a, bb, sd.k, R, beat, st);
        if (j === 0) ctx.moveTo(cx + x, cy + y); else ctx.lineTo(cx + x, cy + y);
      }
    }
    ctx.stroke();

    // dust drifting along the ring
    ctx.fillStyle = `rgba(${r},${g},${b},${mini ? 0.5 : 0.55})`;
    ctx.beginPath();
    for (const p of parts) {
      p.a += p.s * dt * spin;
      const [x, y] = ringPos(p.a, p.b * 1.5, p.k, R, beat, st);
      ctx.rect(cx + x, cy + y, mini ? 0.8 : 0.9, mini ? 0.8 : 0.9);
    }
    ctx.fill();

    // bright nodes, each tied to its neighbour by a soft curve along the ring
    const pts = nodes.map((nd) => {
      nd.a += 0.05 * dt * spin;
      const [x, y] = ringPos(nd.a, nd.b, nd.k, R, beat, st);
      return [cx + x, cy + y];
    });
    if (!mini) {
      ctx.lineWidth = 0.6;
      ctx.strokeStyle = `rgba(${r},${g},${b},0.16)`;
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i]; const [x2, y2] = pts[(i + 1) % pts.length];
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        ctx.moveTo(x1, y1); ctx.quadraticCurveTo(cx + (mx - cx) * 1.12, cy + (my - cy) * 1.12, x2, y2);
      }
      ctx.stroke();
    }
    ctx.fillStyle = `rgba(${r},${g},${b},0.95)`;
    ctx.beginPath();
    for (const [x, y] of pts) { ctx.moveTo(x + 1.5, y); ctx.arc(x, y, mini ? 1 : 1.5, 0, TAU); }
    ctx.fill();

    // the pupil: an open centre with a thin iris edge and a catch-light, looking toward the pointer
    const pr = R * (0.5 + beat * 0.1 - (st === 'listening' ? 0.06 : 0));
    const ox = cx + gx * R * 0.12, oy = cy + gy * R * 0.12;
    ctx.lineWidth = mini ? 0.7 : 0.8;
    ctx.strokeStyle = `rgba(${r},${g},${b},${0.22 + beat * 0.45})`;
    ctx.beginPath(); ctx.arc(ox, oy, pr, 0, TAU); ctx.stroke();
    ctx.fillStyle = `rgba(${r},${g},${b},0.85)`;
    ctx.beginPath(); ctx.arc(ox - pr * 0.3, oy - pr * 0.32, mini ? 1.1 : 2, 0, TAU); ctx.fill();
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; }
    const gap = now - last;
    if (gap < 1000 / fps - 2) return;
    const dt = Math.min(0.05, gap / 1000 || 0.016);
    last = now; t += dt;
    draw(dt);
  }

  const api = {
    start() {
      if (running) return;
      size();
      if (reduced()) { for (let i = 0; i < 40; i++) { t += 0.03; draw(0.03); } return; }
      running = true; last = performance.now(); raf = requestAnimationFrame(frame);
    },
    stop() { running = false; cancelAnimationFrame(raf); },
    refresh() { rgb = rgbOf(fgColor(canvas)); },
    destroy() { api.stop(); ro.disconnect(); window.removeEventListener('pointermove', onMove); },
  };
  // follow theme switches
  const mo = new MutationObserver(() => api.refresh());
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const d0 = api.destroy; api.destroy = () => { mo.disconnect(); d0(); };
  return api;
}
