// ARCHITECT — Kami's eye (Nov 30: the ASCII plexus eye).
// The eye is drawn in monospace glyphs: an iris of radial fibres around a dark pupil, sitting in a web of
// drifting nodes joined by curved strands, with dust orbiting it. Every glyph takes the theme's --fg colour on a
// transparent background, so it matches whichever Architect theme is on (and re-tints when you switch).
// It follows your pointer, beats with Kami's voice (each loud beat sends a ripple through the web), tightens
// while listening and spins faster while thinking. 'mini' is the same eye, small, for the floating button;
// 'wave' is the Voice Mode strip: a few soft wave strands that swell while Kami speaks or listens.
// Cheap on purpose: one ImageData blit per frame, DPR capped, frame-rate capped, paused while hidden.
// Dec 1 — thinking: the eye opens into the thinking orb (your orb GIF read into ASCII, kami-think-data.js). The
// pupil widens, then the orb blooms out from the centre, cell by cell, and pulses while Kami thinks; when the
// answer starts, it folds back into the centre and the eye re-forms around it. Stillness (from Kami's library):
// while Kami listens or speaks his gaze holds steady on you — no darting — and settles back to centre.

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const FONT = 'ui-monospace,"SF Mono",Menlo,Consolas,"Courier New",monospace';
const RAMP = " .`':;-~+=*xo#%@"; // 16 glyphs, faint → dense
const DIRS = ['-', '\\', '|', '/'];
const GLYPHS = RAMP + DIRS.join('');
const LEVELS = 16;

