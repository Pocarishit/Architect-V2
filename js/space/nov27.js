// ARCHITECT — Nov 27 ("Architect SYSTEM Updates").
// Small shared pieces: configurable app shortcuts (Switch to Personal Space, Toggle Sidebar), the Blueprint
// view (an opaque, library-style dot-grid canvas of preview cards), and a "type the name to confirm" dialog.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { dialog, toast, menu, confirmDialog } from '../core/ui.js';
import { api, friendlyError } from '../data/api.js';
import { getPref, setPref } from '../data/prefs.js';
import { previewSvg } from '../board/preview.js';
import { uid, store } from '../core/util.js';
import { mountBoard } from '../board/board.js';
import { setSurface, getSurface } from '../board/editor.js';
import { dockRail } from './dock.js';
import { TOOL_DEFS, toolKeys, setToolKey, resetToolKeys, bpKeys, setBpKey, clashFor } from '../core/keys.js';

/* ---------------- app shortcuts (Settings → Shortcuts) ---------------- */
// Each action has one key (or none). Tab used to be hardwired to Personal Space; now it's only the default,
// so it can be given to Toggle Sidebar instead.
export const APP_ACTIONS = [
  { id: 'personal', label: 'Switch to Personal Space', hint: 'Flip between your personal space and the shared one', def: 'Tab' },
  { id: 'sidebar', label: 'Toggle Sidebar', hint: 'Pin the sidebar open, or let it hide until you point at the left edge', def: null },
];
export function appKeys() {
  const saved = getPref('appKeys', null) || {};
  const out = {};
  for (const a of APP_ACTIONS) out[a.id] = a.id in saved ? saved[a.id] : a.def;
  return out;
}
export const appKey = (id) => appKeys()[id] || null;
export function setAppKey(id, key) {
  const next = { ...appKeys(), [id]: key || null };
  return setPref('appKeys', next);
}
/** The action bound to this key combo, if any. */
export function actionFor(combo) {
  const k = appKeys();
  return Object.keys(k).find((id) => k[id] && k[id] === combo) || null;
}
export function comboOf(e) {
  let key = e.key;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (key === ' ') key = 'Space';
  else if (key.length === 1) key = key.toUpperCase();
  const mods = [e.ctrlKey && 'Ctrl', e.metaKey && 'Cmd', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
  return [...mods, key].join('+');
}
const MOD_ONLY = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

/** Settings → Shortcuts. Click a key box, press the new key. A key that's already taken is flagged; you
 *  choose to move it here (the other action loses it) or keep looking.
 *  Dec 1: also Toolbar shortcuts (every canvas tool, with Restore defaults) and Blueprint shortcuts (a key that
 *  opens one Blueprint in place). Clashes are checked across all of them before anything is saved. */
export function shortcutsPane({ extra = null } = {}) {
  let bpNames = {};
  const ctx = () => ({ appActions: APP_ACTIONS, appKeysNow: appKeys(), bpNames });
  // free whichever action holds `combo` (after you chose "Use it here")
  const release = async (c) => {
    if (c.kind === 'tool') await setToolKey(c.id, null);
    else if (c.kind === 'app') await setAppKey(c.id, null);
    else if (c.kind === 'bp') await setBpKey(c.id, null);
  };
  /** One key box: listens for a combo, checks clashes, saves through `save`. */
  function keyBox({ self, current, label, save, rule = null, onDone }) {
    const btn = h('button', { type: 'button', class: ['ak-key', !current && 'is-empty'], 'aria-label': `${label}: ${current || 'no key'}. Click, then press a key.` }, current || 'None');
    const note = h('small', { class: 'ak-note', 'aria-live': 'polite' });
    btn.addEventListener('click', () => {
      btn.classList.add('is-listening'); btn.textContent = 'Press a key…';
      note.textContent = 'Esc cancels.';
      const onKey = async (e) => {
        if (MOD_ONLY.has(e.key)) return;
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        window.removeEventListener('keydown', onKey, true);
        btn.classList.remove('is-listening');
        if (e.key === 'Escape') { onDone(); return; }
        const combo = comboOf(e);
        const bad = rule?.(combo, e);
        if (bad) { btn.textContent = current || 'None'; note.replaceChildren(h('span', { class: 'ak-clash' }, bad)); return; }
        const c = clashFor(combo, self, ctx());
        if (c) {
          btn.textContent = combo;
          if (c.kind === 'fixed') { note.replaceChildren(h('span', { class: 'ak-clash' }, `${combo} is used by ${c.label} and can’t be moved. Choose another.`)); return; }
          note.replaceChildren(
            h('span', { class: 'ak-clash' }, `${combo} is already used by ${c.label}.`), ' ',
            h('button', { type: 'button', class: 'btn sm', onclick: async () => { try { await release(c); await save(combo); toast(`${combo} now goes to ${label}. ${c.label[0].toUpperCase()}${c.label.slice(1)} has no key.`, { ms: 2600 }); } catch (err) { toast(friendlyError(err), { tone: 'error' }); } onDone(); } }, 'Use it here'), ' ',
            h('button', { type: 'button', class: 'btn sm', onclick: () => onDone() }, 'Choose another'));
          return;
        }
        try { await save(combo); } catch (err) { toast(friendlyError(err), { tone: 'error' }); }
        onDone();
      };
      window.addEventListener('keydown', onKey, true);
    });
    return { btn, note };
  }

  /* app actions (Personal Space, Toggle Sidebar) */
  const rows = h('div', { class: 'ak-rows' });
  const paint = () => {
    const keys = appKeys();
    rows.replaceChildren(...APP_ACTIONS.map((a) => {
      const { btn, note } = keyBox({ self: { kind: 'app', id: a.id }, current: keys[a.id], label: a.label, save: (c) => setAppKey(a.id, c), onDone: paintAll });
      const clear = keys[a.id] ? h('button', { type: 'button', class: 'icon-btn xs', 'aria-label': `Remove the key for ${a.label}`, title: 'Remove key', onclick: async () => { await setAppKey(a.id, null).catch(() => {}); paintAll(); } }, icon('close', 13)) : null;
      return h('div', { class: 'ak-row' }, h('span', { class: 'ak-text' }, h('b', {}, a.label), h('small', {}, a.hint)), h('span', { class: 'ak-ctl' }, btn, clear), note);
    }));
  };

  /* toolbar */
  const toolRows = h('div', { class: 'ak-rows' });
  const toolRule = (combo, e) => (e.ctrlKey || e.metaKey || e.altKey ? 'Toolbar keys are single keys (Shift is fine) — Ctrl, Alt and ⌘ are kept for other commands.' : null);
  const paintTools = () => {
    const tk = toolKeys();
    toolRows.replaceChildren(...TOOL_DEFS.map((t) => {
      const { btn, note } = keyBox({ self: { kind: 'tool', id: t.id }, current: tk[t.id], label: t.label, rule: toolRule, save: (c) => setToolKey(t.id, c), onDone: paintAll });
      const clear = tk[t.id] ? h('button', { type: 'button', class: 'icon-btn xs', 'aria-label': `Clear the key for ${t.label}`, title: 'Clear key', onclick: async () => { await setToolKey(t.id, null).catch(() => {}); paintAll(); } }, icon('close', 13)) : null;
      const reset = tk[t.id] !== t.def ? h('button', { type: 'button', class: 'icon-btn xs', 'aria-label': `Restore the default key for ${t.label}`, title: `Restore default (${t.def})`, onclick: async () => {
        const c = clashFor(t.def, { kind: 'tool', id: t.id }, ctx());
        if (c) { toast(`${t.def} is used by ${c.label} now — free it first, or pick another key.`, { tone: 'error', ms: 3200 }); return; }
        await resetToolKeys(t.id).catch(() => {}); paintAll();
      } }, icon('repeat', 13)) : null;
      return h('div', { class: 'ak-row' }, h('span', { class: 'ak-text' }, h('b', {}, t.label), h('small', {}, `Default: ${t.def}`)), h('span', { class: 'ak-ctl' }, btn, reset, clear), note);
    }));
  };
  const resetAll = h('button', { type: 'button', class: 'btn sm', onclick: async () => {
    // defaults back, unless a default key now belongs to something outside the toolbar
    const outside = TOOL_DEFS.map((t) => [t, clashFor(t.def, { kind: 'tool', id: t.id }, ctx())]).filter(([, c]) => c && c.kind !== 'tool');
    if (outside.length) { toast(`${outside.map(([t]) => t.def).join(', ')} ${outside.length === 1 ? 'is' : 'are'} used elsewhere now — free ${outside.length === 1 ? 'it' : 'them'} first.`, { tone: 'error', ms: 3600 }); return; }
    await resetToolKeys().catch(() => {}); paintAll(); toast('Toolbar shortcuts are back to their defaults.', { ms: 2000 });
  } }, icon('repeat', 13), 'Restore all defaults');

  /* Blueprints */
  const bpRows = h('div', { class: 'ak-rows' });
  const pick = h('select', { class: 'input', 'aria-label': 'Blueprint to give a key' }, h('option', { value: '' }, 'Loading Blueprints…'));
  let boards = [];
  const paintBps = () => {
    const bk = bpKeys();
    const ids = Object.keys(bk);
    bpRows.replaceChildren(...(ids.length ? ids.map((id) => {
      const name = bpNames[id] || (boards.length ? 'Blueprint no longer exists' : 'Blueprint');
      const { btn, note } = keyBox({ self: { kind: 'bp', id }, current: bk[id], label: name, save: (c) => setBpKey(id, c), onDone: paintAll });
      const clear = h('button', { type: 'button', class: 'icon-btn xs', 'aria-label': `Remove the key for ${name}`, title: 'Remove', onclick: async () => { await setBpKey(id, null).catch(() => {}); paintAll(); } }, icon('close', 13));
      return h('div', { class: 'ak-row' }, h('span', { class: 'ak-text' }, h('b', {}, name), h('small', {}, 'Opens this Blueprint in place')), h('span', { class: 'ak-ctl' }, btn, clear), note);
    }) : [h('p', { class: 'dlg-text' }, 'No Blueprint shortcuts yet.')]));
    const taken = new Set(ids);
    pick.replaceChildren(h('option', { value: '' }, boards.length ? 'Choose a Blueprint…' : 'No Blueprints'),
      ...boards.filter((b) => !taken.has(b.id)).map((b) => h('option', { value: b.id }, b.name || 'Untitled')));
  };
  const addRow = h('div', { class: 'ak-row' }, h('span', { class: 'ak-text' }, h('b', {}, 'Add a Blueprint shortcut'), h('small', {}, 'Pick a Blueprint, then press its key')), h('span', { class: 'ak-ctl' }, pick));
  const addNote = h('small', { class: 'ak-note', 'aria-live': 'polite' });
  addRow.append(addNote);
  pick.addEventListener('change', () => {
    const id = pick.value;
    if (!id) return;
    const name = bpNames[id] || 'Untitled';
    const { btn, note } = keyBox({ self: { kind: 'bp', id }, current: null, label: name, save: (c) => setBpKey(id, c), onDone: paintAll });
    addRow.querySelector('.ak-ctl').replaceChildren(pick, btn);
    addNote.replaceWith(note);
    btn.click();
  });
  api.db.select('blueprints', { columns: 'id,name,kind,updated_at', order: 'updated_at.desc', limit: 400 })
    .then((rows) => { boards = (rows || []).filter((b) => !b.kind || b.kind === 'board'); bpNames = Object.fromEntries(boards.map((b) => [b.id, b.name || 'Untitled'])); paintBps(); })
    .catch(() => { pick.replaceChildren(h('option', { value: '' }, 'Couldn’t load Blueprints')); });

  function paintAll() { paint(); paintTools(); paintBps(); }
  paintAll();
  return h('div', { class: 'stack ak' },
    h('section', { class: 'set-section' }, h('h3', {}, 'Shortcuts'),
      h('p', { class: 'dlg-text' }, 'One key per action. If a key is already taken, you choose which action keeps it. Shortcuts never fire while you’re typing.'),
      rows),
    h('section', { class: 'set-section' }, h('h3', {}, 'Blueprint shortcuts'),
      h('p', { class: 'dlg-text' }, 'A key that opens one Blueprint right where you are — from the Space, Variables, Path or anywhere in Architect.'),
      bpRows, addRow),
    h('section', { class: 'set-section' }, h('h3', {}, 'Toolbar shortcuts'),
      h('p', { class: 'dlg-text' }, 'The key for each canvas tool. Changes apply straight away, and the toolbar’s tooltips show the new keys.'),
      toolRows, h('div', { class: 'set-row' }, resetAll)),
    extra);
}

/* ---------------- type-the-name confirmation ---------------- */
/** Resolves true only after the exact name is typed and the button pressed. */
export async function confirmByName({ title, name, message, ok = 'Delete' }) {
  const input = h('input', { class: 'input', autofocus: true, autocomplete: 'off', spellcheck: 'false', 'aria-label': `Type ${name} to confirm` });
  const body = h('div', { class: 'stack' },
    message ? h('p', { class: 'dlg-text' }, message) : null,
    h('p', { class: 'dlg-text' }, 'Type ', h('b', { class: 'cbn-name' }, name), ' to confirm.'),
    input);
  const p = dialog({ title, body, actions: [{ label: 'Cancel', value: false }, { label: ok, primary: true, danger: true, value: () => (input.value === name ? true : undefined) }] });
  requestAnimationFrame(() => {
    const btn = body.closest('.dlg')?.querySelector('.btn-primary');
    const sync = () => { if (btn) btn.disabled = input.value !== name; };
    input.addEventListener('input', sync);
    sync();
  });
  return !!(await p);
}

/* ---------------- the Blueprint view ---------------- */
// An opaque dot-grid canvas (the board behind never shows through) with every saved Blueprint as a preview
// card. No header bar: the canvas reaches the top edge; only Fit and Close sit in the top-right corner.
// Drag the canvas to pan, Ctrl/⌘ + wheel to zoom, drag a card to arrange it (saved on your account),
// click a card to open it.
// Nov 29e — inside the workspace (host given) a Blueprint opens in place, in this same view: the picker is
// replaced by the board, with All Blueprints to go back. No floating window, no full screen, no Close or Full
// screen buttons. The open board is remembered when you switch to another sidebar section and comes straight
// back when you return; going back to All Blueprints first remembers the picker instead.
const BPC_OPEN = 'architect.bpc.open29e';
export function openBlueprintsCanvas({ openBoard, host = null }) {
  document.querySelector('.bpc-layer')?.remove();
  // Nov 28: inside the Architect workspace (the sidebar still slides in over it), not a separate full screen.
  const layer = h('div', { class: ['bpc-layer', host && 'is-inline'], role: 'dialog', 'aria-label': 'Blueprints' });
  const world = h('div', { class: 'bpc-world' });
  const vp = h('div', { class: 'bpc-vp' }, world);
  const corner = h('div', { class: 'bpc-corner' },
    h('button', { type: 'button', class: 'bpc-btn', 'aria-label': 'Fit', title: 'Fit', onclick: () => fit() }, icon('fit', 16)),
    host ? null : h('button', { type: 'button', class: 'bpc-btn', 'aria-label': 'Close', title: 'Close (Esc)', onclick: () => close() }, icon('close', 16)));
  const boardHost = h('div', { class: 'bpc-board', 'data-surface': 'bpc-board', hidden: true });
  // Nov 29f: the picker has the canvas toolbar too, docked beside the sidebar's ⋮ like every canvas — Select,
  // New blueprint and Fit (Undo / Redo stay in place, greyed: the picker has nothing to undo). Opening a
  // Blueprint swaps it for that board's own toolbar, so there's only ever one.
  const rb = (ic, label, fn, on = false, dis = false) => h('button', { type: 'button', class: ['bp-tool', on && 'is-on'], 'aria-label': label, 'data-tip': label, 'data-tip-pos': 'right', 'aria-pressed': on ? 'true' : null, disabled: dis, onclick: fn }, icon(ic, 20));
  const pickRail = host ? h('div', { class: 'bp-rail bpc-rail' },
    h('div', { class: 'bp-tools' }, rb('pointerFill', 'Select', () => {}, true), rb('plus', 'New blueprint', () => create()), rb('fit', 'Fit', () => fit())),
    h('div', { class: 'bp-tools bp-history' }, rb('undo', 'Undo', () => {}, false, true), rb('redo', 'Redo', () => {}, false, true))) : null;
  layer.append(vp, corner, boardHost);
  if (pickRail) layer.append(pickRail);
  const undockPick = pickRail ? dockRail(pickRail) : null;
  (host || document.body).append(layer);
  // Esc closes the picker only when it floats over the page; in place, Esc belongs to the board.
  const onKey = (e) => { if (!host && e.key === 'Escape' && !document.querySelector('.menu, .dlg, .pop')) { e.preventDefault(); e.stopImmediatePropagation(); close(); } };
  window.addEventListener('keydown', onKey, true);
  layer.addEventListener('bpc-close', () => close());
  let inPlace = null; // { id, board }
  function close() {
    window.removeEventListener('keydown', onKey, true); window.removeEventListener('architect:blueprints-changed', load);
    unmountInPlace();
    undockPick?.();
    layer.remove();
  }
  function unmountInPlace() {
    if (!inPlace) return;
    try { inPlace.board.destroy(); } catch (e) { console.error(e); }
    inPlace = null;
    boardHost.replaceChildren(); boardHost.hidden = true;
    if (getSurface() === 'bpc-board') setSurface(null);
  }
  function openInPlace(id) {
    unmountInPlace();
    store.set(BPC_OPEN, id);
    vp.hidden = true; corner.hidden = true; boardHost.hidden = false;
    if (pickRail) pickRail.hidden = true;
    layer.classList.add('has-board');
    const board = mountBoard(boardHost, id, { windowed: { surface: 'bpc-board', inline: true, onAll: () => showPicker() } });
    inPlace = { id, board };
    setSurface('bpc-board');
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
  function showPicker() {
    unmountInPlace();
    store.set(BPC_OPEN, null);
    vp.hidden = false; corner.hidden = false;
    if (pickRail) { pickRail.hidden = false; requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); }
    layer.classList.remove('has-board');
    if (cam) apply(); else requestAnimationFrame(fit);
  }
  const go = (id) => { if (host) openInPlace(id); else { close(); openBoard(id); } };

  const CW = 240, CH = 190, GAP = 28;
  let boards = [];
  let pos = { ...(getPref('bpCanvas', null)?.pos || {}) };
  let cam = getPref('bpCanvas', null)?.cam || null;
  let saveT = 0;
  const save = () => { clearTimeout(saveT); saveT = setTimeout(() => setPref('bpCanvas', { pos, cam }).catch(() => {}), 600); };
  const apply = () => {
    world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
    vp.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
    vp.style.backgroundSize = `${22 * cam.z}px ${22 * cam.z}px`;
  };
  const placeOf = (b, i) => pos[b.id] || { x: (i % 5) * (CW + GAP), y: Math.floor(i / 5) * (CH + GAP) };
  function fit() {
    const ps = [{ x: -CW - GAP, y: 0 }, ...boards.map(placeOf)]; // the New card is always in view
    const x0 = Math.min(...ps.map((p) => p.x)), y0 = Math.min(...ps.map((p) => p.y));
    const x1 = Math.max(...ps.map((p) => p.x + CW)), y1 = Math.max(...ps.map((p) => p.y + CH));
    const z = Math.max(0.2, Math.min(1.4, (vp.clientWidth - 120) / (x1 - x0), (vp.clientHeight - 120) / (y1 - y0)));
    cam = { z, x: vp.clientWidth / 2 - ((x0 + x1) / 2) * z, y: vp.clientHeight / 2 - ((y0 + y1) / 2) * z };
    apply(); save();
  }
  function zoomBy(k, cx, cy) {
    const z1 = Math.min(3, Math.max(0.2, cam.z * k));
    cam = { z: z1, x: cx - (cx - cam.x) * (z1 / cam.z), y: cy - (cy - cam.y) * (z1 / cam.z) };
    apply(); save();
  }
  function card(b, i) {
    const p = placeOf(b, i);
    const n = h('div', { class: 'bpc-card', tabindex: 0, role: 'button', 'aria-label': `Open ${b.name || 'Untitled'}`, style: { left: `${p.x}px`, top: `${p.y}px`, width: `${CW}px`, height: `${CH}px` } },
      h('div', { class: 'bpc-pv' }, previewSvg(b.preview) || icon('frame', 28)),
      h('div', { class: 'bpc-name' }, b.name || 'Untitled'));
    // Dec 1: the card's ⋯ menu — Delete Blueprint, for whoever may delete this board (its owner)
    const meId = api.auth.current()?.user?.id || null;
    if (b.user_id && b.user_id === meId) {
      const more = h('button', { type: 'button', class: 'bpc-more', 'aria-label': `More for ${b.name || 'Untitled'}`, title: 'More' }, icon('more', 16));
      more.addEventListener('pointerdown', (e) => e.stopPropagation());
      more.addEventListener('click', (e) => { e.stopPropagation(); menu(more, [{ label: 'Delete Blueprint', icon: 'trash', danger: true, onSelect: () => removeBoard(b) }], { align: 'end' }); });
      n.append(more);
    }
    const open = () => go(b.id);
    n.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); open(); } });
    n.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const sx = e.clientX, sy = e.clientY, x0 = p.x, y0 = p.y;
      let moved = false;
      n.setPointerCapture(e.pointerId);
      const mv = (ev) => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        moved = true; n.classList.add('is-held');
        n.style.left = `${x0 + (ev.clientX - sx) / cam.z}px`; n.style.top = `${y0 + (ev.clientY - sy) / cam.z}px`;
      };
      const up = (ev) => {
        n.removeEventListener('pointermove', mv); n.removeEventListener('pointerup', up); n.classList.remove('is-held');
        if (!moved) { open(); return; }
        pos[b.id] = { x: Math.round(x0 + (ev.clientX - sx) / cam.z), y: Math.round(y0 + (ev.clientY - sy) / cam.z) };
        p.x = pos[b.id].x; p.y = pos[b.id].y;
        save();
      };
      n.addEventListener('pointermove', mv); n.addEventListener('pointerup', up);
    });
    return n;
  }
  const newCard = () => h('button', { type: 'button', class: 'bpc-new', style: { left: `${-CW - GAP}px`, top: '0px', width: `${CW}px`, height: `${CH}px` }, onclick: create, 'aria-label': 'New blueprint' }, icon('plus', 22), h('span', {}, 'New blueprint'));
  function paint() { world.replaceChildren(newCard(), ...boards.map(card)); }
  async function create() {
    try {
      const row = { id: uid(), name: 'Untitled blueprint', kind: 'board', folder_id: null, pinned: false, data: { v: 1, elements: [] }, preview: [] };
      await api.db.insert('blueprints', row).catch(async (e) => { if (/kind/.test(String(e?.message))) { delete row.kind; return api.db.insert('blueprints', row); } throw e; });
      window.dispatchEvent(new CustomEvent('architect:blueprints-changed'));
      go(row.id);
    } catch (e) { toast(friendlyError(e), { tone: 'error' }); }
  }
  // Dec 1 — Delete Blueprint. Confirm first (names it; its board contents go too). The card leaves the list
  // only once the server has really deleted it; if that fails it stays, with the reason and Retry.
  async function removeBoard(b) {
    const name = b.name || 'Untitled';
    const ok = await confirmDialog(`Delete “${name}”?`, `This deletes the Blueprint “${name}” and everything on its board — notes, images, frames and drawings. It can’t be undone.`, { ok: 'Delete Blueprint' });
    if (!ok) return;
    const attempt = async () => {
      try {
        await api.db.remove('blueprints', b.id, { direct: true });
        const still = await api.db.get('blueprints', b.id).catch(() => null);
        if (still) throw new Error('You don’t have permission to delete this Blueprint.');
      } catch (e) {
        toast(`Couldn’t delete “${name}” — ${friendlyError(e)}`, { tone: 'error', ms: 8000, action: { label: 'Retry', onClick: () => attempt() } });
        return;
      }
      boards = boards.filter((x) => x.id !== b.id);
      delete pos[b.id]; save();
      if (store.get(BPC_OPEN, null) === b.id) store.set(BPC_OPEN, null); // it was the last open board
      if (bpKeys()[b.id]) setBpKey(b.id, null).catch(() => {});
      if (inPlace?.id === b.id) showPicker();
      paint();
      window.dispatchEvent(new CustomEvent('architect:blueprints-changed'));
      toast(`Deleted “${name}”.`, { ms: 2200 });
    };
    await attempt();
  }
  async function load() {
    try {
      const rows = await api.db.select('blueprints', { columns: 'id,name,kind,preview,updated_at,user_id', order: 'updated_at.desc' })
        .catch(() => api.db.select('blueprints', { columns: 'id,name,kind,preview,updated_at', order: 'updated_at.desc' }))
        .catch(() => api.db.select('blueprints', { columns: 'id,name,preview,updated_at', order: 'updated_at.desc' }));
      boards = rows.filter((b) => !['space', 'personal', 'er', 'er-chat'].includes(b.kind));
    } catch (e) { toast(friendlyError(e), { tone: 'error' }); }
    paint();
    if (!cam) requestAnimationFrame(fit); else apply();
  }
  window.addEventListener('architect:blueprints-changed', load);
  vp.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.bpc-card, .bpc-new')) return;
    if (!cam) return;
    const sx = e.clientX, sy = e.clientY, c0 = { ...cam };
    vp.setPointerCapture(e.pointerId); vp.classList.add('is-panning');
    const mv = (ev) => { cam = { ...c0, x: c0.x + ev.clientX - sx, y: c0.y + ev.clientY - sy }; apply(); };
    const up = () => { vp.removeEventListener('pointermove', mv); vp.removeEventListener('pointerup', up); vp.classList.remove('is-panning'); save(); };
    vp.addEventListener('pointermove', mv); vp.addEventListener('pointerup', up);
  });
  vp.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!cam) return;
    const r = vp.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
    else { cam = { ...cam, x: cam.x - e.deltaX, y: cam.y - e.deltaY }; apply(); save(); }
  }, { passive: false });
  vp.addEventListener('contextmenu', (e) => e.preventDefault());
  if (cam) apply();
  load();
  // back to the Blueprint that was open when you left this view
  const was = host ? store.get(BPC_OPEN, null) : null;
  if (was) openInPlace(was);
  return { close };
}

