// Free View — a Variables chat (or a Variables object) where messages / tiles stop being a locked column
// and become objects on a canvas.
// Nov 19 rebuild:
//  · The toolbar is the Blueprint's toolbar: the same vertical pill, the same tool stack — Select, Hand,
//    Note, Text, Shapes, Connector, Draw, Grid, Lasso, Image — floating on the left of the canvas, and
//    collapsible (the chevron tucks the whole rail away; the small tab brings it back).
//  · No more grip: grab any object anywhere on it and drag. On a phone, press and hold a message in the
//    column for a beat to pick it up (so a normal swipe still scrolls); anything already on the canvas
//    moves straight away.
//  · Every pulled-out object (messages, photos, files, tiles, notes, text, images) resizes from all four
//    edges and all four corners.
//  · One wall, one open horizon: the right edge of the message area is a hard limit — nothing goes past
//    it, so there's never a scroll right into empty space. The left side is open: objects can go out past
//    the left edge and the canvas grows (and pans) that way to hold them.
// Every message keeps its spot: one you pull out leaves an invisible placeholder in the column, so the
// rest never slide up (right-click → "Back to the column" returns it to that same slot).
// Layout lives on the entry: free = { on, pos: { id: {x, y} }, size: { id: {w, h} },
//   links: [{ id, a, b, arrow }], shapes: [{ id, kind: 'box'|'ring'|'diamond'|'triangle', x, y, w, h }],
//   cards: [{ id, kind?: 'note'|'text'|'img', x, y, w, h, text, path }], ink: [{ id, pts, arrow }] }
// (older layouts stored size as a bare width — still read.)
import { h, s } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { menu, confirmDialog, promptDialog, popover, closeFloating, toast } from '../core/ui.js';
import { uid, store } from '../core/util.js';
import { ZONE_COLORS, zoneColor, overlaps, renderSection, openLibrary, openHere, present, exportSection, colorPicker, getClip } from './zones.js';
import { dockRail } from './dock.js';
import { parseUrl, extractUrl, looksLikeUrl, unfurl, faviconFor } from '../board/embed.js';
import { setActive } from '../ai/kami-context.js';

const scrollMem = new Map(); // entry id → { left, top } so a repaint doesn't throw you back
const selMem = new Map();    // entry id → the selection, so it survives the chat repainting after a save
const histMem = new Map();   // entry id → { undo: [], redo: [] } layout history, kept across repaints
const SHAPES = [['box', 'rect', 'Rectangle'], ['ring', 'ellipse', 'Ellipse'], ['diamond', 'diamond', 'Diamond'], ['triangle', 'triangle', 'Triangle']];
// Shortcuts as on the Blueprint (Nov 26), plus Z for the Variables-only Zone tool.
const KEYS = { v: 'move', h: 'hand', n: 'note', t: 'text', s: 'shape', l: 'link', p: 'pen', q: 'lasso', z: 'zone' };
const MIN_W = 60, MAX_W = 1600, MIN_H = 32, MAX_H = 2400, NOTE_W = 210, TEXT_W = 220, IMG_W = 240, LINK_W = 300;
const MEDIA_KINDS = new Set(['embed', 'video', 'link']);
const ZONE_EDIT = new Set(); // zones in Edit mode (this session)
const LEFT_PAD = 140; // room kept beyond the left-most object
const sizeOf = (v) => (v == null ? null : typeof v === 'number' ? { w: v } : v); // old saves: a bare width
const DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const CURSOR = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };
const INTERACTIVE = 'button, a, input, textarea, select, audio, video, [contenteditable="true"], .vr-fv-h';
let lastTool = 'move';
let lastShape = 'box';
let lastLink = 'arrow';  // 'arrow' | 'line'
let lastPen = 'pen';     // 'pen' | 'eraser'

/**
 * @param {object} o
 *  entry(): latest entry · flowRows(list): column rows for these notes · one(m): a single message row
 *  save(free): store the layout · remove(msgIds, freePatch): delete messages from the chat (+ layout patch)
 *  idle(): a gesture ended without saving (lets the chat catch up on anything it held back)
 *  media: { pick, upload, url } — enables the Image tool (images placed only in free view)
 *  item / bubble / noun / home: what an object is called, for the object-level (grid) Free View
 */