/* ---------- 3D value noise (one table for every eye) ---------- */
const P = new Uint8Array(512);
{
  let s = 1337;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) P[i] = p[i & 255];
}
function noise(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  let fx = x - X, fy = y - Y, fz = z - Z;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const xi = X & 255, yi = Y & 255, zi = Z & 255;
  const A = P[xi] + yi, B = P[xi + 1] + yi;
  const AA = P[A] + zi, AB = P[A + 1] + zi, BA = P[B] + zi, BB = P[B + 1] + zi;
  const x0 = P[AA] + (P[BA] - P[AA]) * fx, x1 = P[AB] + (P[BB] - P[AB]) * fx;
  const x2 = P[AA + 1] + (P[BA + 1] - P[AA + 1]) * fx, x3 = P[AB + 1] + (P[BB + 1] - P[AB + 1]) * fx;
  const y0 = x0 + (x1 - x0) * fy, y1 = x2 + (x3 - x2) * fy;
  return (y0 + (y1 - y0) * fz) / 255;
}
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/* ---------- the thinking orb (decoded once, on first use) ---------- */
let thinkData = null, thinkLoading = null;
function loadThink() {
  if (thinkData || thinkLoading) return thinkLoading;
  thinkLoading = (async () => {
    try {
      if (typeof DecompressionStream !== 'function') return null;
      const { THINK, THINK_B64 } = await import('./kami-think-data.js');
      const bin = Uint8Array.from(atob(THINK_B64), (c) => c.charCodeAt(0));
      const ds = new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'));
      const buf = new Uint8Array(await new Response(ds).arrayBuffer());
      if (buf.length !== THINK.cols * THINK.rows * THINK.frames) return null;
      thinkData = { ...THINK, buf };
    } catch { thinkData = null; }
    return thinkData;
  })();
  return thinkLoading;
}
// the orb's outer ring in the GIF sits at ~0.84 of its half-width; in eye space it lands at ~0.96
const ORB_R = 0.84 / 0.96;
const hash2 = (i, j) => { let h = (i * 374761393 + j * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/* ---------- theme colour ---------- */
function fgRGB(node) {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;color:var(--fg,#fff)';
  (node?.isConnected ? node.parentNode || document.body : document.body).append(probe);
  const c = getComputedStyle(probe).color; // always rgb()/rgba(), whatever --fg was written as
  probe.remove();
  const m = c.match(/[\d.]+/g);
  return m ? m.slice(0, 3).map(Number) : [255, 255, 255];
}

/**
 * createEye(canvas, { mode: 'full' | 'mini' | 'wave', level: () => 0..1, state: () => 'idle'|'listening'|'thinking'|'speaking' })
 * Returns { start(), stop(), refresh(), destroy() }.
 */
export function createEye(canvas, opts = {}) {
  return opts.mode === 'wave' ? createWave(canvas, opts) : createAsciiEye(canvas, opts);
}

function createAsciiEye(canvas, { mode = 'full', level = () => 0, state = () => 'idle' } = {}) {
  const mini = mode === 'mini';
  const phone = matchMedia('(hover: none) and (pointer: coarse)').matches;
  const ctx = canvas.getContext('2d');
  // a soft glow: the same frame, blurred, on a canvas right behind
  let glow = null, gctx = null;
  if (!mini) {
    glow = document.createElement('canvas');
    glow.className = `${canvas.className}-glow km-glow`;
    glow.setAttribute('aria-hidden', 'true');
    canvas.before(glow);
    gctx = glow.getContext('2d');
  }
  const fpsCap = mini ? 24 : phone ? 30 : 45;

  let seed = mini ? 4242 : 1337;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  /* ---- web: nodes and dust ---- */
  const nodes = [];
  const mk = (r0, band) => nodes.push({
    a0: rnd() * Math.PI * 2, r0, band, wa: 0.25 + rnd() * 0.6, pa: rnd() * 6.28, amp: 0.05 + rnd() * 0.12,
    wr: 0.3 + rnd() * 0.7, pr: rnd() * 6.28, ramp: 0.02 + rnd() * 0.05, spin: (0.03 + rnd() * 0.05) * (band === 2 ? 2.2 : 1),
    pulse: rnd() * 6.28, x: 0, y: 0, r: 0, push: 0,
  });
  for (let i = 0; i < (mini ? 20 : phone ? 34 : 46); i++) mk(0.68 + rnd() * 0.28, 0);
  for (let i = 0; i < (mini ? 4 : 8); i++) mk(0.55 + rnd() * 0.1, 1);
  for (let i = 0; i < (mini ? 0 : 4); i++) mk(1.05 + rnd() * 0.35, 2);
  const dust = [];
  for (let i = 0; i < (mini ? 160 : phone ? 520 : 900); i++) {
    const g = (rnd() + rnd() + rnd()) / 3 - 0.5;
    dust.push({ a: rnd() * 6.28, r: 0.8 + g * 0.38, w: (0.05 + rnd() * 0.15) * (rnd() < 0.5 ? 1 : -1) * 0.6 + 0.07, o: 0, ph: rnd() * 9 });
  }
  if (!mini) for (let i = 0; i < 160; i++) dust.push({ a: rnd() * 6.28, r: 1.25 + rnd() * 0.5, w: 0.25 + rnd() * 0.3, o: 1, ph: rnd() * 9 });

  /* ---- grid ---- */
  let W = 0, H = 0, DPR = 1, cw = 1, ch = 1, cwD = 1, chD = 1, cols = 0, rows = 0, N = 0, R = 1, cx = 0, cy = 0;
  let trail = new Float32Array(0), dirB = new Int8Array(0), img = null, pix = null, tiles = [];
  let rgb = fgRGB(canvas);

  function buildTiles(fsD) {
    const off = document.createElement('canvas');
    off.width = cwD; off.height = chD;
    const o = off.getContext('2d', { willReadFrequently: true });
    tiles = [];
    for (let g = 0; g < GLYPHS.length; g++) {
      o.clearRect(0, 0, cwD, chD);
      o.fillStyle = '#fff'; o.font = `${fsD}px ${FONT}`; o.textBaseline = 'middle'; o.textAlign = 'center';
      o.fillText(GLYPHS[g], cwD / 2, chD / 2);
      const d = o.getImageData(0, 0, cwD, chD).data;
      const per = [];
      for (let L = 0; L < LEVELS; L++) {
        const t = new Uint32Array(cwD * chD);
        const a = L ? 0.32 + 0.68 * Math.pow(L / (LEVELS - 1), 0.8) : 0;
        for (let p = 0; p < t.length; p++) {
          const al = Math.round((d[p * 4 + 3] / 255) * a * 255);
          t[p] = al ? ((al << 24) | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]) >>> 0 : 0;
        }
        per.push(t);
      }
      tiles.push(per);
    }
  }
  function size() {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    DPR = Math.min(window.devicePixelRatio || 1, mini ? 3 : phone ? 1.5 : 2) * (mini ? 1.25 : 1);
    const WD = Math.round(W * DPR), HD = Math.round(H * DPR);
    canvas.width = WD; canvas.height = HD;
    if (glow) { glow.width = WD; glow.height = HD; }
    const m = Math.min(W, H);
    const fs = mini ? Math.max(2, m / 22) : Math.max(3.6, Math.min(7, m / 78));
    const fsD = Math.max(4, Math.round(fs * DPR));
    ctx.font = `${fsD}px ${FONT}`;
    cwD = Math.max(3, Math.round(ctx.measureText('M').width));
    chD = Math.max(5, Math.round(fsD * 1.1));
    cw = cwD / DPR; ch = chD / DPR;
    cols = Math.floor(WD / cwD); rows = Math.floor(HD / chD); N = cols * rows;
    R = m * 0.5 * (mini ? 0.98 : 0.94);
    cx = W / 2; cy = H / 2;
    trail = new Float32Array(N); dirB = new Int8Array(N).fill(-1);
    img = ctx.createImageData(WD, HD); pix = new Uint32Array(img.data.buffer);
    buildTiles(fsD);
  }

  const cellOf = (x, y) => {
    const i = Math.floor((x * R + cx) / cw), j = Math.floor((y * R + cy) / ch);
    return i < 0 || j < 0 || i >= cols || j >= rows ? -1 : j * cols + i;
  };
  function deposit(x, y, v, dx, dy) {
    const k = cellOf(x, y); if (k < 0) return;
    trail[k] += v;
    if (dx !== undefined) { let a = Math.atan2(dy, dx); if (a < 0) a += Math.PI; dirB[k] = Math.round(a / (Math.PI / 4)) % 4; }
  }

  /* ---- eye state ---- */
  const IR = mini ? 0.46 : 0.42;
  let gx = 0, gy = 0, tgx = 0, tgy = 0, mouseT = -99, nextSacc = 0;
  let pupil = 0.165, constrict = 0, lv = 0, lastBeat = 0, now = Math.random() * 50;
  let tm = 0, thinkT = 0; // Dec 1: how far the eye has turned into the thinking orb (0..1), and the orb's own clock
  loadThink();
  let waves = [];
  let EV = 0, ED = -1;

  function eyeAt(x, y, t) {
    ED = -1;
    const ex = x - gx, ey = y - gy, r = Math.hypot(ex, ey);
    if (r > IR * 1.45) { EV = 0; return; }
    const ca = r ? ex / r : 1, sa = r ? ey / r : 0;
    const px = ex - gx * 0.35, py = ey - gy * 0.35;
    const pr = Math.hypot(px, py), pca = pr ? px / pr : 1, psa = pr ? py / pr : 0;
    let spk = noise(pca * 9 + 11, psa * 9 + 11, t * 0.35); spk = spk * spk * spk;
    const pEdge = pupil * (1 + 0.45 * spk);
    if (pr < pEdge) { // catchlights
      const g1 = Math.exp(-((px + pupil * 0.38) ** 2 + (py + pupil * 0.4) ** 2) / (pupil * 0.2) ** 2);
      const g2 = Math.exp(-((px - pupil * 0.3) ** 2 + (py - pupil * 0.35) ** 2) / (pupil * 0.09) ** 2) * 0.7;
      EV = Math.min(1, g1 * 1.1 + g2); return;
    }
    const irisEdge = IR * (0.9 + 0.2 * noise(ca * 3 + 5, sa * 3 + 5, t * 0.12));
    const u = Math.min(1.4, (r - pupil) / (irisEdge - pupil));
    const rot = t * 0.04, c2 = Math.cos(rot), s2 = Math.sin(rot);
    const ra = ca * c2 - sa * s2, rb = sa * c2 + ca * s2;
    const fib = 0.6 * noise(ra * 24, rb * 24, r * 2.2 + t * 0.05) + 0.4 * noise(ra * 48 + 3, rb * 48 + 3, r * 4 - t * 0.07);
    const streak = ss(0.3, 0.78, fib);
    const crypt = ss(0.22, 0.34, noise(ra * 9 + 60, rb * 9 + 60, r * 7 + t * 0.03));
    let rn = noise(ra * 18 + 21, rb * 18 + 21, t * 0.18); rn *= rn;
    const ray = 1 - ss(0, 0.08 + 0.6 * rn, u);
    const corona = Math.exp(-Math.max(0, pr - pEdge) / 0.026);
    const clump = noise(ra * 8 + 40, rb * 8 + 40, r * 5 + t * 0.08);
    const limb = Math.exp(-(((u - 0.9) / 0.11) ** 2)) * (0.35 + 0.8 * ss(0.3, 0.75, clump));
    const grain = noise(x * 60, y * 60, t * 0.6);
    let v = (0.2 + 0.55 * streak) * (0.35 + 0.65 * crypt) + ray * 0.55 * (0.5 + streak) + limb * 0.6;
    v *= (0.7 + 0.5 * grain) * 1.2;
    v = Math.max(v, corona * (1.1 + lv * 0.5));
    v *= 0.92 + 0.08 * Math.sin(t * 2 + u * 6);
    if (r > irisEdge) v = streak * 0.6 * Math.exp(-(r - irisEdge) * 13) * (0.4 + grain);
    let dir = -1;
    if (v > 0.22 && v < 0.8 && r < irisEdge) { let a = Math.atan2(ey, ex); if (a < 0) a += Math.PI; dir = Math.round(a / (Math.PI / 4)) % 4; }
    EV = Math.min(1.2, v); ED = dir;
  }

  function strand(ax, ay, bx, by, s, k, t, sv) {
    const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy);
    if (!d) return;
    const nx = -dy / d, ny = dx / d;
    const bend = (noise(sv * 1.7, k * 3.1, t * 0.25) - 0.5) * d * 0.9;
    const wig = (noise(sv * 2.3 + 9, k * 1.9, t * 0.4) - 0.5) * d * 0.25;
    const wk = 2 + k;
    const steps = Math.max(4, Math.ceil(((d * R) / Math.min(cw, ch)) * 1.6));
    let lx = ax, ly = ay;
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      const off = bend * 4 * p * (1 - p) + wig * Math.sin(Math.PI * p * wk) * Math.sin(Math.PI * p);
      const x = ax + dx * p + nx * off, y = ay + dy * p + ny * off;
      const e = 0.55 + 0.45 * Math.max(1 - p * 5, 1 - (1 - p) * 5, 0);
      deposit(x, y, s * e, ((x - lx) * R) / cw, ((y - ly) * R) / ch);
      lx = x; ly = y;
    }
  }

  function step(dt) {
    now += dt;
    const t = now, st = state(), target = Math.max(0, Math.min(1, level() || 0));
    lv += (target - lv) * (1 - Math.exp(-dt * (target > lv ? 22 : 7)));
    // a loud beat while speaking sends a ripple through the web
    if (st === 'speaking' && target > 0.42 && t - lastBeat > 0.32) { lastBeat = t; waves.push({ t0: t, a: Math.min(1, target) }); }
    // gaze: the pointer if it moved lately, otherwise little saccades (quicker while thinking)
    // Dec 1 — stillness: listening or speaking, he holds your eye (centre, no saccades); idle, he looks around
    // slowly and deliberately
    const still = st === 'speaking' || st === 'listening';
    if (still && t - mouseT > 1.2) { tgx *= 0.9; tgy *= 0.9; nextSacc = t + 1.5; }
    else if (t - mouseT > 2.5 && t > nextSacc) {
      const a = rnd() * 6.28, m = rnd() < 0.3 ? 0 : 0.03 + rnd() * 0.08;
      tgx = Math.cos(a) * m; tgy = Math.sin(a) * m * 0.8;
      nextSacc = t + (st === 'thinking' ? 0.3 + rnd() * 0.6 : 1.4 + rnd() * 3.2);
    }
    const gk = 1 - Math.exp(-dt * (still ? 6 : 18));
    gx += (tgx - gx) * gk; gy += (tgy - gy) * gk;
    // pupil: breathing, light reflex, tight while listening, wide on loud speech
    constrict *= Math.exp(-dt * 0.9);
    if (st === 'listening') constrict = Math.max(constrict, 0.55);
    // Dec 1 — thinking: ease into the orb (≈0.7 s) and back out (≈0.9 s); the pupil opens wide on the way
    const tTarget = st === 'thinking' && thinkData ? 1 : 0;
    tm += (tTarget - tm) * (1 - Math.exp(-dt * (tTarget ? 2.3 : 2.1)));
    if (tm < 0.002 && !tTarget) { tm = 0; thinkT = 0; } else thinkT += dt;
    const pT = (0.165 + 0.022 * Math.sin(t * 0.6) + 0.012 * Math.sin(t * 1.7 + 1)) * (1 - 0.45 * constrict) * (1 + 0.35 * lv) * (1 + 1.3 * ss(0, 0.55, tm));
    pupil += (pT - pupil) * (1 - Math.exp(-dt * (constrict > 0.5 || lv > 0.2 ? 14 : 3)));
    const spinK = st === 'thinking' ? 1 + 2.2 * (1 - tm) : 1 + lv;

    for (let k = 0; k < N; k++) trail[k] *= 0.8;
    waves = waves.filter((w) => t - w.t0 < 1.6);
    const wR = waves.map((w) => IR + (t - w.t0) * 0.9), wA = waves.map((w) => (1 - (t - w.t0) / 1.6) * (w.a ?? 1));

    for (const n of nodes) {
      n.ang = (n.ang ?? n.a0) + dt * n.spin * spinK;
      const a = n.ang + n.amp * Math.sin(t * n.wa + n.pa);
      let r = n.r0 + n.ramp * Math.sin(t * n.wr + n.pr) + (noise(n.a0 * 4, t * 0.2, 5) - 0.5) * 0.08;
      let push = 0;
      for (let i = 0; i < wR.length; i++) push += 0.09 * wA[i] * Math.exp(-(((r - wR[i]) / 0.12) ** 2));
      n.push += (push - n.push) * 0.2;
      r += n.push;
      n.x = Math.cos(a) * r * (n.band === 2 ? 1.35 : 1);
      n.y = Math.sin(a) * r * (n.band === 2 ? 0.75 : 1);
      n.r = r;
    }
    const DMAX = 0.36, gain = 1 + lv * 0.6;
    for (let i = 0; i < nodes.length; i++) {
      const A = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const B = nodes[j];
        const d = Math.hypot(A.x - B.x, A.y - B.y);
        const lim = A.band === 2 || B.band === 2 ? DMAX * 1.6 : DMAX;
        if (d > lim) continue;
        const s = (1 - d / lim) ** 1.3;
        const K = mini ? 1 : s > 0.55 ? 3 : s > 0.25 ? 2 : 1;
        for (let k = 0; k < K; k++) strand(A.x, A.y, B.x, B.y, 0.04 * (0.35 + s) * gain * (mini ? 1.6 : 1), k, t, i * 31 + j);
      }
    }
    for (let i = 0; i < nodes.length; i++) { // tendrils: iris rim → inner nodes
      const n = nodes[i];
      if (n.r > 0.8 || n.band === 2) continue;
      const gate = noise(i * 3.3, t * 0.15, 7);
      if (gate < 0.42) continue;
      const a = Math.atan2(n.y, n.x) + (noise(i, t * 0.3, 8) - 0.5) * 0.5;
      strand(Math.cos(a) * IR * 1.02 + gx, Math.sin(a) * IR * 1.02 + gy, n.x, n.y, 0.04 * ss(0.42, 0.7, gate) * gain, 0, t, i * 7 + 500);
    }
    for (const n of nodes) deposit(n.x, n.y, 0.45 * (0.75 + 0.25 * Math.sin(t * 2.2 + n.pulse)) * gain);
    for (const p of dust) {
      p.a += p.w * dt * (p.o ? 1 : 0.7) * spinK;
      if (p.o) {
        const x = Math.cos(p.a) * p.r * 1.45, y = Math.sin(p.a) * p.r * 0.22 + 0.08;
        const c = Math.cos(-0.18), s = Math.sin(-0.18);
        deposit(x * c - y * s, x * s + y * c, 0.05);
      } else {
        const rr = p.r + (noise(p.a * 2, p.ph, t * 0.2) - 0.5) * 0.12;
        deposit(Math.cos(p.a) * rr, Math.sin(p.a) * rr, mini ? 0.05 : 0.028);
      }
    }
    for (let i = 0; i < wR.length; i++) {
      const steps = Math.ceil((wR[i] * 2 * Math.PI * R) / cw);
      for (let k = 0; k < steps; k++) {
        const a = (k / steps) * 6.283;
        if (noise(Math.cos(a) * 4, Math.sin(a) * 4, wR[i] * 3) < 0.45) continue;
        deposit(Math.cos(a) * wR[i], Math.sin(a) * wR[i], 0.18 * wA[i]);
      }
    }

    /* compose + draw */
    pix.fill(0);
    const WD = img.width;
    const tx = (noise(t * 3, 1, 1) - 0.5) * 0.006, ty = (noise(1, t * 3, 2) - 0.5) * 0.006;
    const eyeR = IR * 1.6;
    const i0 = Math.max(0, Math.floor((cx - eyeR * R) / cw)), i1 = Math.min(cols - 1, Math.ceil((cx + eyeR * R) / cw));
    const j0 = Math.max(0, Math.floor((cy - eyeR * R) / ch)), j1 = Math.min(rows - 1, Math.ceil((cy + eyeR * R) / ch));
    // the orb's frame for this step (it starts on the dim beat, so it swells in with the transition)
    const TD = tm > 0 ? thinkData : null;
    let tf = 0, tScale = 1, tGrow = 0;
    if (TD) {
      tf = (Math.floor(thinkT * TD.fps) % TD.frames) * TD.cols * TD.rows;
      tScale = ORB_R / (0.8 + 0.2 * ss(0, 1, tm)); // grows out of the pupil
      tGrow = tm * 1.3 - 0.15;
    }
    for (let j = 0; j < rows; j++) {
      const y = ((j + 0.5) * ch - cy) / R - ty;
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i;
        let v = trail[k], dir = -1;
        let tv = 0, tg = -1, rev = 0;
        if (TD) {
          const x0 = ((i + 0.5) * cw - cx) / R;
          const rr0 = Math.hypot(x0, y);
          // bloom from the centre outward (and fold back in), with a ragged per-cell edge
          const thr = 0.5 * hash2(i, j) + 0.5 * Math.min(1, rr0 / 1.05);
          rev = ss(thr - 0.14, thr + 0.14, tGrow);
          if (rev > 0) {
            const u = (x0 * tScale + 1) / 2, w2 = (y * tScale + 1) / 2;
            if (u >= 0 && u < 1 && w2 >= 0 && w2 < 1) {
              const b = TD.buf[tf + ((w2 * TD.rows) | 0) * TD.cols + ((u * TD.cols) | 0)];
              if (b) { tg = b >> 3; tv = Math.min(1, (2.5 + (b & 7) * 2) / 15); }
            }
          }
        }
        if (v > 0.3 && dirB[k] >= 0 && v < 0.9) dir = dirB[k];
        if (j >= j0 && j <= j1 && i >= i0 && i <= i1) {
          const x = ((i + 0.5) * cw - cx) / R - tx;
          eyeAt(x, y, t);
          if (Math.hypot(x - gx, y - gy) < IR * 0.95) v *= 0.15; // the eye hides the web behind it
          if (EV > v) dir = ED;
          v = Math.max(v, EV) + Math.min(v, EV) * 0.3;
        }
        let gl = -1;
        if (rev > 0) { // the eye gives way to the orb, cell by cell
          v *= 1 - rev;
          const ov = tv * rev;
          if (ov > v) { v = ov; gl = tg; }
        }
        if (v < 0.035) continue;
        const L = Math.max(1, Math.min(LEVELS - 1, Math.round(Math.pow(Math.min(1, v), 0.75) * (LEVELS - 1))));
        const tile = tiles[gl > 0 ? gl : dir >= 0 && L > 3 && L < 12 ? RAMP.length + dir : L][L];
        let o = j * chD * WD + i * cwD, q = 0;
        for (let yy = 0; yy < chD; yy++, o += WD) for (let xx = 0; xx < cwD; xx++) pix[o + xx] = tile[q++];
      }
    }
    ctx.putImageData(img, 0, 0);
    if (gctx) { gctx.clearRect(0, 0, glow.width, glow.height); gctx.drawImage(canvas, 0, 0); }
  }

  /* ---- loop ---- */
  let raf = 0, running = false, lastMs = 0, acc = 0;
  function frame(ms) {
    raf = 0;
    if (!running) return;
    const dtMs = lastMs ? ms - lastMs : 16;
    lastMs = ms; acc += dtMs;
    if (acc >= 1000 / (reduced() ? 6 : fpsCap) - 1) { step(Math.min(0.06, acc / 1000)); acc = 0; }
    raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (running && !raf && !document.hidden) { lastMs = 0; raf = requestAnimationFrame(frame); } };
  const onVis = () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else kick(); };
  const onPtr = (e) => {
    if (!running) return;
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    const x = (e.clientX - (r.left + r.width / 2)) / R, y = (e.clientY - (r.top + r.height / 2)) / R;
    const d = Math.hypot(x, y), lim = 0.11, k = Math.min(1, d / (mini ? 6 : 1.4));
    tgx = d ? (x / d) * lim * k : 0; tgy = d ? (y / d) * lim * k * 0.85 : 0;
    mouseT = now;
  };
  const onDown = () => { constrict = 1; waves.push({ t0: now, a: 1 }); };
  const ro = new ResizeObserver(() => { size(); });
  ro.observe(canvas);
  const mo = new MutationObserver(() => { const n = fgRGB(canvas); if (n.join() !== rgb.join()) { rgb = n; size(); } });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pointermove', onPtr, { passive: true });
  if (!mini) canvas.addEventListener('pointerdown', onDown);
  size();

  return {
    start() { if (running) return; running = true; rgb = fgRGB(canvas); size(); kick(); },
    stop() { running = false; cancelAnimationFrame(raf); raf = 0; },
    refresh() { rgb = fgRGB(canvas); size(); },
    destroy() {
      running = false; cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pointermove', onPtr);
      canvas.removeEventListener('pointerdown', onDown);
      glow?.remove();
    },
  };
}

