// Enter to talk (Nov 24) — press Enter anywhere in Architect (when you're not typing) and a small Voice Chat
// composer opens over whatever you're looking at: no Voice Chat object to open, nothing to leave.
//   · Type and press Enter: the message is read out loud (text-to-speech).
//   · Or hold the mic (or click it to start / stop) to send your actual voice.
// Where it goes: if a Variables chat is open — on the board or picked from the sidebar — that chat is the
// destination (the message lands in its conversation and is read aloud there). Otherwise it goes to the
// Space's Voice chat, as before.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { toast } from '../core/ui.js';
import { uid } from '../core/util.js';
import { myVars, myVarsSource } from '../data/myvars.js';
import { foreignCats, sharedSource } from '../data/varshare.js';
import { api } from '../data/api.js';
const me = () => { try { return api.auth.current()?.user || null; } catch { return null; } };
import { speak } from './chat.js';
import { canRecord, startRecording, uploadMedia } from './media.js';

/* ---------------- Variables chats announce themselves ---------------- */
const chats = new Set(); // { root, name(), send(text), sendFiles(files), last }
/** A Variables chat that's open on screen registers here; returns the unregister function. */
export function registerVarChat(c) {
  const entry = { last: Date.now(), ...c };
  chats.add(entry);
  const touch = () => { entry.last = Date.now(); };
  c.root.addEventListener('pointerdown', touch, true);
  c.root.addEventListener('focusin', touch);
  return () => { chats.delete(entry); c.root.removeEventListener('pointerdown', touch, true); c.root.removeEventListener('focusin', touch); };
}
const visible = (n) => n?.isConnected && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
function openVarChat() {
  return [...chats].filter((c) => visible(c.root) && (c.isOpen?.() ?? true)).sort((a, b) => b.last - a.last)[0] || null;
}

/** The Variables chat open on screen right now (the one used last), or null — Global Voice Chat routes here. */
export function currentVarChat() { return openVarChat(); }

/* ---------------- the composer ---------------- */
let bar = null;

/* ---------------- Dec 2: where the Enter prompt can send ----------------
   The chip on the left of the prompt is a destination picker: the Architect Space, your Personal Space, or any
   Variables chat you can write to (yours, and the spaces shared with you) — not only the one on screen. Picking
   one changes the chip and the placeholder, keeps what you typed and never navigates. The message goes where the
   chip says. This is the Enter prompt's own choice: the universal Voice Chat sidebar is never rerouted by it. */
const srcOf = (key) => (key === 'mine' ? myVarsSource : sharedSource(key));
function topOf(data, sectionId) {
  const secs = data?.sections || [];
  let s = secs.find((x) => x.id === sectionId);
  const seen = new Set();
  while (s?.parent && !seen.has(s.id)) { seen.add(s.id); s = secs.find((x) => x.id === s.parent) || null; }
  return s || null;
}
function chatDests() {
  const out = [];
  const add = (key, data, owner) => {
    for (const e of data?.entries || []) {
      if (!e?.id) continue;
      const top = topOf(data, e.section);
      if (!top || top.organs) continue; // the Organ chats stay private
      out.push({ kind: 'var', src: key, entry: e.id, name: e.name || 'Untitled', parent: top.name || 'Space', owner });
    }
  };
  try { add('mine', myVars(), null); } catch {}
  try { for (const it of foreignCats()) add(it.id, it.data, it.data?.owner || null); } catch {}
  return out;
}
export function sayDestinations() {
  const base = [{ kind: 'space', name: 'Architect Space' }, { kind: 'personal', name: 'Personal Space' }];
  const chats = chatDests();
  const count = new Map();
  for (const d of chats) count.set(d.name.toLowerCase(), (count.get(d.name.toLowerCase()) || 0) + 1);
  for (const d of chats) d.dup = count.get(d.name.toLowerCase()) > 1;
  return [...base, ...chats];
}
const sameDest = (a, b) => !!a && !!b && a.kind === b.kind && (a.kind !== 'var' || (a.src === b.src && a.entry === b.entry));

/**
 * Open the composer. voiceChat: the Space's Voice chat — { send(text, files) } or a function that makes one.
 * spaceChat(which): the Voice chat of 'shared' (Architect Space) or 'personal' (Personal Space), when reachable.
 */