/* ---------------- snapped objects: no gaps at the corners ---------------- */
// When objects sit against each other, their rounded corners leave little wedges where the board shows
// through. A corner is squared off when it lands on another object (shared edges, and junctions where three
// or four meet, even if the edges don't line up end to end). Exposed outer corners stay round, and moving an
// object away gives it its normal corners back. Only the corners change: each object keeps its own border, so
// a thin line still separates them.
const JOIN_TYPES = new Set(['widget', 'sticky']);
export function watchJoins(ed) {
  let raf = 0;
  const TOL = 3;
  const run = () => {
    raf = 0;
    const items = ed.els.filter((e) => JOIN_TYPES.has(e.type) && !(ed.isHidden?.(e)) && !e.rot);
    const inside = (p, r) => p.x >= r.x - TOL && p.x <= r.x + r.w + TOL && p.y >= r.y - TOL && p.y <= r.y + r.h + TOL;
    for (const el of items) {
      const node = ed.nodes?.get(el.id);
      if (!node) continue;
      const corners = { tl: { x: el.x, y: el.y }, tr: { x: el.x + el.w, y: el.y }, br: { x: el.x + el.w, y: el.y + el.h }, bl: { x: el.x, y: el.y + el.h } };
      const joined = [];
      for (const [k, p] of Object.entries(corners)) {
        if (items.some((o) => o.id !== el.id && inside(p, o))) joined.push(k);
      }
      const v = joined.join(' ');
      if ((node.dataset.join || '') !== v) { if (v) node.dataset.join = v; else delete node.dataset.join; }
    }
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(run); };
  const off1 = ed.on('change', kick);
  const off2 = ed.on('gesture', (on) => { if (!on) kick(); });
  kick();
  return () => { cancelAnimationFrame(raf); off1?.(); off2?.(); };
}
