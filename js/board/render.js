// Creates and patches the DOM node for each board element.
import { voiceChip } from '../space/media.js';
import { h, s } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { css, onColor } from './palette.js';
import { lineGeom, capPath, shapePath, penPath } from './geometry.js';
import { sanitize } from './richtext.js';
import { updatePdfNode } from './pdf.js';
import { updateTaskNode, disposeTaskNode } from './taskcard.js';

export const FONTS = [
  { id: 'sans', name: 'Space Grotesk' },
  { id: 'noto', name: 'Noto Sans' },
  { id: 'mono', name: 'Space Mono' },
  { id: 'dot', name: 'Doto' },
  { id: 'serif', name: 'Instrument Serif' },
  { id: 'hand', name: 'Caveat' },
];
const FONT = Object.fromEntries(FONTS.map((f) => [f.id, `f-${f.id}`]));
const STICKY_PAD = 16;

export function createNode(el) {
  const node = el.type === 'line' || el.type === 'pen' || el.type === 'border'
    ? s('svg', { class: `el el-${el.type}`, 'data-eid': el.id })
    : h('div', { class: `el el-${el.type}`, 'data-eid': el.id });
  node._type = el.type;
  return node;
}

function place(node, el, autoHeight = false) {
  const st = node.style;
  st.left = `${el.x}px`;
  st.top = `${el.y}px`;
  st.width = `${Math.max(1, el.w)}px`;
  st.height = autoHeight ? '' : `${Math.max(1, el.h)}px`;
  // Rotation (Nov 22): every box-like object can tilt around its own center.
  const rot = Number(el.rot) || 0;
  st.transform = rot ? `rotate(${rot}deg)` : '';
  st.transformOrigin = rot ? '50% 50%' : '';
}

function textBlock(node, el, { align = 'left', size = 18, placeholder = 'Type something' } = {}) {
  let t = node._text;
  if (!t) {
    t = h('div', { class: 'el-txt' });
    node.append(t);
    node._text = t;
  }
  t.className = ['el-txt', FONT[el.font] || 'f-sans', el.bold && 'is-bold', el.italic && 'is-italic', el.underline && 'is-underline', el.strike && 'is-strike'].filter(Boolean).join(' ');
  t.style.textAlign = el.align || align;
  if (el.fontSize) t.style.fontSize = `${el.fontSize}px`;
  else if (size) t.style.fontSize = `${size}px`;
  t.dataset.ph = placeholder;
  if (!t.isContentEditable) {
    const key = el.html ? `h:${el.html}` : `t:${el.text || ''}`;
    if (t._key !== key) {
      if (el.html) t.innerHTML = sanitize(el.html);
      else t.textContent = el.text || '';
      t._key = key;
    }
  }
  return t;
}

// Shrink sticky text until it fits (Miro-style auto size).
export function fitText(node, el) {
  const t = node._text;
  if (!t || el.fontSize) return;
  const availH = el.h - STICKY_PAD * 2;
  let hi = Math.max(10, Math.min(64, Math.min(el.w, el.h) * 0.15));
  let lo = 5;
  t.style.fontSize = `${hi}px`;
  if (t.scrollHeight <= availH + 0.5) return;
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2;
    t.style.fontSize = `${mid}px`;
    if (t.scrollHeight <= availH + 0.5) lo = mid; else hi = mid;
  }
  t.style.fontSize = `${lo}px`;
}

function shield(label) {
  return h('div', { class: 'el-shield' }, h('span', { class: 'el-badge' }, icon('play', 12), label));
}

// Dec 11: the small centred play button on idle video previews. A click asks the board to make the object live.
function playButton(node, id) {
  return h('button', { class: 'vp-play', type: 'button', 'aria-label': 'Play video', 'data-noptr': '',
    onclick: (e) => { e.stopPropagation(); node._wantPlay = true; node.dispatchEvent(new CustomEvent('bp-play', { bubbles: true, detail: { id } })); } },
  h('span', { class: 'vp-play-tri' }));
}
function ytIdOf(embed) {
  const m = /youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,})/.exec(embed || '');
  return m && m[1] !== 'videoseries' ? m[1] : null;
}
function withAutoplay(url) { return url.includes('autoplay=') ? url : `${url}${url.includes('?') ? '&' : '?'}autoplay=1`; }