/* ---------- Voice Mode: a strip of soft wave strands ---------- */
function createWave(canvas, { level = () => 0, state = () => 'idle' } = {}) {
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1, raf = 0, running = false, last = 0, t = Math.random() * 20, lv = 0;
  let rgb = fgRGB(canvas);
  const STRANDS = Array.from({ length: 9 }, (_, i) => ({ f: 1.2 + i * 0.37, p: i * 1.7, s: 0.6 + (i % 3) * 0.35, w: i === 4 ? 1.4 : 0.7 }));
  function size() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function draw(dt) {
    t += dt;
    const st = state();
    const target = st === 'listening' ? 0.35 + 0.2 * Math.sin(t * 5) : Math.max(0, Math.min(1, level() || 0));
    lv += (target - lv) * (1 - Math.exp(-dt * (target > lv ? 20 : 6)));
    const amp = H * (0.08 + 0.4 * lv) + (st === 'thinking' ? H * 0.06 : 0);
    ctx.clearRect(0, 0, W, H);
    const [r, g, b] = rgb;
    ctx.lineCap = 'round';
    ctx.shadowColor = `rgba(${r},${g},${b},.55)`;
    ctx.shadowBlur = 6;
    for (const s of STRANDS) {
      ctx.beginPath();
      for (let x = 0; x <= W; x += 2) {
        const u = x / W;
        const env = Math.sin(Math.PI * u) ** 1.6;
        const n = noise(u * 3 + s.p, t * 0.6 * s.s, s.f) - 0.5;
        const y = H / 2 + env * amp * (Math.sin(u * Math.PI * 2 * s.f + t * (2 + lv * 6) * s.s + s.p) * 0.7 + n * 1.2);
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(${r},${g},${b},${0.25 + 0.5 * s.w * (0.5 + lv)})`;
      ctx.lineWidth = s.w;
      ctx.stroke();
    }
  }
  function frame(ms) {
    raf = 0;
    if (!running) return;
    const dt = last ? Math.min(0.06, (ms - last) / 1000) : 0.016;
    if (!last || ms - last >= 1000 / (reduced() ? 6 : 40) - 1) { last = ms; draw(dt); }
    raf = requestAnimationFrame(frame);
  }
  const ro = new ResizeObserver(size); ro.observe(canvas);
  const mo = new MutationObserver(() => { rgb = fgRGB(canvas); });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  const onVis = () => { if (!document.hidden && running && !raf) { last = 0; raf = requestAnimationFrame(frame); } };
  document.addEventListener('visibilitychange', onVis);
  size();
  return {
    start() { if (running) return; running = true; rgb = fgRGB(canvas); size(); last = 0; raf = requestAnimationFrame(frame); },
    stop() { running = false; cancelAnimationFrame(raf); raf = 0; },
    refresh() { rgb = fgRGB(canvas); size(); },
    destroy() { running = false; cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect(); document.removeEventListener('visibilitychange', onVis); },
  };
}