export function openSayComposer({ voiceChat, spaceChat = null, host = document.body } = {}) {
  if (bar?.isConnected) { bar.querySelector('input')?.focus(); return; }
  // Where it starts: the Variables chat open on screen, else the Architect Space's Voice chat.
  const auto = () => {
    const v = openVarChat();
    if (v?.entryId?.()) {
      const src = v.source === myVarsSource ? 'mine' : (foreignCats().find((it) => sharedSource(it.id) === v.source)?.id || null);
      if (src) return { kind: 'var', src, entry: v.entryId(), name: v.name?.() || 'this chat' };
    }
    if (v) return { kind: 'open', name: v.name?.() || 'this chat', v };
    return { kind: 'space', name: 'Voice chat' };
  };
  let d = auto();
  const nameOf = (x) => {
    if (x.kind === 'var') { const e = (srcOf(x.src).get()?.entries || []).find((q) => q.id === x.entry); return e?.name || x.name || 'Chat'; }
    if (x.kind === 'personal') return 'Personal Space';
    if (x.kind === 'space') return x.name === 'Voice chat' ? 'Voice chat' : 'Architect Space';
    return x.name || 'this chat';
  };
  const input = h('input', { class: 'say-input', maxlength: 2000, autocomplete: 'off' });
  const to = h('button', { type: 'button', class: 'say-to say-chip', 'aria-haspopup': 'listbox' });
  const pick = h('div', { class: 'say-pick', role: 'listbox', hidden: true });
  const mic = h('button', { type: 'button', class: 'say-mic', 'aria-label': 'Record a voice message', title: 'Voice message — click to start, click again to send (Esc cancels)', hidden: !canRecord() }, icon('mic', 15));
  const send = h('button', { type: 'button', class: 'say-send', 'aria-label': 'Send', title: 'Send (Enter)' }, icon('send', 14));
  bar = h('div', { class: 'say-pop', role: 'dialog', 'aria-label': 'Say something' }, h('span', { class: 'say-ic' }, icon('speaker', 15)), to, input, mic, send, pick);
  function paintTo() {
    const n = nameOf(d);
    to.replaceChildren(h('span', {}, n.toUpperCase()), icon('chevronDown', 11));
    to.title = `Sending to ${n} — click to change`;
    to.setAttribute('aria-label', `Destination: ${n}. Change`);
    input.placeholder = `Say something to ${n}…`;
    input.setAttribute('aria-label', `Message to ${n}`);
  }
  paintTo();
  host.append(bar);
  requestAnimationFrame(() => bar?.classList.add('is-in'));
  input.focus();

  let query = '';
  function paintPick() {
    const q = query.trim().toLowerCase();
    const all = sayDestinations().filter((x) => !q || `${x.name} ${x.parent || ''}`.toLowerCase().includes(q));
    const cur = d.kind === 'open' ? null : d;
    const opt = (x) => {
      const on = sameDest(x, cur);
      return h('button', { type: 'button', role: 'option', class: ['say-opt', on && 'is-on'], 'aria-selected': String(on), onclick: () => choose(x) },
        h('span', { class: 'say-opt-name' }, x.name), x.kind === 'var' && x.dup ? h('small', {}, x.parent) : null, on ? icon('check', 13) : null);
    };
    const groups = [];
    const arch = all.filter((x) => x.kind !== 'var');
    if (arch.length) groups.push(h('div', { class: 'say-pick-head' }, 'ARCHITECT'), ...arch.map(opt));
    const by = new Map();
    for (const x of all.filter((y) => y.kind === 'var')) { const k = `${x.src}|${x.parent}`; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
    for (const xs of by.values()) groups.push(h('div', { class: 'say-pick-head' }, `${xs[0].parent.toUpperCase()}${xs[0].owner ? ` · ${String(xs[0].owner).toUpperCase()}` : ''}`), ...xs.map(opt));
    if (!all.length) groups.push(h('div', { class: 'say-pick-none' }, 'Nothing matches.'));
    const search = h('input', { class: 'say-pick-q', type: 'search', placeholder: 'Find a space or chat…', value: query, 'aria-label': 'Find a destination', autocomplete: 'off' });
    search.addEventListener('input', () => { query = search.value; const pos = search.selectionStart; paintPick(); const s2 = pick.querySelector('.say-pick-q'); s2?.focus(); try { s2?.setSelectionRange(pos, pos); } catch {} });
    search.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); closePick(); input.focus(); }
      else if (e.key === 'Enter') { e.preventDefault(); pick.querySelector('.say-opt')?.click(); }
    });
    pick.replaceChildren(search, h('div', { class: 'say-pick-list' }, ...groups));
  }
  function choose(x) { d = { ...x }; closePick(); paintTo(); input.focus(); } // the draft stays as it is
  function closePick() { pick.hidden = true; query = ''; bar?.classList.remove('is-picking'); }
  function openPick() {
    if (!pick.hidden) { closePick(); input.focus(); return; }
    query = ''; paintPick(); pick.hidden = false; bar.classList.add('is-picking');
    requestAnimationFrame(() => { pick.querySelector('.say-opt.is-on')?.scrollIntoView({ block: 'nearest' }); pick.querySelector('.say-pick-q')?.focus(); });
  }
  to.addEventListener('click', openPick);

  let rec = null, ticker = null;
  const close = () => { rec?.cancel(); rec = null; clearInterval(ticker); bar?.remove(); bar = null; window.removeEventListener('pointerdown', outside, true); };
  const outside = (e) => { if (bar && !bar.contains(e.target) && !rec) close(); };
  setTimeout(() => window.addEventListener('pointerdown', outside, true), 0);

  async function deliver({ text = '', files = null }) {
    const x = d;
    if (x.kind === 'open') {
      if (text) { x.v.send(text); speak({ id: `say-${Date.now()}`, text }, { force: true }); }
      if (files?.length) x.v.sendFiles(files);
      return true;
    }
    if (x.kind === 'var') {
      // The chat on screen sends through its own view; any other chat is written to its space directly.
      const v = [...chats].find((c) => c.entryId?.() === x.entry && c.isOpen?.() && visible(c.root));
      if (v) {
        if (text) v.send(text);
        if (files?.length) v.sendFiles(files);
      } else {
        const src = srcOf(x.src);
        const cur = src.get();
        if (!cur || !(cur.entries || []).some((e) => e.id === x.entry)) { toast(`“${nameOf(x)}” isn’t there any more — pick another destination.`, { tone: 'error', ms: 3600 }); return false; }
        const n = { id: uid(), by: me()?.id || null, name: me()?.username || '', ts: Date.now(), text: String(text || '').slice(0, 4000), files: files || [] };
        src.set({ entries: cur.entries.map((e) => (e.id === x.entry ? { ...e, notes: [...(e.notes || []), n].slice(-600) } : e)) });
      }
      if (text) speak({ id: `say-${Date.now()}`, text }, { force: true });
      return true;
    }
    const which = x.kind === 'personal' ? 'personal' : 'shared';
    const vc = x.kind === 'personal' ? spaceChat?.('personal') : (spaceChat?.('shared') || (typeof voiceChat === 'function' ? voiceChat() : voiceChat));
    if (!vc) { toast(which === 'personal' ? 'Open your Personal Space once, then it can receive messages.' : 'There’s no Voice chat here yet.', { tone: 'error', ms: 3200 }); return false; }
    vc.send(text, files); // the Voice chat reads typed messages aloud for everyone
    return true;
  }
  async function submit() {
    const t = input.value.trim();
    if (!t) { close(); return; }
    const label = nameOf(d);
    if (await deliver({ text: t })) { input.value = ''; toast(`Said to ${label}.`, { ms: 1200 }); }
  }
  async function toggleRec() {
    if (!rec) {
      try {
        rec = await startRecording({ onTick: (s) => { mic.dataset.t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; } });
        bar.classList.add('is-rec'); mic.setAttribute('aria-label', 'Stop and send'); input.placeholder = 'Recording… click the mic to send, Esc to cancel';
      } catch { toast('The microphone isn’t available.', { tone: 'error' }); rec = null; }
      return;
    }
    const r = rec; rec = null;
    bar.classList.remove('is-rec'); delete mic.dataset.t;
    const got = await r.stop();
    if (!got) { close(); return; }
    bar.classList.add('is-busy');
    try {
      const up = await uploadMedia(got.file, { dur: got.dur });
      await deliver({ files: [{ kind: 'audio', path: up.path, name: up.name, dur: got.dur }] });
      toast(`Voice message sent to ${nameOf(d)}.`, { ms: 1400 });
    } catch (e) { toast(e?.message || 'The voice message didn’t send.', { tone: 'error' }); }
    close();
  }
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (!pick.hidden) closePick(); else close(); }
  });
  bar.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!pick.hidden) { closePick(); input.focus(); } else close(); } });
  mic.addEventListener('click', toggleRec);
  send.addEventListener('click', submit);
  input.addEventListener('blur', () => setTimeout(() => { if (bar && !rec && pick.hidden && !bar.contains(document.activeElement) && !input.value.trim()) close(); }, 200));
}

/** Should this Enter open the composer? Not while typing, in a menu or dialog, or on something clickable. */
export function enterOpensComposer(e) {
  if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || e.repeat) return false;
  const t = e.target;
  if (t instanceof Element) {
    if (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], button, a[href], [role="button"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"], summary, iframe')) return false;
  }
  if (document.querySelector('.dlg-overlay:not(.is-closing), .menu, .popover, .er-room')) return false;
  return true;
}