function safeMedia(url) {
  return typeof url === 'string' && /^(https?:|blob:|data:(image|video)\/)/i.test(url) ? url : null;
}

function safeHref(url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
}

// A note that carries a voice note shows a ▶ chip in its corner (Nov 22).
function voiceBadge(node, el) {
  const key = el.audio?.path || '';
  if (key && node._voice?.isConnected && node._voice.dataset.path === key) return;
  if (!key && !node._voice) return;
  node._voice?.remove(); node._voice = null;
  if (!key) return;
  node._voice = voiceChip(el.audio);
  node._voice.dataset.path = key;
  node.append(node._voice);
}

export function updateNode(node, el, ctx) {
  node.classList.toggle('is-locked', !!el.locked);
  if (el.type === 'sticky' || el.type === 'text' || el.type === 'shape') queueMicrotask(() => voiceBadge(node, el));
  switch (el.type) {
    case 'sticky': {
      place(node, el);
      const fill = el.fill || '#FFFFFF';
      node.style.background = css(fill);
      node.style.color = el.color ? css(el.color) : onColor(fill);
      // Nov 29: a Moment placed on the board — a dark card (title, then a line), left-aligned like the timeline's
      node.classList.toggle('is-moment', !!el.moment);
      textBlock(node, el, { align: el.moment ? 'left' : 'center', size: el.moment ? 13 : 0, placeholder: 'Write an idea' });
      if (!el.moment) fitText(node, el);
      break;
    }
    case 'text': {
      place(node, el, true);
      // autoW: the box hugs its text (click-created text), up to 640px, then wraps.
      node.style.width = el.autoW ? 'max-content' : `${Math.max(40, el.w)}px`;
      node.style.maxWidth = el.autoW ? '640px' : '';
      node.style.minWidth = el.autoW ? '24px' : '';
      node.style.color = css(el.color || 'auto');
      node.style.background = el.fill && el.fill !== 'none' ? css(el.fill) : '';
      node.classList.toggle('has-fill', !!(el.fill && el.fill !== 'none'));
      textBlock(node, el, { size: 22, placeholder: 'Type something' });
      break;
    }
    case 'shape': {
      place(node, el);
      if (!node._svg) {
        node._path = s('path');
        node._svg = s('svg', { class: 'el-shape-svg' }, node._path);
        node.prepend(node._svg);
      }
      const p = node._path;
      const sw = el.strokeWidth ?? 2;
      const stroke = el.stroke ?? 'auto';
      p.setAttribute('d', shapePath(el.kind || 'rect', el.w, el.h));
      p.setAttribute('fill', css(el.fill || 'none'));
      p.setAttribute('stroke', stroke === 'none' ? 'none' : css(stroke));
      p.setAttribute('stroke-width', sw);
      p.setAttribute('stroke-linejoin', 'round');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-dasharray', el.dash === 'dashed' ? `${sw * 4} ${sw * 3}` : el.dash === 'dotted' ? `0 ${sw * 2.6}` : '');
      node.style.color = el.color ? css(el.color) : onColor(el.fill || 'none');
      textBlock(node, el, { align: 'center', size: 16, placeholder: '' });
      break;
    }
    case 'frame': {
      place(node, el);
      if (!node._title) {
        node._body = h('div', { class: 'el-frame-body' });
        node._title = h('div', { class: 'el-frame-title' });
        // ▶ plays what's inside, one object after another (Nov 22).
        node._play = h('button', {
          type: 'button', class: 'el-frame-play', 'data-noptr': '', 'aria-label': 'Play this frame', title: 'Play this frame in sequence',
          onpointerdown: (e) => e.stopPropagation(),
          onclick: (e) => { e.stopPropagation(); node._wantPlay = true; node.dispatchEvent(new CustomEvent('bp-play-frame', { bubbles: true, detail: { id: node.dataset.eid } })); },
        }, icon('play', 11), h('span', {}, 'Play'));
        node.append(node._body, node._title, node._play);
      }
      if (!node._title.isContentEditable) node._title.textContent = el.title || 'Frame';
      node._body.style.background = el.fill && el.fill !== 'none' ? css(el.fill) : '';
      break;
    }
    case 'image': {
      place(node, el);
      const url = safeMedia(ctx.mediaUrl(el));
      if (url) {
        if (!node._img) {
          node._img = h('img', { alt: el.alt || '' });
          node._img.setAttribute('draggable', 'false');
          node.replaceChildren(node._img);
        }
        if (node._img.getAttribute('src') !== url) node._img.setAttribute('src', url);
      } else {
        node._img = null;
        node.replaceChildren(h('div', { class: 'el-missing' }, icon('image', 22), h('span', {}, el.path ? 'Loading image' : 'Image unavailable')));
      }
      break;
    }
    case 'pdf': {
      place(node, el);
      updatePdfNode(node, el, safeMedia(ctx.mediaUrl(el)), ctx);
      break;
    }
    case 'video': {
      place(node, el);
      const url = safeMedia(ctx.mediaUrl(el));
      const live = ctx.activeId === el.id;
      if (url) {
        if (!node._video) {
          node._video = h('video', { class: 'el-media', playsinline: '', preload: 'metadata' });
          node._shield = h('div', { class: 'el-shield is-bare' }, playButton(node, el.id));
          node.replaceChildren(node._video, node._shield);
        }
        if (node._video.getAttribute('src') !== url) node._video.setAttribute('src', url);
        node._video.controls = live;
        if (live && node._wantPlay) { node._wantPlay = false; node._video.play().catch(() => {}); }
        if (!live && !node._video.paused) node._video.pause();
      } else {
        node._video = null;
        node.replaceChildren(h('div', { class: 'el-missing' }, icon('video', 22), h('span', {}, el.path ? 'Loading video' : 'Video unavailable')));
      }
      node.classList.toggle('is-live', live);
      break;
    }
    case 'embed': {
      place(node, el);
      const live = ctx.activeId === el.id;
      if (!safeHref(el.embed)) {
        node._frame = null; node._ytThumb = null;
        node.replaceChildren(h('div', { class: 'el-missing' }, icon('embed', 22), h('span', {}, 'Embed unavailable')));
        break;
      }
      // Dec 11: a YouTube video sits as a clean preview (thumbnail + a small play button) until Play is pressed;
      // only then is the player loaded, in place, autoplaying. Once loaded it stays (playback carries on).
      const ytId = el.provider === 'YouTube' ? ytIdOf(el.embed) : null;
      if (ytId && !node._played && !live) {
        if (node._ytThumb !== ytId) {
          node._ytThumb = ytId; node._frame = null;
          const img = h('img', { class: 'el-media vp-thumb', alt: '', draggable: 'false', referrerpolicy: 'no-referrer', src: `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg` });
          img.onload = () => { if (img.naturalWidth <= 120 && !img.dataset.fb) { img.dataset.fb = '1'; img.src = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`; } };
          img.onerror = () => { if (!img.dataset.fb) { img.dataset.fb = '1'; img.src = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`; } };
          node.replaceChildren(img, playButton(node, el.id));
        }
        node.classList.toggle('is-live', live);
        break;
      }
      if (ytId && live && !node._played) node._played = true;
      const src = ytId && node._played ? withAutoplay(el.embed) : el.embed;
      if (!node._frame || node._frame.dataset.src !== src) {
        node._ytThumb = null;
        const attrs = {
          class: 'el-media',
          src,
          title: el.provider || 'Embedded page',
          allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write',
          allowfullscreen: '',
          referrerpolicy: 'strict-origin-when-cross-origin',
          loading: ytId ? 'eager' : 'lazy',
        };
        if (el.provider === 'Web page') attrs.sandbox = 'allow-scripts allow-same-origin allow-popups allow-forms';
        node._frame = h('iframe', attrs);
        node._frame.dataset.src = src;
        node.replaceChildren(
          node._frame,
          ytId ? null : h('span', { class: 'el-chip' }, el.provider || 'Embed'),
          // Dec 2: YouTube previews stay unobstructed — no DOUBLE-CLICK TO PLAY pill (double-click still plays)
          el.provider === 'YouTube' ? h('div', { class: 'el-shield is-bare' }) : shield(el.provider === 'Spotify' || el.provider === 'Web page' || el.provider === 'Google Maps' || el.provider === 'Figma' || el.provider === 'Google Docs' || el.provider === 'Google Drive' ? 'Double-click to interact' : 'Double-click to play'),
        );
      }
      node.classList.toggle('is-live', live);
      break;
    }
    case 'link': {
      place(node, el);
      const sig = `${el.url}|${el.title}|${el.host}|${el.desc}|${el.image}|${el.icon}`;
      if (node._sig !== sig) {
        node._sig = sig;
        const href = safeHref(el.url);
        const fav = el.icon && /^https:/.test(el.icon) ? h('img', { class: 'lk-fav', src: el.icon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.currentTarget.replaceWith(icon('link', 14)) }) : icon('link', 14);
        const pic = el.image && /^https:/.test(el.image) ? h('div', { class: 'lk-pic' }, h('img', { src: el.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', draggable: 'false', onerror: (e) => e.currentTarget.parentNode.remove() })) : null;
        node.replaceChildren(h('div', { class: ['lk', pic && 'has-pic'] },
          pic,
          h('div', { class: 'lk-top' }, fav, h('span', { class: 'lk-host' }, el.site || el.host || '')),
          h('div', { class: ['lk-title', el.desc && 'has-desc'] }, el.title || el.url || ''),
          el.desc ? h('div', { class: 'lk-desc' }, el.desc) : null,
          href ? h('a', { class: 'lk-open', href, target: '_blank', rel: 'noopener noreferrer', 'data-noptr': '' }, 'Open', icon('external', 13)) : null));
      }
      break;
    }
    case 'line': {
      const g = lineGeom(el, ctx.byId);
      const sw = el.strokeWidth ?? 2;
      const color = css(el.stroke ?? 'auto');
      if (!node._vis) {
        node._hit = s('path', { class: 'hit' });
        node._vis = s('path', { class: 'vis', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        node._ca = s('path', { 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
        node._cb = s('path', { 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
        node.append(node._hit, node._vis, node._ca, node._cb);
      }
      const size = 7 + sw * 2.4;
      const ca = capPath(g.a, g.tanA, size, el.startCap || 'none');
      const cb = capPath(g.b, g.tanB, size, el.endCap || 'none');
      const sig = `${g.d}|${sw}|${color}|${el.dash}|${el.startCap}|${el.endCap}`;
      if (node._sig === sig) break;
      node._sig = sig;
      node._hit.setAttribute('d', g.d);
      node._hit.setAttribute('stroke-width', Math.max(14, sw + 12));
      node._vis.setAttribute('d', g.d);
      node._vis.setAttribute('stroke', color);
      node._vis.setAttribute('stroke-width', sw);
      node._vis.setAttribute('stroke-dasharray', el.dash === 'dashed' ? `${sw * 4} ${sw * 3}` : el.dash === 'dotted' ? `0 ${sw * 2.6}` : '');
      for (const [p, c] of [[node._ca, ca], [node._cb, cb]]) {
        if (!c) { p.setAttribute('d', ''); continue; }
        p.setAttribute('d', c.d);
        p.setAttribute('fill', c.fill ? color : 'none');
        p.setAttribute('stroke', color);
        p.setAttribute('stroke-width', sw);
      }
      break;
    }
    case 'pen': {
      if (!node._g) {
        node._hit = s('path', { class: 'hit' });
        node._vis = s('path', { class: 'vis', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        node._g = s('g', {}, node._hit, node._vis);
        node.append(node._g);
      }
      node._g.setAttribute('transform', `translate(${el.x} ${el.y})`);
      if (node._pts !== el.points) {
        node._pts = el.points;
        const d = penPath(el.points || []);
        node._hit.setAttribute('d', d);
        node._vis.setAttribute('d', d);
      }
      const sw = el.strokeWidth ?? 3;
      node._vis.setAttribute('stroke', css(el.stroke || 'auto'));
      node._vis.setAttribute('stroke-width', sw);
      node._vis.setAttribute('opacity', el.opacity ?? 1);
      node._hit.setAttribute('stroke-width', Math.max(12, sw + 10));
      break;
    }
    case 'border': {
      // Only the outline can be clicked — the empty inside lets you select what's within.
      if (!node._g) {
        node._hit = s('path', { class: 'hit' });
        node._vis = s('path', { class: 'vis', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        node._g = s('g', {}, node._hit, node._vis);
        node.append(node._g);
      }
      node._g.setAttribute('transform', `translate(${el.x} ${el.y})`);
      const isLine = el.shape === 'line';
      const d = el.shape === 'curve' ? closedCurve(el.points || []) : isLine ? (el.dir ? `M0 ${el.h}L${el.w} 0` : `M0 0L${el.w} ${el.h}`) : roundRect(el.w, el.h, el.radius ?? 18);
      // Nov 29 — Glass: a soft, wide translucent edge (and for a Box a faint wash inside); objects stay visible
      // and nothing inside is grouped, locked or recoloured.
      if (el.glass && !node._wash) {
        node._wash = s('path', { class: 'bd-wash', stroke: 'none' });
        node._soft = s('path', { class: 'bd-soft', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        node._g.insertBefore(node._wash, node._vis); node._g.insertBefore(node._soft, node._vis);
      }
      if (node._d !== d) { node._d = d; node._hit.setAttribute('d', d); node._vis.setAttribute('d', d); node._wash?.setAttribute('d', d); node._soft?.setAttribute('d', d); }
      const sw = el.strokeWidth ?? (el.glass ? 1.5 : 2);
      const col = css(el.stroke || 'auto');
      if (node._wash) {
        node._wash.style.display = el.glass && !isLine ? '' : 'none';
        node._soft.style.display = el.glass ? '' : 'none';
        node._wash.setAttribute('fill', col); node._wash.setAttribute('fill-opacity', '0.07');
        node._soft.setAttribute('stroke', col); node._soft.setAttribute('stroke-opacity', isLine ? '0.28' : '0.22'); node._soft.setAttribute('stroke-width', isLine ? 7 : 9);
      }
      node._vis.setAttribute('stroke', col);
      node._vis.setAttribute('stroke-opacity', el.glass ? '0.75' : '1');
      node._vis.setAttribute('stroke-width', sw);
      node._vis.setAttribute('stroke-dasharray', el.dash === 'dashed' ? `${sw * 4} ${sw * 3}` : el.dash === 'dotted' ? `0 ${sw * 2.4}` : '');
      node._hit.setAttribute('stroke-width', Math.max(14, sw + 12));
      break;
    }
    case 'widget': {
      place(node, el);
      // Live modules (Paths, Tracker, Ticket board, Blueprint portals, custom widgets) are built by the page.
      if (!node._ctl && ctx.mountWidget) {
        node.replaceChildren();
        node._ctl = ctx.mountWidget(el, node) || { update() {}, destroy() {} };
      } else node._ctl?.update?.(el);
      break;
    }
    case 'task': {
      // A Path task on the board (Nov 23): the card is a live view of the task, not a copy.
      place(node, el);
      updateTaskNode(node, el, ctx);
      if (!ctx.still) node._ctl ||= { destroy: () => disposeTaskNode(node) };
      break;
    }
    default:
      place(node, el);
  }
}

function roundRect(w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${r} 0H${w - r}Q${w} 0 ${w} ${r}V${h - r}Q${w} ${h} ${w - r} ${h}H${r}Q0 ${h} 0 ${h - r}V${r}Q0 0 ${r} 0Z`;
}

// A smooth closed loop through hand-drawn points (midpoint quadratic curves, wrapped around).
function closedCurve(pts) {
  if (pts.length < 3) return '';
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const n = pts.length;
  const start = mid(pts[n - 1], pts[0]);
  let d = `M${start[0]} ${start[1]}`;
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    const m = mid(p, q);
    d += `Q${p[0]} ${p[1]} ${m[0]} ${m[1]}`;
  }
  return d + 'Z';
}
