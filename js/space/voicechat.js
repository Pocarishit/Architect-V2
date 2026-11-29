// ARCHITECT — Global Voice Chat (Nov 29f).
// A right-side panel you can open from anywhere in Architect — the waveform button between Call and Present on
// the Space, More → Voice Chat in the sidebar, or Ctrl/⌘ + Shift + V — without starting a video call or leaving
// what's on screen. ROUTE TO says where new messages go: it starts at the place you opened it from (the
// Architect Space, Variables or Path) and you can pick another. Changing it only affects new messages: what you
// already said stays where it went, and the view on screen doesn't change.
//   · Architect Space / Path → the Space's Voice chat (read out loud for everyone there, as before).
//   · Variables → the Variables chat that's open on screen (if none is, it says so instead of sending).
// Nov 30 — the composer chip is a destination picker: it shows where the next message goes (e.g. RADICAL
// USEFULNESS) and can pick any Variables chat in any of your spaces, not just the one on screen. The chip and
// ROUTE TO are one setting. A message goes where the chip says at the moment you press Send; sent messages
// keep the destination they went to.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { toast } from '../core/ui.js';
import { store, uid } from '../core/util.js';
import { speak } from './chat.js';
import { myVars, setMyVars, loadMyVars } from '../data/myvars.js';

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
  // dest: 'space' | 'path' | 'variables' (the chat open on screen) | 'var:<entryId>' (a specific chat)
  let dest = 'space';
  let picked = false; // you chose a destination: reopening the panel keeps it
  let open = false;
  const log = () => (store.get(logKey, []) || []).slice(-200);

  /* ---------- every Variables chat you can send to ---------- */
  function varChats() {
    const d = myVars();
    const secs = d?.sections || [];
    const byId = new Map(secs.map((x) => [x.id, x]));
    const topOf = (sid) => { let x = byId.get(sid); const seen = new Set(); while (x?.parent && !seen.has(x.id)) { seen.add(x.id); x = byId.get(x.parent); } return x || null; };
    const out = (d?.entries || []).filter((e) => e && !e.kind && byId.has(e.section)).map((e) => {
      const top = topOf(e.section), sec = byId.get(e.section);
      return { id: `var:${e.id}`, entry: e.id, label: e.name || 'Chat', space: top?.name || 'Variables', sub: sec && sec !== top ? sec.name : '', organs: !!top?.organs };
    }).filter((x) => !x.organs);
    const count = new Map();
    out.forEach((x) => count.set(x.label.toLowerCase(), (count.get(x.label.toLowerCase()) || 0) + 1));
    out.forEach((x) => { x.dup = count.get(x.label.toLowerCase()) > 1; });
    return out;
  }
  const varById = (id) => varChats().find((x) => x.id === id) || null;
  const destLabel = (id) => {
    if (id === 'variables') { const v = varChat?.(); return v ? `Variables · ${v.name?.() || 'chat'}` : 'Variables'; }
    if (String(id).startsWith('var:')) { const x = varById(id); return x ? (x.dup ? `${x.label} · ${x.space}` : x.label) : 'Variables chat'; }
    return DESTS.find((d) => d.id === id)?.label || 'Architect Space';
  };
  // the chip says only the chat's name (the parent space only when two chats share a name)
  const chipLabel = (id) => {
    if (String(id).startsWith('var:')) return destLabel(id);
    if (id === 'variables') { const v = varChat?.(); return v?.name?.() || 'Variables'; }
    return destLabel(id);
  };

  const routeBtn = h('button', { type: 'button', class: 'vc-route', 'aria-haspopup': 'listbox', 'aria-label': 'Route to' });
  const list = h('div', { class: 'vc-log', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { class: 'vc-input', type: 'text', maxlength: 2000, placeholder: 'Say something…', 'aria-label': 'Say something', autocomplete: 'off' });
  const sendB = h('button', { type: 'button', class: 'vc-send', 'aria-label': 'Send', title: 'Send (Enter)' }, icon('send', 14));
  const chip = h('button', { type: 'button', class: 'vc-chip vc-chip-btn', 'aria-haspopup': 'listbox' });
  const box = h('div', { class: 'vc-box' }, h('span', { class: 'vc-box-ic' }, waveIcon(15)), chip, input, sendB);
  const pick = h('div', { class: 'vc-pick', role: 'listbox', 'aria-label': 'Send to', hidden: true });
  const panel = h('aside', { class: 'vc-panel', role: 'dialog', 'aria-label': 'Voice Chat', hidden: true },
    h('header', { class: 'vc-head' },
      h('span', { class: 'vc-title' }, waveIcon(16), h('b', {}, 'Voice Chat'), h('span', { class: 'vc-tag' }, 'GLOBAL')),
      h('button', { type: 'button', class: 'vc-x', 'aria-label': 'Close Voice Chat', title: 'Close', onclick: () => setOpen(false) }, icon('close', 15))),
    h('div', { class: 'vc-routerow' }, h('span', { class: 'vc-routelab' }, 'ROUTE TO'), h('div', { class: 'vc-routewrap' }, routeBtn)),
    list,
    h('div', { class: 'vc-foot' }, box),
    pick);
  host.append(panel);

  function paintRoute() {
    routeBtn.replaceChildren(icon('share', 13), h('span', {}, destLabel(dest)), icon('chevronDown', 13));
    routeBtn.title = `New messages go to ${destLabel(dest)}`;
    chip.replaceChildren(h('span', {}, chipLabel(dest).toUpperCase()), icon('chevronDown', 11));
    chip.title = `Sending to ${destLabel(dest)} — click to change`;
    chip.setAttribute('aria-label', `Send to: ${destLabel(dest)}. Change destination`);
    input.setAttribute('aria-label', `Say something to ${destLabel(dest)}`);
  }
  function choose(id) {
    dest = id; picked = true;
    closePick();
    paintRoute(); // the chip and ROUTE TO together; the draft stays, nothing navigates
    input.focus({ preventScroll: true });
  }
  let pickAnchor = null, query = '';
  function closePick() { pick.hidden = true; pickAnchor?.setAttribute('aria-expanded', 'false'); pickAnchor = null; }
  function paintPick() {
    const q = query.trim().toLowerCase();
    const opt = (id, label, sub) => h('button', {
      type: 'button', role: 'option', class: ['vc-opt', id === dest && 'is-on'], 'aria-selected': String(id === dest), 'data-id': id,
      onclick: () => choose(id),
    }, h('span', { class: 'vc-opt-txt' }, h('span', {}, label), sub ? h('small', {}, sub) : null), id === dest ? icon('check', 13) : null);
    const spaces = DESTS.filter((d) => !q || d.label.toLowerCase().includes(q));
    const chats = varChats().filter((x) => !q || x.label.toLowerCase().includes(q) || x.space.toLowerCase().includes(q));
    const groups = new Map();
    for (const x of chats) { if (!groups.has(x.space)) groups.set(x.space, []); groups.get(x.space).push(x); }
    const search = h('input', { class: 'vc-pick-search', type: 'search', placeholder: 'Find a chat or space…', value: query, 'aria-label': 'Find a destination', autocomplete: 'off',
      oninput: (e) => { query = e.target.value; const at = e.target.selectionStart; paintPick(); const s2 = pick.querySelector('.vc-pick-search'); s2?.focus(); try { s2?.setSelectionRange(at, at); } catch {} },
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); closePick(); input.focus(); }
        if (e.key === 'Enter') { e.preventDefault(); pick.querySelector('.vc-opt')?.click(); }
        if (e.key === 'ArrowDown') { e.preventDefault(); pick.querySelector('.vc-opt')?.focus(); }
      } });
    const body = h('div', { class: 'vc-pick-list' },
      spaces.length ? h('div', { class: 'vc-pick-head' }, 'SPACES') : null,
      ...spaces.map((d) => opt(d.id, d.id === 'variables' ? 'Open Variables chat' : d.label, d.id === 'space' ? 'Read out loud in the Space' : d.id === 'path' ? 'The Space’s Voice chat' : 'Whichever chat is on screen')),
      ...[...groups.entries()].flatMap(([space, xs]) => [h('div', { class: 'vc-pick-head' }, space.toUpperCase()), ...xs.map((x) => opt(x.id, x.label, x.sub))]),
      !spaces.length && !chats.length ? h('div', { class: 'vc-pick-none' }, 'Nothing matches.') : null);
    pick.replaceChildren(search, body);
  }
  function openPick(anchor) {
    if (!pick.hidden && pickAnchor === anchor) { closePick(); return; }
    query = '';
    loadMyVars().catch(() => {}).finally(() => { if (!pick.hidden) paintPick(); });
    paintPick();
    pick.hidden = false;
    pickAnchor?.setAttribute('aria-expanded', 'false');
    pickAnchor = anchor; anchor.setAttribute('aria-expanded', 'true');
    // place it against the button that opened it: under ROUTE TO, or above the composer chip
    const pr = panel.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    const w = Math.min(300, pr.width - 24);
    pick.style.width = `${w}px`;
    pick.style.left = `${Math.max(12, Math.min(pr.width - w - 12, ar.left - pr.left))}px`;
    const below = anchor === routeBtn;
    pick.classList.toggle('is-up', !below);
    if (below) { pick.style.top = `${ar.bottom - pr.top + 6}px`; pick.style.bottom = ''; pick.style.maxHeight = `${Math.max(160, pr.bottom - ar.bottom - 24)}px`; }
    else { pick.style.bottom = `${pr.bottom - ar.top + 8}px`; pick.style.top = ''; pick.style.maxHeight = `${Math.max(160, ar.top - pr.top - 24)}px`; }
    requestAnimationFrame(() => pick.querySelector('.vc-pick-search')?.focus({ preventScroll: true }));
  }
  routeBtn.addEventListener('click', () => openPick(routeBtn));
  chip.addEventListener('click', () => openPick(chip));
  pick.addEventListener('keydown', (e) => {
    e.stopPropagation();
    const opts = [...pick.querySelectorAll('.vc-opt')];
    const i = opts.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' && i >= 0) { e.preventDefault(); opts[Math.min(opts.length - 1, i + 1)]?.focus(); }
    else if (e.key === 'ArrowUp' && i >= 0) { e.preventDefault(); if (i === 0) pick.querySelector('.vc-pick-search')?.focus(); else opts[i - 1]?.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); closePick(); input.focus(); }
  });
  panel.addEventListener('pointerdown', (e) => { if (!pick.hidden && !pick.contains(e.target) && !routeBtn.contains(e.target) && !chip.contains(e.target)) closePick(); });

  /* ---------- sending to a chat that isn't on screen ---------- */
  function sendToEntry(entryId, text) {
    // the chat is open somewhere: send through it (it shows Sending… / Not sent like a typed message)
    const onScreen = varChat?.();
    const d = myVars();
    const e = d?.entries?.find((x) => x.id === entryId);
    if (!e) throw new Error('That chat isn’t there any more — pick another destination.');
    if (onScreen?.entryId?.() === entryId) { onScreen.send(text); return; }
    const n = { id: uid(), by: me?.id || null, name: me?.username || '', ts: Date.now(), text: text.slice(0, 4000), files: [] };
    setMyVars({ entries: d.entries.map((x) => (x.id === entryId ? { ...x, notes: [...(x.notes || []), n].slice(-600) } : x)) }); // same cap as Variables (MAX_NOTES)
  }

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
    const to = dest; // where the chip points right now — later changes never move this message
    const toLabel = destLabel(to);
    try {
      if (String(to).startsWith('var:')) {
        sendToEntry(to.slice(4), text);
        speak({ id: `vc-${Date.now()}`, text }, { force: true });
      } else if (to === 'variables') {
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
    store.set(logKey, [...log(), { id: `${Date.now()}`, text, ts: Date.now(), dest: to, toLabel }].slice(-200));
    paintLog();
  }
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (!pick.hidden) closePick(); else setOpen(false); }
  });
  input.addEventListener('keyup', (e) => e.stopPropagation());
  sendB.addEventListener('click', submit);
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target !== input) { e.stopPropagation(); setOpen(false); } });

  const syncButtons = () => document.querySelectorAll('.vc-btn').forEach((b) => { b.classList.toggle('is-on', open); b.setAttribute('aria-pressed', String(open)); b.setAttribute('data-tip', open ? 'Close Voice Chat' : 'Voice Chat'); });
  function setOpen(on) {
    open = !!on;
    if (open) {
      if (!picked || (String(dest).startsWith('var:') && !varById(dest))) {
        // where you opened it from: the Variables chat on screen (as that chat), the Path, or the Space
        const v = viewNow?.();
        const on = v === 'variables' ? varChat?.()?.entryId?.() : null;
        dest = on && varById(`var:${on}`) ? `var:${on}` : v === 'variables' || v === 'path' ? v : 'space';
      }
      paintRoute(); paintLog(); closePick();
      loadMyVars().then(() => { if (open) paintRoute(); }).catch(() => {});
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
