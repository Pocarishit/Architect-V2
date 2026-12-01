// ARCHITECT — Global Voice Chat (Nov 29f).
// A right-side panel you can open from anywhere in Architect — the waveform button between Call and Present on
// the Space, More → Voice Chat in the sidebar, or Ctrl/⌘ + Shift + V — without starting a video call or leaving
// what's on screen. ROUTE TO says where new messages go: it starts at the place you opened it from (the
// Architect Space, Variables or Path) and you can pick another. Changing it only affects new messages: what you
// already said stays where it went, and the view on screen doesn't change.
//   · Architect Space / Path → the Space's Voice chat (read out loud for everyone there, as before).
//   · Variables → the Variables chat that's open on screen (if none is, it says so instead of sending).
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { toast } from '../core/ui.js';
import { store, uid } from '../core/util.js';
import { speak } from './chat.js';
import { myVars, myVarsSource } from '../data/myvars.js';
import { foreignCats, sharedSource } from '../data/varshare.js';

const NS = 'http://www.w3.org/2000/svg';
/** The waveform mark (five rounded bars). */
export function waveIcon(size = 18) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', String(size)); s.setAttribute('height', String(size));
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.6');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<path d="M4 10.5v3M8 7.5v9M12 4.5v15M16 7.5v9M20 10.5v3"/>';
  return s;
}

/**
 * mountVoicePanel({ host, me, spaceChat, varChat, viewNow })
 *   spaceChat(mode?): { send(text) } for a Space's Voice chat — 'shared' (default) or 'personal'
 *   varChat():   the open Variables chat { name(), entryId(), source, send(text) } or null
 *   viewNow():   'space' | 'variables' | 'path' | anything else (→ space) — where it's opened from
 *
 * Nov 30 — the chip beside the message box is the destination picker: any space, board or chat you can send to
 * anywhere in Architect (the Architect Space, your Personal Space, Path, and every Variables chat of yours or
 * shared with you), not only the tab on screen. The chip and ROUTE TO are the same choice; picking one never
 * navigates or clears what you typed. A message goes where the chip says when you press Send, and what you
 * already sent stays where it went.
 */