export function mountFreeView(o) {
  const ITEM = o.item || '.sc-msg';            // an item's element (carries data-id)
  const BUBBLE = o.bubble || '.sc-bubble';     // the part links attach to
  const noun = o.noun || 'message', home = o.home || 'the column';
  let x = o.entry();
  const TOOLS = ['move', 'hand', 'note', 'text', 'shape', 'link', 'pen', 'lasso', 'zone'];
  const zonesOn = !!o.zones; // chats only (the object-level grid has no messages to protect)
  let tool = TOOLS.includes(lastTool) ? lastTool : 'move';
  let busy = false;
  let editingText = null; // Dec 11: the note being typed into — if it leaves the page, the canvas isn't busy any more
  // Read fresh (Nov 26): a save can land after an await (a dialog), when this view may have been rebuilt.
  const free = () => ({ on: true, pos: {}, size: {}, links: [], ink: [], shapes: [], cards: [], zones: [], embeds: [], ...((o.entry?.() || x).free || {}) });
  const sel = selMem.get(x.id) || { msgs: new Set(), cards: new Set(), shapes: new Set() };
  selMem.set(x.id, sel);
  const selCount = () => sel.msgs.size + sel.cards.size + sel.shapes.size;
  const isSel = (kind, id) => sel[kind].has(id);
  let shapeLive = null; // id → { x, y, w, h } while shapes are being moved
  let gridOn = store.get('vr.fv.grid', true) !== false; // the dot grid is on unless you turn it off
  let railOff = !!store.get('vr.fv.rail.off', false);

  const svg = s('svg', { class: 'vr-fv-svg', 'aria-hidden': 'true' });
  const world = h('div', { class: 'vr-fv-world' });        // layout space: x = 0 is the column's left edge
  const capture = h('div', { class: 'vr-fv-capture' });
  const board = h('div', { class: ['vr-fv-board', gridOn && 'has-grid'] }, world, capture);
  // Zoom (Nov 19): the board scales inside a sizer that carries its zoomed size, so scrolling stays true.
  // Ctrl + middle-mouse drag, Ctrl/⌘ + wheel, or a trackpad pinch drive it — same gesture as every canvas.
  const ZMIN = 0.05, ZMAX = 8; // Dec 3: the same zoom range as a Blueprint
  // Dec 1j: o.autoFit (a reference width) makes the canvas grow with its panel: the effective zoom is the
  // zoom you chose × how much wider the panel is than the reference, so a big panel shows big tiles and
  // nothing moves relative to anything else. Your own zoom (userZ) is what's saved.
  let userZ = Math.min(ZMAX, Math.max(ZMIN, Number(store.get(`vr.fv.zoom.${x.id}`, 1)) || 1));
  let fitK = 1;
  let zoom = userZ;
  const sizer = h('div', { class: 'vr-fv-sizer' }, board);
  const scroller = h('div', { class: o.className || 'vr-msgs vr-fv', role: o.role || 'log', tabindex: -1 }, sizer);
  const tools = h('div', { class: 'vr-fv-rail', role: 'toolbar', 'aria-label': 'Free view tools', 'aria-orientation': 'vertical' });
  // Dec 11: the toolbar is a dock along the bottom; hidden, it leaves this small restore button at the bottom centre
  const railTab = h('button', { type: 'button', class: 'vr-fv-railtab', 'aria-label': 'Show the toolbar', 'data-tip': 'Show toolbar', 'data-tip-pos': 'top', onclick: () => setRail(true) }, icon('chevronUp', 15));
  const selbar = h('div', { class: 'vr-fv-selbar', role: 'toolbar', 'aria-label': 'Selection' });
  const hist = histMem.get(x.id) || { undo: [], redo: [] };
  histMem.set(x.id, hist);
  const stage = h('div', { class: ['vr-fv-stage', o.stageClass, railOff && 'is-rail-off'] }, scroller, tools, railTab, selbar);
  tools.addEventListener('contextmenu', (e) => {
    e.preventDefault(); e.stopPropagation();
    menu({ x: e.clientX, y: e.clientY }, [{ label: 'Hide toolbar', icon: 'chevronDown', onSelect: () => setRail(false) }]);
  });
  // Nov 29e: in the sidebar's Variables view the rail is bottom-aligned with the sidebar's ⋮ (space/dock.js
  // decides per layout; elsewhere it keeps its spot).
  const undock = o.preview ? null : dockRail(tools);

  const items = new Map(); // msg id → element (row)
  const cardEls = new Map(); // card id → element
  let flow = null;
  let L = 0; // how far the canvas extends past the column's left edge
  // Dec 4 — an open canvas like a Blueprint's: there's always at least a screenful of canvas past the content on
  // every side, at any zoom, and panning toward an edge adds more (it never stops or snaps back). Zones sit on
  // the canvas; they don't define its edges. T is the room above the content, as L is the room to its left.
  let T = 0;
  const ext = { l: 0, r: 0, t: 0, b: 0 }; // canvas added by panning past the edges (this session)
  let cBot = 0; // bottom of the content (board space, below T)
  let cBox = { x0: 0, y0: 0, x1: 1, y1: 1 }; // the content's bounds in world space (for Fit)
  const padV = () => Math.ceil(Math.max(scroller.clientWidth || 0, scroller.clientHeight || 0, 640) / zoom);

  /* ---------------- build ---------------- */
  function build() {
    const f = free();
    const notes = x.notes || [];
    const live = new Set(notes.map((m) => m.id));
    for (const id of [...sel.msgs]) if (!live.has(id)) sel.msgs.delete(id);
    for (const id of [...sel.cards]) if (!f.cards.some((c) => c.id === id)) sel.cards.delete(id);
    for (const id of [...sel.shapes]) if (!f.shapes.some((c) => c.id === id)) sel.shapes.delete(id);
    const pinned = notes.filter((m) => f.pos[m.id]);
    items.clear(); cardEls.clear();
    // The column holds every message in order; the ones you've moved out stay as invisible
    // placeholders, so nothing slides up and new messages always arrive at the bottom.
    // Nov 28: with a chat dock (o.dock) the conversation lives beside the canvas, not in it — the canvas holds
    // only the messages you've placed on it.
    flow = o.dock ? h('div', { class: 'vr-fv-flow is-docked' }) : h('div', { class: 'vr-fv-flow' }, o.flowRows(notes));
    for (const row of [...flow.querySelectorAll(`${ITEM}[data-id]`)]) {
      if (f.pos[row.dataset.id]) ghost(row);
      else { items.set(row.dataset.id, row); row.classList.add('is-fv-obj'); }
    }
    const placed = pinned.map((m) => {
      const row = o.one(m);
      const wrap = itemWrap(m.id, f.pos[m.id], f.size[m.id]);
      wrap.prepend(row);
      row.classList.add('is-fv-obj');
      items.set(m.id, row);
      return wrap;
    });
    const cards = f.cards.map((c) => cardEl(c));
    // Zones sit behind everything (grid-faint wash + thin border); embedded cubes sit with the content.
    zoneLayer.replaceChildren(...(zonesOn ? (f.zones || []).map(zoneEl) : []));
    embedLayer.replaceChildren(...(zonesOn ? (f.embeds || []).map(embedEl).filter(Boolean) : []));
    // Dec 3: reconcile instead of replacing — an embed player that's still on the canvas is never taken out of
    // the page (taking an iframe out reloads it: the black flash), only the objects that changed are swapped.
    const want = [zoneLayer, svg, flow, ...placed, ...cards, embedLayer];
    const keepSet = new Set(want);
    for (const n of [...world.children]) if (!keepSet.has(n)) n.remove();
    let cur = world.firstChild;
    for (const n of want) {
      if (cur === n) { cur = cur.nextSibling; continue; }
      if (n.parentNode === world && typeof world.moveBefore === 'function') world.moveBefore(n, cur); // keeps a player playing
      else world.insertBefore(n, cur);
    }
    board.dataset.tool = tool;
    paintTools();
    paintSel();
    requestAnimationFrame(() => { size(); draw(); if (zonesOn) { syncMembers(); paintZoned(); } });
  }

  // Sized items take the width and a minimum height: content that needs more (a long name) still grows it.
  function applySize(node, sz) {
    const z = sizeOf(sz);
    node.style.width = z?.w ? `${z.w}px` : '';
    node.style.minHeight = z?.h ? `${z.h}px` : '';
    node.classList.toggle('is-sized', !!z?.w);
    if (o.baseW) node.style.setProperty('--fv-k', z?.w ? String(Math.max(0.5, z.w / o.baseW)) : '1');
  }
  function itemWrap(id, at, sz) {
    const wrap = h('div', { class: 'vr-fv-item', 'data-id': id, style: { left: `${at.x}px`, top: `${at.y}px` } });
    applySize(wrap, sz);
    addHandles(wrap, { ratio: !!o.lockRatio, done: (r) => save({ pos: { ...free().pos, [id]: { x: r.x, y: r.y } }, size: { ...free().size, [id]: { w: r.w, h: r.h } } }) });
    return wrap;
  }

  // Four edges and four corners. Edges stretch one way; corners both (tiles and images keep their shape —
  // Shift flips that for one drag). Double-click any handle: original size.
  function addHandles(node, opts) {
    for (const d of DIRS) {
      const hd = h('span', { class: `vr-fv-h is-${d}`, 'data-dir': d, 'aria-hidden': 'true', style: { cursor: CURSOR[d] } });
      hd.addEventListener('pointerdown', (e) => resizeEl(e, node, d, opts));
      hd.addEventListener('dblclick', (e) => { e.stopPropagation(); opts.reset?.(); });
      node.append(hd);
    }
    if (!opts.reset && node.dataset.id) opts.reset = () => { const sz = { ...free().size }; delete sz[node.dataset.id]; save({ size: sz }); };
  }

  // Keep a message's slot in the column without showing it (or letting it be clicked / linked).
  function ghost(row) {
    row.classList.add('vr-fv-ghost');
    row.removeAttribute('data-id');
    row.setAttribute('aria-hidden', 'true');
    row.inert = true;
    return row;
  }

  /* ---------------- cards: notes, text and images (free-view-only) ---------------- */
  const kindOf = (c) => c.kind || 'note';
  function cardEl(c) {
    const k = kindOf(c);
    let node;
    if (MEDIA_KINDS.has(k)) {
      const key = `${k}|${c.embed || c.src || c.url || ''}|${c.title || ''}|${c.image || ''}`;
      const kept = mediaNodes.get(c.id);
      if (kept && kept.key === key) {
        // the same player: only its place and size change — it keeps loading / playing undisturbed
        node = kept.node;
        Object.assign(node.style, { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w || (k === 'link' ? LINK_W : 560)}px`, height: k !== 'link' && c.h ? `${c.h}px` : '' });
        node.classList.toggle('is-live', liveCard === c.id);
        cardEls.set(c.id, node);
        return node;
      }
      node = mediaCard(c, k);
      mediaNodes.set(c.id, { key, node });
    } else if (k === 'img') {
      const url = c.src && /^https:/.test(c.src) ? c.src : o.media?.url?.(c.path, () => { const im = node?.querySelector('img'); const u = o.media.url(c.path); if (im && u) im.src = u; else if (u && node) node.replaceChildren(h('img', { src: u, alt: '', draggable: false }), ...node.querySelectorAll('.vr-fv-h')); });
      node = h('div', { class: 'vr-fv-note is-img', 'data-card': c.id, style: { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w || IMG_W}px`, ...(c.h ? { height: `${c.h}px` } : {}) } },
        url ? h('img', { src: url, alt: '', draggable: false }) : h('span', { class: 'vr-fv-img-ph' }, icon('image', 18)));
    } else {
      const text = h('div', { class: 'vr-fv-note-text', style: c.fs ? { fontSize: `${c.fs}px` } : {} }, c.text || '');
      node = h('div', { class: ['vr-fv-note', k === 'text' && 'is-text', c.h && 'is-sized'], 'data-card': c.id, style: { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w || (k === 'text' ? TEXT_W : NOTE_W)}px`, ...(c.h ? { minHeight: `${c.h}px` } : {}) } },
        k === 'note' ? h('span', { class: 'vr-fv-note-tag' }, 'NOTE') : null, text);
      node.addEventListener('dblclick', (e) => { e.stopPropagation(); editCard(node, c.id); });
      addPlay(node, c.id);
    }
    addHandles(node, {
      // Text (Nov 22): pulling a corner grows the letters with the box; edges just re-wrap it.
      ratio: k === 'img' || k === 'text' || k === 'embed' || k === 'video', card: true, text: k === 'text',
      done: (r) => patchCard(c.id, { x: r.x, y: r.y, w: r.w, h: k === 'text' && r.fs ? undefined : r.h, ...(r.fs ? { fs: r.fs } : {}) }),
      reset: MEDIA_KINDS.has(k) ? () => patchCard(c.id, { w: c.w0 || (k === 'link' ? LINK_W : 560), h: k === 'link' ? undefined : (c.h0 || 315) }) : () => patchCard(c.id, { w: k === 'img' ? IMG_W : k === 'text' ? TEXT_W : NOTE_W, h: k === 'img' ? Math.round(IMG_W * ((c.h || IMG_W) / (c.w || IMG_W))) : undefined, ...(k === 'text' ? { fs: undefined } : {}) }),
    });
    node.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const z = zoneOf(c.id);
      if (z) {
        menu({ x: e.clientX, y: e.clientY }, [
          { header: `In zone “${z.name}” · protected` },
          c.text ? { label: 'Copy text', icon: 'copy', onSelect: async () => { try { await navigator.clipboard.writeText(c.text); toast('Copied.', { ms: 1200 }); } catch {} } } : null,
          { label: 'Zone options…', icon: 'more', onSelect: () => zoneMenu({ x: e.clientX, y: e.clientY }, z) },
        ].filter(Boolean));
        return;
      }
      const many = isSel('cards', c.id) && selCount() > 1;
      const label = k === 'img' ? 'image' : k === 'text' ? 'text' : k === 'embed' ? (c.provider || 'embed') : k === 'video' ? 'video' : k === 'link' ? 'link' : 'note';
      const href = MEDIA_KINDS.has(k) ? safeLink(c.url || c.src) : null;
      menu({ x: e.clientX, y: e.clientY }, many ? selItems() : [
        o.onPlay && o.playable?.(c.id) ? { label: 'Play', icon: 'play', onSelect: () => o.onPlay(c.id) } : null,
        k === 'embed' || k === 'video' ? { label: liveCard === c.id ? 'Stop interacting' : (k === 'video' || /YouTube|Vimeo|Loom|Streamable|TikTok|Twitch/.test(c.provider || '') ? (o.onPlay && o.playable?.(c.id) ? 'Play in the card' : 'Play') : 'Interact'), icon: 'play', kbd: 'Dbl-click', onSelect: () => setLive(liveCard === c.id ? null : c.id) } : null,
        href ? { label: 'Open the original', icon: 'external', onSelect: () => window.open(href, '_blank', 'noopener,noreferrer') } : null,
        href ? { label: 'Copy link', icon: 'link', onSelect: async () => { try { await navigator.clipboard.writeText(href); toast('Link copied.', { ms: 1200 }); } catch {} } } : null,
        k !== 'img' && !MEDIA_KINDS.has(k) ? { label: `Edit ${label}`, icon: 'edit', onSelect: () => editCard(node, c.id) } : null,
        { label: 'Remove its links', icon: 'connector', onSelect: () => save({ links: free().links.filter((l) => l.a !== c.id && l.b !== c.id) }) },
        { label: `Delete ${label}`, icon: 'trash', danger: true, onSelect: () => removeCards([c.id]) },
      ].filter(Boolean));
    });
    cardEls.set(c.id, node);
    return node;
  }
  /* ---------------- Dec 2: links, embeds and videos — as on a Blueprint ----------------
     Paste an embeddable link (YouTube, Vimeo, Loom, Spotify…) and it becomes a player on the canvas; a plain
     link becomes a link card. Double-click a player to play / use it (a press anywhere else hands the pointer
     back to the canvas). No overlay sits on the preview; the provider badge, the handles and the connection
     points work like any other object. Every player keeps an Open link to the original. */
  let liveCard = null;
  const mediaNodes = new Map(); // card id → { key, node }: players kept across repaints
  function safeLink(u) { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } }
  function setLive(id) {
    if (id) { const z = zoneOf(id); if (z) { lockedMsg(z); return; } }
    liveCard = id;
    for (const [cid, n] of cardEls) {
      const on = cid === id;
      n.classList.toggle('is-live', on);
      const v = n.querySelector('video.vr-fv-media');
      if (v) { v.controls = on; if (!on && !v.paused) v.pause(); }
    }
  }
  // Dec 4 — Play opens the Variable's shared player (upper half). It works on locked Zone objects too: playing
  // doesn't enter Edit mode or unlock anything.
  function addPlay(node, id) {
    if (!o.onPlay || !o.playable?.(id)) return;
    node.append(h('button', { type: 'button', class: 'vr-play-btn', 'aria-label': 'Play the video', title: 'Play', onclick: (e) => { e.stopPropagation(); o.onPlay(id); } }, icon('play', 16)));
  }
  function mediaCard(c, k) {
    const style = { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w || (k === 'link' ? LINK_W : 560)}px`, ...(k !== 'link' && c.h ? { height: `${c.h}px` } : {}) };
    const href = safeLink(c.url || c.src);
    const open = href ? h('a', { class: 'vr-fv-open', href, target: '_blank', rel: 'noopener noreferrer', title: 'Open the original', 'aria-label': 'Open the original' }, icon('external', 12)) : null;
    let node;
    if (k === 'link') {
      const host = (() => { try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return ''; } })();
      const pic = c.image && /^https:/.test(c.image) ? h('div', { class: 'lk-pic' }, h('img', { src: c.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', draggable: false, onerror: (e) => e.currentTarget.parentNode.remove() })) : null;
      node = h('div', { class: 'vr-fv-note is-link', 'data-card': c.id, style },
        h('div', { class: ['lk', pic && 'has-pic'] }, pic,
          h('div', { class: 'lk-top' }, host ? h('img', { class: 'lk-fav', src: faviconFor(host), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.currentTarget.replaceWith(icon('link', 14)) }) : icon('link', 14), h('span', { class: 'lk-host' }, c.site || host)),
          h('div', { class: ['lk-title', c.desc && 'has-desc'] }, c.title || href || 'Link'),
          c.desc ? h('div', { class: 'lk-desc' }, c.desc) : null,
          href ? h('a', { class: 'lk-open', href, target: '_blank', rel: 'noopener noreferrer' }, 'Open', icon('external', 13)) : null));
      addPlay(node, c.id);
      return node;
    }
    let media;
    if (k === 'video') {
      media = h('video', { class: 'vr-fv-media', src: href || '', playsinline: '', preload: 'metadata' });
    } else {
      const src = safeLink(c.embed);
      media = src ? h('iframe', {
        class: 'vr-fv-media', src, title: c.provider || 'Embedded page', loading: 'lazy', allowfullscreen: '',
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write', referrerpolicy: 'strict-origin-when-cross-origin',
        ...(c.provider === 'Web page' ? { sandbox: 'allow-scripts allow-same-origin allow-popups allow-forms' } : {}),
      }) : h('div', { class: 'vr-fv-media is-missing' }, icon('embed', 22), h('span', {}, 'This can’t be embedded — use Open'));
    }
    // Dec 3: a steady preview while the player loads (the video's thumbnail, never a black flash), and a steady
    // fallback — Retry or Open the original — if it doesn't load.
    const yt = /(?:youtube(?:-nocookie)?\.com\/embed\/)([\w-]{6,})/.exec(c.embed || '');
    const poster = yt ? h('img', { class: 'vr-fv-poster', src: `https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg`, alt: '', draggable: false, referrerpolicy: 'no-referrer', onerror: (e) => e.currentTarget.remove() }) : null;
    let fallback = null;
    if (media.tagName === 'IFRAME' || media.tagName === 'VIDEO') {
      media.classList.add('is-loading');
      const loaded = () => { clearTimeout(t); media.classList.remove('is-loading'); fallback?.remove(); fallback = null; };
      const fail = () => {
        if (!media.classList.contains('is-loading') || fallback) return;
        fallback = h('div', { class: 'vr-fv-fallback' }, h('span', {}, 'The player didn’t load.'),
          h('span', { class: 'vr-fv-fb-row' },
            h('button', { type: 'button', class: 'vr-fv-fb-btn', onclick: (e) => { e.stopPropagation(); fallback?.remove(); fallback = null; const src = media.src; media.src = 'about:blank'; requestAnimationFrame(() => { media.src = src; }); t = setTimeout(fail, 15000); } }, 'Retry'),
            href ? h('a', { class: 'vr-fv-fb-btn', href, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, 'Open original') : null));
        node.append(fallback);
      };
      let t = setTimeout(fail, 15000);
      media.addEventListener(media.tagName === 'VIDEO' ? 'loadeddata' : 'load', () => { if (media.src !== 'about:blank') loaded(); });
      media.addEventListener('error', fail);
    }
    node = h('div', { class: ['vr-fv-note is-media', `is-${k}`, liveCard === c.id && 'is-live'], 'data-card': c.id, style },
      poster, media,
      h('span', { class: 'vr-fv-badge' }, k === 'video' ? 'Video' : (c.provider || 'Embed')),
      open);
    node.addEventListener('dblclick', (e) => { if (e.target.closest('a')) return; e.stopPropagation(); setLive(c.id); });
    addPlay(node, c.id);
    return node;
  }
  // A link → the right object, placed with its middle at `at` (the view's middle by default).
  async function addUrl(raw, at = null) {
    const url = extractUrl(raw);
    if (!url) return false;
    const info = parseUrl(url);
    if (!info) return false;
    const p = at || viewCenter();
    const W = wall();
    const place = (w, hh) => ({ x: Math.round(Math.min(p.x - w / 2, W - w)), y: Math.max(0, Math.round(p.y - (hh || 120) / 2)) });
    let card;
    if (info.type === 'embed') {
      const w = Math.min(info.w || 560, 480), hh = Math.round(w * ((info.h || 315) / (info.w || 560)));
      card = { id: uid(), kind: 'embed', url: info.url, embed: info.embed, provider: info.provider, w, h: hh, w0: w, h0: hh, ...place(w, hh) };
    } else if (info.type === 'video') {
      card = { id: uid(), kind: 'video', url: info.src, src: info.src, w: 480, h: 270, w0: 480, h0: 270, ...place(480, 270) };
    } else if (info.type === 'image') {
      card = { id: uid(), kind: 'img', src: info.src, w: IMG_W, ...place(IMG_W, IMG_W) };
    } else {
      card = { id: uid(), kind: 'link', url: info.url, title: info.host || url, w: LINK_W, ...place(LINK_W, 90) };
    }
    save({ cards: [...free().cards, card] });
    setTool('move');
    selectOnly('cards', card.id);
    if (card.kind === 'embed') toast(`${info.label || info.provider || 'Embed'} added — double-click to play.`, { ms: 1800 });
    if (card.kind === 'link') {
      unfurl(card.url).then((m) => {
        if (!m || !free().cards.some((q) => q.id === card.id)) return;
        save({ cards: free().cards.map((q) => (q.id === card.id ? { ...q, title: m.title || q.title, desc: m.desc || '', image: m.image || '', site: m.site || '' } : q)) }, { record: false });
      });
    }
    return true;
  }
  async function askEmbed(at = null) {
    const v = await promptDialog('Embed a link', { placeholder: 'Paste a YouTube, Vimeo, Loom, Spotify… link', ok: 'Add', label: 'Link', maxLength: 2000 });
    if (!v?.trim()) return;
    if (!(await addUrl(v.trim(), at))) toast('That doesn’t look like a link.', { tone: 'error', ms: 2400 });
  }
  async function pasteText(text, at = null) {
    const t = String(text || '').trim();
    if (!t) return false;
    if (looksLikeUrl(t) && (await addUrl(t, at))) return true;
    const p = at || viewCenter();
    const W = wall();
    const c = { id: uid(), kind: 'note', text: t.slice(0, 2000), w: NOTE_W, x: Math.round(Math.min(p.x - NOTE_W / 2, W - NOTE_W)), y: Math.max(0, Math.round(p.y - 30)) };
    save({ cards: [...free().cards, c] });
    selectOnly('cards', c.id);
    return true;
  }
  async function pasteImages(files, at = null) {
    if (!o.media || !files.length) return;
    let p = at || viewCenter();
    for (const f of files) {
      let dim = { w: IMG_W, h: IMG_W };
      try { const bmp = await createImageBitmap(f); dim = { w: IMG_W, h: Math.round(IMG_W * (bmp.height / bmp.width)) || IMG_W }; bmp.close?.(); } catch {}
      try {
        const up = await o.media.upload(f);
        const W = wall();
        save({ cards: [...free().cards, { id: uid(), kind: 'img', path: up.path, x: Math.round(Math.min(p.x - dim.w / 2, W - dim.w)), y: Math.max(0, Math.round(p.y - dim.h / 2)), w: dim.w, h: dim.h }] });
        p = { x: p.x + 24, y: p.y + 24 };
      } catch (e) { toast(e?.message || 'That image didn’t upload.', { tone: 'error' }); }
    }
  }
  async function pasteFromClipboard(at = null) {
    try {
      const t = await navigator.clipboard.readText();
      if (!(await pasteText(t, at))) toast('Nothing to paste.', { ms: 1400 });
    } catch { toast('Press Ctrl+V on the canvas to paste.', { ms: 2000 }); }
  }
  function onStagePaste(e) {
    if (o.preview || !e.clipboardData) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"], .vr-compose')) return;
    const files = [...(e.clipboardData.files || [])].filter((f) => /^image\//.test(f.type));
    const text = e.clipboardData.getData('text/plain');
    if (!files.length && !text) return;
    e.preventDefault(); e.stopPropagation();
    if (files.length) pasteImages(files);
    else pasteText(text);
  }
  stage.addEventListener('paste', onStagePaste);

  const patchCard = (id, p) => save({ cards: free().cards.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  function removeCards(ids) {
    { const z = ids.map((id) => zoneOf(id)).find(Boolean); if (z) { lockedMsg(z); ids = ids.filter((id) => !zoneOf(id)); if (!ids.length) return; } }
    const gone = new Set(ids);
    gone.forEach((id) => sel.cards.delete(id));
    save({ cards: free().cards.filter((c) => !gone.has(c.id)), links: free().links.filter((l) => !gone.has(l.a) && !gone.has(l.b)) });
  }

  /* ---------------- zones (Nov 26) ---------------- */
  const zoneLayer = h('div', { class: 'vr-zones' });
  const embedLayer = h('div', { class: 'vr-embeds' });
  const zoneRect = (z) => ({ x: z.x, y: z.y, w: z.w, h: z.h });
  function itemRect(kind, id) {
    if (kind === 'cards') { const n = cardEls.get(id); return n ? { x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight } : null; }
    return rectOf(id);
  }
  // Who's in a zone: anything that touches it, even partly, belongs to it in full.
  function membersOf(z) {
    const out = { msgs: new Set(), cards: new Set() };
    const zr = zoneRect(z);
    for (const id of items.keys()) { const r = rectOf(id); if (r && overlaps(r, zr)) out.msgs.add(id); }
    for (const id of cardEls.keys()) { const r = itemRect('cards', id); if (r && overlaps(r, zr)) out.cards.add(id); }
    return out;
  }
  // id → zone, for every protected item (measured from the canvas; the saved lists are the fallback).
  function zonedMap() {
    const m = new Map();
    if (!zonesOn) return m;
    for (const z of free().zones || []) {
      if (ZONE_EDIT.has(z.id)) continue; // Edit mode: unlocked
      const mem = flow ? membersOf(z) : { msgs: new Set(z.members || []), cards: new Set(z.members || []) };
      for (const id of [...mem.msgs, ...mem.cards]) if (!m.has(id)) m.set(id, z);
    }
    return m;
  }
  // Dec 3 — Zones lock what's inside again, outside Edit mode: you can open a Zone, pan and zoom, but nothing in
  // it can be selected, moved, resized, edited, played or opened. Edit mode (the pencil on the zone's label)
  // makes its contents interactive; leaving Edit mode locks them back where they were saved. Moving the zone
  // itself still carries its contents with it.
  const zoneOf = (id) => zonedMap().get(id) || null; // (zonedMap leaves out zones in Edit mode)
  const lockMap = () => zonedMap();
  function setZoneEdit(z, on) {
    if (on) ZONE_EDIT.add(z.id); else ZONE_EDIT.delete(z.id);
    if (!on && liveCard && membersOf(z).cards.has(liveCard)) setLive(null);
    if (!on) clearSel();
    paintZoned();
    zoneLayer.querySelector(`[data-zone="${CSS.escape(z.id)}"]`)?.classList.toggle('is-editing', !!on);
    const b = zoneLayer.querySelector(`[data-zone="${CSS.escape(z.id)}"] .vr-zone-editbtn`);
    if (b) { b.classList.toggle('is-on', !!on); b.setAttribute('aria-pressed', String(!!on)); b.dataset.tip = on ? 'Done editing (locks the contents)' : 'Edit what’s inside'; }
    toast(on ? `Editing “${z.name}” — its contents are unlocked.` : `“${z.name}” locked.`, { ms: 1400 });
  }
  const lockedMsg = (z) => toast(`“${z.name}” is locked — use Edit (the pencil on the zone) to change what’s inside.`, { ms: 2600 });
  // The membership is also kept on each zone, so the chat's own menus know it without the canvas.
  function syncMembers() {
    const zs = free().zones || [];
    if (!zs.length) return;
    let changed = false;
    const next = zs.map((z) => { const m = membersOf(z); const ids = [...m.msgs, ...m.cards].sort(); if (JSON.stringify(ids) !== JSON.stringify([...(z.members || [])].sort())) { changed = true; return { ...z, members: ids }; } return z; });
    if (changed && !busy) o.save({ ...free(), zones: next, on: true });
  }
  function paintZoned() {
    const zm = lockMap();
    for (const [id, row] of items) row.classList.toggle('is-zoned', zm.has(id));
    for (const [id, n] of cardEls) n.classList.toggle('is-zoned', zm.has(id));
    for (const [id, row] of items) row.closest('.vr-fv-item')?.classList.toggle('is-zoned', zm.has(id));
  }
  function zoneEl(z) {
    const n = h('div', { class: ['vr-zone', ZONE_EDIT.has(z.id) && 'is-editing'], 'data-zone': z.id, style: { left: `${z.x}px`, top: `${z.y}px`, width: `${z.w}px`, height: `${z.h}px`, '--zc': z.color || ZONE_COLORS[0] } });
    const label = h('div', { class: 'vr-zone-label' },
      // Dec 4: only the name on the canvas — every Zone action is in its right-click menu
      h('span', { class: 'vr-zone-name', title: 'Drag to move the zone · right-click for its menu' }, z.name || 'Zone'));
    n.append(label);
    label.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) renameZone(z); });
    label.addEventListener('pointerdown', (e) => { if (e.button !== 0 || e.target.closest('button')) return; e.preventDefault(); e.stopPropagation(); if (!o.preview) reportZone(z); moveZone(e, n, z); });
    // Edges and corners adjust which messages it covers.
    for (const d of DIRS) {
      const hd = h('span', { class: `vr-zone-h is-${d}`, 'aria-hidden': 'true', style: { cursor: CURSOR[d] } });
      hd.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); sizeZone(e, n, z, d); });
      n.append(hd);
    }
    n.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented) return;
      e.preventDefault(); e.stopPropagation();
      zoneMenu({ x: e.clientX, y: e.clientY }, z);
    });
    return n;
  }
  function zbtn(ic, label, fn) { return h('button', { type: 'button', class: 'vr-zone-btn', 'aria-label': label, 'data-tip': label, onclick: (e) => { e.stopPropagation(); fn(e.currentTarget); } }, icon(ic, 12)); }
  function zoneMenu(at, z) {
    const n = membersOf(z);
    menu(at, [
      { header: `${z.name} · ${n.msgs.size + n.cards.size} item${n.msgs.size + n.cards.size === 1 ? '' : 's'}` },
      { label: ZONE_EDIT.has(z.id) ? 'Exit Edit mode (lock contents)' : 'Edit mode', icon: 'edit', onSelect: () => setZoneEdit(z, !ZONE_EDIT.has(z.id)) },
      { label: 'Rename…', icon: 'type', onSelect: () => renameZone(z) },
      { label: 'Color…', icon: 'textColor', onSelect: () => colorPicker(at, z.color, (c) => patchZone(z.id, { color: c })) },
      { label: 'Present', icon: 'play', onSelect: () => presentZone(z) },
      { label: 'Export (HTML)', icon: 'download', onSelect: () => exportSection(cubeOf(z)) },
      { label: 'Capture Zone', icon: 'layers', onSelect: () => captureZone(z) },
      '-',
      { label: 'Remove zone (keeps the messages)', icon: 'close', onSelect: () => removeZone(z) },
    ]);
  }
  const patchZone = (id, p) => save({ zones: (free().zones || []).map((z) => (z.id === id ? { ...z, ...p } : z)) });
  async function renameZone(z) { const n = await promptDialog('Zone name', { value: z.name, maxLength: 80 }); if (n?.trim()) patchZone(z.id, { name: n.trim() }); }
  function removeZone(z) { save({ zones: (free().zones || []).filter((q) => q.id !== z.id) }); toast(`“${z.name}” removed — what was inside stays where it is.`, { ms: 2000 }); }
  function moveZone(e, node, z) {
    const start = local(e);
    let moved = false, at = null;
    // everything that touches the zone travels with it (as a Blueprint frame carries its contents)
    const mem = membersOf(z);
    const f0 = free();
    const mWraps = [...mem.msgs].filter((id) => f0.pos[id]).map((id) => ({ id, n: items.get(id)?.closest('.vr-fv-item'), p: f0.pos[id] })).filter((q) => q.n);
    const cMoves = [...mem.cards].map((id) => ({ id, n: cardEls.get(id), c: f0.cards.find((c) => c.id === id) })).filter((q) => q.n && q.c);
    track((ev) => {
      const p = local(ev);
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 3) return;
      moved = true;
      at = { x: Math.round(z.x + p.x - start.x), y: clampY(z.y + p.y - start.y) };
      const dx = at.x - z.x, dy = at.y - z.y;
      node.style.left = `${at.x}px`; node.style.top = `${at.y}px`;
      for (const q of mWraps) { q.n.style.left = `${q.p.x + dx}px`; q.n.style.top = `${Math.max(0, q.p.y + dy)}px`; }
      for (const q of cMoves) { q.n.style.left = `${q.c.x + dx}px`; q.n.style.top = `${Math.max(0, q.c.y + dy)}px`; }
      draw();
      autoScroll(ev);
    }, () => {
      if (!moved || !at) return;
      eatClick();
      const dx = at.x - z.x, dy = at.y - z.y;
      const f = free();
      const pos = { ...f.pos };
      for (const q of mWraps) pos[q.id] = { x: Math.round(q.p.x + dx), y: Math.round(Math.max(0, q.p.y + dy)) };
      const ids = new Set(cMoves.map((q) => q.id));
      save({
        pos,
        cards: f.cards.map((c) => (ids.has(c.id) ? { ...c, x: Math.round(c.x + dx), y: Math.round(Math.max(0, c.y + dy)) } : c)),
        zones: (f.zones || []).map((q) => (q.id === z.id ? { ...q, ...at, members: undefined } : q)),
      });
    });
  }
  function sizeZone(e, node, z, dir) {
    const start = local(e);
    let r = zoneRect(z);
    track((ev) => {
      const p = local(ev);
      const dx = p.x - start.x, dy = p.y - start.y;
      let { x: nx, y: ny, w: nw, h: nh } = zoneRect(z);
      if (dir.includes('e')) nw = z.w + dx;
      if (dir.includes('s')) nh = z.h + dy;
      if (dir.includes('w')) { nw = z.w - dx; nx = z.x + dx; }
      if (dir.includes('n')) { nh = z.h - dy; ny = z.y + dy; }
      if (nw < 60) { if (dir.includes('w')) nx -= 60 - nw; nw = 60; }
      if (nh < 40) { if (dir.includes('n')) ny -= 40 - nh; nh = 40; }
      r = { x: Math.round(nx), y: clampY(ny), w: Math.round(nw), h: Math.round(nh) };
      Object.assign(node.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      autoScroll(ev);
    }, () => patchZone(z.id, { ...r, members: undefined }));
  }
  function startZone(e) {
    const a = local(e);
    const live = h('div', { class: 'vr-zone is-live', style: { '--zc': zoneColor((free().zones || []).length) } });
    let r = null;
    track((ev) => {
      const p = local(ev);
      r = { x: Math.round(Math.min(a.x, p.x)), y: clampY(Math.min(a.y, p.y)), w: Math.round(Math.abs(p.x - a.x)), h: Math.round(Math.abs(p.y - a.y)) };
      if (!live.isConnected) zoneLayer.append(live);
      Object.assign(live.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      autoScroll(ev);
    }, async (ev, how) => {
      live.remove();
      if (how !== 'up' || !r || r.w < 24 || r.h < 24) { setTool('move'); return; }
      const n = (free().zones || []).length;
      const z = { id: uid(), name: `Zone ${n + 1}`, color: zoneColor(n), ...r };
      save({ zones: [...(free().zones || []), z] });
      setTool('move');
      const name = await promptDialog('Name this zone', { value: z.name, maxLength: 80, ok: 'Name it' });
      if (name?.trim() && name.trim() !== z.name) patchZone(z.id, { name: name.trim() });
    });
  }
  // The section as a cube: every member in full (even the part outside the border), the layout, and the
  // connectors between included items.
  function cubeOf(z) {
    const mem = membersOf(z);
    const f = free();
    const raw = [];
    for (const id of mem.msgs) {
      const r = rectOf(id); const m = (x.notes || []).find((q) => q.id === id);
      if (r && m) raw.push({ id, kind: 'msg', ...r, text: m.text || '', files: m.files || [], name: m.name || '', by: m.by || null, ts: m.ts, raw: m });
    }
    for (const id of mem.cards) {
      const r = itemRect('cards', id); const c = f.cards.find((q) => q.id === id);
      if (r && c) raw.push({ id, kind: c.kind || 'note', ...r, text: c.text || '', path: c.path || null, raw: c });
    }
    const minX = Math.min(z.x, ...raw.map((q) => q.x)), minY = Math.min(z.y, ...raw.map((q) => q.y));
    const maxX = Math.max(z.x + z.w, ...raw.map((q) => q.x + q.w)), maxY = Math.max(z.y + z.h, ...raw.map((q) => q.y + q.h));
    const pad = 16;
    const ids = new Set(raw.map((q) => q.id));
    const content = {
      w: Math.round(maxX - minX + pad * 2), h: Math.round(maxY - minY + pad * 2),
      items: raw.map((q) => ({ ...q, x: Math.round(q.x - minX + pad), y: Math.round(q.y - minY + pad), w: Math.round(q.w), h: Math.round(q.h) })),
      links: (f.links || []).filter((l) => ids.has(l.a) && ids.has(l.b)).map((l) => ({ a: l.a, b: l.b, arrow: l.arrow !== false, ...(l.side ? { side: true } : {}) })),
    };
    return { id: uid(), name: z.name, color: z.color, at: Date.now(), content, from: { zone: z.id } };
  }
  function presentZone(z) {
    const cube = cubeOf(z);
    cube.seq = z.seq || null;
    present(cube, { onSaveSeq: (seq) => patchZone(z.id, { seq }) });
  }
  async function captureZone(z) {
    if (!o.capture) return;
    const cube = cubeOf(z);
    if (!cube.content.items.length && !(await confirmDialog(`Capture “${z.name}”?`, 'Nothing touches this zone yet — the cube will be empty.', { ok: 'Capture', danger: false }))) return;
    const msgs = cube.content.items.filter((q) => q.kind === 'msg').map((q) => q.id);
    const cardIds = new Set(cube.content.items.filter((q) => q.kind !== 'msg').map((q) => q.id));
    const all = new Set(cube.content.items.map((q) => q.id));
    const f = free();
    const patch = {
      zones: (f.zones || []).filter((q) => q.id !== z.id),
      cards: f.cards.filter((c) => !cardIds.has(c.id)),
      links: f.links.filter((l) => !all.has(l.a) && !all.has(l.b)),
    };
    clearSel(false);
    try {
      await o.capture(cube, msgs, patch);
      toast(`“${z.name}” is in the Library now.`, { ms: 2400, action: { label: 'Open Library', onClick: () => openLib() } });
    } catch (e) { toast(e?.message || 'The zone couldn’t be captured — nothing was moved.', { tone: 'error', ms: 4000 }); }
  }

  /* embedded cubes: an outlined, view-only section on the canvas */
  function embedEl(em) {
    const cube = o.library?.get().cubes?.find((c) => c.id === em.cube);
    if (!cube) return null;
    const sec = renderSection(cube.content, { color: cube.color, name: cube.name });
    const ctl = h('div', { class: 'vr-embed-ctl' },
      h('button', { type: 'button', class: ['vr-embed-btn', em.edit && 'is-on'], 'aria-pressed': String(!!em.edit), title: em.edit ? 'Edit Mode is on — drag the outline to move it' : 'Edit Mode', onclick: () => patchEmbed(em.id, { edit: !em.edit }) }, icon(em.edit ? 'lockOpen' : 'lock', 12), em.edit ? 'Editing' : 'Edit Mode'),
      h('button', { type: 'button', class: 'vr-embed-btn', title: 'Present', onclick: () => present(cube, { onSaveSeq: (seq) => o.library.patchCube(cube.id, { seq }) }) }, icon('play', 12)),
      h('button', { type: 'button', class: 'vr-embed-btn', title: 'Return to Library', onclick: () => returnEmbed(em) }, icon('layers', 12), 'Return to Library'));
    const n = h('div', { class: ['vr-embed', em.edit && 'is-edit'], 'data-embed': em.id, style: { left: `${em.x}px`, top: `${em.y}px`, '--zc': cube.color } }, sec, ctl);
    n.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.stopPropagation();
      if (!em.edit) return; // view-only: nothing moves
      if (!e.target.closest('.zn-section-name') && !e.target.classList.contains('zn-section')) return; // the outline moves it as one unit
      e.preventDefault();
      const start = local(e); let at = null;
      track((ev) => { const p = local(ev); at = { x: Math.round(em.x + p.x - start.x), y: clampY(em.y + p.y - start.y) }; n.style.left = `${at.x}px`; n.style.top = `${at.y}px`; autoScroll(ev); },
        () => { if (at) { eatClick(); patchEmbed(em.id, at); } });
    });
    n.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      menu({ x: e.clientX, y: e.clientY }, [
        { header: cube.name },
        { label: em.edit ? 'Turn Edit Mode off (lock it)' : 'Edit Mode', icon: em.edit ? 'lock' : 'lockOpen', onSelect: () => patchEmbed(em.id, { edit: !em.edit }) },
        { label: 'Open here', icon: 'eye', onSelect: () => openHere(cube) },
        { label: 'Present', icon: 'play', onSelect: () => present(cube, { onSaveSeq: (seq) => o.library.patchCube(cube.id, { seq }) }) },
        '-',
        { label: 'Return to Library', icon: 'layers', onSelect: () => returnEmbed(em) },
      ]);
    });
    return n;
  }
  const patchEmbed = (id, p) => save({ embeds: (free().embeds || []).map((q) => (q.id === id ? { ...q, ...p } : q)) });
  function returnEmbed(em) { save({ embeds: (free().embeds || []).filter((q) => q.id !== em.id) }); toast('Back in the Library — the cube and the conversation around it are kept.', { ms: 2200 }); }
  function embedCube(cube) {
    const c = viewCenter();
    const ex = Math.max(72, Math.min(Math.round(c.x - cube.content.w / 2), visW() - cube.content.w));
    save({ embeds: [...(free().embeds || []), { id: uid(), cube: cube.id, x: ex, y: Math.max(16, Math.round(c.y - cube.content.h / 2)), edit: false }] });
  }
  function openLib() {
    if (!o.library) return;
    openLibrary({ ...o.library, embed: (cube) => embedCube(cube) });
  }
  // Paste section: the copied cube's messages come back onto this canvas (as new messages), with its layout,
  // connectors and a zone around them.
  async function pasteSection(at) {
    const cube = getClip();
    if (!cube || !o.paste) return;
    const c = cube.content;
    const map = new Map(c.items.map((it) => [it.id, uid()]));
    const ox = Math.round(at.x - c.w / 2), oy = Math.max(0, Math.round(at.y - 20));
    const notes = [], pos = {}, size = {}, cards = [];
    for (const it of c.items) {
      const nid = map.get(it.id);
      if (it.kind === 'msg') {
        notes.push({ ...(it.raw || { text: it.text, files: it.files, name: it.name, by: it.by, ts: it.ts }), id: nid });
        pos[nid] = { x: ox + it.x, y: oy + it.y }; size[nid] = { w: it.w, h: it.h };
      } else cards.push({ ...(it.raw || { kind: it.kind, text: it.text, path: it.path }), id: nid, x: ox + it.x, y: oy + it.y, w: it.w, ...(it.kind === 'img' ? { h: it.h } : {}) });
    }
    const f = free();
    const links = (c.links || []).map((l) => ({ id: uid(), a: map.get(l.a), b: map.get(l.b), arrow: l.arrow !== false, ...(l.side ? { side: true } : {}) })).filter((l) => l.a && l.b);
    const zone = { id: uid(), name: cube.name, color: cube.color, x: ox, y: oy, w: c.w, h: c.h };
    await o.paste(notes, { pos: { ...f.pos, ...pos }, size: { ...f.size, ...size }, cards: [...f.cards, ...cards], links: [...f.links, ...links], zones: [...(f.zones || []), zone] });
    toast(`“${cube.name}” pasted.`, { ms: 1800 });
  }

  function editCard(node, id, fresh = null) {
    const text = node.querySelector('.vr-fv-note-text');
    if (!text || text.isContentEditable) return;
    { const z = !fresh && zoneOf(id); if (z) { lockedMsg(z); return; } }
    busy = true; editingText = text;
    node.classList.add('is-editing');
    text.contentEditable = 'true';
    text.focus();
    if (!fresh) document.getSelection()?.selectAllChildren(text);
    const before = text.innerText;
    const done = (keep) => {
      text.removeEventListener('blur', onBlur); text.removeEventListener('keydown', onKey);
      text.contentEditable = 'false';
      node.classList.remove('is-editing');
      busy = false; editingText = null;
      const t = keep ? text.innerText.replace(/\n{3,}/g, '\n\n').trim().slice(0, 2000) : before.trim();
      if (fresh) {
        if (!t) { node.remove(); cardEls.delete(id); setTimeout(() => o.idle?.(), 0); return; }
        save({ cards: [...free().cards, { ...fresh, text: t }] });
        return;
      }
      if (!t) { removeCards([id]); return; }
      if (t !== before.trim()) patchCard(id, { text: t }); else setTimeout(() => o.idle?.(), 0);
    };
    const onBlur = () => done(true);
    const onKey = (e) => {
      e.stopPropagation(); // keep the canvas shortcuts out of your typing
      if (e.key === 'Escape') { e.preventDefault(); text.blur(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); text.blur(); }
    };
    text.addEventListener('blur', onBlur); text.addEventListener('keydown', onKey);
  }

  // Note / Text: click where it goes and start typing. It only saves once you've written something.
  function addCard(at, kind) {
    const w = kind === 'text' ? TEXT_W : NOTE_W;
    const W = wall();
    const c = { id: uid(), kind, x: Math.round(Math.min(at.x - 12, W - w)), y: Math.max(0, Math.round(at.y - 14)), w, text: '' };
    const node = cardEl(c);
    world.append(node);
    setTool('move');
    editCard(node, c.id, c);
  }

  async function addImage(at = null) {
    if (!o.media) return;
    const [f] = await o.media.pick({ multiple: false, accept: 'image/*' });
    if (!f) return;
    let dim = { w: IMG_W, h: IMG_W };
    try {
      const bmp = await createImageBitmap(f);
      dim = { w: IMG_W, h: Math.round(IMG_W * (bmp.height / bmp.width)) || IMG_W };
      bmp.close?.();
    } catch {}
    try {
      const up = await o.media.upload(f);
      const p = at || viewCenter();
      const W = wall();
      const w = Math.min(dim.w, W);
      save({ cards: [...free().cards, { id: uid(), kind: 'img', path: up.path, x: Math.round(Math.min(p.x - w / 2, W - w)), y: Math.max(0, Math.round(p.y - dim.h / 2)), w, h: Math.round(dim.h * (w / dim.w)) }] });
    } catch (e) { toast(e?.message || 'That image didn’t upload.', { tone: 'error' }); }
  }

  /* ---------------- the toolbar: Blueprint's vertical pill ---------------- */
  const flyOpts = () => (innerWidth > 720 ? { side: 'top', align: 'center', gap: 10 } : { side: 'right', align: 'start', gap: 10 }); // Dec 11: the dock is along the bottom (phones keep the old rail)
  function paintTools() {
    const btn = (key, ic, label, fn, extra = {}) => h('button', {
      type: 'button', class: ['bp-tool vr-fv-tool', extra.fly && 'has-fly', (extra.on ?? (key && tool === key)) && 'is-on'],
      'aria-label': label, 'data-tip': label, ...(key || extra.on != null ? { 'aria-pressed': String(!!(extra.on ?? tool === key)) } : {}),
      onclick: (e) => { fn(e.currentTarget); if (!e.currentTarget.classList.contains('has-fly')) scroller.focus({ preventScroll: true }); },
    }, icon(ic, 20));
    const sep = () => h('span', { class: 'bp-tsep' });
    const f = free();
    const laidOut = Object.keys(f.pos || {}).length || (f.links || []).length || (f.shapes || []).length || (f.cards || []).length || (f.ink || []).length;
    const shapeIc = (SHAPES.find((q) => q[0] === lastShape) || SHAPES[0])[1];
    const undoB = btn(null, 'undo', 'Undo (Ctrl+Z)', () => history(true)); undoB.disabled = !hist.undo.length;
    const redoB = btn(null, 'redo', 'Redo (Ctrl+Shift+Z)', () => history(false)); redoB.disabled = !hist.redo.length;
    const resetB = btn(null, 'list', `Everything back to ${home}`, () => resetAll()); resetB.disabled = !laidOut;
    // Nov 27 — the Architect Space toolbar layout: tools in one rail, Undo / Redo in their own pill below.
    tools.classList.add('is-split');
    // Nov 29 — the approved Architect rail, on every Variables canvas: Select, Sticky Note, Text, Arrow, Pen,
    // dashed Area, grouped Shapes, + Insert. Hand is H / hold Space; Lasso, uploads, the Library, the dot grid and
    // the layout resets are in + Insert, so the rail never grows.
    const mainTools = [
      btn('move', 'pointerFill', 'Select (V)', () => setTool('move')),
      btn('note', 'sticky', 'Sticky note (N)', () => setTool('note')),
      btn('text', 'text', 'Text (T)', () => setTool('text')),
      btn('link', lastLink === 'line' ? 'line' : 'arrow', 'Arrow (L)', () => flyFrom('link', 'Arrow (L)', linkFly), { fly: true }),
      btn('pen', lastPen === 'eraser' ? 'eraser' : 'pen', 'Pen (P)', () => flyFrom('pen', 'Pen (P)', penFly), { fly: true }),
      zonesOn ? btn('zone', 'borderBox', 'Area (Z) — draw a named zone', () => setTool('zone')) : btn('lasso', 'borderBox', 'Area select (Q)', () => setTool('lasso')),
      btn('shape', 'shapesGroup', 'Shapes (S)', () => flyFrom('shape', 'Shapes (S)', shapeFly), { fly: true, on: tool === 'shape' }),
      btn(null, 'plus', 'Insert', (a) => insertFly(a, resetB), { fly: true })].filter(Boolean);
    void shapeIc; void sep;
    // Nov 29f: no hide arrow under Undo / Redo — right-click the toolbar → Hide toolbar (the tab brings it back).
    tools.replaceChildren(h('div', { class: 'vr-fv-pill' }, ...mainTools), h('div', { class: 'vr-fv-pill is-hist' }, undoB, redoB));
    paintSelbar();
  }
  function insertFly(anchor, resetB) {
    const row = (ic, label, fn, on) => h('button', { type: 'button', class: ['tool-opt wide', on && 'is-on'], onclick: () => { closeFloating(); fn(); } }, icon(ic, 18), h('span', {}, label));
    popover(anchor, h('div', { class: 'pop' }, h('div', { class: 'opt-col' },
      o.media ? row('image', 'Image (U)', () => addImage()) : null,
      row('embed', 'Video or embed (link)', () => askEmbed()),
      zonesOn && o.library ? row('layers', 'Library — Zone Cubes (B)', () => openLib()) : null,
      zonesOn ? row('lasso', 'Lasso select (Q)', () => setTool('lasso'), tool === 'lasso') : null,
      row('grid', gridOn ? 'Hide dot grid (G)' : 'Show dot grid (G)', () => setGrid(!gridOn), gridOn),
      row('home', 'Back to the start', () => scroller.scrollTo({ left: L * zoom, top: T * zoom, behavior: 'smooth' })),
      resetB.disabled ? null : row('list', `Everything back to ${home}`, () => resetAll()))), flyOpts());
  }
  // Nov 29 — several things selected (Select All too): one box around all of them. Dragging one of its corners
  // resizes every selected object together — sizes and the gaps between them scale by the same amount, so the
  // layout keeps its shape. It's only a selection, not a group: deselect and each one is on its own again.
  function paintGroupBox() {
    world.querySelector(':scope > .vr-fv-gbox')?.remove();
    if (selCount() < 2 || tool !== 'move' || o.preview) return;
    const rs = [];
    for (const id of sel.msgs) { const w0 = items.get(id)?.closest('.vr-fv-item'); const r = w0 ? { x: w0.offsetLeft, y: w0.offsetTop, w: w0.offsetWidth, h: w0.offsetHeight } : rectOf(id); if (r) rs.push(r); }
    for (const id of sel.cards) { const r = itemRect('cards', id); if (r) rs.push(r); }
    for (const q of free().shapes) if (sel.shapes.has(q.id)) { const sh = shapeOf(q); rs.push({ x: sh.x, y: sh.y, w: sh.w || 0, h: sh.h || 0 }); }
    if (rs.length < 2) return;
    const u = { x: Math.min(...rs.map((r) => r.x)), y: Math.min(...rs.map((r) => r.y)) };
    u.w = Math.max(...rs.map((r) => r.x + r.w)) - u.x; u.h = Math.max(...rs.map((r) => r.y + r.h)) - u.y;
    const box = h('div', { class: 'vr-fv-gbox', style: { left: `${u.x - 6}px`, top: `${u.y - 6}px`, width: `${u.w + 12}px`, height: `${u.h + 12}px` } },
      ...['nw', 'ne', 'sw', 'se'].map((d) => {
        const hd = h('i', { class: `vr-fv-gh is-${d}`, style: { cursor: CURSOR[d] }, 'aria-hidden': 'true' });
        hd.addEventListener('pointerdown', (e) => groupResize(e, d, u));
        return hd;
      }));
    world.append(box);
  }
  function groupResize(e, dir, u) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const zoned = lockMap();
    const ax = dir.includes('w') ? u.x + u.w : u.x, ay = dir.includes('n') ? u.y + u.h : u.y; // the opposite corner stays put
    const msgs = [...sel.msgs].filter((id) => !zoned.has(id)).map((id) => { const wrap = pullOut(id); return wrap ? { id, wrap, x0: wrap.offsetLeft, y0: wrap.offsetTop, w0: wrap.offsetWidth, h0: wrap.offsetHeight } : null; }).filter(Boolean);
    const cards = [...sel.cards].filter((id) => !zoned.has(id)).map((id) => ({ id, node: cardEls.get(id) })).filter((c) => c.node).map((c) => {
      const txt = c.node.querySelector('.vr-fv-note-text');
      return { ...c, x0: c.node.offsetLeft, y0: c.node.offsetTop, w0: c.node.offsetWidth, h0: c.node.offsetHeight, txt, fs0: txt ? parseFloat(getComputedStyle(txt).fontSize) || 18 : 0 };
    });
    const shapes = free().shapes.filter((q) => sel.shapes.has(q.id));
    let k = 1;
    track((ev) => {
      const p = local(ev);
      const kx = Math.abs(p.x - ax) / Math.max(1, u.w), ky = Math.abs(p.y - ay) / Math.max(1, u.h);
      k = Math.max(0.2, Math.min(6, Math.max(kx, ky)));
      const X = (v) => Math.round(ax + (v - ax) * k), Y = (v) => Math.round(ay + (v - ay) * k);
      for (const m of msgs) { m.wrap.style.left = `${X(m.x0)}px`; m.wrap.style.top = `${Math.max(0, Y(m.y0))}px`; applySize(m.wrap, { w: Math.round(m.w0 * k), h: Math.round(m.h0 * k) }); }
      for (const c of cards) {
        c.node.style.left = `${X(c.x0)}px`; c.node.style.top = `${Math.max(0, Y(c.y0))}px`; c.node.style.width = `${Math.round(c.w0 * k)}px`;
        if (c.node.classList.contains('is-img')) c.node.style.height = `${Math.round(c.h0 * k)}px`; else c.node.style.minHeight = `${Math.round(c.h0 * k)}px`;
        if (c.txt) c.txt.style.fontSize = `${Math.round(c.fs0 * k * 10) / 10}px`;
      }
      shapeLive = new Map(shapes.map((q) => [q.id, { ...q, x: X(q.x), y: Y(q.y), w: Math.round((q.w || 0) * k), h: Math.round((q.h || 0) * k) }]));
      autoScroll(ev);
      size(); draw();
    }, () => {
      const live = shapeLive; shapeLive = null;
      if (Math.abs(k - 1) < 0.005) { draw(); return; }
      eatClick();
      const X = (v) => Math.round(ax + (v - ax) * k), Y = (v) => Math.max(0, Math.round(ay + (v - ay) * k));
      const pos = { ...free().pos }, sz = { ...free().size };
      for (const m of msgs) { pos[m.id] = { x: X(m.x0), y: Y(m.y0) }; sz[m.id] = { w: Math.round(m.w0 * k), h: Math.round(m.h0 * k) }; }
      const at = new Map(cards.map((c) => [c.id, c]));
      save({
        pos, size: sz,
        cards: free().cards.map((c) => {
          const q = at.get(c.id); if (!q) return c;
          const out = { ...c, x: X(q.x0), y: Y(q.y0), w: Math.round(q.w0 * k) };
          if (q.node.classList.contains('is-img') || c.h) out.h = Math.round(q.h0 * k);
          if (q.txt) out.fs = Math.round(q.fs0 * k * 10) / 10;
          return out;
        }),
        shapes: free().shapes.map((q) => live?.get(q.id) || q),
      });
    });
  }
  function paintSelbar() {
    paintGroupBox();
    const n = selCount();
    stage.classList.toggle('has-sel', !!n);
    if (!n) { selbar.replaceChildren(); return; }
    const b = (ic, label, fn, cls) => h('button', { type: 'button', class: ['vr-fv-sb', cls], 'aria-label': label, 'data-tip': label, 'data-tip-pos': 'top', onclick: fn }, icon(ic, 15));
    selbar.replaceChildren(...[
      h('span', { class: 'vr-fv-count', title: `${n} selected` }, String(n)),
      sel.msgs.size ? b('list', `Back to ${home}`, () => unpinSel()) : null,
      !o.remove && !(sel.cards.size + sel.shapes.size) ? null : b('trash', 'Clear selected (Delete)', () => deleteSel(), 'is-danger'),
      b('close', 'Deselect (Esc)', () => clearSel())].filter(Boolean));
  }
  // Picking a tool repaints the rail, so its options open from the fresh button.
  function flyFrom(t, label, fly) {
    setTool(t);
    const a = [...tools.querySelectorAll('.bp-tool')].find((b) => b.getAttribute('aria-label') === label);
    if (a) fly(a);
  }
  function shapeFly(anchor) {
    const grid = h('div', { class: 'shape-grid' }, SHAPES.map(([k, ic, name]) => h('button', {
      type: 'button', class: ['tool-opt', lastShape === k && 'is-on'], 'aria-label': name, title: name,
      onclick: () => { lastShape = k; setTool('shape'); closeFloating(); },
    }, icon(ic, 20))));
    popover(anchor, h('div', { class: 'pop' }, h('div', { class: 'pop-label' }, 'Shapes — drag on the canvas'), grid), flyOpts());
  }
  function linkFly(anchor) {
    const opt = (v, ic, label) => h('button', { type: 'button', class: ['tool-opt wide', lastLink === v && 'is-on'], onclick: () => { lastLink = v; setTool('link'); closeFloating(); } }, icon(ic, 18), h('span', {}, label));
    popover(anchor, h('div', { class: 'pop' },
      h('div', { class: 'pop-label' }, `Drag from one ${noun} to another to connect`),
      h('div', { class: 'opt-col' }, opt('arrow', 'arrow', 'Arrow'), opt('line', 'line', 'Line'), opt('side', 'layers', 'Show alongside (Present)'))), flyOpts());
  }
  function penFly(anchor) {
    const opt = (v, ic, label) => h('button', { type: 'button', class: lastPen === v ? 'is-on' : null, 'aria-label': label, title: label, onclick: () => { lastPen = v; setTool('pen'); closeFloating(); } }, icon(ic, 16), h('span', {}, label));
    popover(anchor, h('div', { class: 'pop' },
      h('div', { class: 'seg seg-sm' }, opt('pen', 'pen', 'Pen'), opt('eraser', 'eraser', 'Eraser')),
      h('p', { class: 'pop-note' }, lastPen === 'eraser' ? 'Drag over drawings, links, shapes and notes to erase them.' : 'Draw anywhere on the canvas.')), flyOpts());
  }
  // Nov 28: while drawing Show alongside links, a banner says so — Done leaves linking mode (links stay; they
  // aren't drawn outside it).
  const sideBanner = h('div', { class: 'vr-fv-sidebanner', role: 'status', hidden: true },
    icon('layers', 15), h('span', {}, h('b', {}, 'Linking mode'), ' — click a message, then what Present should show alongside it.'),
    h('button', { type: 'button', class: 'btn btn-primary sm', onclick: () => setTool('move') }, 'Done'));
  stage.append(sideBanner);
  function setTool(t) {
    tool = lastTool = t;
    board.dataset.tool = t === 'pen' && lastPen === 'eraser' ? 'erase' : t;
    scroller.dataset.tool = t;
    sideBanner.hidden = !(t === 'link' && lastLink === 'side');
    paintTools();
    if (flow) { try { draw(); } catch {} } // Show alongside links appear only while linking
  }
  function selectAll() {
    const f = free();
    clearSel(false);
    for (const id of Object.keys(f.pos || {})) if (items.has(id)) sel.msgs.add(id);
    for (const c of f.cards) sel.cards.add(c.id);
    for (const q of f.shapes) sel.shapes.add(q.id);
    paintSel();
    if (selCount() && tool !== 'move') setTool('move');
  }
  // Arrow keys nudge what's selected (Shift = 10px), one undo step per press — as on the Blueprint.
  function nudge(key, step) {
    const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[key] || [0, 0];
    const f = free(), W = wall();
    const mv = (o2, w = 0) => ({ ...o2, x: Math.round(Math.min(o2.x + dx, W - w)), y: Math.round(Math.max(0, o2.y + dy)) });
    const pos = { ...f.pos };
    const zm = lockMap();
    for (const id of sel.msgs) if (pos[id] && !zm.has(id)) pos[id] = mv(pos[id], rectOf(id)?.w || 0);
    save({
      pos,
      cards: f.cards.map((c) => (sel.cards.has(c.id) && !zm.has(c.id) ? mv(c, c.w || 0) : c)),
      shapes: f.shapes.map((q) => (sel.shapes.has(q.id) ? mv(q, q.w || 0) : q)),
    });
  }
  function zoomAtCentre(z) { const r = scroller.getBoundingClientRect(); zoomTo(z, r.left + r.width / 2, r.top + r.height / 2); }
  function setGrid(on) { gridOn = on; store.set('vr.fv.grid', on); board.classList.toggle('has-grid', on); paintTools(); }
  function setRail(on) {
    railOff = !on; store.set('vr.fv.rail.off', railOff);
    stage.classList.toggle('is-rail-off', railOff);
    closeFloating();
    requestAnimationFrame(() => { size(); draw(); });
  }

  // Dec 3 — Kami knows what's selected here: each object's identity and type, in this Variable.
  function reportSel() {
    const f = free();
    const typeOfCard = (c) => { const k = kindOf(c); return k === 'note' ? 'Note' : k === 'text' ? 'Text' : k === 'img' ? 'Image' : k === 'embed' ? (c.provider === 'YouTube' ? 'YouTube embed' : 'Embed') : k === 'video' ? 'Video' : k === 'link' ? 'Link' : 'Object'; };
    const items = [
      ...[...sel.cards].map((id) => f.cards.find((c) => c.id === id)).filter(Boolean).map((c) => ({ type: typeOfCard(c), id: c.id, text: String(c.text || c.title || '').slice(0, 2000), url: c.url || null, chat: x.name, entryId: x.id })),
      ...[...sel.msgs].map((id) => (x.notes || []).find((m) => m.id === id)).filter(Boolean).map((m) => ({ type: 'Message', id: m.id, text: String(m.text || '').slice(0, 2000), chat: x.name, entryId: x.id })),
    ];
    setActive('variables', x.name, items);
  }
  function reportZone(z) {
    const f = free(); const m = membersOf(z);
    const parts = [...[...m.cards].map((id) => f.cards.find((c) => c.id === id)?.text), ...[...m.msgs].map((id) => (x.notes || []).find((n) => n.id === id)?.text)].filter(Boolean);
    setActive('variables', x.name, [{ type: 'Zone', id: z.id, name: z.name || 'Zone', text: parts.join('\n').slice(0, 3000), chat: x.name, entryId: x.id }]);
  }
  function paintSel() {
    { const lm = lockMap(); if (lm.size) { for (const id of [...sel.msgs]) if (lm.has(id)) sel.msgs.delete(id); for (const id of [...sel.cards]) if (lm.has(id)) sel.cards.delete(id); } } // locked zone contents never select
    if (!o.preview) reportSel();
    for (const [id, row] of items) row.classList.toggle('is-fv-picked', sel.msgs.has(id));
    for (const [id, node] of cardEls) node.classList.toggle('is-picked', sel.cards.has(id));
    for (const g of svg.querySelectorAll('[data-shape]')) g.classList.toggle('is-picked', sel.shapes.has(g.dataset.shape));
    paintSelbar();
  }
  function toggleSel(kind, id) { if (sel[kind].has(id)) sel[kind].delete(id); else sel[kind].add(id); paintSel(); }
  function selectOnly(kind, id) { clearSel(false); sel[kind].add(id); paintSel(); }
  function clearSel(paint = true) { sel.msgs.clear(); sel.cards.clear(); sel.shapes.clear(); if (paint) paintSel(); }
  function selItems() {
    return [
      sel.msgs.size ? { label: `Back to ${home} (${sel.msgs.size})`, icon: 'list', onSelect: unpinSel } : null,
      o.remove || sel.cards.size + sel.shapes.size ? { label: `Clear ${o.remove ? selCount() : sel.cards.size + sel.shapes.size} selected`, icon: 'trash', danger: true, kbd: 'Del', onSelect: deleteSel } : null,
    ].filter(Boolean);
  }
  function unpinSel() {
    const pos = { ...free().pos }, sz = { ...free().size };
    for (const id of sel.msgs) { delete pos[id]; delete sz[id]; }
    save({ pos, size: sz });
  }
  async function deleteSel() {
    // Protected (zoned) items are never deleted, batch or not.
    const zm = lockMap();
    const held = [...sel.msgs, ...sel.cards].filter((id) => zm.has(id));
    if (held.length) { held.forEach((id) => { sel.msgs.delete(id); sel.cards.delete(id); }); lockedMsg(zm.get(held[0])); paintSel(); if (!selCount()) return; }
    // Where items can't be deleted from here (tiles and variables), Delete clears only notes and shapes.
    const msgs = o.remove ? [...sel.msgs] : [];
    if (!o.remove && !(sel.cards.size + sel.shapes.size)) return;
    if (msgs.length && !(await confirmDialog(`Delete ${msgs.length} ${noun}${msgs.length === 1 ? '' : 's'}?`, `${msgs.length === 1 ? 'It leaves' : 'They leave'} the chat too, not just free view.`))) return;
    const gone = new Set([...sel.cards]);
    const patch = {
      cards: free().cards.filter((c) => !gone.has(c.id)),
      shapes: free().shapes.filter((c) => !sel.shapes.has(c.id)),
      links: free().links.filter((l) => !gone.has(l.a) && !gone.has(l.b)),
    };
    clearSel(false);
    if (msgs.length) o.remove(msgs, patch); else save(patch);
  }

  /* ---------------- geometry ---------------- */
  const scaleOf = () => { const r = board.getBoundingClientRect(); return r.width / (board.offsetWidth || 1) || 1; };
  function local(e) {
    const r = world.getBoundingClientRect(), k = scaleOf();
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  }
  // Nov 22 — the borders match reality.
  //  · Outside a chat (the object-level grid) there is no chat panel, so there's no wall: the canvas runs
  //    to its true edge and grows to the right as well as the left.
  //  · Inside a chat the wall is the chat's right edge at every zoom: it's worked out in board space from
  //    the visible width, so zooming out can't let anything slide past it.
  const openRight = true; // Dec 4: no wall in chats either — the canvas is open on every side (was !!o.openRight)
  // Nov 26: the wall no longer moves with zoom. It used to be "what's visible ÷ zoom", so zooming in pulled
  // the wall left, squeezed the column and pushed objects in to fit — and the layout stayed rearranged after
  // zooming back out. Now zoom only changes what you see; objects keep their places and go off-screen,
  // and you pan to reach them. Only dragging an object changes where it's saved.
  const visW = () => Math.max(1, Math.floor(scroller.clientWidth || 1));
  const fitOf = () => (o.autoFit && scroller.clientWidth ? Math.min(2.4, Math.max(1, scroller.clientWidth / o.autoFit)) : 1);
  function applyFit() {
    if (!o.autoFit) return;
    const k = fitOf();
    if (Math.abs(k - fitK) < 0.01) return;
    const keep = { left: scroller.scrollLeft / zoom - L, top: scroller.scrollTop / zoom - T };
    fitK = k;
    zoom = Math.min(ZMAX * fitK, Math.max(ZMIN, userZ * fitK));
    fitSizer(); size(); draw();
    scroller.scrollLeft = (keep.left + L) * zoom; scroller.scrollTop = (keep.top + T) * zoom;
  }
  const wall = () => (openRight ? Infinity : visW()); // the right edge nothing passes
  function viewCenter() {
    return { x: (scroller.scrollLeft + scroller.clientWidth / 2) / zoom - L, y: (scroller.scrollTop + scroller.clientHeight / 2) / zoom - T };
  }
  function rectOf(id) {
    const card = cardEls.get(id);
    const el = card || items.get(id);
    if (!el?.isConnected) return null;
    const b = card ? el : el.querySelector(BUBBLE) || el;
    const r = b.getBoundingClientRect(), wr = world.getBoundingClientRect(), k = scaleOf();
    return { x: (r.left - wr.left) / k, y: (r.top - wr.top) / k, w: r.width / k, h: r.height / k };
  }
  const shapeOf = (sh) => shapeLive?.get(sh.id) || sh;
  // The wall stays put at the column's right edge; the canvas grows left (and down) to hold everything.
  function size() {
    if (!flow) return;
    const V = openRight ? Math.max(1, Math.floor(visW() / fitK)) : visW();
    flow.style.width = `${V}px`;
    const nodes = [...world.querySelectorAll('.vr-fv-item, .vr-fv-note')];
    // Anything sitting past the wall (an older layout, or a narrower chat) is shown against it.
    if (!openRight) {
      for (const n of nodes) {
        const w = Math.min(n.offsetWidth, V);
        if (n.offsetLeft + w > V) n.style.left = `${V - w}px`;
      }
    }
    let minX = 0, maxX = 0, minY = 0, hgt = 0;
    for (const n of nodes) { minX = Math.min(minX, n.offsetLeft); maxX = Math.max(maxX, n.offsetLeft + n.offsetWidth); minY = Math.min(minY, n.offsetTop); hgt = Math.max(hgt, n.offsetTop + n.offsetHeight); }
    for (const k of free().ink) for (const [px, py] of k.pts) { minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); hgt = Math.max(hgt, py); }
    for (const raw of free().shapes) { const sh = shapeOf(raw); minX = Math.min(minX, sh.x); maxX = Math.max(maxX, sh.x + sh.w); minY = Math.min(minY, sh.y); hgt = Math.max(hgt, sh.y + sh.h); }
    for (const n of world.querySelectorAll('.vr-zone, .vr-embed')) { minX = Math.min(minX, n.offsetLeft); maxX = Math.max(maxX, n.offsetLeft + n.offsetWidth); minY = Math.min(minY, n.offsetTop); hgt = Math.max(hgt, n.offsetTop + n.offsetHeight); }
    hgt = Math.max(hgt, flow.offsetHeight);
    cBot = hgt;
    cBox = { x0: minX, y0: minY, x1: Math.max(flow.offsetWidth, maxX, minX + 1), y1: Math.max(hgt, minY + 1) };
    // Dec 4: open on every side — at least a screenful of canvas past the content each way (more after panning there).
    const P = padV();
    const W = Math.max(V, flow.offsetWidth, Math.ceil(maxX)) + P + ext.r;
    hgt = Math.ceil(Math.max(hgt + P + ext.b, scroller.clientHeight / zoom));
    const nextL = Math.ceil(-minX + LEFT_PAD + P + ext.l);
    const nextT = Math.ceil(-minY + P + ext.t);
    if (nextL !== L) {
      const d = nextL - L;
      L = nextL;
      world.style.left = `${L}px`;
      board.style.width = `${W + L}px`;
      fitSizer(W + L, hgt + T);
      scroller.scrollLeft += d * zoom; // the view stays where it was while the canvas grows left
    } else board.style.width = `${W + L}px`;
    if (nextT !== T) {
      const d = nextT - T;
      T = nextT;
      world.style.top = `${T}px`;
      board.style.height = `${hgt + T}px`;
      fitSizer(W + L, hgt + T);
      scroller.scrollTop += d * zoom; // …and while it grows upward
    }
    board.style.height = `${hgt + T}px`;
    board.style.backgroundPosition = `${L}px ${T}px`; // the dot grid stays put under the objects
    fitSizer(W + L, hgt + T);
    world.style.height = `${hgt}px`;
    svg.setAttribute('width', W); svg.setAttribute('height', hgt);
    tools.classList.toggle('is-scroll', tools.scrollHeight > stage.clientHeight - 16); // short panels: the rail scrolls
  }

  // Edge-to-edge curve between two boxes.
  function curve(a, b) {
    const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const dx = cb.x - ca.x, dy = cb.y - ca.y;
    const side = (r, c, ux, uy) => (Math.abs(ux) * r.h > Math.abs(uy) * r.w
      ? { x: c.x + Math.sign(ux) * r.w / 2, y: c.y, nx: Math.sign(ux), ny: 0 }
      : { x: c.x, y: c.y + Math.sign(uy) * r.h / 2, nx: 0, ny: Math.sign(uy) });
    const p = side(a, ca, dx, dy), q = side(b, cb, -dx, -dy);
    const d = Math.max(30, Math.hypot(q.x - p.x, q.y - p.y) / 2.4);
    return { d: `M${p.x},${p.y} C${p.x + p.nx * d},${p.y + p.ny * d} ${q.x + q.nx * d},${q.y + q.ny * d} ${q.x},${q.y}`, end: q, from: { x: q.x + q.nx * d, y: q.y + q.ny * d } };
  }
  const head = (tip, from, sz = 9) => {
    const a = Math.atan2(tip.y - from.y, tip.x - from.x), w = 0.45;
    return `M${tip.x - sz * Math.cos(a - w)},${tip.y - sz * Math.sin(a - w)} L${tip.x},${tip.y} L${tip.x - sz * Math.cos(a + w)},${tip.y - sz * Math.sin(a + w)}`;
  };
  const smooth = (pts) => {
    if (pts.length < 3) return pts.length ? `M${pts.map((p) => p.join(',')).join(' L')}` : '';
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
      d += ` Q${x1},${y1} ${(x1 + x2) / 2},${(y1 + y2) / 2}`;
    }
    const [lx, ly] = pts[pts.length - 1];
    return `${d} L${lx},${ly}`;
  };
  function shapeSvg(sh, cls) {
    const w = Math.max(1, sh.w), hh = Math.max(1, sh.h);
    if (sh.kind === 'ring') return s('ellipse', { class: cls, cx: sh.x + w / 2, cy: sh.y + hh / 2, rx: w / 2, ry: hh / 2 });
    if (sh.kind === 'diamond') return s('path', { class: `${cls} is-fill`.trim(), d: `M${sh.x + w / 2},${sh.y} L${sh.x + w},${sh.y + hh / 2} L${sh.x + w / 2},${sh.y + hh} L${sh.x},${sh.y + hh / 2} Z` });
    if (sh.kind === 'triangle') return s('path', { class: `${cls} is-fill`.trim(), d: `M${sh.x + w / 2},${sh.y} L${sh.x + w},${sh.y + hh} L${sh.x},${sh.y + hh} Z` });
    return s('rect', { class: cls, x: sh.x, y: sh.y, width: w, height: hh, rx: 12, ry: 12 });
  }

  function draw(live = null) {
    if (selCount() > 1) queueMicrotask(paintGroupBox);
    const f = free();
    const out = [];
    for (const raw of f.shapes) {
      const sh = shapeOf(raw);
      out.push(s('g', { class: ['vr-fv-shape', sel.shapes.has(sh.id) && 'is-picked'].filter(Boolean).join(' '), 'data-shape': sh.id }, shapeSvg(sh, 'hit'), shapeSvg(sh, '')));
    }
    for (const l of f.links) {
      if (l.side && tool !== 'link') continue; // Show alongside: hidden once you're done linking
      const a = rectOf(l.a), b = rectOf(l.b);
      if (!a || !b) continue;
      const c = curve(a, b);
      out.push(s('g', { class: 'vr-fv-link', 'data-link': l.id },
        s('path', { class: 'hit', d: c.d }),
        s('path', { d: c.d }),
        l.arrow === false ? null : s('path', { d: head(c.end, c.from, 7) })));
    }
    for (const k of f.ink) {
      const d = smooth(k.pts);
      const n = k.pts.length;
      const tipFrom = n > 4 ? k.pts[n - 5] : k.pts[0];
      out.push(s('g', { class: 'vr-fv-ink', 'data-ink': k.id },
        s('path', { class: 'hit', d }),
        s('path', { d }),
        k.arrow && n > 1 ? s('path', { d: head({ x: k.pts[n - 1][0], y: k.pts[n - 1][1] }, { x: tipFrom[0], y: tipFrom[1] }, 11) }) : null));
    }
    if (live) out.push(live);
    svg.replaceChildren(...out);
  }

  /* ---------------- save ---------------- */
  function save(p, { record = true } = {}) {
    if (record) { hist.undo.push(JSON.parse(JSON.stringify(free()))); if (hist.undo.length > 60) hist.undo.shift(); hist.redo.length = 0; }
    o.save({ ...free(), ...p, on: true });
  }
  function history(back) {
    const from = back ? hist.undo : hist.redo, to = back ? hist.redo : hist.undo;
    const snap = from.pop();
    if (!snap) return;
    to.push(JSON.parse(JSON.stringify(free())));
    clearSel(false);
    save(snap, { record: false });
  }
  function resetAll() {
    clearSel(false);
    save({ pos: {}, size: {}, links: [], shapes: [], cards: [], ink: [] });
  }
  function unpin(id) { const pos = { ...free().pos }, sz = { ...free().size }; delete pos[id]; delete sz[id]; save({ pos, size: sz }); }

  // One pointer-drag helper: move(ev) on every move, up(ev, how) once at the end.
  function track(move, up) {
    busy = true;
    const mv = (ev) => move(ev);
    const end = (ev) => {
      window.removeEventListener('pointermove', mv, true);
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
      busy = false;
      up(ev, ev.type === 'pointerup' ? 'up' : 'cancel');
      setTimeout(() => o.idle?.(), 0);
    };
    window.addEventListener('pointermove', mv, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
  }
  // After a drag, the click that ends it must not open what it landed on.
  function eatClick() {
    const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', eat, true), 0);
  }

  // Pull a column message out onto the canvas, right where it is — its slot stays put.
  function pullOut(id) {
    const row = items.get(id);
    if (!row) return null;
    let wrap = row.closest('.vr-fv-item');
    if (wrap) return wrap;
    const r0 = rectOf(id);
    const rr = row.getBoundingClientRect(), wr = world.getBoundingClientRect(), k = scaleOf();
    row.before(ghost(row.cloneNode(true)));
    wrap = itemWrap(id, { x: Math.round((rr.left - wr.left) / k), y: Math.max(0, Math.round((rr.top - wr.top) / k)) }, null);
    world.append(wrap);
    wrap.prepend(row);
    if (r0 && o.lockRatio) applySize(wrap, null);
    return wrap;
  }
  const clampX = (xx, w) => Math.round(Math.min(xx, wall() - w)); // the wall on the right; open on the left
  const clampY = (yy) => Math.max(0, Math.round(yy));

  /* ---------------- grab anything, anywhere, and drag it ---------------- */
  function dragMsg(e, id) {
    const row = items.get(id);
    if (!row) return;
    const start = local(e);
    let wrap = row.closest('.vr-fv-item');
    let k0 = wrap ? { x: wrap.offsetLeft, y: wrap.offsetTop } : null;
    let moved = false, at = null;
    track((ev) => {
      const p = local(ev);
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 4) return;
      if (!moved) {
        moved = true;
        if (!wrap) { wrap = pullOut(id); k0 = { x: wrap.offsetLeft, y: wrap.offsetTop }; }
        wrap.classList.add('is-held');
      }
      at = { x: clampX(k0.x + p.x - start.x, wrap.offsetWidth), y: clampY(k0.y + p.y - start.y) };
      wrap.style.left = `${at.x}px`; wrap.style.top = `${at.y}px`;
      autoScroll(ev);
      size(); draw();
    }, (ev, how) => {
      wrap?.classList.remove('is-held');
      if (moved && at) { eatClick(); save({ pos: { ...free().pos, [id]: at } }); }
      else if (how === 'up') selectOnly('msgs', id); // a plain click selects it (and still does its own thing)
    });
  }

  function dragCard(e, node, id) {
    const start = local(e);
    const k0 = { x: node.offsetLeft, y: node.offsetTop };
    let moved = false, at = null;
    track((ev) => {
      const p = local(ev);
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 4) return;
      if (!moved) { moved = true; node.classList.add('is-held'); }
      at = { x: clampX(k0.x + p.x - start.x, node.offsetWidth), y: clampY(k0.y + p.y - start.y) };
      node.style.left = `${at.x}px`; node.style.top = `${at.y}px`;
      autoScroll(ev);
      size(); draw();
    }, (ev, how) => {
      node.classList.remove('is-held');
      if (moved && at) { eatClick(); patchCard(id, at); }
      else if (how === 'up') selectOnly('cards', id);
    });
  }

  function dragShape(e, id) {
    const sh0 = free().shapes.find((q) => q.id === id);
    if (!sh0) return;
    e.preventDefault(); e.stopPropagation();
    const start = local(e);
    let moved = false;
    track((ev) => {
      const p = local(ev);
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 3) return;
      moved = true;
      shapeLive = new Map([[id, { ...sh0, x: clampX(sh0.x + p.x - start.x, sh0.w), y: clampY(sh0.y + p.y - start.y) }]]);
      autoScroll(ev);
      size(); draw();
    }, (ev, how) => {
      const done = shapeLive?.get(id);
      shapeLive = null;
      if (moved && done) save({ shapes: free().shapes.map((q) => (q.id === id ? done : q)) });
      else { if (how === 'up') selectOnly('shapes', id); draw(); }
    });
  }

  function dragGroup(e) {
    const start = local(e);
    const f = free();
    let moved = false;
    let msgs = []; // { id, wrap, x0, y0 }
    const zoned = lockMap();
    const cards = [...sel.cards].filter((id) => !zoned.has(id)).map((id) => ({ id, node: cardEls.get(id) })).filter((c) => c.node).map((c) => ({ ...c, x0: c.node.offsetLeft, y0: c.node.offsetTop }));
    const shapes = f.shapes.filter((q) => sel.shapes.has(q.id));
    let dx = 0, dy = 0;
    track((ev) => {
      const p = local(ev);
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < 4) return;
      if (!moved) {
        moved = true;
        // Column messages come out where they are first, so the group keeps its shape.
        msgs = [...sel.msgs].filter((id) => !zoned.has(id)).map((id) => { const wrap = pullOut(id); return wrap ? { id, wrap, x0: wrap.offsetLeft, y0: wrap.offsetTop } : null; }).filter(Boolean);
        msgs.forEach((m) => m.wrap.classList.add('is-held'));
        cards.forEach((c) => c.node.classList.add('is-held'));
      }
      dx = p.x - start.x; dy = p.y - start.y;
      // The group stops at the wall and the top; the left is open.
      const maxR = Math.max(...msgs.map((m) => m.x0 + m.wrap.offsetWidth), ...cards.map((c) => c.x0 + c.node.offsetWidth), ...shapes.map((q) => q.x + q.w), -Infinity);
      const minY = Math.min(...msgs.map((m) => m.y0), ...cards.map((c) => c.y0), ...shapes.map((q) => q.y), Infinity);
      dx = Math.round(Math.min(dx, wall() - maxR)); dy = Math.round(Math.max(dy, -minY));
      for (const m of msgs) { m.wrap.style.left = `${m.x0 + dx}px`; m.wrap.style.top = `${m.y0 + dy}px`; }
      for (const c of cards) { c.node.style.left = `${c.x0 + dx}px`; c.node.style.top = `${c.y0 + dy}px`; }
      shapeLive = new Map(shapes.map((q) => [q.id, { ...q, x: q.x + dx, y: q.y + dy }]));
      autoScroll(ev);
      size(); draw();
    }, () => {
      msgs.forEach((m) => m.wrap.classList.remove('is-held'));
      cards.forEach((c) => c.node.classList.remove('is-held'));
      const live = shapeLive; shapeLive = null;
      if (!moved) { draw(); return; }
      eatClick();
      const pos = { ...free().pos };
      for (const m of msgs) pos[m.id] = { x: m.x0 + dx, y: m.y0 + dy };
      const cardAt = new Map(cards.map((c) => [c.id, { x: c.x0 + dx, y: c.y0 + dy }]));
      save({
        pos,
        cards: free().cards.map((c) => (cardAt.has(c.id) ? { ...c, ...cardAt.get(c.id) } : c)),
        shapes: free().shapes.map((q) => live?.get(q.id) || q),
      });
    });
  }

  /* ---------------- resize from any edge or corner ---------------- */
  function resizeEl(e, node, dir, { ratio = false, card = false, text = false, done }) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    { const z = zoneOf(node.dataset.card || node.dataset.id); if (z) { lockedMsg(z); return; } }
    const start = local(e);
    const x0 = node.offsetLeft, y0 = node.offsetTop, w0 = node.offsetWidth, h0 = node.offsetHeight;
    const txt = text ? node.querySelector('.vr-fv-note-text') : null;
    const fs0 = txt ? parseFloat(getComputedStyle(txt).fontSize) || 18 : 0;
    const W = wall();
    let r = { x: x0, y: y0, w: w0, h: h0 };
    const corner = dir.length === 2;
    node.classList.add('is-sizing');
    track((ev) => {
      const p = local(ev);
      const dx = p.x - start.x, dy = p.y - start.y;
      let nw = w0, nh = h0;
      if (dir.includes('e')) nw = w0 + dx;
      if (dir.includes('w')) nw = w0 - dx;
      if (dir.includes('s')) nh = h0 + dy;
      if (dir.includes('n')) nh = h0 - dy;
      const keep = corner && (ev.shiftKey ? !ratio : ratio);
      if (keep) { const k = Math.max(nw / w0, nh / h0); nw = w0 * k; nh = h0 * k; }
      // Limits: a minimum size, the top edge, and the wall on the right.
      const maxW = dir.includes('w') ? Infinity : W - x0; // growing left is open; right stops at the wall
      nw = Math.max(MIN_W, Math.min(MAX_W, maxW, nw));
      if (dir.includes('n')) nh = Math.min(nh, y0 + h0);
      nh = Math.max(MIN_H, Math.min(MAX_H, nh));
      if (keep) nh = Math.max(MIN_H, h0 * (nw / w0));
      nw = Math.round(nw); nh = Math.round(nh);
      const nx = dir.includes('w') ? x0 + w0 - nw : x0;
      const ny = dir.includes('n') ? Math.max(0, y0 + h0 - nh) : y0;
      r = { x: Math.round(nx), y: Math.round(ny), w: nw, h: nh };
      if (txt && keep) {
        // The type scales with the box, so the corner drag reads as "make this text bigger".
        r.fs = Math.round(Math.max(8, Math.min(400, fs0 * (nw / w0))) * 10) / 10;
        txt.style.fontSize = `${r.fs}px`;
      } else if (txt) { txt.style.fontSize = `${fs0}px`; delete r.fs; }
      node.style.left = `${r.x}px`; node.style.top = `${r.y}px`;
      if (txt && keep) node.style.minHeight = '';
      if (card) {
        node.style.width = `${nw}px`;
        if (node.classList.contains('is-img')) node.style.height = `${nh}px`;
        else if (!(txt && keep)) { node.style.minHeight = `${nh}px`; node.classList.add('is-sized'); }
      } else applySize(node, { w: nw, h: nh });
      autoScroll(ev);
      size(); draw();
    }, () => {
      node.classList.remove('is-sizing');
      if (r.w !== w0 || r.h !== h0 || r.x !== x0 || r.y !== y0 || r.fs) done(r); else draw();
    });
  }

  function fitSizer(bw = board.offsetWidth, bh = board.offsetHeight) {
    board.style.transform = zoom === 1 ? '' : `scale(${zoom})`;
    sizer.style.width = `${Math.ceil(bw * zoom)}px`;
    sizer.style.height = `${Math.ceil(bh * zoom)}px`;
    stage.style.setProperty('--fv-zoom', String(zoom));
  }
  // Zoom about a point on screen: what's under the pointer stays under the pointer.
  function zoomTo(next, cx, cy) {
    next = Math.min(ZMAX * fitK, Math.max(ZMIN, next));
    if (Math.abs(next - zoom) < 1e-4) return;
    const r = scroller.getBoundingClientRect();
    const ko = r.width / (scroller.offsetWidth || 1) || 1; // the Space's own zoom around us
    const px = (cx - r.left) / ko, py = (cy - r.top) / ko;
    const bx = (scroller.scrollLeft + px) / zoom - L, by = (scroller.scrollTop + py) / zoom - T; // world space
    zoom = next;
    fitSizer();
    size(); draw(); // the room around the content is re-measured at the new zoom
    scroller.scrollLeft = (bx + L) * zoom - px;
    scroller.scrollTop = (by + T) * zoom - py;
    userZ = zoom / fitK;
    store.set(`vr.fv.zoom.${x.id}`, Math.round(userZ * 1000) / 1000);
    paintZoom();
  }
  // A quiet readout while the zoom changes, then it gets out of the way.
  const zoomChip = h('span', { class: 'vr-fv-zoomchip', 'aria-live': 'polite' });
  stage.append(zoomChip);
  let zoomChipT = 0;
  function paintZoom() {
    zoomChip.textContent = `${Math.round((zoom / fitK) * 100)}%`;
    zoomChip.classList.add('is-on');
    clearTimeout(zoomChipT); zoomChipT = setTimeout(() => zoomChip.classList.remove('is-on'), 900);
  }
  scroller.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return; // a trackpad pinch arrives as Ctrl + wheel
    e.preventDefault(); e.stopPropagation();
    const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomTo(zoom * Math.exp(-d * (Math.abs(d) < 40 ? 0.012 : 0.0025)), e.clientX, e.clientY);
  }, { passive: false });
  // Safari's trackpad pinch
  let gz = 1;
  scroller.addEventListener('gesturestart', (e) => { e.preventDefault(); e.stopPropagation(); gz = zoom; });
  scroller.addEventListener('gesturechange', (e) => { e.preventDefault(); e.stopPropagation(); zoomTo(gz * e.scale, e.clientX, e.clientY); });
  scroller.addEventListener('gestureend', (e) => { e.preventDefault(); e.stopPropagation(); });

  /* ---------------- move around: hand tool, middle mouse, or Space + drag ---------------- */
  let spaceHeld = false;
  const onSpace = (e) => {
    if (e.code !== 'Space' || e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    if (!stage.isConnected || !stage.matches(':hover')) return;
    if (e.type === 'keydown') { e.preventDefault(); e.stopPropagation(); if (!spaceHeld) { spaceHeld = true; scroller.classList.add('is-panready'); } }
    else { spaceHeld = false; scroller.classList.remove('is-panready'); }
  };
  window.addEventListener('keydown', onSpace, true);
  window.addEventListener('keyup', onSpace, true);
  // Dec 1n — right-drag pans this canvas once you're inside it (the board hands it over only when this object is
  // the one you clicked into). The pan stays here even if the pointer crosses other things or leaves the canvas;
  // a right-click without dragging still opens the menu.
  scroller.dataset.rpan = '1';
  let rPannedAt = 0;
  scroller.addEventListener('contextmenu', (e) => { if (performance.now() - rPannedAt < 450) { e.preventDefault(); e.stopPropagation(); } }, true);
  scroller.addEventListener('pointerdown', (e) => {
    if (e.button !== 2 || e.pointerType === 'touch' || e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY, l0 = scroller.scrollLeft, t0 = scroller.scrollTop;
    const sr = scroller.getBoundingClientRect();
    const k = sr.width / (scroller.offsetWidth || 1) || 1;
    let moved = false;
    track((ev) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      if (!moved) { moved = true; scroller.classList.add('is-panning'); }
      scroller.scrollLeft = l0 - (ev.clientX - sx) / k;
      scroller.scrollTop = t0 - (ev.clientY - sy) / k;
    }, () => {
      scroller.classList.remove('is-panning');
      if (moved) { rPannedAt = performance.now(); eatClick(); }
    });
  }, true);
  scroller.addEventListener('pointerdown', (e) => {
    // Ctrl + middle mouse, drag: zoom (up/right = in) about where you pressed.
    if (e.button === 1 && (e.ctrlKey || e.metaKey)) {
      e.preventDefault(); e.stopPropagation();
      const sx = e.clientX, sy = e.clientY, z0 = zoom;
      scroller.classList.add('is-zooming');
      track((ev) => zoomTo(z0 * Math.exp(((ev.clientX - sx) - (ev.clientY - sy)) * 0.006), sx, sy), () => { scroller.classList.remove('is-zooming'); eatClick(); });
      return;
    }
    // On the board, the middle button belongs to the workspace (Nov 26: right-drag pans in here instead).
    const onBoard = !!scroller.closest('.el-widget');
    const handy = (e.button === 0 && (tool === 'hand' || spaceHeld)) || (e.button === 1 && !onBoard);
    if (!handy) return;
    e.preventDefault(); e.stopPropagation();
    const sx = e.clientX, sy = e.clientY, l0 = scroller.scrollLeft, t0 = scroller.scrollTop;
    const sr = scroller.getBoundingClientRect();
    const k = sr.width / (scroller.offsetWidth || 1) || 1; // screen px → scroll px (the Space's zoom only)
    let moved = false;
    scroller.classList.add('is-panning');
    track((ev) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      moved = true;
      scroller.scrollLeft = l0 - (ev.clientX - sx) / k;
      scroller.scrollTop = t0 - (ev.clientY - sy) / k;
    }, () => {
      scroller.classList.remove('is-panning');
      if (moved) eatClick(); // a pan never doubles as a click on whatever it ended over
    });
  }, true);
  scroller.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });

  function autoScroll(ev) {
    const r = scroller.getBoundingClientRect(), edge = 36;
    if (ev.clientY > r.bottom - edge) scroller.scrollTop += 14;
    else if (ev.clientY < r.top + edge) scroller.scrollTop -= 14;
    if (ev.clientX > r.right - edge) scroller.scrollLeft += 14;
    else if (ev.clientX < r.left + edge) scroller.scrollLeft -= 14;
  }

  /* ---------------- Select tool: objects, or a selection window on empty space ---------------- */
  board.addEventListener('pointerdown', (e) => {
    // Finish any note being typed first (the drags below hold focus still, so it wouldn't blur itself).
    const ae = document.activeElement;
    if (ae?.isContentEditable && world.contains(ae) && !ae.contains(e.target)) ae.blur();
    if (e.button === 0 && !e.target.closest('input, textarea, select, [contenteditable="true"]') && document.activeElement !== scroller) { scroller.focus({ preventScroll: true }); setTimeout(() => { if (stage.isConnected && !stage.contains(document.activeElement) && !document.querySelector('.dlg-overlay:not(.is-closing), .menu, .popover')) scroller.focus({ preventScroll: true }); }, 0); }
    // Dec 2: a playing embed stops taking the pointer once you press anywhere else
    if (liveCard && !e.target.closest(`[data-card="${CSS.escape(liveCard)}"]`)) setLive(null);
    if (tool !== 'move' || e.button !== 0 || spaceHeld) return;
    // Controls inside an object do their own thing — except a photo / video, which is the object itself
    // (a click still opens it; a drag moves it).
    const ctl = e.target.closest(INTERACTIVE);
    if ((ctl && !ctl.matches('.sc-file')) || e.target.closest('[data-shape], [data-link], [data-ink]')) return;
    const card = e.target.closest('.vr-fv-note[data-card]');
    const row = card ? null : e.target.closest(`${ITEM}[data-id]`);
    if (card) {
      if (card.classList.contains('is-editing')) return;
      const id = card.dataset.card;
      e.preventDefault();
      { const z = zoneOf(id); if (z) { lockedMsg(z); return; } } // locked: no select, move, play or open
      if (e.shiftKey || e.ctrlKey || e.metaKey) { toggleSel('cards', id); return; }
      if (isSel('cards', id) && selCount() > 1) dragGroup(e); else dragCard(e, card, id);
      return;
    }
    if (row && board.contains(row)) {
      const id = row.dataset.id;
      { const z = zoneOf(id); if (z) { e.preventDefault(); lockedMsg(z); return; } }
      if (e.shiftKey || e.ctrlKey || e.metaKey) { e.preventDefault(); eatClick(); toggleSel('msgs', id); return; }
      const inColumn = !row.closest('.vr-fv-item');
      if (e.pointerType === 'touch' && inColumn) { holdToLift(e, row, id); return; }
      if (e.pointerType !== 'touch') e.preventDefault(); // no text selection or image ghost while dragging
      if (isSel('msgs', id) && selCount() > 1) dragGroup(e); else dragMsg(e, id);
      return;
    }
    marquee(e);
  });

  // On a phone, the column still scrolls under a normal swipe: hold a beat and the message lifts.
  function holdToLift(e, row, id) {
    const sx = e.clientX, sy = e.clientY;
    let armed = false;
    const block = (ev) => { if (armed) ev.preventDefault(); };
    row.addEventListener('touchmove', block, { passive: false });
    const quit = () => { clearTimeout(t); row.removeEventListener('touchmove', block); window.removeEventListener('pointermove', early, true); window.removeEventListener('pointerup', quit, true); window.removeEventListener('pointercancel', quit, true); };
    const early = (ev) => { if (!armed && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) quit(); };
    const t = setTimeout(() => {
      armed = true;
      navigator.vibrate?.(10);
      row.classList.add('is-lifting');
      window.removeEventListener('pointermove', early, true);
      const up = () => { row.classList.remove('is-lifting'); row.removeEventListener('touchmove', block); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true); };
      window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
      if (isSel('msgs', id) && selCount() > 1) dragGroup(e); else dragMsg(e, id);
    }, 280);
    window.addEventListener('pointermove', early, true);
    window.addEventListener('pointerup', quit, true);
    window.addEventListener('pointercancel', quit, true);
  }

  function marquee(e) {
    e.preventDefault();
    scroller.focus({ preventScroll: true });
    const start = local(e);
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    const base = { msgs: new Set(add ? sel.msgs : []), cards: new Set(add ? sel.cards : []), shapes: new Set(add ? sel.shapes : []) };
    const box = h('div', { class: 'vr-fv-marquee' });
    let shown = false;
    track((ev) => {
      const p = local(ev);
      if (!shown && Math.hypot(p.x - start.x, p.y - start.y) < 4) return;
      if (!shown) { shown = true; world.append(box); }
      const a = { l: Math.min(start.x, p.x), t: Math.min(start.y, p.y), r: Math.max(start.x, p.x), b: Math.max(start.y, p.y) };
      Object.assign(box.style, { left: `${a.l}px`, top: `${a.t}px`, width: `${a.r - a.l}px`, height: `${a.b - a.t}px` });
      const hits = (q) => q.x < a.r && q.x + q.w > a.l && q.y < a.b && q.y + q.h > a.t;
      pick(base, (q) => hits(q), (q) => q.x >= a.l && q.y >= a.t && q.x + q.w <= a.r && q.y + q.h <= a.b);
      autoScroll(ev);
    }, () => {
      box.remove();
      if (!shown && !add) clearSel(); // a plain click on empty space clears it
    });
  }
  // Fill the selection from a hit test: objects by `hit`, shapes only when `wraps` (a box around
  // messages comes along with them).
  function pick(base, hit, wraps) {
    sel.msgs = new Set(base.msgs); sel.cards = new Set(base.cards); sel.shapes = new Set(base.shapes);
    for (const id of items.keys()) { const r = rectOf(id); if (r && hit(r)) sel.msgs.add(id); }
    for (const [id, n] of cardEls) if (hit({ x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight })) sel.cards.add(id);
    for (const q of free().shapes) if (wraps(q)) sel.shapes.add(q.id);
    paintSel();
  }

  /* ---------------- the canvas tools (capture layer) ---------------- */
  const objAt = (e) => {
    for (const n of document.elementsFromPoint(e.clientX, e.clientY)) {
      const c = n.closest?.('.vr-fv-note[data-card]');
      if (c && world.contains(c)) return c.dataset.card;
      const m = n.closest?.(`${ITEM}[data-id]`);
      if (m && world.contains(m)) return m.dataset.id;
    }
    return null;
  };
  const elOf = (id) => cardEls.get(id) || items.get(id);

  capture.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || spaceHeld) return;
    e.preventDefault(); e.stopPropagation();
    if (tool === 'link') return startLink(e);
    if (tool === 'shape') return startShape(e);
    if (tool === 'note' || tool === 'text') return addCard(local(e), tool);
    if (tool === 'pen') return lastPen === 'eraser' ? startErase(e) : startInk(e);
    if (tool === 'lasso') return startLasso(e);
    if (tool === 'zone' && zonesOn) return startZone(e);
  });

  function startLink(e) {
    const a = objAt(e);
    if (!a) return;
    const ra = rectOf(a);
    const from = { x: ra.x + ra.w / 2, y: ra.y + ra.h / 2 };
    const mark = (id, on) => elOf(id)?.classList.toggle('is-target', on);
    let last = null;
    track((ev) => {
      const p = local(ev);
      autoScroll(ev);
      draw(s('path', { class: 'vr-fv-live', d: `M${from.x},${from.y} L${p.x},${p.y}` }));
      const b = objAt(ev);
      if (last && last !== b) mark(last, false);
      if (b && b !== a) mark(b, true);
      last = b;
    }, (ev, how) => {
      if (last) mark(last, false);
      const b = how === 'up' ? objAt(ev) : null;
      const links = free().links;
      // Nov 27 — "Show alongside": links that decide what Present shows next to a message (not what's read
      // next). Several selected messages link to the same object in one drag. Their lines show only while
      // you're linking; the links stay.
      if (lastLink === 'side' && b) {
        const from = sel.msgs.has(a) && sel.msgs.size > 1 ? [...sel.msgs] : [a];
        const add = from.filter((m) => m !== b && !links.some((l) => l.side && l.a === m && l.b === b)).map((m) => ({ id: uid(), a: m, b, arrow: false, side: true }));
        if (add.length) { save({ links: [...links, ...add] }); toast(add.length > 1 ? `${add.length} messages will show ${b === a ? 'it' : 'this'} alongside in Present.` : 'Shown alongside in Present.', { ms: 1800 }); }
        else draw();
        return;
      }
      if (b && b !== a && !links.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))) { save({ links: [...links, { id: uid(), a, b, arrow: lastLink !== 'line' }] }); setTool('move'); }
      else draw();
    });
  }

  // Shapes: drag out the corner. Shift keeps it even.
  function startShape(e) {
    const kind = lastShape;
    const a = local(e);
    let sh = null;
    const W = wall();
    track((ev) => {
      const p = local(ev);
      const px = Math.min(p.x, W);
      let w = px - a.x, hgt = p.y - a.y;
      if (ev.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(hgt)); w = Math.sign(w || 1) * m; hgt = Math.sign(hgt || 1) * m; }
      const x0 = Math.min(a.x, a.x + w), y0 = Math.max(0, Math.min(a.y, a.y + hgt));
      sh = { id: 'live', kind, x: Math.round(x0), y: Math.round(y0), w: Math.round(Math.min(Math.abs(w), W - x0)), h: Math.round(Math.abs(hgt)) };
      autoScroll(ev);
      draw(s('g', { class: 'vr-fv-shape is-live' }, shapeSvg(sh, '')));
    }, (ev, how) => {
      if (how !== 'up') { draw(); return; }
      // A plain click drops a default-size shape, like the Blueprint; either way you're handed back the selection.
      const made = sh && sh.w > 8 && sh.h > 8 ? { ...sh, id: uid() }
        : (() => { const w0 = kind === 'ring' || kind === 'diamond' ? 110 : 140, h0 = kind === 'box' ? 90 : 110; const x0 = Math.max(Math.min(a.x - w0 / 2, W - w0), -1e6); return { id: uid(), kind, x: Math.round(x0), y: Math.round(Math.max(0, a.y - h0 / 2)), w: w0, h: h0 }; })();
      clearSel(false); sel.shapes.add(made.id);
      save({ shapes: [...free().shapes, made] });
      setTool('move');
    });
  }

  function startInk(e) {
    const W = wall();
    const p0 = local(e);
    const pts = [[Math.round(Math.min(p0.x, W)), Math.round(Math.max(0, p0.y))]];
    track((ev) => {
      const p = local(ev);
      const q = [Math.round(Math.min(p.x, W)), Math.round(Math.max(0, p.y))];
      const [lx, ly] = pts[pts.length - 1];
      if (Math.hypot(q[0] - lx, q[1] - ly) < 2.5) return;
      pts.push(q);
      autoScroll(ev);
      draw(s('g', { class: 'vr-fv-ink is-live' }, s('path', { d: smooth(pts) })));
    }, (ev, how) => {
      if (how === 'up' && pts.length > 1) save({ ink: [...free().ink, { id: uid(), pts }] });
      else draw();
    });
  }

  // Eraser: sweep over drawings, links, shapes and notes. One save (and one undo) for the whole sweep.
  function startErase(e) {
    const hit = { ink: new Set(), links: new Set(), shapes: new Set(), cards: new Set() };
    const sweep = (ev) => {
      for (const n of document.elementsFromPoint(ev.clientX, ev.clientY)) {
        const g = n.closest?.('[data-ink], [data-link], [data-shape]');
        if (g && svg.contains(g)) {
          if (g.dataset.ink) hit.ink.add(g.dataset.ink); else if (g.dataset.link) hit.links.add(g.dataset.link); else hit.shapes.add(g.dataset.shape);
          g.classList.add('is-erasing');
        }
        const c = n.closest?.('.vr-fv-note[data-card]');
        if (c && world.contains(c) && !c.classList.contains('is-zoned')) { hit.cards.add(c.dataset.card); c.classList.add('is-erasing'); }
      }
    };
    capture.style.pointerEvents = 'none'; // let the hit test see what's underneath
    sweep(e);
    track((ev) => sweep(ev), () => {
      capture.style.pointerEvents = '';
      const n = hit.ink.size + hit.links.size + hit.shapes.size + hit.cards.size;
      if (!n) { draw(); return; }
      hit.shapes.forEach((id) => sel.shapes.delete(id)); hit.cards.forEach((id) => sel.cards.delete(id));
      const f = free();
      save({
        ink: f.ink.filter((k) => !hit.ink.has(k.id)),
        links: f.links.filter((l) => !hit.links.has(l.id) && !hit.cards.has(l.a) && !hit.cards.has(l.b)),
        shapes: f.shapes.filter((q) => !hit.shapes.has(q.id)),
        cards: f.cards.filter((c) => !hit.cards.has(c.id)),
      });
    });
  }

  // Lasso: draw a loop; whatever's centre falls inside it is selected.
  function startLasso(e) {
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    const base = { msgs: new Set(add ? sel.msgs : []), cards: new Set(add ? sel.cards : []), shapes: new Set(add ? sel.shapes : []) };
    const p0 = local(e);
    const pts = [[p0.x, p0.y]];
    const inside = (px, py) => {
      let c = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const centre = (q) => inside(q.x + q.w / 2, q.y + q.h / 2);
    track((ev) => {
      const p = local(ev);
      const [lx, ly] = pts[pts.length - 1];
      if (Math.hypot(p.x - lx, p.y - ly) < 3) return;
      pts.push([p.x, p.y]);
      autoScroll(ev);
      draw(s('path', { class: 'vr-fv-lasso', d: `M${pts.map((q) => q.join(',')).join(' L')} Z` }));
      if (pts.length > 3) pick(base, centre, centre);
    }, () => {
      draw();
      if (pts.length < 4 && !add) clearSel();
      else if (selCount()) setTool('move'); // straight into moving what you caught
    });
  }

  // In Select: drag a shape by its outline. Right-click a mark to delete it.
  svg.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('[data-link], [data-ink], [data-shape]');
    if (!g || e.button !== 0) return;
    if (tool === 'move' && g.dataset.shape) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); toggleSel('shapes', g.dataset.shape); return; }
      if (sel.shapes.has(g.dataset.shape) && selCount() > 1) { e.preventDefault(); e.stopPropagation(); dragGroup(e); } else dragShape(e, g.dataset.shape);
    }
  });
  svg.addEventListener('contextmenu', (e) => {
    const g = e.target.closest('[data-link], [data-ink], [data-shape]');
    if (!g) return;
    e.preventDefault(); e.stopPropagation();
    const many = g.dataset.shape && sel.shapes.has(g.dataset.shape) && selCount() > 1;
    const link = g.dataset.link && free().links.find((l) => l.id === g.dataset.link);
    menu({ x: e.clientX, y: e.clientY }, many ? selItems() : [
      link ? { label: link.arrow === false ? 'Make it an arrow' : 'Make it a line', icon: link.arrow === false ? 'arrow' : 'line', onSelect: () => save({ links: free().links.map((l) => (l.id === link.id ? { ...l, arrow: l.arrow === false } : l)) }) } : null,
      { label: g.dataset.link ? 'Delete link' : g.dataset.shape ? 'Delete shape' : 'Delete drawing', icon: 'trash', danger: true, onSelect: () => removeMark(g) },
    ].filter(Boolean));
  });
  function removeMark(g) {
    if (g.dataset.link) save({ links: free().links.filter((l) => l.id !== g.dataset.link) });
    else if (g.dataset.shape) { sel.shapes.delete(g.dataset.shape); save({ shapes: free().shapes.filter((q) => q.id !== g.dataset.shape) }); }
    else save({ ink: free().ink.filter((k) => k.id !== g.dataset.ink) });
  }

  // Dec 4 — a still right-click anywhere in a Zone opens the Zone's menu (a right-drag only pans: the pan eats the
  // menu). In Edit mode, objects inside keep their own menus.
  function zoneAt(p) {
    let best = null;
    for (const z of free().zones || []) if (p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h && (!best || z.w * z.h < best.w * best.h)) best = z;
    return best;
  }
  board.addEventListener('contextmenu', (e) => {
    if (!zonesOn || e.defaultPrevented) return;
    const z = zoneAt(local(e));
    if (!z) return;
    if (ZONE_EDIT.has(z.id) && e.target.closest(`${ITEM}[data-id], .vr-fv-item, .vr-fv-note, .vr-embed, [data-shape], [data-link], [data-ink]`)) return;
    e.preventDefault(); e.stopPropagation();
    zoneMenu({ x: e.clientX, y: e.clientY }, z);
  }, true);
  // Right-click an object: its own options (the item's own menu still wins where it has one).
  board.addEventListener('contextmenu', (e) => {
    const row = e.target.closest(`${ITEM}[data-id]`);
    if (!row && zonesOn && !e.defaultPrevented && !e.target.closest('.vr-fv-note, .vr-zone-label, .vr-embed, [data-shape], [data-link], [data-ink]')) {
      // Empty canvas: paste a copied section, open the Library.
      const at = local(e);
      const clip = getClip();
      e.preventDefault(); e.stopPropagation();
      menu({ x: e.clientX, y: e.clientY }, [
        clip ? { label: `Paste section “${clip.name}”`, icon: 'copy', onSelect: () => pasteSection(at) } : null,
        { label: 'Paste here', icon: 'copy', kbd: '⌘V', onSelect: () => pasteFromClipboard(at) },
        { label: 'Draw a zone (Z)', icon: 'frame', onSelect: () => setTool('zone') },
        { label: 'Embed a link…', icon: 'embed', onSelect: () => askEmbed(at) },
      ].filter(Boolean));
      return;
    }
    if (!row || e.defaultPrevented) return;
    const id = row.dataset.id;
    if (!free().pos[id] && !(isSel('msgs', id) && selCount() > 1)) return;
    e.preventDefault(); e.stopPropagation();
    const many = isSel('msgs', id) && selCount() > 1;
    menu({ x: e.clientX, y: e.clientY }, many ? selItems() : [
      { label: `Back to ${home}`, icon: 'list', onSelect: () => unpin(id) },
      free().size[id] ? { label: 'Original size', icon: 'fit', onSelect: () => { const sz = { ...free().size }; delete sz[id]; save({ size: sz }); } } : null,
      { label: 'Remove its links', icon: 'connector', onSelect: () => save({ links: free().links.filter((l) => l.a !== id && l.b !== id) }) },
    ].filter(Boolean));
  });

  function onStageKey(e) {
    if (e.target.closest('input, textarea, [contenteditable="true"], .menu, .popover')) return;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    const eat = () => { e.preventDefault(); e.stopPropagation(); };
    if (mod && k === 'z') { eat(); history(!e.shiftKey); return; }
    if (mod && k === 'y') { eat(); history(false); return; }
    if (mod && k === 'a') { eat(); selectAll(); return; }
    if (mod && (k === '=' || k === '+')) { eat(); zoomAtCentre(zoom * 1.25); return; }
    if (mod && (k === '-' || k === '_')) { eat(); zoomAtCentre(zoom * 0.8); return; }
    if (mod && k === '0') { eat(); zoomAtCentre(1); return; }
    if (!mod && !e.altKey && e.key.startsWith('Arrow') && selCount()) { eat(); nudge(e.key, e.shiftKey ? 10 : 1); return; }
    if (!mod && !e.altKey && !e.shiftKey) {
      if (k === 'o') { eat(); lastShape = 'ring'; setTool('shape'); return; }   // Blueprint: O = ellipse
      if (k === 'a') { eat(); lastLink = 'arrow'; setTool('link'); return; }   // Blueprint: A = arrow
      if (k === 'p') { eat(); lastPen = 'pen'; setTool('pen'); return; }
    }
    if (!mod && !e.altKey) {
      if (k === 'z' && !zonesOn) return;
      if (k === 'b' && zonesOn && o.library) { e.preventDefault(); e.stopPropagation(); openLib(); return; }
      if (KEYS[k]) { e.preventDefault(); e.stopPropagation(); setTool(KEYS[k]); return; }
      if (k === 'g') { e.preventDefault(); e.stopPropagation(); setGrid(!gridOn); return; }
      if (k === 'u' && o.media) { e.preventDefault(); e.stopPropagation(); addImage(); return; }
    }
    if (e.key === 'Escape' && (tool !== 'move' || selCount())) { e.preventDefault(); e.stopPropagation(); if (tool !== 'move') setTool('move'); else clearSel(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selCount()) { e.preventDefault(); e.stopPropagation(); deleteSel(); }
  }
  stage.addEventListener('keydown', onStageKey);
  // Dec 2 — as on a Blueprint, the canvas under the pointer takes its keys and Ctrl+V even when nothing has
  // focus (a repaint after a save, or a click on the chat beside it, can leave focus on the page itself).
  const idleFocus = () => { const a = document.activeElement; return !a || a === document.body || a === document.documentElement; };
  const onWinKey = (e) => {
    if (!stage.isConnected || !idleFocus() || !stage.matches(':hover') || o.preview) return;
    if (document.querySelector('.dlg-overlay:not(.is-closing), .menu, .popover')) return;
    onStageKey(e);
  };
  window.addEventListener('keydown', onWinKey);
  const onWinPaste = (e) => { if (stage.isConnected && idleFocus() && stage.matches(':hover') && !o.preview) onStagePaste(e); };
  document.addEventListener('paste', onWinPaste);
  // Dec 4: pan toward an edge and the canvas keeps going — another screenful is added before you reach it.
  let growRaf = 0;
  function growEdges() {
    growRaf = 0;
    const m = Math.max(80, scroller.clientWidth * 0.25), P = padV();
    let grew = false;
    if (scroller.scrollLeft < m) { ext.l += P; grew = true; }
    if (scroller.scrollTop < m) { ext.t += P; grew = true; }
    if (scroller.scrollWidth - scroller.scrollLeft - scroller.clientWidth < m) { ext.r += P; grew = true; }
    if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < m) { ext.b += P; grew = true; }
    if (grew) { size(); draw(); }
  }
  scroller.addEventListener('scroll', () => {
    scrollMem.set(x.id, { left: scroller.scrollLeft / zoom - L, top: scroller.scrollTop / zoom - T });
    if (!growRaf) growRaf = requestAnimationFrame(growEdges);
  }, { passive: true });
  const endTop = () => Math.max(T * zoom, (T + cBot + 24) * zoom - scroller.clientHeight); // the last message in view (never above the top)
  const ro = new ResizeObserver(() => { if (!busy) { applyFit(); size(); draw(); } });
  ro.observe(scroller);

  build();
  setTool(tool);
  requestAnimationFrame(() => {
    applyFit();
    size();
    const m = scrollMem.get(x.id);
    if (m) { scroller.scrollLeft = (m.left + L) * zoom; scroller.scrollTop = (m.top + T) * zoom; }
    else { scroller.scrollLeft = L * zoom; scroller.scrollTop = o.top ? T * zoom : Math.max(T * zoom, endTop()); }
  });

  return {
    el: stage,
    scroller,
    tools,
    busy: () => { if (busy && editingText && !editingText.isConnected) { busy = false; editingText = null; } return busy; },
    zoned: () => lockMap(),
    setTool: (t) => { setTool(t); scroller.focus({ preventScroll: true }); },
    // Nov 27: fit everything into the view by changing the zoom only — nothing moves, nothing is saved.
    fit() {
      // Dec 4: fit the content, not the canvas (the canvas is open, so it's always bigger than what's on it)
      const bw = cBox.x1 - cBox.x0 + 48, bh = cBox.y1 - cBox.y0 + 48;
      if (!bw || !bh || !scroller.clientWidth || !scroller.clientHeight) return;
      zoom = Math.max(0.04, Math.min(1, Math.min(scroller.clientWidth / bw, scroller.clientHeight / bh) * 0.98));
      fitSizer(); size(); draw();
      scroller.scrollLeft = Math.max(0, (L + cBox.x0 + (cBox.x1 - cBox.x0) / 2) * zoom - scroller.clientWidth / 2);
      scroller.scrollTop = Math.max(0, (T + cBox.y0 + (cBox.y1 - cBox.y0) / 2) * zoom - scroller.clientHeight / 2);
    },
    openLibrary: () => openLib(),
    // Nov 28: a message dragged in from the chat dock lands where it was dropped (the bubble itself moves).
    over: (cx, cy) => { const r = scroller.getBoundingClientRect(); return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom; },
    placeAt(id, cx, cy, grab = { x: 0, y: 0 }) {
      const p = local({ clientX: cx, clientY: cy }), k = scaleOf();
      save({ pos: { ...free().pos, [id]: { x: Math.round(p.x - grab.x / k), y: Math.round(p.y - grab.y / k) } } });
    },
    entryId: () => x.id,
    focusZone(id) {
      const z = (free().zones || []).find((q) => q.id === id);
      if (!z) return false;
      const cx = (z.x + L + z.w / 2) * zoom, cy = (z.y + T + z.h / 2) * zoom;
      scroller.scrollTo({ left: Math.max(0, cx - scroller.clientWidth / 2), top: Math.max(0, cy - scroller.clientHeight / 2), behavior: 'smooth' });
      const n = zoneLayer.querySelector(`[data-zone="${CSS.escape(id)}"]`);
      if (n) { n.classList.remove('is-flash'); void n.offsetWidth; n.classList.add('is-flash'); }
      return true;
    },
    zones: () => (free().zones || []).map((z) => ({ id: z.id, name: z.name || 'Zone', color: z.color || ZONE_COLORS[0], n: (z.members || []).length, editing: ZONE_EDIT.has(z.id) })),
    update(next) {
      const atEnd = Math.abs(endTop() - scroller.scrollTop) < 40;
      x = next;
      const keep = { left: scroller.scrollLeft / zoom - L, top: scroller.scrollTop / zoom - T };
      build();
      setTool(tool);
      requestAnimationFrame(() => { size(); scroller.scrollLeft = (keep.left + L) * zoom; scroller.scrollTop = atEnd ? endTop() : (keep.top + T) * zoom; });
    },
    destroy() { ro.disconnect(); undock?.(); window.removeEventListener('keydown', onSpace, true); window.removeEventListener('keyup', onSpace, true); window.removeEventListener('keydown', onWinKey); document.removeEventListener('paste', onWinPaste); },
  };
}
