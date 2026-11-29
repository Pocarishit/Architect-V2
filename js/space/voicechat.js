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
import { speak } from './chat.js';

const DESTS = [
  { id: 'space', label: 'Architect Space' },
  { id: 'variables', label: 'Variables' },
  { id: 'path', label: 'Path' },
];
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
 *   spaceChat(): { send(text) } for the Space's Voice chat (made on demand)
 *   varChat():   the open Variables chat { name(), send(text) } or null
 *   viewNow():   'space' | 'variables' | 'path' | anything else (→ space) — where it's opened from
 */
export function mountVoicePanel({ host, me, spaceChat, varChat, viewNow }) {
  const logKey = `architect.vc.log.${me?.id || 'me'}`;
  let dest = 'space';
  let open = false;
  const log = () => (store.get(logKey, []) || []).slice(-200);
  const destLabel = (id) => {
    if (id === 'variables') { const v = varChat?.(); return v ? `Variables · ${v.name?.() || 'chat'}` : 'Variables'; }
    return DESTS.find((d) => d.id === id)?.label || 'Architect Space';
  };

  const routeBtn = h('button', { type: 'button', class: 'vc-route', 'aria-haspopup': 'listbox', 'aria-label': 'Route to' });
  const list = h('div', { class: 'vc-log', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { class: 'vc-input', type: 'text', maxlength: 2000, placeholder: 'Say something…', 'aria-label': 'Say something', autocomplete: 'off' });
  const sendB = h('button', { type: 'button', class: 'vc-send', 'aria-label': 'Send', title: 'Send (Enter)' }, icon('send', 14));
  const box = h('div', { class: 'vc-box' }, h('span', { class: 'vc-box-ic' }, waveIcon(15)), h('span', { class: 'vc-chip' }, 'VOICE CHAT'), input, sendB);
  const pick = h('div', { class: 'vc-pick', role: 'listbox', hidden: true });
  const panel = h('aside', { class: 'vc-panel', role: 'dialog', 'aria-label': 'Voice Chat', hidden: true },
    h('header', { class: 'vc-head' },
      h('span', { class: 'vc-title' }, waveIcon(16), h('b', {}, 'Voice Chat'), h('span', { class: 'vc-tag' }, 'GLOBAL')),
      h('button', { type: 'button', class: 'vc-x', 'aria-label': 'Close Voice Chat', title: 'Close', onclick: () => setOpen(false) }, icon('close', 15))),
    h('div', { class: 'vc-routerow' }, h('span', { class: 'vc-routelab' }, 'ROUTE TO'), h('div', { class: 'vc-routewrap' }, routeBtn, pick)),
    list,
    h('div', { class: 'vc-foot' }, box));
  host.append(panel);

  function paintRoute() {
    routeBtn.replaceChildren(icon('share', 13), h('span', {}, destLabel(dest)), icon('chevronDown', 13));
    routeBtn.title = `New messages go to ${destLabel(dest)}`;
    input.setAttribute('aria-label', `Say something to ${destLabel(dest)}`);
  }
  function paintPick() {
    pick.replaceChildren(h('div', { class: 'vc-pick-head' }, 'CHOOSE A SPACE'),
      ...DESTS.map((d) => h('button', {
        type: 'button', role: 'option', class: ['vc-opt', d.id === dest && 'is-on'], 'aria-selected': String(d.id === dest),
        onclick: () => { dest = d.id; pick.hidden = true; paintRoute(); input.focus(); },
      }, h('span', {}, d.label), d.id === dest ? icon('check', 13) : null)));
  }
  routeBtn.addEventListener('click', () => { paintPick(); pick.hidden = !pick.hidden; });
  panel.addEventListener('pointerdown', (e) => { if (!pick.hidden && !pick.contains(e.target) && !routeBtn.contains(e.target)) pick.hidden = true; });

  function paintLog() {
    const items = log();
    if (!items.length) {
      list.replaceChildren(h('div', { class: 'vc-empty' }, waveIcon(22), h('b', {}, 'Voice Chat is ready'), h('span', {}, 'Use the box below to start.')));
      return;
    }
    list.replaceChildren(...items.map((m) => h('div', { class: 'vc-msg' },
      h('div', { class: 'vc-meta' }, h('span', { class: 'vc-to' }, `→ ${m.toLabel || destLabel(m.dest)}`), h('time', {}, new Date(m.ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))),
      h('div', { class: 'vc-bubble' }, m.text))));
    list.scrollTop = list.scrollHeight;
  }

  function submit() {
    const text = input.value.trim();
    if (!text) return;
    const toLabel = destLabel(dest);
    try {
      if (dest === 'variables') {
        const v = varChat?.();
        if (!v) { toast('No Variables chat is open — open one, or pick another space.', { tone: 'error', ms: 3200 }); return; }
        v.send(text);
        speak({ id: `vc-${Date.now()}`, text }, { force: true });
      } else {
        const vc = spaceChat?.();
        if (!vc) { toast('There’s no Voice chat here yet.', { tone: 'error' }); return; }
        vc.send(text);
      }
    } catch (e) { toast(e?.message || 'That didn’t send.', { tone: 'error' }); return; }
    input.value = '';
    store.set(logKey, [...log(), { id: `${Date.now()}`, text, ts: Date.now(), dest, toLabel }].slice(-200));
    paintLog();
  }
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (!pick.hidden) pick.hidden = true; else setOpen(false); }
  });
  input.addEventListener('keyup', (e) => e.stopPropagation());
  sendB.addEventListener('click', submit);
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target !== input) { e.stopPropagation(); setOpen(false); } });

  const syncButtons = () => document.querySelectorAll('.vc-btn').forEach((b) => { b.classList.toggle('is-on', open); b.setAttribute('aria-pressed', String(open)); b.setAttribute('data-tip', open ? 'Close Voice Chat' : 'Voice Chat'); });
  function setOpen(on) {
    open = !!on;
    if (open) {
      const v = viewNow?.();
      dest = v === 'variables' || v === 'path' ? v : 'space';
      paintRoute(); paintLog(); pick.hidden = true;
    }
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
    destroy() { window.removeEventListener('keydown', onKey, true); panel.remove(); },
  };
}
