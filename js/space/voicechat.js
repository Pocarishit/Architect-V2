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
import { store } from '../core/util.js';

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
  const draftKey = `architect.vc.draft.${me?.id || 'me'}`;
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

  /* Dec 1n — one universal Voice Chat. No ROUTE TO row, no destination chip, no hidden routing by where it's
     opened from: every message goes to the same global conversation (the Architect Space's Voice chat, read out
     loud for whoever is there), and every entry point shows the same history and the same unsent draft. */
  const GLOBAL = { kind: 'space' };
  try { store.set(`architect.vc.dest.${me?.id || 'me'}`, null); } catch {} // the old per-device destination is gone

  const list = h('div', { class: 'vc-log', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { class: 'vc-input', type: 'text', maxlength: 2000, placeholder: 'Say something to Voice Chat…', 'aria-label': 'Say something to Voice Chat', autocomplete: 'off' });
  const micB = h('button', { type: 'button', class: 'vc-mic', 'aria-label': 'Speak', title: 'Speak (fills the box)' }, icon('mic', 14));
  const sendB = h('button', { type: 'button', class: 'vc-send', 'aria-label': 'Send', title: 'Send (Enter)' }, icon('send', 14));
  const box = h('div', { class: 'vc-box' }, h('span', { class: 'vc-box-ic' }, waveIcon(15)), input, micB, sendB);
  const foot = h('div', { class: 'vc-foot' }, box);
  const panel = h('aside', { class: 'vc-panel', role: 'dialog', 'aria-label': 'Voice Chat', hidden: true },
    h('header', { class: 'vc-head' },
      h('span', { class: 'vc-title' }, waveIcon(16), h('b', {}, 'Voice Chat'), h('span', { class: 'vc-tag' }, 'GLOBAL')),
      h('button', { type: 'button', class: 'vc-x', 'aria-label': 'Close Voice Chat', title: 'Close', onclick: () => setOpen(false) }, icon('close', 15))),
    list,
    foot);
  host.append(panel);

  // The microphone: speech fills the message box (Chrome / Edge). Send stays your call.
  let rec = null;
  micB.addEventListener('click', () => {
    if (rec) { try { rec.stop(); } catch {} return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Speaking needs Chrome or Edge here.', { ms: 2600 }); return; }
    rec = new SR(); rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = false;
    const before = input.value ? `${input.value.trim()} ` : '';
    micB.classList.add('is-on');
    rec.onresult = (e) => { let t = ''; for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; input.value = before + t; store.set(draftKey, input.value || null); };
    rec.onend = () => { rec = null; micB.classList.remove('is-on'); input.focus(); };
    rec.onerror = () => {};
    try { rec.start(); } catch { rec = null; micB.classList.remove('is-on'); }
  });

  function paintLog() {
    const items = log();
    if (!items.length) {
      list.replaceChildren(h('div', { class: 'vc-empty' }, waveIcon(22), h('b', {}, 'Voice Chat is ready'), h('span', {}, 'Use the box below to start. It clears each day.')));
      return;
    }
    list.replaceChildren(...items.map((m) => h('div', { class: 'vc-msg' },
      h('div', { class: 'vc-meta' }, h('time', {}, new Date(m.ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))),
      h('div', { class: 'vc-bubble' }, m.text))));
    list.scrollTop = list.scrollHeight;
  }

  function submit() {
    const text = input.value.trim();
    if (!text) return;
    try {
      const vc = spaceChat?.('shared');
      if (!vc) { toast('Voice Chat isn’t ready yet — try again in a moment.', { tone: 'error', ms: 3200 }); return; }
      vc.send(text);
    } catch (e) { toast(e?.message || 'That didn’t send.', { tone: 'error' }); return; }
    input.value = ''; store.set(draftKey, null);
    store.set(logKey, [...log(), { id: `${Date.now()}`, text, ts: Date.now(), dest: 'space', toLabel: 'Voice Chat' }].slice(-200));
    paintLog();
  }
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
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
      const saved = store.get(draftKey, '') || '';
      if (saved !== input.value) input.value = saved; // the same draft from every entry point
      paintLog();
    }
    void viewNow; void varChat; void GLOBAL;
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
    destroy() { window.removeEventListener('keydown', onKey, true); clearTimeout(dayTimer); try { rec?.abort(); } catch {} panel.remove(); },
  };
}