export function mountVoicePanel({ host, me, spaceChat, varChat, viewNow }) {
  const logKey = `architect.vc.log.${me?.id || 'me'}`;
  const pendKey = `architect.vc.pending.${me?.id || 'me'}`;
  /* Dec 1 — one global conversation for your account. Every entry point (the Space's waveform button, the
     sidebar, Variables, Ctrl/⌘+Shift+V, any room) opens the same history and the same draft, and the panel keeps
     its state when you switch tabs, Variables sections or rooms. ROUTE TO / the chip only decide where the NEXT
     message goes — opening Voice Chat somewhere else no longer changes it behind your back. The destination and
     the draft are kept on this device, so they're the same after a reload too. */
  const destKey = `architect.vc.dest.${me?.id || 'me'}`;
  const draftKey = `architect.vc.draft.${me?.id || 'me'}`;
  let dest = store.get(destKey, null) || { kind: 'space' };
  const saveDest = () => store.set(destKey, dest);
  let open = false;
  // Dec 1 — the conversation clears every day (saves storage). Yesterday's messages aren't kept here: they wait
  // in a small queue until Kami summarises the day into his mind (kami-mind.js), then they're gone for good.
  // (The messages themselves still live where they were sent — the Space's Voice chat or the Variables chat.)
  const today = () => new Date().toDateString();
  function rollover() {
    const all = store.get(logKey, []) || [];
    const old = all.filter((m) => new Date(m.ts).toDateString() !== today());
    if (!old.length) return all;
    const keep = all.filter((m) => !old.includes(m));
    // plain localStorage (JSON) — Kami's mind reads this key directly
    let prev = []; try { prev = JSON.parse(localStorage.getItem(pendKey)) || []; } catch {}
    const pend = [...prev, ...old.map((m) => ({ ts: m.ts, text: String(m.text || '').slice(0, 500), toLabel: m.toLabel || '' }))];
    try { localStorage.setItem(pendKey, JSON.stringify(pend.slice(-400))); } catch {}
    store.set(logKey, keep);
    return keep;
  }
  const log = () => rollover().slice(-200);
  let dayTimer = 0;
  (function atMidnight() {
    const d = new Date(); const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 5);
    dayTimer = setTimeout(() => { rollover(); if (open) paintLog(); atMidnight(); }, next - d);
  })();

  /* ---------- where you can send ---------- */
  const srcOf = (key) => (key === 'mine' ? myVarsSource : sharedSource(key));
  function topName(data, sectionId) {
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
        const top = topName(data, e.section);
        if (!top || top.organs) continue; // the Organ chats stay private
        out.push({ kind: 'var', src: key, entry: e.id, name: e.name || 'Untitled', parent: top.name || 'Space', owner });
      }
    };
    add('mine', myVars(), null);
    for (const it of foreignCats()) add(it.id, it.data, it.data?.owner || null);
    return out;
  }
  function allDests() {
    const base = [
      { kind: 'space', name: 'Architect Space', group: 'Architect' },
      { kind: 'personal', name: 'Personal Space', group: 'Architect' },
      { kind: 'path', name: 'Path', group: 'Architect' },
    ];
    const chats = chatDests();
    // the same name twice: show which space each one is in
    const count = new Map();
    for (const d of chats) count.set(d.name.toLowerCase(), (count.get(d.name.toLowerCase()) || 0) + 1);
    for (const d of chats) d.dup = count.get(d.name.toLowerCase()) > 1;
    return [...base, ...chats];
  }
  const sameDest = (a, b) => a && b && a.kind === b.kind && (a.kind !== 'var' || (a.src === b.src && a.entry === b.entry));
  function liveName(d) {
    if (d.kind !== 'var') return d.name || { space: 'Architect Space', personal: 'Personal Space', path: 'Path' }[d.kind] || 'Architect Space';
    const e = (srcOf(d.src).get()?.entries || []).find((x) => x.id === d.entry);
    return e?.name || d.name || 'Chat';
  }
  const destLabel = (d) => liveName(d) + (d.kind === 'var' && d.dup ? ` · ${d.parent}` : '');

  const routeBtn = h('button', { type: 'button', class: 'vc-route', 'aria-haspopup': 'listbox', 'aria-label': 'Route to' });
  const list = h('div', { class: 'vc-log', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { class: 'vc-input', type: 'text', maxlength: 2000, placeholder: 'Say something…', 'aria-label': 'Say something', autocomplete: 'off' });
  const sendB = h('button', { type: 'button', class: 'vc-send', 'aria-label': 'Send', title: 'Send (Enter)' }, icon('send', 14));
  const chip = h('button', { type: 'button', class: 'vc-chip vc-chip-pick', 'aria-haspopup': 'listbox' });
  const box = h('div', { class: 'vc-box' }, h('span', { class: 'vc-box-ic' }, waveIcon(15)), chip, input, sendB);
  const pick = h('div', { class: 'vc-pick', role: 'listbox', hidden: true });
  const routeWrap = h('div', { class: 'vc-routewrap' }, routeBtn);
  const foot = h('div', { class: 'vc-foot' }, box);
  const panel = h('aside', { class: 'vc-panel', role: 'dialog', 'aria-label': 'Voice Chat', hidden: true },
    h('header', { class: 'vc-head' },
      h('span', { class: 'vc-title' }, waveIcon(16), h('b', {}, 'Voice Chat'), h('span', { class: 'vc-tag' }, 'GLOBAL')),
      h('button', { type: 'button', class: 'vc-x', 'aria-label': 'Close Voice Chat', title: 'Close', onclick: () => setOpen(false) }, icon('close', 15))),
    h('div', { class: 'vc-routerow' }, h('span', { class: 'vc-routelab' }, 'ROUTE TO'), routeWrap),
    list,
    foot);
  host.append(panel);

  function paintRoute() {
    const label = destLabel(dest);
    routeBtn.replaceChildren(icon('share', 13), h('span', {}, label), icon('chevronDown', 13));
    routeBtn.title = `New messages go to ${label}`;
    chip.replaceChildren(h('span', {}, label.toUpperCase()), icon('chevronDown', 10));
    chip.title = `Sending to ${label} — click to change`;
    chip.setAttribute('aria-label', `Destination: ${label}. Change`);
    input.setAttribute('aria-label', `Say something to ${label}`);
  }
  let query = '';
  function paintPick() {
    const q = query.trim().toLowerCase();
    const all = allDests().filter((d) => !q || `${d.name} ${d.parent || ''}`.toLowerCase().includes(q));
    const opt = (d) => {
      const on = sameDest(d, dest);
      return h('button', {
        type: 'button', role: 'option', class: ['vc-opt', on && 'is-on'], 'aria-selected': String(on),
        onclick: () => choose(d),
      }, h('span', { class: 'vc-opt-name' }, d.name), d.kind === 'var' && d.dup ? h('small', { class: 'vc-opt-parent' }, d.parent) : null, on ? icon('check', 13) : null);
    };
    const groups = [];
    const arch = all.filter((d) => d.kind !== 'var');
    if (arch.length) groups.push(h('div', { class: 'vc-pick-head' }, 'ARCHITECT'), ...arch.map(opt));
    const bySpace = new Map();
    for (const d of all.filter((x) => x.kind === 'var')) { const k = `${d.src}|${d.parent}`; if (!bySpace.has(k)) bySpace.set(k, []); bySpace.get(k).push(d); }
    for (const [k, ds] of bySpace) {
      const d0 = ds[0];
      groups.push(h('div', { class: 'vc-pick-head' }, `${d0.parent.toUpperCase()}${d0.owner ? ` · ${String(d0.owner).toUpperCase()}` : ''}`), ...ds.map(opt));
      void k;
    }
    if (!all.length) groups.push(h('div', { class: 'vc-pick-none' }, 'Nothing matches.'));
    const search = h('input', { class: 'vc-pick-q', type: 'search', placeholder: 'Find a space or chat…', value: query, 'aria-label': 'Find a destination', autocomplete: 'off' });
    search.addEventListener('input', () => { query = search.value; const pos = search.selectionStart; paintPick(); const s2 = pick.querySelector('.vc-pick-q'); s2?.focus(); try { s2?.setSelectionRange(pos, pos); } catch {} });
    search.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); closePick(); input.focus(); }
      else if (e.key === 'Enter') { e.preventDefault(); pick.querySelector('.vc-opt')?.click(); }
    });
    pick.replaceChildren(search, h('div', { class: 'vc-pick-list' }, ...groups));
  }
  function choose(d) {
    dest = { ...d }; saveDest();
    closePick(); paintRoute();
    input.focus(); // the draft stays as it is
  }
  function closePick() { pick.hidden = true; query = ''; }
  function openPick(where) {
    if (!pick.hidden && pick.parentElement === where) { closePick(); return; }
    where.append(pick);
    pick.classList.toggle('is-up', where === foot);
    query = ''; paintPick(); pick.hidden = false;
    requestAnimationFrame(() => { pick.querySelector('.vc-opt.is-on')?.scrollIntoView({ block: 'nearest' }); pick.querySelector('.vc-pick-q')?.focus(); });
  }
  routeBtn.addEventListener('click', () => openPick(routeWrap));
  chip.addEventListener('click', () => openPick(foot));
  panel.addEventListener('pointerdown', (e) => { if (!pick.hidden && !pick.contains(e.target) && !routeBtn.contains(e.target) && !chip.contains(e.target)) closePick(); });

  function paintLog() {
    const items = log();
    if (!items.length) {
      list.replaceChildren(h('div', { class: 'vc-empty' }, waveIcon(22), h('b', {}, 'Voice Chat is ready'), h('span', {}, 'Use the box below to start. It clears each day.')));
      return;
    }
    list.replaceChildren(...items.map((m) => h('div', { class: 'vc-msg' },
      h('div', { class: 'vc-meta' }, h('span', { class: 'vc-to' }, `→ ${m.toLabel || destLabel(m.to || { kind: m.dest === 'variables' ? 'space' : m.dest || 'space' })}`), h('time', {}, new Date(m.ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))),
      h('div', { class: 'vc-bubble' }, m.text))));
    list.scrollTop = list.scrollHeight;
  }

  function submit() {
    const text = input.value.trim();
    if (!text) return;
    const to = { ...dest }; // where the chip points right now
    const toLabel = destLabel(to);
    try {
      if (to.kind === 'var') {
        const src = srcOf(to.src);
        const cur = src.get();
        if (!cur || !(cur.entries || []).some((e) => e.id === to.entry)) { toast(`“${toLabel}” isn’t there any more — pick another destination.`, { tone: 'error', ms: 3600 }); return; }
        const n = { id: uid(), by: me?.id || null, name: me?.username || '', ts: Date.now(), text: text.slice(0, 4000), files: [] };
        src.set({ entries: cur.entries.map((e) => (e.id === to.entry ? { ...e, notes: [...(e.notes || []), n].slice(-600) } : e)) });
        speak({ id: `vc-${Date.now()}`, text }, { force: true });
      } else {
        const vc = spaceChat?.(to.kind === 'personal' ? 'personal' : 'shared');
        if (!vc) { toast(to.kind === 'personal' ? 'Open your Personal Space once, then it can receive messages.' : 'There’s no Voice chat here yet.', { tone: 'error', ms: 3200 }); return; }
        vc.send(text);
      }
    } catch (e) { toast(e?.message || 'That didn’t send.', { tone: 'error' }); return; }
    input.value = ''; store.set(draftKey, null);
    store.set(logKey, [...log(), { id: `${Date.now()}`, text, ts: Date.now(), dest: to.kind, to, toLabel }].slice(-200));
    paintLog();
  }
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (!pick.hidden) closePick(); else setOpen(false); }
  });
  input.addEventListener('keyup', (e) => e.stopPropagation());
  input.value = store.get(draftKey, '') || ''; // the draft you left, wherever you left it
  input.addEventListener('input', () => store.set(draftKey, input.value || null));
  sendB.addEventListener('click', submit);
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target !== input) { e.stopPropagation(); setOpen(false); } });

  const syncButtons = () => document.querySelectorAll('.vc-btn').forEach((b) => { b.classList.toggle('is-on', open); b.setAttribute('aria-pressed', String(open)); b.setAttribute('data-tip', open ? 'Close Voice Chat' : 'Voice Chat'); });
  function setOpen(on) {
    open = !!on;
    if (open) {
      // the same destination as last time, wherever it's opened from (a chat that no longer exists falls back
      // to the Architect Space — and says so on the chip)
      dest = store.get(destKey, null) || dest;
      if (dest.kind === 'var') {
        const live = allDests().find((d) => sameDest(d, dest));
        if (live) dest = { ...live }; else if (myVars()) { dest = { kind: 'space' }; saveDest(); }
      }
      const saved = store.get(draftKey, '') || '';
      if (saved && saved !== input.value) input.value = saved;
      paintRoute(); paintLog(); closePick();
    }
    void viewNow; void varChat;
    panel.hidden = !open;
    panel.classList.toggle('is-in', open);
    syncButtons();
    if (open) requestAnimationFrame(() => input.focus({ preventScroll: true }));
  }
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.key === 'V' || e.key === 'v')) { e.preventDefault(); e.stopPropagation(); setOpen(!open); }
  };
  window.addEventListener('keydown', onKey, true);

  return {
    toggle: () => setOpen(!open),
    open: () => setOpen(true),
    close: () => setOpen(false),
    isOpen: () => open,
    /** A waveform button for a toolbar (the Space's top bar makes one per canvas). */
    button() {
      const b = h('button', { type: 'button', class: 'bp-icon vc-btn', 'aria-label': 'Voice Chat', 'aria-pressed': String(open), 'data-tip': 'Voice Chat', 'data-tip-pos': 'bottom', onclick: (e) => { e.stopPropagation(); setOpen(!open); } }, waveIcon(20));
      b.classList.toggle('is-on', open);
      return b;
    },
    destroy() { window.removeEventListener('keydown', onKey, true); clearTimeout(dayTimer); panel.remove(); },
  };
}
