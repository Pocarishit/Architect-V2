// Variables — your map of everything outside you that shapes your life.
// Sections (School, Family, Business, Friends… all renamable) hold entries: a person, a group,
// a commitment. Each entry opens into its own running chat of notes, so you can reflect and
// track how it changes over time. Lives on the widget object, synced like the rest of the Space.
// Nov 18: subsections nest to any depth (a subsection can hold its own subsections) and each can carry
// an image. Free View works at the object level too: tiles and variables loosen from the grid onto a
// canvas with links, boxes, circles and notes — a layer per subsection (section.free), on top of the same
// data. Toggle it off and the standard grid is back.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { menu, toast, dialog, confirmDialog, promptDialog, popover, closeFloating } from '../core/ui.js';
import { uid, store } from '../core/util.js';
import { api, friendlyError } from '../data/api.js';
import { urlOf, uploadMedia, lightbox, mediaFiles, pickMedia } from './media.js';
import { bubbleRow, dayRow, chatDayLabel, CHAT_GROUP_MS } from './sidechat.js';
import { myVarsSource, myVarsStatus, onMyVarsSaved, flushMyVars, myVarsDirty } from '../data/myvars.js';
import { registerVarChat } from './saycomposer.js';
import { mountFreeView } from './freeview.js';
import { workerStatus, tickNow } from '../ai/kami-jobs.js';
import { zoneOverlay } from './zones.js';
import { shareCategory, unshareCategory } from '../data/varshare.js';
import { createVarPlayer, ytOf } from './vplayer.js';

export const DEFAULT_SECTIONS = ['School', 'Family', 'Business', 'Friends'];
export const defaultVariables = () => ({ sections: DEFAULT_SECTIONS.map((name) => ({ id: uid(), name })), entries: [] });
const MAX_NOTES = 600;
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayLabel = (ts) => {
  const d = new Date(ts), t = new Date();
  const k = (x) => x.toDateString();
  if (k(d) === k(t)) return 'Today';
  if (k(d) === k(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1))) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
};

/* ---------------- importing the custom-widget Variables (v59) ---------------- */
// Its HTML: <main> › <details> sections (nested <details> = sub-sections) › <button data-target> people.
export function readVariablesHtml(html) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const mainEl = doc.querySelector('main');
  if (!mainEl) return null;
  const label = (d) => { const sm = d.querySelector(':scope > summary'); const t = sm && [...sm.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim()); return (t?.textContent || sm?.textContent || '').trim(); };
  const people = (d) => [...d.querySelectorAll(':scope > button[data-target]')].map((b) => ({ name: (b.querySelector('span')?.textContent || '').trim(), img: b.querySelector('i img')?.getAttribute('src') || null, target: b.dataset.target })).filter((p) => p.name);
  return [...mainEl.querySelectorAll(':scope > details')].map((top) => ({ name: label(top), people: people(top), subs: [...top.querySelectorAll(':scope > details')].map((x) => ({ name: label(x), people: people(x) })) }));
}
export const countPeople = (plan) => plan.reduce((n, t) => n + t.people.length + t.subs.reduce((m, x) => m + x.people.length, 0), 0);

// A board-chat message → a Variables note.
const toNote = (m) => ({
  id: m.id || uid(), by: m.by || null, name: m.name || '', ts: Number(m.ts) || Date.parse(m.at || m.created_at) || Date.now(),
  text: String(m.text || '').slice(0, 4000), files: Array.isArray(m.files) ? m.files.filter((f) => f?.path).map((f) => ({ kind: f.kind || 'photo', path: f.path, name: f.name || '' })) : [],
  ...(m.edited ? { edited: true } : {}),
});

/** Merge a parsed v59 plan into { sections, entries }. chats: data-target → chat element (its messages become notes). */
export async function mergeVariables(base, plan, { chats = {}, onStep } = {}) {
  let secs = [...(base.sections || [])];
  let list = [...(base.entries || [])];
  const find = (name, parent) => secs.find((x) => (x.parent || null) === (parent || null) && x.name.toLowerCase() === name.toLowerCase());
  const ensure = (name, parent) => { let x = find(name, parent); if (!x) { x = parent ? { id: uid(), name, parent } : { id: uid(), name }; secs.push(x); } return x; };
  let done = 0, added = 0, notes = 0;
  const take = async (secId, p) => {
    onStep?.(++done);
    let x = list.find((y) => y.section === secId && y.name.toLowerCase() === p.name.toLowerCase());
    if (!x) { x = { id: uid(), section: secId, name: p.name.slice(0, 48), photo: null, notes: [], at: Date.now() }; list.push(x); added++; }
    const patch = {};
    if (!x.photo && p.img?.startsWith('data:image')) {
      try {
        const blob = await (await fetch(p.img)).blob();
        patch.photo = (await uploadMedia(new File([blob], `${p.name}.jpg`, { type: blob.type || 'image/jpeg' }))).path;
      } catch {}
    }
    const msgs = chats[p.target]?.messages;
    if (Array.isArray(msgs) && msgs.length) {
      const have = new Set((x.notes || []).map((n) => n.id));
      const fresh = msgs.filter((m) => m && (m.text || m.files?.length) && !have.has(m.id)).map(toNote);
      if (fresh.length) { notes += fresh.length; patch.notes = [...(x.notes || []), ...fresh].sort((a, b) => a.ts - b.ts).slice(-MAX_NOTES); }
    }
    if (Object.keys(patch).length) { const id = x.id; list = list.map((y) => (y.id === id ? { ...y, ...patch } : y)); }
  };
  for (const t of plan) {
    const top = ensure(t.name || 'Imported', null);
    for (const p of t.people) await take(top.id, p);
    for (const sub of t.subs) { const child = ensure(sub.name || 'Imported', top.id); for (const p of sub.people) await take(child.id, p); }
  }
  return { sections: secs, entries: list, added, notes };
}

const hue = (t) => { let x = 0; for (const c of String(t).trim()) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
// Dec 1j: the grid's tiles scale with the panel's width (--vr-k: 1 at ≤760px, up to 2.2).
function fitVars(el) {
  if (!window.ResizeObserver) return el;
  let seen = false;
  const ro = new ResizeObserver(([e]) => {
    if (!el.isConnected) { if (seen) ro.disconnect(); return; }
    seen = true;
    const w = e.contentRect.width;
    if (w > 0) el.style.setProperty('--vr-k', Math.min(2.2, Math.max(1, w / 760)).toFixed(3));
  });
  ro.observe(el);
  return el;
}
const initials = (n) => String(n).trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';

/* ---------------- colors (Nov 24) ---------------- */
// A variable or subsection can carry a color: its tile, card and sidebar row pick it up.
export const VAR_COLORS = ['#f4f4f4', '#9b9b9b', '#e5484d', '#f2994a', '#f2c94c', '#3fae6a', '#2fb5a8', '#4c8df6', '#8b5cf6', '#e45fa8'];
/** Resolves to a color, null (back to default) or undefined (closed). */
export function pickColor(anchor, current = null) {
  return new Promise((resolve) => {
    let done = false;
    const pick = (c) => { if (done) return; done = true; closeFloating(); resolve(c); };
    const box = h('div', { class: 'vr-colors', role: 'listbox', 'aria-label': 'Color' },
      ...VAR_COLORS.map((c) => h('button', { type: 'button', class: ['vr-swatch', current === c && 'is-on'], style: { background: c }, 'aria-label': c, role: 'option', 'aria-selected': String(current === c), onclick: () => pick(c) })),
      h('button', { type: 'button', class: ['vr-swatch is-none', !current && 'is-on'], 'aria-label': 'Default', title: 'Default', onclick: () => pick(null) }));
    const p = popover(anchor && anchor.nodeType ? anchor : { x: anchor?.x ?? innerWidth / 2, y: anchor?.y ?? innerHeight / 2 }, box, { onClose: () => { if (!done) { done = true; resolve(undefined); } } });
    if (!p) resolve(undefined);
  });
}

/* ---------------- undo inside Variables (Nov 24) ----------------
   Ctrl/⌘+Z (and ⇧ / Ctrl+Y to redo) step back changes in whichever Variables you were last working in —
   the board's own undo never sees them, and nothing on the Blueprint is undone. */
const undoRoots = new Map(); // root element → source
let lastRoot = null;
let undoKeys = false;
export function trackUndo(root, src) {
  undoRoots.set(root, src);
  const touch = () => { lastRoot = root; };
  root.addEventListener('pointerdown', touch, true);
  root.addEventListener('focusin', touch);
  if (!undoKeys) {
    undoKeys = true;
    window.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (!mod || e.altKey || !(k === 'z' || k === 'y')) return;
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"]')) return;
      const r = lastRoot;
      const s2 = r && r.isConnected && r.getClientRects().length ? undoRoots.get(r) : null;
      if (!s2) return;
      if (document.activeElement && document.activeElement !== document.body && !r.contains(document.activeElement) && !document.activeElement.closest?.('.sb-stage, .vr')) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const redo = k === 'y' || e.shiftKey;
      if (!(redo ? s2.redo() : s2.undo())) toast(redo ? 'Nothing to redo in Variables.' : 'Nothing to undo in Variables.', { ms: 1200 });
    }, true);
  }
  return () => { undoRoots.delete(root); if (lastRoot === root) lastRoot = null; root.removeEventListener('pointerdown', touch, true); root.removeEventListener('focusin', touch); };
}

/* Nov 26 — on the board, a drag that starts inside a Variables object:
   · right button → pans the Variables canvas itself (any direction), never the Architect workspace around it;
   · middle button → pans the workspace (the board's own middle-drag; Free View no longer takes it here).
   A right-click that doesn't move still opens the menu of what's under it. */
function scrollableIn(t, root) {
  for (let n = t; n && n !== root.parentNode; n = n.parentElement) {
    if (!(n instanceof HTMLElement)) continue;
    const cs = getComputedStyle(n);
    const ox = /(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1;
    const oy = /(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1;
    if (ox || oy) return n;
    if (n === root) break;
  }
  return root.querySelector('.vr-fv') || null;
}
function innerRightPan(root) {
  let g = null;
  const onDown = (e) => {
    if (e.button !== 2 || e.pointerType !== 'mouse' || e.target.closest('[contenteditable="true"], input, textarea')) return;
    const sc = scrollableIn(e.target, root);
    e.stopPropagation(); // the board doesn't see it: the workspace stays where it is
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, sc, l: sc?.scrollLeft || 0, t: sc?.scrollTop || 0, moved: false, menu: null,
      k: sc ? (sc.getBoundingClientRect().width / (sc.offsetWidth || 1)) || 1 : 1 };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
  };
  const onMove = (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.moved) { if (Math.hypot(dx, dy) < 5) return; g.moved = true; root.classList.add('is-rpanning'); }
    e.preventDefault(); e.stopPropagation();
    if (g.sc) { g.sc.scrollLeft = g.l - dx / g.k; g.sc.scrollTop = g.t - dy / g.k; }
  };
  const onUp = (e) => {
    if (!g || e.pointerId !== g.id) return;
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onUp, true);
    root.classList.remove('is-rpanning');
    const done = g; g = null;
    if (done.moved) { eatUntil = performance.now() + 450; return; }
    // A still right-click whose menu came on press (macOS / Linux): deliver it now.
    if (done.menu && done.menu.target.isConnected) {
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: done.menu.x, clientY: done.menu.y, button: 2 });
      ev.__replay = true; ev.__inner = true;
      done.menu.target.dispatchEvent(ev);
    }
  };
  let eatUntil = 0;
  const onMenu = (e) => {
    if (e.__inner) return;
    if (performance.now() < eatUntil) { e.preventDefault(); e.stopPropagation(); return; }
    if (g) { e.preventDefault(); e.stopPropagation(); if (!g.moved) g.menu = { target: e.target, x: e.clientX, y: e.clientY }; }
  };
  root.addEventListener('pointerdown', onDown);
  root.addEventListener('contextmenu', onMenu, true);
  return () => { root.removeEventListener('pointerdown', onDown); root.removeEventListener('contextmenu', onMenu, true); };
}

export function mountVariables(root, el0, w) {
  const GLOBAL = !!w?.sidebar; // Dec 11: the sidebar's Variables view (one global chat pane)
  let el = el0;
  const me = api.auth.current()?.user;
  const memKey = `architect.var.${el.id}`;
  const mem = store.get(memKey, {});
  let section = mem.section || null; // top-level tab
  let sub = mem.sub || null;         // open sub-section (e.g. School › Student), or null
  let open = mem.open || null;       // entry id whose chat is open
  let busy = false;
  let pending = false;
  let draft = '';
  let sending = false; // (kept for the composer's look; uploads no longer block anything)
  const upLocal = new Map(); // entry id → photos / videos uploading from this device (Nov 29f)
  let dragging = false;
  let free = null; // Free View of the open chat, when it's on
  let gfree = null; // Free View of the grid (object level), when it's on
  const freeBusy = () => !!free?.busy() || !!gfree?.busy();
  let finding = false, query = '', hit = 0; // the open chat's search bar
  let editing = null; // { entry, id, keep } — a note being edited in the composer, Side Chat style
  const remember = () => store.set(memKey, { section, sub, open });

  const box = h('div', { class: 'vr' });
  root.append(box);

  // Your Variables live on your account (data/myvars.js), not on this object: the same in both Spaces,
  // and in the shared Space everyone sees only their own. What's still saved on the object from before
  // is "legacy" — offered once, never shown as yours until you bring it in.
  let ready = false;
  // Nov 24: a Variables object runs on a data source — your own Variables (default), or a category someone
  // shared with you (data/varshare.js → sharedSource), with the same editing, menus and Free View.
  const src = w?.source || myVarsSource;
  const foreign = !!src.foreign;
  const setMyVars = (p) => src.set(p);
  const undoItem = () => ({ label: 'Undo', icon: 'undo', kbd: '⌘Z', disabled: !src.canUndo?.(), onSelect: () => src.undo() });
  const acct = () => src.get() || { sections: null, entries: [] };
  let defaults = null;
  const sections = () => acct().sections || (defaults ||= defaultVariables().sections);
  const tops = () => sections().filter((s) => !s.parent && !s.organs); // the Organs space lives in the sidebar only
  const kids = (id) => sections().filter((s) => s.parent === id);
  const secById = (id) => sections().find((s) => s.id === id);
  const entries = () => acct().entries || [];
  const inSec = (id) => entries().filter((x) => x.section === id);
  const countIn = (id, seen = new Set()) => { if (seen.has(id)) return 0; seen.add(id); return inSec(id).length + kids(id).reduce((n, k) => n + countIn(k.id, seen), 0); };
  // Root → this section (guarded against a broken parent loop).
  const chainOf = (id) => { const out = []; let s = secById(id); const seen = new Set(); while (s && !seen.has(s.id)) { seen.add(s.id); out.unshift(s); s = s.parent && secById(s.parent); } return out; };
  const topOf = (id) => chainOf(id)[0]?.id || null;
  const pathOf = (id) => chainOf(id).map((x) => x.name).join(' › ');
  const descOf = (id) => { const out = new Set([id]); let grew = true; while (grew) { grew = false; for (const x of sections()) if (x.parent && out.has(x.parent) && !out.has(x.id)) { out.add(x.id); grew = true; } } return out; };
  const goTo = (id) => { const t = topOf(id); if (!t) return; section = t; sub = id === t ? null : id; remember(); };
  const freeOn = () => !!acct().vfree;
  const save = (p) => setMyVars({ sections: sections(), entries: entries(), ...p });
  const legacyNew = () => {
    const have = new Set(entries().map((x) => x.id));
    return (el.entries || []).filter((x) => !have.has(x.id));
  };
  function bringIn() {
    const secIds = new Set(sections().map((x) => x.id));
    const add = (el.sections || []).filter((x) => !secIds.has(x.id));
    const n = legacyNew().length;
    save({ sections: [...sections(), ...add], entries: [...entries(), ...legacyNew()] });
    store.set(`${memKey}.legacy`, 'done');
    toast(`Brought in ${n} variable${n === 1 ? '' : 's'}.`, { ms: 2200 });
  }
  const setEntries = (list) => save({ entries: list });
  const patchEntry = (id, fn) => setEntries(entries().map((x) => (x.id === id ? { ...x, ...fn(x) } : x)));
  const here = () => sub || section;

  /* ---------- Dec 4: the shared player (upper half of the canvas column) ---------- */
  // What plays from an object in a Variable: a YouTube embed / link card, a note, or a message with a link.
  function playableOf(e, id) {
    if (!e || !id) return null;
    const c = (e.free?.cards || []).find((q) => q.id === id);
    if (c) return ytOf(c.embed, c.url, c.src, c.text);
    const m = (e.notes || []).find((q) => q.id === id);
    return m ? ytOf(m.text) : null;
  }
  // Next follows the current video's outgoing connector (not the order on screen).
  function nextPlayable(eid, from) {
    const e = entries().find((q) => q.id === eid);
    if (!e || !from) return null;
    for (const l of e.free?.links || []) {
      if (l.side) continue; // "show alongside" links aren't connectors
      const to = l.a === from ? l.b : (l.arrow === false && l.b === from ? l.a : null);
      if (!to || to === from) continue;
      const v = playableOf(e, to);
      if (v) return { id: to, ...v };
    }
    return null;
  }
  const liveEd = () => { try { return w?.liveEditor?.() || w?.host?.editor?.() || null; } catch { return null; } };
  const player = w?.preview || w?.field || w?.picker ? null : createVarPlayer({
    me,
    slotOf: () => box.querySelector('.vr-player-slot'),
    entryOf: () => (ready && open) || null,
    bus: () => { const ed = liveEd(); return ed?.on ? { ed, send: (k, d) => ed.liveX?.(k, d), on: (fn) => ed.on('collab-x', fn) } : null; },
    nextOf: nextPlayable,
    onLayout: (on) => box.querySelector('.vr-fv-col')?.classList.toggle('has-player', !!on),
  });
  function playFrom(eid, id) {
    const e = entries().find((q) => q.id === eid);
    const v = playableOf(e, id);
    if (!v || !player) return false;
    player.play({ entry: eid, from: id, vid: v.vid, url: v.url }); // never unlocks a Zone or enters Edit mode
    return true;
  }

  // Dec 11 — the sidebar's chat picker (w.picker): picking a chat hands it to the sidebar instead of opening it here
  function render() { if (w?.picker && open) { const id = open; open = null; remember(); w.onPick?.(id); return; } render0(); if (outbox?.size) markOutbox(); paintPick(); w?.onZones?.(); }
  // Dec 3: a data change (a save here, a sync from elsewhere) refreshes the open chat in place — the canvas is
  // updated, not rebuilt, so embedded players keep loading / playing and nothing flashes.
  let paintedName = null;
  function renderData() {
    const x = ready && open && entries().find((e) => e.id === open);
    if (x && free && !dragging && !freeBusy() && free.entryId?.() === x.id && box.querySelector('.vr-chat') && x.name === paintedName) {
      free.update(x);
      const dl = box.querySelector('.vr-dock-list');
      if (dl) {
        const atEnd = dl.scrollHeight - dl.scrollTop - dl.clientHeight < 40;
        const pos = x.free?.pos || {};
        dl.replaceChildren(...msgRows(x, (x.notes || []).filter((m) => !pos[m.id])));
        if (atEnd && !query) dl.scrollTop = dl.scrollHeight;
      }
      markFind(false); markOutbox(); paintPick();
      w?.onZones?.();
      return;
    }
    render();
  }
  function render0() {
    if (!ready) { box.replaceChildren(h('p', { class: 'vr-hint' }, 'Loading your variables…')); return; }
    // Nov 27: a load or sync problem is never shown as an empty account (no default tabs, no Add-only view).
    if (!foreign && !acct().sections && !acct().entries.length && myVarsStatus() !== 'ok' && myVarsStatus() !== 'local') {
      box.replaceChildren(h('p', { class: 'vr-hint' }, myVarsStatus() === 'error' ? 'Your Variables couldn’t be reached yet — retrying…' : 'Loading your variables…'));
      return;
    }
    if (dragging || freeBusy()) { pending = true; return; }
    // Dec 11: 'busy' means a field here has focus; if that field is gone (replaced without a blur), it isn't
    if (busy && !(document.activeElement && box.contains(document.activeElement))) busy = false;
    if (busy) {
      // Typing a note: refresh the messages in place, keep the composer (and your cursor) alone.
      const x = open && entries().find((e) => e.id === open);
      const list = box.querySelector('.vr-msgs');
      if (x && free) { // Dec 2: Free View is always on (even before the layout's first save)
        free.update(x);
        // the chat dock beside the canvas: its messages refresh too (a sent one appears right away)
        const dl = box.querySelector('.vr-dock-list');
        if (dl) {
          const atEnd = dl.scrollHeight - dl.scrollTop - dl.clientHeight < 40;
          const pos = x.free?.pos || {};
          dl.replaceChildren(...msgRows(x, (x.notes || []).filter((m) => !pos[m.id])));
          if (atEnd && !query) dl.scrollTop = dl.scrollHeight;
        }
        markFind(false); markOutbox(); return;
      }
      if (x && list && !free) {
        const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
        list.replaceChildren(...orderRows(x));
        if (atEnd && !query) list.scrollTop = list.scrollHeight;
        markFind(false); markOutbox();
      } else pending = true;
      return;
    }
    pending = false;
    const t = tops();
    if (!t.some((s) => s.id === section)) section = t[0]?.id || null;
    if (sub && (sub === section || topOf(sub) !== section)) sub = null;
    const entry = open && entries().find((x) => x.id === open);
    if (open && !entry) open = null;
    const keep = box.querySelector('.vr-grid')?.scrollTop;
    // Dec 2: a repaint (after any save) keeps the canvas focused, so its keys and Ctrl+V keep working
    const ae = document.activeElement;
    const hadCanvasFocus = !!free && !!ae && box.querySelector('.vr-chat .vr-fv-stage')?.contains(ae) && !ae.closest?.('input, textarea, [contenteditable="true"]');
    free?.destroy(); free = null;
    gfree?.destroy(); gfree = null;
    if (!entry && w?.chatTools) w.chatTools.replaceChildren();
    w?.chatToggle?.replaceChildren(); // filled again by the chat dock, when there is one
    box.replaceChildren(entry ? chat(entry) : grid(t));
    paintedName = entry ? entry.name : null;
    if (hadCanvasFocus && free) free.scroller.focus({ preventScroll: true });
    if (keep && !entry) box.querySelector('.vr-grid').scrollTop = keep;
    if (entry && !free && !query) requestAnimationFrame(() => { const l = box.querySelector('.vr-msgs'); if (l) l.scrollTop = l.scrollHeight; });
    if (entry) requestAnimationFrame(() => markFind(false));
  }

  /* ---------------- search the open chat ---------------- */
  // Matching notes light up, the rest dim; Enter / the arrows step through them, oldest to newest.
  function findIds() {
    const x = open && entries().find((e) => e.id === open);
    const q = query.trim().toLowerCase();
    if (!x || !q) return [];
    return (x.notes || []).filter((m) => `${m.text || ''} ${(m.files || []).map((f) => f.name || '').join(' ')}`.toLowerCase().includes(q)).map((m) => m.id);
  }
  function markFind(jump) {
    const list = box.querySelector('.vr-msgs');
    const count = box.querySelector('.vr-find-n');
    if (!list) return;
    const ids = findIds();
    const on = finding && !!query.trim();
    list.classList.toggle('is-finding', on);
    const rows = new Map([...list.querySelectorAll('.sc-msg[data-id]')].map((r) => [r.dataset.id, r]));
    for (const r of rows.values()) { r.classList.remove('is-hit', 'is-cur'); }
    if (!on) { if (count) count.textContent = ''; return; }
    for (const id of ids) rows.get(id)?.classList.add('is-hit');
    if (count) count.textContent = ids.length ? `${Math.min(hit, ids.length - 1) + 1}/${ids.length}` : '0';
    if (!ids.length) return;
    hit = Math.max(0, Math.min(hit, ids.length - 1));
    const cur = rows.get(ids[hit]);
    if (!cur) return;
    cur.classList.add('is-cur');
    if (!jump) return;
    // Scroll inside the chat only (the canvas around it may be zoomed).
    const lr = list.getBoundingClientRect(), rr = cur.getBoundingClientRect();
    const k = lr.width / (list.offsetWidth || 1) || 1;
    list.scrollTop += (rr.top - lr.top) / k - list.clientHeight / 2 + rr.height / k / 2;
    list.scrollLeft += Math.max(0, (rr.right - lr.right) / k + 24) - Math.max(0, (lr.left - rr.left) / k + 24);
  }
  function stepFind(d) {
    const n = findIds().length;
    if (!n) return;
    hit = (hit + d + n) % n;
    markFind(true);
  }
  function findBar() {
    const inp = h('input', {
      class: 'vr-find-input', type: 'search', placeholder: 'Search this chat', value: query, spellcheck: false, 'aria-label': 'Search this chat',
      oninput: (e) => { query = e.target.value; const n = findIds().length; hit = Math.max(0, n - 1); markFind(true); if (picking) paintPick(); }, // start from the newest match
      onkeydown: (e) => {
        if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? 1 : -1); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
      },
      onfocus: () => { busy = true; },
      onblur: () => { busy = false; if (pending) setTimeout(render, 0); },
    });
    const bar = h('div', { class: 'vr-find', role: 'search' },
      icon('search', 14),
      inp,
      h('span', { class: 'vr-find-n', 'aria-live': 'polite' }),
      h('button', { class: 'vr-find-btn', type: 'button', 'aria-label': 'Older match', title: 'Older match (Enter)', onclick: () => stepFind(-1) }, icon('chevronUp', 14)),
      h('button', { class: 'vr-find-btn', type: 'button', 'aria-label': 'Newer match', title: 'Newer match (Shift+Enter)', onclick: () => stepFind(1) }, icon('chevronDown', 14)),
      h('button', { class: 'vr-find-btn', type: 'button', 'aria-label': 'Close search', title: 'Close (Esc)', onclick: () => closeFind() }, icon('close', 14)));
    requestAnimationFrame(() => { if (finding && !query) inp.focus(); });
    return bar;
  }
  function openFind() {
    if (finding) { box.querySelector('.vr-find-input')?.focus(); return; }
    finding = true; query = ''; hit = 0; render();
  }
  function closeFind() { finding = false; query = ''; hit = 0; busy = false; render(); }

  /* ---------------- Dec 2: Select mode — batch selection of the open Variable's objects ----------------
     The objects are the chat's messages (beside the canvas or placed on it) and the canvas's own notes, text,
     images, videos and links. In Select mode a click toggles an object (it never opens, edits or drags it),
     Shift+click selects the range from the last one you clicked, and Ctrl/⌘+A selects every object that matches
     the current search. Esc clears the selection and leaves Select mode without changing anything. Only the
     batch actions every selected object supports are offered. Outside Select mode a click works as before. */
  let picking = false;
  const picked = new Set(); // 'm:<noteId>' | 'c:<cardId>'
  let pickAnchor = null;
  const pickEntry = () => (open && entries().find((e) => e.id === open)) || null;
  // Every object in a stable order: messages oldest → newest, then the canvas's own objects in the order made.
  function pickAll() {
    const x = pickEntry();
    if (!x) return [];
    const cards = (x.free?.cards || []).map((c) => ({ key: `c:${c.id}`, kind: 'card', id: c.id, c, text: c.text || '' }));
    return [...(x.notes || []).map((m) => ({ key: `m:${m.id}`, kind: 'msg', id: m.id, m, text: m.text || '', placed: !!x.free?.pos?.[m.id] })), ...cards];
  }
  // What the current search lets through (no search: everything).
  function pickMatches() {
    const q = finding ? query.trim().toLowerCase() : '';
    const locked = free?.zoned?.() || new Map(); // Dec 3: a locked Zone's contents can't be selected
    const all = pickAll().filter((o) => !locked.has(o.id));
    if (!q) return all;
    const hits = new Set(findIds());
    return all.filter((o) => (o.kind === 'msg' ? hits.has(o.id) : `${o.text} ${o.c.url || ''} ${o.c.title || ''}`.toLowerCase().includes(q)));
  }
  function setPicking(on) {
    picking = !!on;
    if (!picking) { picked.clear(); pickAnchor = null; }
    render();
  }
  function keyOfEl(n) {
    const card = n.closest('[data-card]');
    if (card && box.contains(card)) return `c:${card.dataset.card}`;
    const row = n.closest('.sc-msg[data-id]');
    if (row && box.contains(row) && row.closest('.vr-chat')) return `m:${row.dataset.id}`;
    return null;
  }
  function togglePick(key, range) {
    const ok = pickMatches();
    const allowed = new Set(ok.map((o) => o.key));
    if (!allowed.has(key)) { toast('That one doesn’t match the search — clear the search to select it.', { ms: 2000 }); return; }
    if (range && pickAnchor && allowed.has(pickAnchor)) {
      const keys = ok.map((o) => o.key);
      const a = keys.indexOf(pickAnchor), b = keys.indexOf(key);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      for (let i = lo; i <= hi; i++) picked.add(keys[i]);
    } else {
      if (picked.has(key)) picked.delete(key); else picked.add(key);
      pickAnchor = key;
    }
    paintPick();
  }
  function pickEverything() { picked.clear(); for (const o of pickMatches()) picked.add(o.key); pickAnchor = null; paintPick(); }
  function pickedObjs() { const by = new Map(pickAll().map((o) => [o.key, o])); return [...picked].map((k) => by.get(k)).filter(Boolean); }
  function paintPick() {
    const wrap = box.querySelector('.vr-chat');
    box.querySelector('.vr-pickbar')?.remove();
    if (!wrap) return;
    wrap.classList.toggle('is-picking', picking);
    const live = new Set(pickAll().map((o) => o.key));
    for (const k of [...picked]) if (!live.has(k)) picked.delete(k);
    const ok = new Set(pickMatches().map((o) => o.key));
    for (const k of [...picked]) if (!ok.has(k)) picked.delete(k); // what the search filters out is never selected
    wrap.querySelectorAll('.sc-msg[data-id], [data-card]').forEach((n) => {
      const k = n.dataset.card ? `c:${n.dataset.card}` : `m:${n.dataset.id}`;
      n.classList.toggle('is-batch', picking && picked.has(k));
      n.classList.toggle('is-unpickable', picking && !ok.has(k));
    });
    if (!picking) return;
    const objs = pickedObjs();
    const n = objs.length;
    const all = (fn) => n > 0 && objs.every(fn);
    const act = (label, ic, fn, extra = {}) => h('button', { type: 'button', class: ['vr-pick-act', extra.danger && 'is-danger'], onclick: fn }, icon(ic, 14), h('span', {}, label));
    const bar = h('div', { class: 'vr-pickbar', role: 'toolbar', 'aria-label': 'Selection' },
      h('b', { class: 'vr-pick-n', 'aria-live': 'polite' }, n ? `${n} selected` : 'Select objects'),
      n ? null : h('span', { class: 'vr-pick-hint' }, 'Click · Shift+click a range · Ctrl+A all that match'),
      all((o) => !!o.text) ? act('Copy text', 'copy', () => batchCopy(objs)) : null,
      all((o) => o.kind === 'msg' && o.placed) ? act('Back to chat', 'list', () => batchUnplace(objs)) : null,
      n ? act('Delete', 'trash', () => batchDelete(objs), { danger: true }) : null,
      n ? h('button', { type: 'button', class: 'vr-pick-act is-quiet', onclick: () => { picked.clear(); pickAnchor = null; paintPick(); } }, 'Clear') : null,
      h('button', { type: 'button', class: 'vr-pick-act is-done', title: 'Done (Esc)', onclick: () => setPicking(false) }, 'Done'));
    wrap.append(bar);
  }
  async function batchCopy(objs) {
    try { await navigator.clipboard.writeText(objs.map((o) => o.text).filter(Boolean).join('\n\n')); toast(`Copied ${objs.length} item${objs.length === 1 ? '' : 's'}.`, { ms: 1400 }); }
    catch { toast('Copying isn’t allowed here.', { tone: 'error' }); }
  }
  function batchUnplace(objs) {
    const x = pickEntry(); if (!x) return;
    const ids = new Set(objs.map((o) => o.id));
    patchEntry(x.id, (e) => {
      const f = { pos: {}, size: {}, links: [], ...(e.free || {}) };
      const pos = { ...f.pos }, size = { ...f.size };
      ids.forEach((id) => { delete pos[id]; delete size[id]; });
      return { free: { ...f, pos, size, links: (f.links || []).filter((l) => !ids.has(l.a) && !ids.has(l.b)), on: true } };
    });
    picked.clear(); pickAnchor = null;
  }
  async function batchDelete(objs) {
    const x = pickEntry(); if (!x) return;
    const n = objs.length;
    if (n > 1 && !(await confirmDialog(`Delete ${n} objects?`, 'The selected messages and canvas objects are deleted. Undo (Ctrl+Z) brings them back.', { ok: `Delete ${n}` }))) return;
    const msgs = new Set(objs.filter((o) => o.kind === 'msg').map((o) => o.id));
    const cards = new Set(objs.filter((o) => o.kind === 'card').map((o) => o.id));
    patchEntry(x.id, (e) => {
      const f = { pos: {}, size: {}, links: [], cards: [], ...(e.free || {}) };
      const pos = { ...f.pos }, size = { ...f.size };
      msgs.forEach((id) => { delete pos[id]; delete size[id]; });
      const gone = (id) => msgs.has(id) || cards.has(id);
      return {
        notes: (e.notes || []).filter((m) => !msgs.has(m.id)),
        free: { ...f, pos, size, cards: (f.cards || []).filter((c) => !cards.has(c.id)), links: (f.links || []).filter((l) => !gone(l.a) && !gone(l.b)), on: true },
      };
    });
    picked.clear(); pickAnchor = null;
    toast(`Deleted ${n} object${n === 1 ? '' : 's'}.`, { ms: 1600 });
  }
  // While picking, a press on an object belongs to Select mode (no drag, no open, no edit, no lasso).
  box.addEventListener('pointerdown', (e) => {
    if (!picking || e.button !== 0 || !e.target.closest('.vr-chat')) return;
    if (e.target.closest('.vr-pickbar, .vr-compose, .vr-find, .vr-dock-head, .vr-dock-edge, .vr-fv-rail, .vr-fv-railtab, .vr-fv-selbar, .vr-chat-head, input, textarea, [contenteditable="true"]')) return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  box.addEventListener('click', (e) => {
    if (!picking || !e.target.closest('.vr-chat')) return;
    if (e.target.closest('.vr-pickbar, .vr-compose, .vr-find, .vr-dock-head, .vr-fv-rail, .vr-fv-railtab, .vr-fv-selbar, .vr-chat-head, input, textarea, [contenteditable="true"]')) return;
    e.preventDefault(); e.stopPropagation();
    const k = keyOfEl(e.target);
    if (k) togglePick(k, e.shiftKey);
  }, true);
  box.addEventListener('dblclick', (e) => { if (picking && keyOfEl(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true);
  const onPickKey = (e) => {
    if (!picking || !box.isConnected || !box.querySelector('.vr-chat')) return;
    const typing = e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"]') && !e.target.closest('.vr-find-input');
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a' && !typing) { e.preventDefault(); e.stopPropagation(); pickEverything(); return; }
    if (e.key === 'Escape' && !typing && !document.querySelector('.menu, .popover, .dlg-overlay')) { e.preventDefault(); e.stopPropagation(); setPicking(false); }
  };
  window.addEventListener('keydown', onPickKey, true);

  /* ---------------- sections + grid ---------------- */
  // A section's face: its image as a thumbnail, when it has one.
  function secImg(sec, cls) {
    if (!sec?.img) return null;
    const url = urlOf(sec.img, render);
    return h('span', { class: cls, 'aria-hidden': 'true' }, url ? h('img', { src: url, alt: '', draggable: false }) : null);
  }

  function grid(t) {
    // Nov 27: up to five text-only tabs (no cover thumbnails — the covers stay saved), in their order. More
    // than five: a ⌄ after the fifth opens the rest as a text list; picking one opens it without reshuffling
    // the first five, and while it's open the ⌄ is highlighted and the list marks it.
    const MAXT = 5;
    const pickSec = (s) => { section = s.id; sub = null; if (w?.slot) open = null; remember(); render(); };
    const tabBtn = (s) => h('button', {
      type: 'button', role: 'tab', class: ['vr-tab is-text', s.id === section && 'is-on', s.share?.item && 'is-shared'], 'aria-selected': String(s.id === section), 'data-sec': s.id,
      onclick: () => pickSec(s),
      ondblclick: () => renameSection(s),
      oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); sectionMenu({ x: e.clientX, y: e.clientY }, s); },
    }, s.name.toUpperCase());
    const head5 = t.slice(0, MAXT);
    // Whatever isn't shown as a tab (past the fifth, or squeezed out by a narrow header) goes in the ⌄ list.
    const hiddenSecs = () => t.filter((s) => !tabs.querySelector(`.vr-tab[data-sec="${CSS.escape(s.id)}"]`));
    const more = h('button', {
      type: 'button', class: 'vr-tab-more', 'aria-haspopup': 'menu', 'aria-label': 'More sections', title: 'More sections',
      onclick: (e) => menu(e.currentTarget, hiddenSecs().map((s) => ({ label: s.name.toUpperCase(), checked: s.id === section, onSelect: () => pickSec(s) })), { align: 'start' }),
    }, icon('chevronDown', 14));
    const tabs = h('div', { class: 'vr-tabs', role: 'tablist' },
      head5.map(tabBtn), more,
      h('button', { type: 'button', class: 'vr-tab-add', title: 'Add', 'aria-label': 'Add a section or import', onclick: (e) => addMenu(e.currentTarget) }, icon('plus', 14)));
    const paintMore = () => {
      const hid = hiddenSecs();
      more.hidden = !hid.length;
      more.classList.toggle('is-on', hid.some((s) => s.id === section));
    };
    // Never clip tabs: while the row overflows, the last tab moves into the ⌄ list (the open one stays).
    const fitTabs = () => {
      if (!tabs.isConnected) return;
      tabs.querySelectorAll('.vr-tab.is-text').forEach((n) => n.remove());
      const add = tabs.querySelector('.vr-tab-more');
      for (const sec of head5) add.before(tabBtn(sec));
      let shown = [...tabs.querySelectorAll('.vr-tab.is-text')];
      // Room = up to the header's own buttons (the slot may otherwise just push them out of view).
      const head = tabs.closest('.wg-head');
      const slot = tabs.closest('.wg-slot');
      const over = () => {
        if (tabs.scrollWidth > tabs.clientWidth + 1) return true;
        if (!head || !slot) return false;
        const hr = head.getBoundingClientRect();
        const padR = parseFloat(getComputedStyle(head).paddingRight) || 0;
        let reserve = 0;
        for (let n = slot.nextElementSibling; n; n = n.nextElementSibling) if (!n.classList.contains('wg-space') && !n.hidden) reserve += n.getBoundingClientRect().width + 6;
        const kids = [...tabs.children].filter((n) => !n.hidden && n.getBoundingClientRect().width > 0);
        const right = Math.max(...kids.map((n) => n.getBoundingClientRect().right));
        return right > Math.min(slot.getBoundingClientRect().right, hr.right - padR - reserve) + 0.5;
      };
      more.hidden = false;
      while (over() && shown.length > 1) {
        const drop = [...shown].reverse().find((n) => n.dataset.sec !== section) || shown[shown.length - 1];
        drop.remove();
        shown = shown.filter((n) => n !== drop);
      }
      paintMore();
    };
    paintMore();
    requestAnimationFrame(fitTabs);
    if (window.ResizeObserver) { const ro = new ResizeObserver(() => { if (!tabs.isConnected) { ro.disconnect(); return; } fitTabs(); }); requestAnimationFrame(() => tabs.isConnected && ro.observe(tabs.closest('.wg-head') || tabs.parentElement || tabs)); }

    const cur = here();
    // Nov 25: the sidebar's map always shows everything at once (never the Free View layer, which only
    // holds the items you've already pulled onto it — that's what left the map an empty dotted grid).
    // Nov 27: the sidebar's map shows the same Free View canvas as the Variables object (every node where you
    // put it, links and arrows included) and fits it to the preview by zooming — the layout isn't touched.
    const fvOn = !w?.picker && (freeOn() || (!!w?.field && !!secById(cur)?.free)); // Dec 11: the picker is always the grid
    const cats = kids(cur);
    const list = inSec(cur);

    // The bar under the tabs: where you are (School › Student › Cadets), then Free View.
    const bar = [];
    if (sub) {
      const chain = chainOf(sub).slice(1); // below the tab
      const s = secById(sub);
      const up = s?.parent || section;
      bar.push(h('button', { type: 'button', class: 'vr-crumb-back', title: `Back to ${secById(up)?.name || 'sections'}`, onclick: () => { goTo(up); render(); } }, icon('chevronLeft', 14), 'BACK'));
      chain.forEach((c, i) => {
        const last = i === chain.length - 1;
        if (i) bar.push(h('span', { class: 'vr-crumb-sep', 'aria-hidden': 'true' }, '›'));
        bar.push(h(last ? 'span' : 'button', {
          ...(last ? {} : { type: 'button', onclick: () => { goTo(c.id); render(); } }),
          class: ['vr-crumb-name', !last && 'is-link', c.color && 'has-color'], style: { '--h': hue(c.name), ...(c.color ? { '--vc': c.color } : {}) },
          oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); sectionMenu({ x: e.clientX, y: e.clientY }, c); },
          ondblclick: () => renameSection(c),
        }, secImg(c, 'vr-crumb-img'), c.name.toUpperCase()));
      });
    }
    const fvToggle = h('button', {
      type: 'button', class: ['vr-fv-toggle', fvOn && 'is-on'], 'aria-pressed': String(fvOn),
      title: fvOn ? 'Back to the grid' : 'Free view: drag tiles anywhere, link them, draw, add notes',
      onclick: () => setMyVars({ vfree: !fvOn }),
    }, h('i'), 'FREE VIEW');

    const tiles = (only) => (only || cats).map((c) => tile(c));
    const cards = (only) => (only || list).map((x) => card(x));
    const addCard = h('button', { type: 'button', class: 'vr-card vr-new', onclick: () => addEntry() }, icon('plus', 18), h('span', {}, 'Add'));
    const gridMenu = (e) => {
      e.preventDefault(); e.stopPropagation();
      menu({ x: e.clientX, y: e.clientY }, [
        { label: `Add variable to ${secById(cur)?.name || 'here'}`, icon: 'plus', onSelect: () => addEntry() },
        { label: `Add sub-section in ${secById(cur)?.name || 'here'}`, icon: 'folder', onSelect: () => addSection(cur) },
        { label: 'Add section', icon: 'folder', onSelect: () => addSection(null) },
        '-',
        foreign ? null : { label: 'Import from Variables file…', icon: 'upload', onSelect: importFile },
        undoItem(),
      ].filter(Boolean));
    };

    let main;
    if (fvOn) {
      // Object-level Free View: every tile and variable is an item; the grid is the "column" they leave.
      const items = () => [...kids(here()).map((k) => ({ id: k.id })), ...inSec(here()).map((x) => ({ id: x.id }))];
      gfree = mountFreeView({
        item: '.vr-it', bubble: ':scope', noun: 'tile', home: 'the grid', top: true, openRight: true, // no chat here: no wall
        className: 'vr-fv vr-fv-grid', role: 'region', stageClass: 'is-grid',
        lockRatio: true, baseW: 170, // corners keep a tile's shape; its face and name grow with it
        autoFit: w?.field ? 0 : 760, // Dec 1j: tiles grow with the panel (the map has its own fit)
        media: { pick: pickMedia, upload: uploadMedia, url: urlOf },
        entry: () => ({ id: `sec:${cur}`, notes: items(), free: secById(cur)?.free || {} }),
        flowRows: () => {
          const g = h('div', { class: 'vr-grid is-fv' }, ...tiles(kids(cur)), ...cards(inSec(cur)), addCard);
          g.addEventListener('contextmenu', (e) => { if (e.target === g) gridMenu(e); });
          return [g];
        },
        one: (m) => { const c = secById(m.id); if (c) return tile(c); const x = entries().find((y) => y.id === m.id); return x ? card(x) : h('div'); },
        save: (f) => save({ sections: sections().map((x) => (x.id === cur ? { ...x, free: { ...f, on: true } } : x)) }),
        idle: () => { if (pending) setTimeout(render, 0); },
      });
      gfree.scroller.addEventListener('contextmenu', (e) => { if (e.target.classList?.contains('vr-fv-board') || e.target === gfree.scroller) gridMenu(e); });
      main = gfree.el;
      if (w?.field) { const g0 = gfree; requestAnimationFrame(() => requestAnimationFrame(() => g0.fit?.())); }
    } else if (w?.field) {
      // The sidebar's map (Nov 24): each subsection opens out in place — its variables and its own
      // subsections are on the map without opening it first.
      // Dec 11 — the sidebar's map box (w.boxMap): the space's subsection tiles, then its own chats
      main = w?.boxMap ? h('div', { class: 'vr-grid' }, ...tiles(), ...cards())
        : h('div', { class: 'vr-grid is-groups' }, ...cards(), w?.preview ? null : addCard, ...cats.map((c) => group(c)));
      main.addEventListener('contextmenu', (e) => { if (e.target === main) gridMenu(e); });
    } else {
      main = w?.picker
        ? h('div', { class: 'vr-grid' }, ...(sub ? [...cards(), ...tiles()] : [...tiles(), ...cards()])) // Dec 11: tiles first; inside a subsection, its chats
        : h('div', { class: 'vr-grid' }, ...tiles(), ...cards(), addCard);
      main.addEventListener('contextmenu', (e) => { if (e.target === main) gridMenu(e); });
    }

    const old = store.get(`${memKey}.legacy`, null) ? [] : legacyNew();
    const banner = old.length ? h('div', { class: 'vr-legacy' },
      h('span', {}, `Variables are now private to each account. ${old.length} saved on this object from before ${old.length === 1 ? 'isn’t' : 'aren’t'} in yours.`),
      h('button', { type: 'button', class: 'btn btn-primary sm', onclick: bringIn }, 'Bring in'),
      h('button', { type: 'button', class: 'btn sm', onclick: () => { store.set(`${memKey}.legacy`, 'dismissed'); render(); } }, 'Not mine')) : null;
    // Title beside the tabs (Nov 19): on the Space the section tabs ride in the widget header, right after
    // VARIABLES, like Path's day tabs — the header loses a whole row.
    if (w?.slot) w.slot.replaceChildren(tabs);
    // In the sidebar's map (w.field, Nov 23b) the space is the whole field: no tabs, no other spaces.
    return fitVars(h('div', { class: ['vr-home', fvOn && 'is-free', w?.field && 'is-field'] }, w?.slot || w?.field || w?.picker ? null : tabs, w?.field || w?.picker ? null : banner,
      w?.field || (w?.picker && !sub) ? null : h('div', { class: 'vr-bar' }, h('div', { class: 'vr-crumb' }, ...bar), w?.picker ? null : fvToggle),
      main,
      !list.length && !cats.length && !fvOn ? h('p', { class: 'vr-hint' }, 'A teacher, a committee, your family, the office — every influence gets its own space. Right-click here to add one.') : null));
  }

  // A subsection tile: its image (if any), its name, how many variables live inside (all depths).
  function tile(c) {
    const node = h('div', {
      class: ['vr-cat vr-it', c.img && 'has-img', c.color && 'has-color'], role: 'button', tabindex: 0, 'data-sec': c.id, 'data-id': c.id, style: { '--h': hue(c.name), ...(c.color ? { '--vc': c.color } : {}) },
      'aria-label': `Open ${c.name}`,
      onclick: (e) => { if (e.target.closest('.vr-fv-h')) return; goTo(c.id); render(); },
      onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); goTo(c.id); render(); } if (e.key === 'F2') renameSection(c); },
      ondblclick: (e) => { e.preventDefault(); renameSection(c); },
      oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); sectionMenu({ x: e.clientX, y: e.clientY }, c); },
    }, secImg(c, 'vr-cat-img'), h('span', { class: 'vr-cat-name' }, c.name.toUpperCase())); // the picture and the name — no counters
    return node;
  }

  // A subsection opened out on the map: its name (Doto), its variables, its own subsections as tiles.
  function group(c, depth = 0, seen = new Set()) {
    // Nested subsections open out too (Nov 25): nothing on the map waits for a click to appear.
    seen.add(c.id);
    const inner = [...inSec(c.id).map((x) => card(x)), ...kids(c.id).filter((k) => !seen.has(k.id)).map((k) => (depth < 6 ? group(k, depth + 1, seen) : tile(k)))];
    const node = h('section', {
      class: ['vr-group', depth && 'is-nested', c.color && 'has-color'], 'data-sec': c.id, style: c.color ? { '--vc': c.color } : null,
      oncontextmenu: (e) => { if (e.target.closest('.vr-card, .vr-cat')) return; e.preventDefault(); e.stopPropagation(); sectionMenu({ x: e.clientX, y: e.clientY }, c); },
    },
      h('header', { class: 'vr-group-head' },
        secImg(c, 'vr-group-img'),
        h('button', { type: 'button', class: 'vr-group-name', title: `Open ${c.name}`, onclick: () => { goTo(c.id); render(); }, ondblclick: (e) => { e.preventDefault(); renameSection(c); } }, c.name.toUpperCase()),
        h('button', { type: 'button', class: 'vr-group-add', title: `Add a variable to ${c.name}`, 'aria-label': `Add a variable to ${c.name}`, onclick: () => addEntry(c.id) }, icon('plus', 13))),
      h('div', { class: 'vr-group-body' }, ...(inner.length ? inner : [h('span', { class: 'vr-group-empty' }, 'Nothing here yet')])));
    return node;
  }

  function card(x) {
    const url = x.photo ? urlOf(x.photo, render) : null;
    const more = h('button', { type: 'button', class: 'vr-card-more', 'aria-label': `Options for ${x.name}`, onclick: (e) => { e.stopPropagation(); entryMenu(e.currentTarget, x); } }, icon('more', 14));
    const name = h('span', { class: 'vr-name', title: 'Double-click to rename' }, x.name);
    const hh = hue(x.name);
    const node = h('div', {
      class: ['vr-card vr-it', x.color && 'has-color'], role: 'button', tabindex: 0, 'aria-label': `Open ${x.name}`, 'data-id': x.id, style: x.color ? { '--vc': x.color } : null,
      onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openEntry(x.id); if (e.key === 'F2') renameInline(name, x); },
      oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); entryMenu({ x: e.clientX, y: e.clientY }, x); },
    },
      h('span', { class: ['vr-face', !x.photo && 'is-initials'], style: x.photo ? null : { background: `hsl(${hh},32%,26%)`, color: `hsl(${hh},60%,78%)` } },
        x.photo ? (url ? h('img', { src: url, alt: '', draggable: false }) : null) : initials(x.name)),
      name,
      more);
    name.addEventListener('dblclick', (e) => { e.stopPropagation(); clearTimeout(node._open); renameInline(name, x); });
    // In Free View the whole card is the handle (Free View moves it); a click still opens it.
    node.addEventListener('pointerdown', (e) => { if (!node.closest('.vr-fv')) dragCard(e, node, x); });
    node.addEventListener('click', (e) => {
      if (!node.closest('.vr-fv') || e.target.closest('button, [contenteditable="true"]')) return;
      if (e.target.closest('.vr-name')) node._open = setTimeout(() => openEntry(x.id), 230); else openEntry(x.id);
    });
    return node;
  }

  // Nov 23: a top-level category can be shared with your shared Space (data/varshare.js).
  async function toggleShare(s) {
    try {
      if (s.share?.item) { await unshareCategory(s.id); toast(`${s.name} is private again.`, { ms: 2200 }); }
      else {
        const { failed } = await shareCategory(s.id);
        toast(failed.length ? `${s.name} is shared — couldn’t add ${failed.join(', ')}.` : `${s.name} is shared with your Space.`, { ms: 2600 });
      }
    } catch (e) { toast(friendlyError(e), { tone: 'error', ms: 5000 }); }
  }

  function openEntry(id) { if (id !== open) { picking = false; picked.clear(); pickAnchor = null; } open = id; draft = ''; editing = null; finding = false; query = ''; hit = 0; remember(); render(); }

  function renameInline(span, x) {
    if (span.isContentEditable) return;
    busy = true;
    span.contentEditable = 'true';
    span.focus();
    document.getSelection()?.selectAllChildren(span);
    const done = (ok) => {
      span.removeEventListener('blur', onBlur); span.removeEventListener('keydown', onKey);
      span.contentEditable = 'false';
      busy = false;
      const t = span.textContent.replace(/\s+/g, ' ').trim();
      if (ok && t && t !== x.name) patchEntry(x.id, () => ({ name: t.slice(0, 120) }));
      else { span.textContent = x.name; if (pending) render(); }
    };
    const onBlur = () => done(true);
    const onKey = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); span.blur(); } if (e.key === 'Escape') { e.preventDefault(); done(false); } };
    span.addEventListener('blur', onBlur); span.addEventListener('keydown', onKey);
  }

  // Drag a card to reorder it, or onto a section tab / category tile to move it there.
  function dragCard(e, node, x) {
    if (e.button !== 0 || e.target.closest('button, [contenteditable="true"]')) return;
    const sx = e.clientX, sy = e.clientY;
    const r0 = node.getBoundingClientRect();
    let ghost = null, mark = null, drop = null;
    const clear = () => { mark?.classList.remove('is-drop-before', 'is-drop-after', 'is-drop-in'); mark = null; };
    const move = (ev) => {
      if (!ghost && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      if (!ghost) {
        dragging = true;
        ghost = node.cloneNode(true);
        ghost.classList.add('vr-ghost');
        Object.assign(ghost.style, { width: `${r0.width}px`, height: `${r0.height}px`, left: `${r0.left}px`, top: `${r0.top}px` });
        document.body.append(ghost);
        node.classList.add('is-lifted');
        document.body.classList.add('fi-dragging');
      }
      ghost.style.transform = `translate(${ev.clientX - sx}px, ${ev.clientY - sy}px) rotate(-1.5deg)`;
      const t = document.elementFromPoint(ev.clientX, ev.clientY);
      const sec = t?.closest?.('.vr [data-sec]');
      const other = t?.closest?.('.vr-card[data-id]');
      clear(); drop = null;
      if (sec && box.contains(sec)) { mark = sec; sec.classList.add('is-drop-in'); drop = { section: sec.dataset.sec }; }
      else if (other && other !== node && box.contains(other)) {
        const b = other.getBoundingClientRect();
        const after = ev.clientX > b.left + b.width / 2;
        mark = other; other.classList.add(after ? 'is-drop-after' : 'is-drop-before');
        drop = { id: other.dataset.id, after };
      }
    };
    const up = (ev) => {
      node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up);
      clear();
      document.body.classList.remove('fi-dragging');
      if (!ghost) {
        // A click. Clicking the name waits a beat so a double-click can rename instead.
        if (ev.type === 'pointerup') {
          if (e.target.closest('.vr-name')) node._open = setTimeout(() => openEntry(x.id), 230);
          else openEntry(x.id);
        }
        return;
      }
      ghost.remove();
      node.classList.remove('is-lifted');
      dragging = false;
      if (!drop) { if (pending) render(); return; }
      const rest = entries().filter((y) => y.id !== x.id);
      if (drop.section) {
        const target = secById(drop.section);
        if (!target) return;
        // Dropping on a tab with sub-sections files it at the top level of that tab.
        setEntries([...rest, { ...x, section: target.id }]);
        toast(`Moved to ${pathOf(target.id)}.`, { ms: 1600 });
        return;
      }
      const ref = rest.find((y) => y.id === drop.id);
      const i = rest.indexOf(ref);
      rest.splice(drop.after ? i + 1 : i, 0, { ...x, section: ref.section });
      setEntries(rest);
    };
    node.setPointerCapture(e.pointerId);
    node.addEventListener('pointermove', move); node.addEventListener('pointerup', up); node.addEventListener('pointercancel', up);
  }

  function addMenu(anchor) {
    menu(anchor, [
      { label: 'New section', icon: 'folder', onSelect: () => addSection(null) },
      here() ? { label: `New sub-section in ${secById(here())?.name}`, icon: 'folder', onSelect: () => addSection(here()) } : null,
      '-',
      { label: 'Import from Variables file…', icon: 'upload', onSelect: importFile },
    ].filter(Boolean));
  }

  async function addSection(parent) {
    const name = await promptDialog(parent ? `New sub-section in ${secById(parent)?.name}` : 'New section', { placeholder: parent ? 'e.g. Student, Cadet Officer' : 'e.g. Gym, Church, Clients', ok: 'Add', maxLength: 120 });
    if (!name?.trim()) return;
    const dup = sections().some((x) => (x.parent || null) === (parent || null) && x.name.toLowerCase() === name.trim().toLowerCase());
    if (dup) { toast('There’s already a section with that name.', { tone: 'error' }); return; }
    const s = parent ? { id: uid(), name: name.trim(), parent } : { id: uid(), name: name.trim() };
    save({ sections: [...sections(), s] });
    goTo(s.id); render();
  }

  async function renameSection(s) {
    const name = await promptDialog('Rename section', { value: s.name, maxLength: 120 });
    if (!name?.trim() || name.trim() === s.name) return;
    save({ sections: sections().map((x) => (x.id === s.id ? { ...x, name: name.trim() } : x)) });
  }

  function sectionMenu(anchor, s) {
    const siblings = sections().filter((x) => (x.parent || null) === (s.parent || null));
    const i = siblings.findIndex((x) => x.id === s.id);
    const swap = (j) => {
      const a = siblings[i], b = siblings[j];
      save({ sections: sections().map((x) => (x.id === a.id ? b : x.id === b.id ? a : x)) });
    };
    const prev = s.parent ? 'Move up' : 'Move left', next = s.parent ? 'Move down' : 'Move right';
    menu(anchor, [
      { header: pathOf(s.id) },
      { label: 'Add variable here', icon: 'plus', onSelect: () => { goTo(s.id); render(); addEntry(); } },
      { label: 'Add sub-section', icon: 'folder', onSelect: () => addSection(s.id) },
      { label: 'Rename', icon: 'edit', onSelect: () => renameSection(s) },
      { label: s.img ? 'Replace image' : 'Add an image', icon: 'image', onSelect: async () => { const [f] = await pickMedia({ multiple: false, accept: 'image/*' }); if (f) setSecImg(s.id, f); } },
      s.img ? { label: 'Remove image', icon: 'eyeOff', onSelect: () => save({ sections: sections().map((x) => (x.id === s.id ? { ...x, img: null } : x)) }) } : null,
      !s.parent && !foreign ? { label: s.share?.item ? 'Make private' : 'Share with your Space', icon: s.share?.item ? 'lock' : 'users', onSelect: () => toggleShare(s) } : null,
      { label: 'Color', icon: 'textColor', onSelect: () => pickColor(anchor, s.color).then((c) => { if (c !== undefined) save({ sections: sections().map((x) => (x.id === s.id ? { ...x, color: c } : x)) }); }) },
      undoItem(),
      { label: prev, icon: 'chevronLeft', disabled: i === 0, onSelect: () => swap(i - 1) },
      { label: next, icon: 'chevronRight', disabled: i === siblings.length - 1, onSelect: () => swap(i + 1) },
      '-',
      { label: 'Delete section', icon: 'trash', danger: true, disabled: !s.parent && tops().length < 2, onSelect: () => deleteSection(s) },
    ].filter(Boolean));
  }

  async function setSecImg(id, f) {
    try {
      const up = await uploadMedia(f);
      save({ sections: sections().map((x) => (x.id === id ? { ...x, img: up.path } : x)) });
    } catch (e) { toast(e?.message || friendlyError(e), { tone: 'error' }); }
  }

  async function deleteSection(s) {
    const ids = descOf(s.id);
    const inside = entries().filter((x) => ids.has(x.section));
    const subs = ids.size - 1;
    if ((inside.length || subs) && !(await confirmDialog(`Delete ${s.name}?`, [subs ? `${subs} sub-section${subs === 1 ? '' : 's'}` : '', inside.length ? `${inside.length} entr${inside.length === 1 ? 'y' : 'ies'} and their notes` : ''].filter(Boolean).join(' and ') + ' go with it.'))) return;
    if (ids.has(sub)) { const up = s.parent; if (up && up !== section) sub = up; else sub = null; }
    save({ sections: sections().filter((x) => !ids.has(x.id)), entries: entries().filter((x) => !ids.has(x.section)) });
  }

  // Every section as "School › Student" for pickers.
  const allSecs = () => { const out = [], seen = new Set(); const walk = (x) => { if (seen.has(x.id)) return; seen.add(x.id); out.push(x); kids(x.id).forEach(walk); }; tops().forEach(walk); return out; };

  async function addEntry(into = null) {
    const name = h('input', { class: 'input', placeholder: 'A person, a group, a commitment', maxlength: 120, 'aria-label': 'Name' });
    let file = null;
    const face = h('span', { class: 'vr-pick-face' }, icon('user', 22));
    const pick = h('button', {
      type: 'button', class: 'vr-pick', onclick: async () => {
        const [f] = await pickMedia({ multiple: false, accept: 'image/*' });
        if (!f) return;
        file = f;
        face.replaceChildren(h('img', { src: URL.createObjectURL(f), alt: '' }));
        pickLabel.textContent = 'Change photo';
      },
    }, face);
    const pickLabel = h('span', { class: 'vr-pick-label' }, 'Add a photo (optional)');
    const secSel = h('select', { class: 'input', 'aria-label': 'Section' }, allSecs().map((s) => h('option', { value: s.id, selected: s.id === (into || here()) }, s.parent ? `   ${pathOf(s.id)}` : s.name)));
    setTimeout(() => name.focus(), 50);
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.closest('.dlg')?.querySelector('.btn-primary')?.click(); });
    const ok = await dialog({
      title: 'New variable',
      width: 420,
      body: h('div', { class: 'stack' },
        h('div', { class: 'vr-pick-row' }, pick, pickLabel),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), name),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Section'), secSel)),
      actions: [{ label: 'Cancel', value: false }, { label: 'Add', primary: true, value: true }],
    });
    const n = name.value.trim();
    if (!ok || !n) return;
    const x = { id: uid(), section: secSel.value, name: n, photo: null, notes: [], at: Date.now() };
    goTo(x.section);
    setEntries([...entries(), x]);
    if (file) setPhoto(x.id, file);
  }

  async function setPhoto(id, f) {
    try {
      const up = await uploadMedia(f);
      patchEntry(id, () => ({ photo: up.path }));
    } catch (e) { toast(e?.message || friendlyError(e), { tone: 'error' }); }
  }

  function entryMenu(anchor, x) { menu(anchor, entryItems(anchor, x)); }
  function entryItems(anchor, x) {
    const others = allSecs().filter((s) => s.id !== x.section);
    const nameEl = () => box.querySelector(`.vr-card[data-id="${x.id}"] .vr-name`);
    return ([
      { label: 'Open notes', icon: 'chat', onSelect: () => openEntry(x.id) },
      { label: 'Rename', icon: 'edit', kbd: 'F2', onSelect: () => { const n = nameEl(); if (n) renameInline(n, x); else promptDialog('Rename', { value: x.name, maxLength: 120 }).then((v) => { if (v?.trim()) patchEntry(x.id, () => ({ name: v.trim().slice(0, 120) })); }); } },
      { label: x.photo ? 'Replace profile picture' : 'Add a profile picture', icon: 'image', onSelect: async () => { const [f] = await pickMedia({ multiple: false, accept: 'image/*' }); if (f) setPhoto(x.id, f); } },
      x.photo ? { label: 'Remove picture', icon: 'eyeOff', onSelect: () => patchEntry(x.id, () => ({ photo: null })) } : null,
      { label: 'Color', icon: 'textColor', onSelect: () => pickColor(anchor, x.color).then((c) => { if (c !== undefined) patchEntry(x.id, () => ({ color: c })); }) },
      { label: 'Duplicate', icon: 'copy', onSelect: () => { const list = entries(); const i = list.findIndex((y) => y.id === x.id); const copy = { ...x, id: uid(), name: `${x.name} copy`, notes: [], at: Date.now() }; setEntries([...list.slice(0, i + 1), copy, ...list.slice(i + 1)]); } },
      others.length ? { header: 'Move to' } : null,
      ...others.map((s) => ({ label: pathOf(s.id), icon: 'folderMove', onSelect: () => patchEntry(x.id, () => ({ section: s.id })) })),
      '-',
      { label: 'Delete', icon: 'trash', danger: true, onSelect: async () => { if (await confirmDialog(`Delete ${x.name}?`, x.notes?.length ? 'Its notes go with it. Ctrl+Z brings it back.' : 'Ctrl+Z brings it back.')) setEntries(entries().filter((y) => y.id !== x.id)); } },
      undoItem(),
    ].filter(Boolean));
  }

  /* ---------------- import: the v59 custom-widget Variables (HTML export) ---------------- */
  // Reads its sections (School › Student …), names and profile pictures; merges by name.
  async function importFile() {
    const [f] = await pickMedia({ multiple: false, accept: '.html,.htm,text/html' });
    if (!f) return;
    let plan;
    try { plan = readVariablesHtml(await f.text()); } catch { plan = null; }
    if (!plan) { toast('That doesn’t look like a Variables export.', { tone: 'error' }); return; }
    const total = countPeople(plan);
    if (!total) { toast('No variables found in that file.', { tone: 'error' }); return; }
    if (!(await confirmDialog('Import variables?', `${plan.length} section${plan.length === 1 ? '' : 's'} and ${total} entr${total === 1 ? 'y' : 'ies'}. Anything with the same name is kept, not duplicated.`, { ok: 'Import', danger: false }))) return;
    const progress = toast(`Importing… 0/${total}`, { ms: 0 });
    const out = await mergeVariables({ sections: sections(), entries: entries() }, plan, { onStep: (n) => progress.update(`Importing… ${n}/${total}`) });
    progress.close();
    save({ sections: out.sections, entries: out.entries });
    toast(`Imported ${out.added} new entr${out.added === 1 ? 'y' : 'ies'}.`, { ms: 3000 });
  }

  /* ---------------- an entry's notes ---------------- */
  function msgRows(x, list = x.notes || []) {
    const rows = [];
    let lastDay = '', prev = null;
    for (const m of list) {
      const dl = chatDayLabel(m.ts);
      if (dl !== lastDay) { rows.push(dayRow(m.ts)); lastDay = dl; prev = null; }
      rows.push(bubble(x, m, prev && prev.by === m.by && m.ts - prev.ts < CHAT_GROUP_MS));
      prev = m;
    }
    // Nov 29f: photos and videos you just added show here at once (from this device) while they upload.
    for (const u of (upLocal.get(x.id) || [])) rows.push(localUpRow(x, u));
    // Dec 11: no introductory line in the sidebar's global chat pane
    return rows.length ? rows : (x.notes?.length || GLOBAL ? [] : [h('p', { class: 'sc-empty' }, `Notes on ${x.name}. Reflect, keep track, see how things change.`)]);
  }
  function localUpRow(x, u) {
    const media = u.items.map((it) => (it.kind === 'video'
      ? h('video', { class: 'vr-up-media', src: it.url, muted: true, playsinline: true, preload: 'metadata' })
      : h('img', { class: 'vr-up-media', src: it.url, alt: it.name || '', draggable: false })));
    return h('div', { class: ['sc-msg', 'vr-up', u.failed && 'is-failed'], 'data-local': u.id },
      h('div', { class: 'vr-up-grid' }, ...media),
      u.failed
        ? h('span', { class: 'vr-outbox', role: 'status' }, 'Not sent',
          h('button', { type: 'button', class: 'vr-retry', onclick: (e) => { e.stopPropagation(); runUpload(x.id, u); } }, 'Retry'),
          h('button', { type: 'button', class: 'vr-retry', onclick: (e) => { e.stopPropagation(); dropLocal(x.id, u); } }, 'Remove'))
        : h('span', { class: 'vr-up-bar', 'aria-label': 'Uploading' }, h('i')));
  }

  /* ---------------- reorder (default view) ---------------- */
  // Drag a message's handle up or down to change where it sits in the conversation. The order is the
  // notes' own order, so Free View's column follows it too (messages you've placed by hand stay put).
  function orderRows(x) {
    const rows = msgRows(x);
    for (const row of rows) {
      if (!row.matches?.('.sc-msg[data-id]')) continue;
      const g = h('button', { type: 'button', class: 'vr-ord-grip', 'aria-label': 'Drag to reorder', title: 'Drag to reorder' }, icon('grip', 12));
      g.addEventListener('pointerdown', (e) => dragOrder(e, row, x));
      row.classList.add('has-grip');
      row.prepend(g);
    }
    return rows;
  }

  function dragOrder(e, row, x) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const list = row.closest('.vr-msgs');
    if (!list) return;
    const id = row.dataset.id;
    const sy = e.clientY;
    const line = h('div', { class: 'vr-ord-line', 'aria-hidden': 'true' });
    let on = false, before = undefined; // undefined: no move · null: to the end · id: above that message
    const move = (ev) => {
      if (!on && Math.abs(ev.clientY - sy) < 4) return;
      if (!on) { on = true; dragging = true; row.classList.add('is-lifted'); list.classList.add('is-ordering'); list.append(line); document.body.classList.add('fi-dragging'); }
      const lr = list.getBoundingClientRect();
      if (ev.clientY > lr.bottom - 30) list.scrollTop += 12; else if (ev.clientY < lr.top + 30) list.scrollTop -= 12;
      const rows = [...list.querySelectorAll('.sc-msg[data-id]')].filter((r) => r !== row);
      const next = rows.find((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; }) || null;
      before = next ? next.dataset.id : null;
      const ref = next || rows[rows.length - 1];
      const top = ref ? (next ? ref.offsetTop - 5 : ref.offsetTop + ref.offsetHeight + 3) : 0;
      line.style.top = `${top}px`;
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      document.body.classList.remove('fi-dragging');
      line.remove(); row.classList.remove('is-lifted'); list.classList.remove('is-ordering');
      dragging = false;
      if (!on || before === undefined || before === id) { if (pending) render(); return; }
      patchEntry(x.id, (en) => {
        const notes = [...(en.notes || [])];
        const i = notes.findIndex((m) => m.id === id);
        if (i < 0) return {};
        const [m] = notes.splice(i, 1);
        const j = before ? notes.findIndex((n) => n.id === before) : -1;
        notes.splice(j < 0 ? notes.length : j, 0, m);
        return { notes };
      });
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  }

  // Menu shortcut: one step up or down.
  function nudgeNote(x, m, d) {
    patchEntry(x.id, (en) => {
      const notes = [...(en.notes || [])];
      const i = notes.findIndex((n) => n.id === m.id), j = i + d;
      if (i < 0 || j < 0 || j >= notes.length) return {};
      [notes[i], notes[j]] = [notes[j], notes[i]];
      return { notes };
    });
  }

  // Nov 28 — Free View's chat dock: the conversation and its composer sit in a side dock outside the canvas
  // (panning and zooming move only the canvas). No header, outline or divider. Drag a message from the dock
  // onto the canvas to place that bubble there; placed messages show only on the canvas, the rest stay here.
  // The toggle on the dock's edge hides it (the canvas takes the full width) and brings it back as it was.
  let dockScroll = null;
  // Dec 2 — the chat sits beside the canvas, always (no Show / Hide chat). Maximize in the chat's header turns it
  // into a writing-only layout: the same chat fills the workspace, the canvas and its toolbar go out of view, and
  // the sidebar's left navigation stays. Restore split (same spot) brings the canvas back where you left it.
  // The open Variable, the conversation, the unsent draft and the canvas position / zoom survive either way.
  // Dec 11 — in the sidebar's Variables view the chat is one global pane: no Maximize, no closing it, so
  // switching chats never changes the pane or the canvas layout (board objects keep both, as before).
  let chatMax = GLOBAL ? false : !!store.get('architect.vr.chatMax', false);
  function setChatMax(on) {
    const ta = box.querySelector('.vr-input');
    const typing = !!ta && document.activeElement === ta;
    const caret = typing ? [ta.selectionStart, ta.selectionEnd] : null;
    if (ta) draft = editing ? draft : ta.value;
    chatMax = !!on; store.set('architect.vr.chatMax', chatMax);
    busy = false;
    render();
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
      const t2 = box.querySelector('.vr-input');
      if (t2 && typing) { t2.focus({ preventScroll: true }); try { t2.setSelectionRange(caret[0], caret[1]); } catch {} }
    });
  }
  let chatOff = GLOBAL ? false : !!store.get('architect.vr.chatOff', false);
  function setChatOff(on) {
    const ta = box.querySelector('.vr-input');
    if (ta && !editing) draft = ta.value;
    chatOff = !!on; store.set('architect.vr.chatOff', chatOff);
    if (chatOff) { chatMax = false; store.set('architect.vr.chatMax', false); }
    busy = false; // a layout change rebuilds even while the composer has focus (the draft is kept above)
    render();
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
  // The slim handle a closed pane leaves at its edge: drag it (or click it) to open the pane again.
  function reopenHandle(side, label, onOpen) {
    const hd = h('div', { class: ['vr-pane-handle', `is-${side}`], role: 'button', tabindex: 0, 'aria-label': label, 'data-tip': label, 'data-tip-pos': side === 'right' ? 'left' : 'right' }, h('i'));
    hd.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(null); } });
    hd.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const x0 = e.clientX; let dx = 0;
      const mv = (ev) => { dx = ev.clientX - x0; hd.style.setProperty('--pull', `${Math.min(80, Math.abs(dx))}px`); };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); hd.style.removeProperty('--pull'); onOpen(Math.abs(dx)); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
    return hd;
  }
  function fvDock(x, fv, editingHere, compose) {
    const pos = x.free?.pos || {};
    const list = h('div', { class: 'vr-msgs sc-list vr-dock-list', role: 'log' }, msgRows(x, (x.notes || []).filter((m) => !pos[m.id])));
    // Nov 29e: drag the open chat's left edge to resize it (left = wider). The width is remembered and fitted to
    // the window when it opens again.
    const edge = h('div', { class: 'vr-dock-edge', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize the chat', tabindex: 0, title: 'Drag to resize' });
    // Dec 3: no header row on the chat — Maximize / Restore is a small icon beside the message field.
    // Dec 11 — the sidebar's Variables map rides at the top of the global chat pane (w.dockTop)
    const dock = h('div', { class: ['vr-dock', w?.dockTop && 'has-top'] }, w?.dockTop || null, chatMax ? null : edge, list, editingHere ? editBar(x) : null, compose);
    w?.chatToggle?.replaceChildren(); // no Show / Hide chat any more
    list.addEventListener('scroll', () => { dockScroll = list.scrollTop; }, { passive: true });
    requestAnimationFrame(() => { list.scrollTop = dockScroll ?? list.scrollHeight; });
    // drag a bubble out of the dock and onto the canvas
    list.addEventListener('pointerdown', (e) => {
      if (chatMax || picking) return;
      if (e.button !== 0 || e.target.closest('button, a, video, input, textarea, [contenteditable="true"]')) return;
      const row = e.target.closest('.sc-msg[data-id]');
      if (!row) return;
      const id = row.dataset.id, x0 = e.clientX, y0 = e.clientY, r = row.getBoundingClientRect();
      let ghost = null;
      const mv = (ev) => {
        if (!ghost) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
          ghost = row.cloneNode(true); ghost.classList.add('vr-dock-ghost');
          Object.assign(ghost.style, { width: `${r.width}px`, left: `${r.left}px`, top: `${r.top}px` });
          document.body.append(ghost); row.classList.add('is-lifting');
        }
        ghost.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
        ghost.classList.toggle('is-over', fv.over(ev.clientX, ev.clientY));
      };
      const up = (ev) => {
        window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
        if (!ghost) return;
        ghost.remove(); row.classList.remove('is-lifting');
        if (fv.over(ev.clientX, ev.clientY)) fv.placeAt(id, ev.clientX, ev.clientY, { x: x0 - r.left, y: y0 - r.top });
      };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    });
    // Dec 4: the canvas column — the shared player takes its upper half while it's open (the slot), the canvas the rest
    const col = h('div', { class: ['vr-fv-col', player?.isOpen() && 'has-player'] }, h('div', { class: 'vr-player-slot', 'data-entry': x.id, 'aria-hidden': 'true' }), fv.el);
    if (chatOff) {
      const split0 = h('div', { class: 'vr-fv-split is-chat-off' }, col, reopenHandle('right', 'Drag to open the chat', () => setChatOff(false)));
      return split0;
    }
    const split = h('div', { class: ['vr-fv-split', chatMax && 'is-chat-max'] }, col, dock);
    if (!chatMax) wireDockResize(split, dock, edge);
    // Nov 29 — right-click an empty spot in the chat: Customize Background / Reset to Default, for this panel only
    // (saved for the next time it opens). Messages and the text field keep their own menus.
    paintDockBg(dock, x.id);
    list.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.sc-msg, .sc-bubble, a, button, input, textarea, .vr-day, .sc-day')) return;
      e.preventDefault(); e.stopPropagation();
      menu({ x: e.clientX, y: e.clientY }, [
        { label: 'Customize Background', icon: 'image', onSelect: () => dockBgPicker({ x: e.clientX, y: e.clientY }, dock, x.id) },
        { label: 'Reset to Default', icon: 'undo', disabled: !store.get(`architect.vr.dockbg.${x.id}`, null), onSelect: () => { store.set(`architect.vr.dockbg.${x.id}`, null); paintDockBg(dock, x.id); } },
      ]);
    });
    return split;
  }
  function wireDockResize(split, dock, edge) {
    const KEY = 'architect.vr.dockW';
    const MIN = 280; // keeps the composer usable
    const maxW = () => Math.max(MIN, Math.round((split.clientWidth || innerWidth) - 320)); // room for the canvas
    const fit = () => { const w0 = Number(store.get(KEY, 0)) || 0; dock.style.width = w0 ? `${Math.min(maxW(), Math.max(MIN, w0))}px` : ''; };
    requestAnimationFrame(fit);
    edge.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const x0 = e.clientX, w0 = dock.getBoundingClientRect().width;
      edge.setPointerCapture(e.pointerId); edge.classList.add('is-drag'); split.classList.add('is-dock-sizing');
      // Dec 3: drag past the minimum (to the right) and the chat snaps closed — the canvas takes the room and a
      // slim handle stays at the edge to drag it open again. The draft is kept.
      let closing = false;
      const mv = (ev) => {
        const want = w0 + (x0 - ev.clientX);
        closing = !GLOBAL && want < MIN - 70;
        split.classList.toggle('is-dock-closing', closing);
        dock.style.width = `${Math.round(Math.min(maxW(), Math.max(MIN, want)))}px`;
      };
      const up = () => {
        edge.removeEventListener('pointermove', mv); edge.removeEventListener('pointerup', up); edge.removeEventListener('pointercancel', up);
        edge.classList.remove('is-drag'); split.classList.remove('is-dock-sizing', 'is-dock-closing');
        if (closing) { setChatOff(true); return; }
        store.set(KEY, Math.round(dock.getBoundingClientRect().width));
        window.dispatchEvent(new Event('resize'));
      };
      edge.addEventListener('pointermove', mv); edge.addEventListener('pointerup', up); edge.addEventListener('pointercancel', up);
    });
    edge.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const w1 = Math.min(maxW(), Math.max(MIN, dock.getBoundingClientRect().width + (e.key === 'ArrowLeft' ? 24 : -24)));
      dock.style.width = `${w1}px`; store.set(KEY, Math.round(w1));
    });
    edge.addEventListener('dblclick', () => { store.set(KEY, 0); dock.style.width = ''; });
  }
  function paintDockBg(dock, id) {
    const bg = store.get(`architect.vr.dockbg.${id}`, null);
    dock.classList.toggle('has-bg', !!bg);
    dock.style.removeProperty('--dock-bg'); dock.style.removeProperty('--dock-img');
    if (!bg) return;
    if (bg.color) dock.style.setProperty('--dock-bg', bg.color);
    if (bg.path) dock.style.setProperty('--dock-img', `url("${urlOf(bg.path)}")`);
  }
  function dockBgPicker(at, dock, id) {
    const set = (v) => { store.set(`architect.vr.dockbg.${id}`, v); paintDockBg(dock, id); };
    const COLORS = ['#101012', '#17171b', '#1b1712', '#121a17', '#12161d', '#1a1320', '#201313', '#e9e6df'];
    const cur = store.get(`architect.vr.dockbg.${id}`, null) || {};
    const anchor = h('span', { style: { position: 'fixed', left: `${at.x}px`, top: `${at.y}px`, width: '1px', height: '1px' } });
    document.body.append(anchor);
    popover(anchor, h('div', { class: 'pop bd-pop' },
      h('div', { class: 'pop-label' }, 'Chat background'),
      h('div', { class: 'bd-sw' }, ...COLORS.map((c) => h('button', { type: 'button', class: ['bd-swb', cur.color === c && !cur.path && 'is-on'], style: { background: c }, 'aria-label': c, title: c, onclick: () => { set({ color: c }); closeFloating(); } }))),
      h('label', { class: 'bd-custom' }, h('input', { type: 'color', class: 'bd-picker', value: /^#[0-9a-f]{6}$/i.test(cur.color || '') ? cur.color : '#17171b', 'aria-label': 'Custom colour', oninput: (e) => set({ color: e.target.value }) }), h('span', {}, 'Custom color')),
      h('button', { type: 'button', class: 'tool-opt wide', onclick: async () => {
        const [f] = await pickMedia({ accept: 'image/*' }); if (!f) return;
        try { const up = await uploadMedia(f); set({ path: up.path, color: cur.color || null }); closeFloating(); } catch (err) { toast(err?.message || 'That image didn’t upload.', { tone: 'error' }); }
      } }, icon('image', 16), h('span', {}, 'Use an image…'))), { side: 'bottom', align: 'start', onClose: () => anchor.remove() });
    setTimeout(() => { if (!document.querySelector('.popover')) anchor.remove(); }, 60000);
  }

  function chat(x) {
    if (editing && (editing.entry !== x.id || !(x.notes || []).some((m) => m.id === editing.id))) editing = null;
    const editingHere = !!editing;
    const ta = h('textarea', {
      class: 'vr-input sc-input', rows: 1, placeholder: 'Enter your message', maxlength: 4000, 'aria-label': 'Write a note', value: draft,
      oninput: (e) => { draft = e.target.value; grow(e.target); },
      onkeydown: (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(x.id, e.target); }
        else if (e.key === 'Escape' && editingHere) { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
        else if (e.key === 'ArrowUp' && !e.target.value && !editingHere) {
          const last = [...(x.notes || [])].reverse().find((m) => m.text && (!m.by || m.by === me?.id));
          if (last) { e.preventDefault(); beginEdit(x, last); }
        }
      },
      onfocus: () => { busy = true; },
      onblur: () => { busy = false; if (pending) setTimeout(render, 0); },
    });
    // Dec 2: Free View is the canvas — always on, never a mode to pick (no Column view, no View menu).
    const fvOn = true;
    {
      free = mountFreeView({
        entry: () => entries().find((e) => e.id === x.id) || x,
        flowRows: (list) => msgRows(x, list),
        one: (m) => bubble(x, m),
        media: { pick: pickMedia, upload: uploadMedia, url: urlOf },
        save: (f) => patchEntry(x.id, () => ({ free: f })),
        // Clearing messages from free view deletes them from the chat, and tidies their layout.
        remove: (ids, fp = {}) => {
          const gone = new Set(ids);
          patchEntry(x.id, (e) => {
            const f = { pos: {}, size: {}, links: [], ...(e.free || {}), ...fp, on: true };
            const pos = { ...f.pos }, size = { ...f.size };
            gone.forEach((id) => { delete pos[id]; delete size[id]; });
            return { notes: (e.notes || []).filter((m) => !gone.has(m.id)), free: { ...f, pos, size, links: f.links.filter((l) => !gone.has(l.a) && !gone.has(l.b)) } };
          });
        },
        idle: () => { if (pending) setTimeout(render, 0); },
        // Zones (Nov 26): Capture moves the section into this chat's Library in one write — the messages
        // leave the chat as they enter the cube (moved, never duplicated).
        zones: true,
        capture: async (cube, msgIds, fp) => {
          const gone = new Set(msgIds);
          const byId = new Map(((entries().find((e) => e.id === x.id) || x).notes || []).map((m) => [m.id, m]));
          if (msgIds.some((id) => !byId.has(id))) throw new Error('Some of those messages changed — try again.');
          patchEntry(x.id, (e) => {
            const f = { pos: {}, size: {}, links: [], ...(e.free || {}), ...fp, on: true };
            const pos = { ...f.pos }, size = { ...f.size };
            gone.forEach((id) => { delete pos[id]; delete size[id]; });
            const lib = e.library || { cubes: [] };
            const n = (lib.cubes || []).length;
            const placed = { ...cube, x: 40 + (n % 4) * 230, y: 40 + Math.floor(n / 4) * 210 };
            return { notes: (e.notes || []).filter((m) => !gone.has(m.id)), free: { ...f, pos, size }, library: { ...lib, cubes: [...(lib.cubes || []), placed] } };
          });
        },
        paste: async (notes, fp) => patchEntry(x.id, (e) => ({ notes: [...(e.notes || []), ...notes].slice(-MAX_NOTES), free: { ...(e.free || {}), ...fp, on: true } })),
        library: libraryOf(x),
        dock: true,
        // Dec 4: Play on a YouTube object opens the shared player (no Edit mode, no unlocking)
        onPlay: player ? (id) => playFrom(x.id, id) : null,
        playable: player ? (id) => !!playableOf(entries().find((q) => q.id === x.id) || x, id) : null,
      });
      player?.attach();
    }
    const searchBtn = () => h('button', { class: ['vr-find-toggle', finding && 'is-on'], type: 'button', 'aria-label': 'Search this chat', 'aria-pressed': String(finding), title: 'Search this chat', onclick: () => (finding ? closeFind() : openFind()) }, icon('search', 15));
    const pickBtn = h('button', {
      class: ['vr-pick-toggle', picking && 'is-on'], type: 'button', 'aria-label': picking ? 'Done selecting' : 'Select objects', 'aria-pressed': String(picking),
      title: picking ? 'Done selecting (Esc)' : 'Select — click objects to pick several (Shift+click: a range, Ctrl+A: all that match)',
      onclick: () => setPicking(!picking),
    }, icon('selectAll', 15));
    const moreBtn = h('button', { class: 'vr-card-more', type: 'button', 'aria-label': 'Options', title: 'Options', onclick: (e) => entryMenu(e.currentTarget, x) }, icon('more', 14));
    const tools = [searchBtn(), pickBtn, moreBtn];
    // In the sidebar (Nov 24) the chat has no title row of its own — the sidebar already shows which chat
    // is open; Search, Free View and ··· ride in the top bar instead.
    if (w?.chatTools) w.chatTools.replaceChildren(...tools);
    const head = w?.chatTools ? null : h('div', { class: 'vr-chat-head' },
      h('button', { class: 'vr-back', type: 'button', 'aria-label': 'Back to variables', onclick: () => { open = null; editing = null; draft = ''; finding = false; query = ''; remember(); render(); } }, icon('chevronLeft', 16)),
      x.photo ? h('span', { class: 'vr-mini-face' }, urlOf(x.photo, render) ? h('img', { src: urlOf(x.photo), alt: '' }) : null) : null,
      h('span', { class: 'vr-chat-name' }, x.name),
      h('span', { class: 'vr-chat-sec' }, pathOf(x.section)),
      ...tools);
    const compose = h('div', { class: ['vr-compose sc-compose', editingHere && 'is-editing'] },
      h('button', { class: ['sc-plus', sending && 'is-busy'], type: 'button', 'aria-label': 'Add a photo', disabled: sending, onclick: async () => { const fs = await pickMedia({ accept: 'image/*,video/*' }); if (fs.length) sendFiles(x.id, fs); } },
        sending ? h('span', { class: 'dots-loader sm' }, h('i'), h('i'), h('i')) : icon('plus', 18)),
      free && !GLOBAL ? h('button', {
        type: 'button', class: ['vr-maxbtn', chatMax && 'is-on'], 'aria-pressed': String(chatMax),
        'aria-label': chatMax ? 'Restore split' : 'Maximize chat', 'data-tip': chatMax ? 'Restore split' : 'Maximize chat', 'data-tip-pos': 'top',
        onclick: () => setChatMax(!chatMax),
      }, icon(chatMax ? 'exitFullscreen' : 'fullscreen', 15)) : null,
      ta);
    const wrap = h('div', { class: ['vr-chat is-sc', fvOn && 'is-free', free && 'has-dock'] }, head, free ? null : w?.dockTop || null,
      finding ? findBar() : null,
      kamiWorkerBanner(x),
      free ? fvDock(x, free, editingHere, compose) : h('div', { class: 'vr-msgs sc-list', role: 'log' }, orderRows(x)),
      free ? null : editingHere ? editBar(x) : null,
      free ? null : compose);
    wrap.addEventListener('paste', (e) => { const fs = mediaFiles(e.clipboardData); if (fs.length) { e.preventDefault(); sendFiles(x.id, fs); } });
    wrap.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); wrap.classList.add('is-drop'); } });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('is-drop'); });
    wrap.addEventListener('drop', (e) => { wrap.classList.remove('is-drop'); const fs = mediaFiles(e.dataTransfer); if (fs.length) { e.preventDefault(); e.stopPropagation(); sendFiles(x.id, fs); } });
    requestAnimationFrame(() => {
      grow(ta);
      if (editing?.focus) { editing.focus = false; ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length); }
    });
    return wrap;
  }

  // Editing a note works like Side Chat: the composer becomes the edit, with the note it changes above it.
  function editBar(x) {
    const m = (x.notes || []).find((n) => n.id === editing.id);
    return h('div', { class: 'sc-mode vr-mode' }, icon('edit', 13),
      h('span', { class: 'sc-mode-body' }, h('b', {}, 'Editing'), h('span', { class: 'sc-mode-text' }, (m?.text || '').replace(/\s+/g, ' ').slice(0, 140))),
      h('button', { class: 'sc-mode-x', type: 'button', 'aria-label': 'Cancel editing', title: 'Cancel (Esc)', onclick: () => cancelEdit() }, icon('close', 13)));
  }
  function beginEdit(x, m) {
    { const z = zonedIn(x, m.id); if (z) { zoneLocked(z); return; } }
    editing = { entry: x.id, id: m.id, keep: editing ? editing.keep : draft, focus: true };
    draft = m.text || '';
    busy = false;
    render();
  }
  function cancelEdit() {
    if (!editing) return;
    draft = editing.keep || '';
    editing = null;
    busy = false;
    render();
    requestAnimationFrame(() => box.querySelector('.vr-input')?.focus({ preventScroll: true }));
  }

  function bubble(x, m, cont = false) {
    const mine = !m.by || m.by === me?.id;
    const row = bubbleRow({ id: m.id, text: m.text, files: m.files, at: m.ts, edited: m.edited }, {
      cont, theirs: !mine, who: m.name || '',
      onAsset: render,
      onMenu: (e) => msgMenu({ x: e.clientX, y: e.clientY }, x, m),
    });
    // Dec 4: a message with a YouTube link gets a Play button (works in a locked Zone too; nothing unlocks)
    if (player && ytOf(m.text)) {
      const b = h('button', { type: 'button', class: 'vr-play-btn is-msg', 'aria-label': 'Play the video', title: 'Play', onclick: (e) => { e.stopPropagation(); playFrom(x.id, m.id); } }, icon('play', 11), h('span', {}, 'Play'));
      (row.querySelector('.sc-bubble') || row).append(b);
    }
    return row;
  }

  // A chat's Library of Zone Cubes (Nov 26).
  // Nov 29 — Edit Zone: the saved cube opens on a normal Variables canvas (select, move, edit, connect — the
  // same rail and controls) over the Library. Changes save back into the same cube as you go, so it reopens as
  // you left it; nothing is pasted into the chat. Its messages live only in the cube.
  function openCubeEditor(x, cube0, done) {
    const c = cube0.content || { w: 800, h: 600, items: [], links: [] };
    const pad = 80;
    let scratch = {
      id: `cube-edit-${cube0.id}`, name: cube0.name,
      notes: c.items.filter((it) => it.kind === 'msg').map((it) => ({ ...(it.raw || { text: it.text, files: it.files, name: it.name, by: it.by, ts: it.ts }), id: it.id })),
      free: {
        on: true, zones: [], embeds: [], ink: c.ink || [], shapes: c.shapes || [],
        pos: Object.fromEntries(c.items.filter((it) => it.kind === 'msg').map((it) => [it.id, { x: it.x + pad, y: it.y + pad }])),
        size: Object.fromEntries(c.items.filter((it) => it.kind === 'msg' && it.w).map((it) => [it.id, { w: it.w, h: it.h }])),
        cards: c.items.filter((it) => it.kind !== 'msg').map((it) => ({ ...(it.raw || { kind: it.kind, text: it.text, path: it.path }), id: it.id, x: it.x + pad, y: it.y + pad, w: it.w, ...(it.kind === 'img' ? { h: it.h } : {}) })),
        links: (c.links || []).map((l) => ({ id: uid(), a: l.a, b: l.b, arrow: l.arrow !== false, ...(l.side ? { side: true } : {}) })),
      },
    };
    const { layer, close } = zoneOverlay('is-cube-edit', () => { persist(true); fv?.destroy(); done?.(); });
    const host = h('div', { class: 'zn-edit-host' });
    const cbtn = (ic, label, fn) => h('button', { type: 'button', class: 'zn-cbtn', 'aria-label': label, title: label, onclick: fn }, icon(ic, 14), h('span', {}, label));
    layer.append(host, h('div', { class: 'zn-edit-name', style: { '--zc': cube0.color } }, h('i'), cube0.name, h('span', {}, 'Editing')),
      h('div', { class: 'zn-corner zn-corner-here' }, cbtn('check', 'Done', () => close())));
    // what's on the canvas now → the cube's content (positions relative to the top-left item)
    const toContent = () => {
      const f = scratch.free;
      const raw = [];
      for (const m of scratch.notes) {
        const p0 = f.pos[m.id]; if (!p0) continue;
        const node = host.querySelector(`.sc-msg[data-id="${CSS.escape(m.id)}"]`);
        const sz = f.size?.[m.id] || { w: node?.offsetWidth || 260, h: node?.offsetHeight || 60 };
        raw.push({ id: m.id, kind: 'msg', x: p0.x, y: p0.y, w: sz.w, h: sz.h, text: m.text || '', files: m.files || [], name: m.name || '', by: m.by || null, ts: m.ts, raw: m });
      }
      for (const cd of f.cards || []) {
        const node = host.querySelector(`[data-card="${CSS.escape(cd.id)}"]`);
        raw.push({ id: cd.id, kind: cd.kind || 'note', x: cd.x, y: cd.y, w: cd.w || node?.offsetWidth || 200, h: cd.h || node?.offsetHeight || 120, text: cd.text || '', path: cd.path || null, raw: cd });
      }
      const minX = Math.min(...raw.map((q) => q.x), Infinity), minY = Math.min(...raw.map((q) => q.y), Infinity);
      const ox = Number.isFinite(minX) ? minX - 16 : 0, oy = Number.isFinite(minY) ? minY - 16 : 0;
      const ids = new Set(raw.map((q) => q.id));
      const items = raw.map((q) => ({ ...q, x: Math.round(q.x - ox), y: Math.round(q.y - oy), w: Math.round(q.w), h: Math.round(q.h) }));
      return {
        w: Math.max(200, ...items.map((q) => q.x + q.w + 16)), h: Math.max(160, ...items.map((q) => q.y + q.h + 16)),
        items, links: (f.links || []).filter((l) => ids.has(l.a) && ids.has(l.b)).map((l) => ({ a: l.a, b: l.b, arrow: l.arrow !== false, ...(l.side ? { side: true } : {}) })),
        ...(f.shapes?.length ? { shapes: f.shapes } : {}), ...(f.ink?.length ? { ink: f.ink } : {}),
      };
    };
    let saveT = 0;
    function persist(now) {
      clearTimeout(saveT);
      const go = () => {
        const content = toContent();
        patchEntry(x.id, (e) => ({ library: { ...(e.library || {}), cubes: (e.library?.cubes || []).map((q) => (q.id === cube0.id ? { ...q, content, edited: Date.now() } : q)) } }));
      };
      if (now) go(); else saveT = setTimeout(go, 500);
    }
    const fv = mountFreeView({
      entry: () => scratch,
      flowRows: () => [],
      one: (m) => bubble(scratch, m),
      media: { pick: pickMedia, upload: uploadMedia, url: urlOf },
      save: (f) => { scratch = { ...scratch, free: { ...f, on: true } }; fv.update(scratch); persist(); },
      remove: (ids) => {
        const gone = new Set(ids);
        const f = scratch.free, pos = { ...f.pos }, size = { ...f.size };
        gone.forEach((id) => { delete pos[id]; delete size[id]; });
        scratch = { ...scratch, notes: scratch.notes.filter((m) => !gone.has(m.id)), free: { ...f, pos, size, links: f.links.filter((l) => !gone.has(l.a) && !gone.has(l.b)) } };
        fv.update(scratch); persist();
      },
      dock: true,
    });
    host.append(fv.el);
    // a message's words: double-click it to edit them (notes and text edit in place as usual)
    host.addEventListener('dblclick', async (e) => {
      const row = e.target.closest('.sc-msg[data-id]');
      if (!row || e.target.closest('[contenteditable="true"], input, textarea')) return;
      const m = scratch.notes.find((q) => q.id === row.dataset.id);
      if (!m || m.files?.length && !m.text) return;
      e.preventDefault(); e.stopPropagation();
      const t = await promptDialog('Edit message', { value: m.text || '', multiline: true, maxLength: 4000, ok: 'Save' });
      if (t == null) return;
      scratch = { ...scratch, notes: scratch.notes.map((q) => (q.id === m.id ? { ...q, text: t, edited: Date.now() } : q)) };
      fv.update(scratch); persist();
    }, true);
    requestAnimationFrame(() => requestAnimationFrame(() => fv.fit?.()));
    return close;
  }
  function libraryOf(x) {
    const cur = () => entries().find((e) => e.id === x.id) || x;
    const get = () => cur().library || { cubes: [] };
    const set = (p, { dropEmbeds = null } = {}) => patchEntry(x.id, (e) => {
      const out = { library: { ...(e.library || { cubes: [] }), ...p } };
      if (dropEmbeds && e.free?.embeds) out.free = { ...e.free, embeds: e.free.embeds.filter((q) => q.cube !== dropEmbeds) };
      return out;
    });
    return {
      name: cur().name, get, set,
      edit: (cube, done) => openCubeEditor(x, cube, done),
      patchCube: (id, p) => set({ cubes: (get().cubes || []).map((c) => (c.id === id ? { ...c, ...p } : c)) }),
      others: () => entries().filter((e) => e.id !== x.id && !e.kind).map((e) => ({ id: e.id, name: `${e.name}${e.section ? ` · ${pathOf(e.section)}` : ''}` })),
      // Copy keeps it here too; Move takes it (and its embeds) out of this chat.
      copyTo: async (cube, id, move) => {
        const copy = { ...structuredClone(cube), id: uid(), x: 40, y: 40 };
        setEntries(entries().map((e) => {
          if (e.id === id) { const lib = e.library || { cubes: [] }; return { ...e, library: { ...lib, cubes: [...(lib.cubes || []), { ...copy, x: 40 + ((lib.cubes || []).length % 4) * 230 }] } }; }
          if (move && e.id === x.id) return { ...e, library: { ...(e.library || {}), cubes: (e.library?.cubes || []).filter((c) => c.id !== cube.id) }, free: e.free ? { ...e.free, embeds: (e.free.embeds || []).filter((q) => q.cube !== cube.id) } : e.free };
          return e;
        }));
        toast(`${move ? 'Moved' : 'Copied'} to ${entries().find((e) => e.id === id)?.name || 'that chat'}.`, { ms: 1800 });
      },
    };
  }
  const zonedIn = (x, id) => free?.zoned?.().get(id) || null; // Dec 3: locked unless the zone is in Edit mode
  const zoneLocked = (z) => toast(`“${z.name}” is locked — use Edit (the pencil on the zone) to change what’s inside.`, { ms: 2600 });

  function msgMenu(anchor, x, m) {
    const z = zonedIn(x, m.id);
    if (z) {
      menu(anchor, [
        { header: `In zone “${z.name}” · protected` },
        m.text ? { label: 'Copy', icon: 'copy', onSelect: async () => { try { await navigator.clipboard.writeText(m.text); toast('Copied.', { ms: 1400 }); } catch {} } } : null,
      ].filter(Boolean));
      return;
    }
    menu(anchor, [
      m.text ? { label: 'Copy', icon: 'copy', onSelect: async () => { try { await navigator.clipboard.writeText(m.text); toast('Copied.', { ms: 1400 }); } catch {} } } : null,
      !x.free?.pos?.[m.id] ? { label: 'Move up', icon: 'chevronUp', disabled: (x.notes || [])[0]?.id === m.id, onSelect: () => nudgeNote(x, m, -1) } : null,
      !x.free?.pos?.[m.id] ? { label: 'Move down', icon: 'chevronDown', disabled: (x.notes || []).at(-1)?.id === m.id, onSelect: () => nudgeNote(x, m, 1) } : null,
      m.text ? { label: 'Edit', icon: 'edit', kbd: '↑', onSelect: () => beginEdit(x, m) } : null,
      '-',
      { label: 'Delete note', icon: 'trash', danger: true, onSelect: () => patchEntry(x.id, (e) => ({ notes: (e.notes || []).filter((y) => y.id !== m.id) })) },
    ].filter(Boolean));
  }

  const note = (p) => ({ id: uid(), by: me?.id || null, name: me?.username || '', ts: Date.now(), text: '', files: [], ...p });
  // Nov 29: a sent message shows at once; until it's saved it's marked Sending…, and if saving fails it stays
  // in the thread marked Not sent with Retry. When it saves, the same bubble just loses the mark.
  var outbox = new Map(); // note id → 'pending' / 'failed' (var: render() may run before this line)
  const outAt = new Map(); // note id → when it was sent
  const pushNote = (id, n) => {
    outbox.set(n.id, 'pending'); outAt.set(n.id, Date.now());
    patchEntry(id, (e) => ({ notes: [...(e.notes || []), n].slice(-MAX_NOTES) }));
    // a shared space saves on its own schedule; it shows as sent once it's handed over
    if (src !== myVarsSource) setTimeout(() => { if (outbox.get(n.id) === 'pending') { outbox.delete(n.id); markOutbox(); } }, 1500);
    markOutbox();
  };
  function markOutbox() {
    for (const row of box.querySelectorAll('.sc-msg[data-id]')) {
      const st = outbox.get(row.dataset.id);
      row.classList.toggle('is-pending', st === 'pending');
      row.classList.toggle('is-failed', st === 'failed');
      row.querySelector(':scope > .vr-outbox')?.remove();
      // Nov 29f: nothing is shown while a message is on its way — only a failure gets a mark (Not sent · Retry).
      if (st === 'failed') row.append(h('span', { class: 'vr-outbox', role: 'status' }, 'Not sent',
        st === 'failed' ? h('button', { type: 'button', class: 'vr-retry', onclick: (e) => { e.stopPropagation(); for (const [k, v] of outbox) if (v === 'failed') { outbox.set(k, 'pending'); outAt.set(k, Date.now()); } markOutbox(); flushMyVars(); } }, 'Retry') : null));
    }
  }
  // Every write that lands clears the messages sent before it started (more typing no longer keeps them
  // waiting); a failed write marks only those as Not sent.
  // Safety net: nothing left unsaved on this device means everything sent is saved.
  const outT = setInterval(() => {
    if (!outbox.size || src !== myVarsSource || myVarsDirty() || myVarsStatus() !== 'ok') return;
    const cut = Date.now() - 2500; let n = 0;
    for (const [k, v] of outbox) if (v === 'pending' && (outAt.get(k) || 0) < cut) { outbox.delete(k); outAt.delete(k); n++; }
    if (n) markOutbox();
  }, 2000);
  const offSaved0 = onMyVarsSaved((ok, at) => {
    for (const [k, v] of outbox) {
      if ((outAt.get(k) || 0) > at) continue;
      if (ok) { outbox.delete(k); outAt.delete(k); } else if (v === 'pending') outbox.set(k, 'failed');
    }
    markOutbox();
  });
  const offSaved = () => { offSaved0(); clearInterval(outT); };

  function send(id, ta) {
    const text = ta.value.trim();
    if (editing && editing.entry === id) {
      const eid = editing.id;
      const old = entries().find((e) => e.id === id)?.notes?.find((m) => m.id === eid)?.text;
      draft = editing.keep || ''; editing = null; busy = false;
      if (text && text !== old) patchEntry(id, (e) => ({ notes: (e.notes || []).map((y) => (y.id === eid ? { ...y, text: text.slice(0, 4000), edited: true, et: Date.now() } : y)) }));
      else render();
      requestAnimationFrame(() => box.querySelector('.vr-input')?.focus({ preventScroll: true }));
      return;
    }
    if (!text) return;
    ta.value = ''; draft = ''; grow(ta);
    pushNote(id, note({ text }));
  }

  // Nov 29f: an added photo or video shows in the thread straight away (a preview from this device) and
  // uploads in the background — typing and sending text, or editing, never waits for it. When it's up, the
  // preview turns into the real message; if it fails, it says Not sent with Retry / Remove (never sent twice).
  async function sendFiles(id, fs) {
    const u = { id: uid(), files: [...fs], items: [...fs].map((f) => ({ kind: /^video\//.test(f.type) ? 'video' : 'image', url: URL.createObjectURL(f), name: f.name })), failed: false, busy: false };
    upLocal.set(id, [...(upLocal.get(id) || []), u]);
    render();
    runUpload(id, u);
  }
  function dropLocal(id, u) {
    u.items.forEach((it) => { try { URL.revokeObjectURL(it.url); } catch {} });
    upLocal.set(id, (upLocal.get(id) || []).filter((q) => q !== u));
    render();
  }
  async function runUpload(id, u) {
    if (u.busy) return;
    u.busy = true; u.failed = false; render();
    try {
      u.done ||= [];
      for (let i = u.done.length; i < u.files.length; i++) { // already-uploaded files aren't sent again on Retry
        const up = await uploadMedia(u.files[i]);
        u.done.push({ kind: up.kind, path: up.path, name: up.name, dur: up.dur });
      }
      u.busy = false;
      if (!u.sent) { u.sent = true; pushNote(id, note({ files: u.done })); }
      dropLocal(id, u);
    } catch (e) {
      u.busy = false; u.failed = true;
      console.warn('Upload failed', e);
      render();
    }
  }

  function grow(ta) { ta.style.height = 'auto'; ta.style.height = `${Math.min(160, ta.scrollHeight)}px`; }

  render();
  const off = src.on((d, keys) => { if (keys && keys.every((k) => k === 'ideas')) return; renderData(); }); // ideas share the row: don't repaint for them
  // Enter to talk (Nov 24): an open chat here is where the composer sends.
  const offSay = w?.field || w?.picker ? () => {} : registerVarChat({
    root: box,
    isOpen: () => !!open && entries().some((e) => e.id === open),
    name: () => entries().find((e) => e.id === open)?.name || 'this chat',
    entryId: () => open, source: src, // Nov 30: Voice Chat can name this exact chat as its destination
    send: (t) => { if (open) pushNote(open, note({ text: String(t).slice(0, 4000) })); },
    sendFiles: (files) => { if (open && files?.length) pushNote(open, note({ files })); },
  });
  const offUndo = trackUndo(box, src);
  const offRpan = w?.host?.editor ? innerRightPan(box) : () => {};
  if (w?.host?.editor) box.dataset.rpan = '1'; // Dec 2: once you've clicked into it, right-drag anywhere inside pans it
  // Dec 3 — on a board, the screen-docked toolbar drives this object's canvas once you've clicked into it
  // (its own rail is hidden while that toolbar shows). Board tools → this canvas's tools.
  const TOOL_MAP = { select: 'move', hand: 'hand', sticky: 'note', text: 'text', line: 'link', pen: 'pen', eraser: 'pen', shape: 'shape', lasso: 'lasso' };
  if (w?.host?.editor) requestAnimationFrame(() => {
    const wgt = box.closest('.el-widget');
    if (!wgt) return;
    wgt._innerCanvas = {
      name: 'Variables',
      setTool: (t) => {
        const fv = free || gfree;
        if (!fv?.setTool) return false; // nothing open: the tool goes to the board
        const mapped = TOOL_MAP[t];
        if (!mapped) { toast('That tool isn’t available inside Variables.', { ms: 1600 }); return true; }
        fv.setTool(mapped);
        return true;
      },
      undo: () => { if (!src.undo()) toast('Nothing to undo in Variables.', { ms: 1200 }); },
      redo: () => { if (!src.redo?.()) toast('Nothing to redo in Variables.', { ms: 1200 }); },
    };
  });
  src.load().then(() => {
    // Your account has no Variables yet: your personal Space's list becomes yours automatically.
    // (The shared object's old list could be anyone's, so that one waits for "Bring in".)
    const empty = !acct().entries.length && !acct().sections;
    if (!foreign && empty && w.host?.personal && !store.get(`${memKey}.legacy`, null) && ((el.entries || []).length || (el.sections || []).length)) {
      setMyVars({ sections: el.sections?.length ? el.sections : null, entries: el.entries || [] });
      store.set(`${memKey}.legacy`, 'done');
    }
    ready = true;
    render();
  }).catch(() => { ready = true; render(); });

  return {
    // Driven from outside (the desktop sidebar, Nov 23): open a category, a sub-section, or one chat.
    show(p = {}) {
      if ('section' in p) section = p.section;
      if ('sub' in p) sub = p.sub;
      if ('open' in p && p.open !== open) { open = p.open; draft = ''; editing = null; finding = false; query = ''; hit = 0; }
      remember();
      render();
    },
    state: () => ({ section, sub, open }),
    zones: () => (free?.zones?.() || []),
    focusZone: (id) => free?.focusZone?.(id),
    openName: () => (open && entries().find((e) => e.id === open)?.name) || null,
    update(next) {
      const legacyChanged = next.entries !== el.entries;
      el = next;
      if (legacyChanged && ready && !open) render();
    },
    destroy() { off(); offSay(); offUndo(); offRpan(); offSaved(); window.removeEventListener('keydown', onPickKey, true); free?.destroy(); player?.destroy(); box.remove(); },
  };
}

// Dec 7: Variables › Kami says out loud when the server worker is silent (a job with no tick for 10 min).
const KAMI_HUB_ID = '81dea119-642e-4cc4-93f9-6c77a916913b';
function kamiWorkerBanner(x) {
  if (!(x && (x.id === KAMI_HUB_ID || x.owner === 'kami'))) return null;
  const box = h('div', { class: 'km-worker-note', hidden: true, role: 'status' });
  const fill = async (fresh) => {
    const st = await workerStatus({ fresh }).catch(() => null);
    if (!box.isConnected && !fresh) return;
    if (!st) { box.hidden = true; box.replaceChildren(); return; }
    let busy = false;
    const btn = h('button', { type: 'button', class: 'km-worker-btn', onclick: async () => {
      if (busy) return; busy = true; btn.textContent = 'Running…';
      try {
        const r = await tickNow();
        const res = (r.results || []).map((o) => o.error || o.retry || o.closed || (o.idx != null ? `step ${o.idx}` : '')).filter(Boolean).join(', ');
        toast(r.claimed ? `Ran ${r.claimed} job${r.claimed > 1 ? 's' : ''}${res ? `: ${res}` : ''}` : 'Nothing to run (no job of yours is due).');
      } catch (e) { toast(`Tick failed: ${e.message}`); }
      busy = false; fill(true);
    } }, 'Run one tick now');
    box.replaceChildren(
      h('div', { class: 'km-worker-title' }, st.text),
      st.problems.length ? h('ul', { class: 'km-worker-list' }, ...st.problems.map((p) => h('li', {}, p))) : null,
      btn);
    box.hidden = false;
  };
  requestAnimationFrame(() => fill(false));
  return box;
}
