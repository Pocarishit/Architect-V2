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
import { toast, menu, confirmDialog } from '../core/ui.js';
import { ttsOff, setTtsOff, ttsSupported, speak } from './chat.js';
import { store } from '../core/util.js';
import { api } from '../data/api.js';
import { avatarsFor } from '../data/profile.js';
import { pickMedia, uploadMedia } from './media.js';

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

/** Dec 11 — the settings mark: three horizontal sliders. */
function slidersIcon(size = 15) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', String(size)); s.setAttribute('height', String(size));
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.7');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<path d="M4 6.5h9M17 6.5h3M4 12h3M11 12h9M4 17.5h11M19 17.5h1"/><circle cx="15" cy="6.5" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17.5" r="2"/>';
  return s;
}

/** Dec 11b — headphones mark (read-aloud on / off). */
function phonesIcon(size = 15, off = false) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', String(size)); s.setAttribute('height', String(size));
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.7');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4" height="6" rx="1.6"/><rect x="16.5" y="14" width="4" height="6" rx="1.6"/>'
    + (off ? '<path d="M3 3l18 18"/>' : '');
  return s;
}

/* ============================================================================================================
   Dec 11b — Voice Chat is one app-wide panel.
   · It lives on <body>, created once per signed-in account, and is never torn down by navigation: the Space,
     Blueprints (window or full page), Variables, Path and any nested view all show the same panel, history,
     draft and microphone state. Opening / closing only shows / hides it.
   · The Space binds its providers (send + the shared conversation) while it's mounted. The feed is the Space's
     Voice chat object — everyone's messages, live — not only what you sent from this device.
   · Away from the Space (a full-page Blueprint) the last conversation stays on screen; anything you send waits
     and goes out as soon as you're back.
   mountVoicePanel({ host, me, spaceChat, feed, varChat, viewNow }) → the same small API as before.
   ============================================================================================================ */
let inst = null;

export function mountVoicePanel(opts) {
  const meId = opts?.me?.id || 'me';
  if (!inst || inst.meId !== meId) { inst?.hardDestroy(); inst = createPanel(opts.me); }
  const token = inst.bind(opts);
  const I = inst;
  return {
    toggle: () => I.setOpen(!I.isOpen()),
    open: () => I.setOpen(true),
    close: () => I.setOpen(false),
    isOpen: () => I.isOpen(),
    button: () => I.button(),
    refresh: () => I.refresh(),
    destroy: () => I.unbind(token),
  };
}

function createPanel(me) {
  const meId = me?.id || 'me';
  const logKey = `architect.vc.log.${meId}`;
  const pendKey = `architect.vc.pending.${meId}`;
  const draftKey = `architect.vc.draft.${meId}`;
  const feedKey = `architect.vc.feed.${meId}`;
  let open = false;
  let prov = null;          // { token, spaceChat, feed } while the Space is mounted
  let tokenSeq = 0;
  let people = [];          // who's in the Space right now (from live presence)
  const faces = new Map();  // user id → avatar url
  let queue = [];           // sent while away from the Space

  // Dec 1 — your own sent lines still roll over into Kami's daily queue (kami-mind.js reads pendKey).
  const today = () => new Date().toDateString();
  function rollover() {
    const all = store.get(logKey, []) || [];
    const old = all.filter((m) => new Date(m.ts).toDateString() !== today());
    if (!old.length) return all;
    const keep = all.filter((m) => !old.includes(m));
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

  /* ---------- the conversation: the Space's Voice chat (everyone), cached for when the Space isn't mounted ---------- */
  const expired = (m, now = Date.now()) => !!m?.exp && m.exp <= now;
  let cached = store.get(feedKey, null);
  function messages() {
    let live = null;
    try { live = prov?.feed?.() || null; } catch {}
    if (live && Array.isArray(live.messages)) {
      cached = { id: live.id, messages: live.messages.slice(-200) };
      try { store.set(feedKey, cached); } catch {}
    }
    let list = cached?.messages || null;
    if (!list) list = log().map((m) => ({ id: `l-${m.id}`, by: meId, name: me?.username || 'You', text: m.text, ts: m.ts }));
    const pending = queue.map((q) => ({ id: q.id, by: meId, name: me?.username || 'You', text: q.text, files: q.files, ts: q.ts, pending: true }));
    return [...list.filter((m) => !expired(m)), ...pending].sort((a, b) => (a.ts || 0) - (b.ts || 0));
  }

  /* ---------- DOM ---------- */
  const list = h('div', { class: 'vc-log', role: 'log', 'aria-live': 'polite' });
  const input = h('textarea', { class: 'vc-input', rows: 1, maxlength: 2000, placeholder: 'Message everyone…', 'aria-label': 'Message everyone in Voice Chat', autocomplete: 'off', spellcheck: true });
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(140, input.scrollHeight)}px`; };
  const attachB = h('button', { type: 'button', class: 'vc-attach', 'aria-label': 'Add photos or videos', title: 'Add photos or videos' }, icon('paperclip', 15));
  const micB = h('button', { type: 'button', class: 'vc-mic', 'aria-label': 'Speak', title: 'Speak (fills the box)' }, icon('mic', 15));
  const sendB = h('button', { type: 'button', class: 'vc-send', 'aria-label': 'Send', title: 'Send (Enter)' }, icon('send', 15));
  const box = h('div', { class: 'vc-box' }, input, micB);
  const foot = h('div', { class: 'vc-foot' }, attachB, box, sendB);
  const ttsB = h('button', { type: 'button', class: 'vc-ctl vc-tts', onclick: () => setTtsOff(!ttsOff()) });
  const paintTts = () => {
    const off = ttsOff();
    ttsB.replaceChildren(phonesIcon(15, off));
    ttsB.classList.toggle('is-muted', off);
    ttsB.setAttribute('aria-pressed', String(off));
    ttsB.title = off ? 'Read-aloud is off — turn it on' : 'Read-aloud is on — turn it off';
    ttsB.setAttribute('aria-label', off ? 'Turn read-aloud on' : 'Turn read-aloud off');
  };
  paintTts();
  const onTtsOff = () => paintTts();
  window.addEventListener('architect:tts-off', onTtsOff);
  const setB = h('button', { type: 'button', class: 'vc-ctl vc-set', 'aria-label': 'Voice Chat settings', title: 'Voice Chat settings', onclick: (e) => settingsMenu(e.currentTarget) }, slidersIcon(15));
  const minB = h('button', { type: 'button', class: 'vc-ctl', 'aria-label': 'Minimise', title: 'Minimise (the conversation keeps going)', onclick: () => setOpen(false) }, icon('minus', 15));
  const xB = h('button', { type: 'button', class: 'vc-ctl', 'aria-label': 'Close', title: 'Close (Esc)', onclick: () => setOpen(false) }, icon('close', 15));
  const status = h('span', { class: 'vc-status' });
  const peopleRow = h('div', { class: 'vc-people', hidden: true });
  const panel = h('aside', { class: 'vc-panel is-global', role: 'dialog', 'aria-label': 'Voice Chat', hidden: true },
    h('header', { class: 'vc-head' },
      h('div', { class: 'vc-title' }, h('b', {}, 'Voice Chat'), status),
      h('div', { class: 'vc-tools' }, ttsB, setB, h('span', { class: 'vc-sep', 'aria-hidden': 'true' }), minB, xB)),
    peopleRow,
    list,
    foot);
  document.body.append(panel);

  // a floating entry point for views that have no sidebar rail (full-page Blueprints, Archives)
  const fab = h('button', { type: 'button', class: 'vc-fab vc-btn', 'aria-label': 'Voice Chat', 'aria-pressed': 'false', 'data-tip': 'Voice Chat', title: 'Voice Chat (Ctrl+Shift+V)', onclick: (e) => { e.stopPropagation(); setOpen(!open); } }, waveIcon(20));
  document.body.append(fab);

  function settingsMenu(anchor) {
    const voicePref = store.get('architect.tts.voice', '');
    const rate = Number(store.get('architect.tts.rate', 1)) || 1;
    let vs = [];
    try { vs = (ttsSupported() ? window.speechSynthesis.getVoices() : []).filter((v) => /^en|^fil|^tl/i.test(v.lang)).slice(0, 14); } catch {}
    menu(anchor, [
      { header: 'Voice (only for you)' },
      { label: 'Default voice', checked: !voicePref, onSelect: () => store.set('architect.tts.voice', '') },
      ...vs.map((v) => ({ label: v.name, checked: voicePref === v.name, onSelect: () => { store.set('architect.tts.voice', v.name); speak({ id: `vc-try-${Date.now()}`, text: 'Like this.' }, { force: true }); } })),
      '-',
      { header: 'Speed' },
      ...[[0.85, 'Slow'], [1, 'Normal'], [1.2, 'Fast'], [1.45, 'Faster']].map(([r, l]) => ({ label: l, checked: rate === r, onSelect: () => store.set('architect.tts.rate', r) })),
      '-',
      { label: 'Clear my local history…', icon: 'trash', danger: true, onSelect: wipe },
    ], { side: 'bottom', align: 'end' });
  }
  // Clears this device's copy only — the shared Voice chat, other chats, Radio and a call are left as they are.
  async function wipe() {
    const ok = await confirmDialog('Clear local Voice Chat history?', 'This device’s copy of the conversation is cleared. Messages in the Space’s Voice chat stay for everyone until the next Set-Point. This can’t be undone.', { ok: 'Clear', danger: true });
    if (!ok) return;
    store.set(logKey, []); store.set(feedKey, null); cached = null;
    paintLog();
  }

  /* ---------- microphone: speech fills the box; survives navigation (the panel is never rebuilt) ---------- */
  let rec = null;
  micB.addEventListener('click', () => {
    if (rec) { try { rec.stop(); } catch {} return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Speaking needs Chrome or Edge here.', { ms: 2600 }); return; }
    rec = new SR(); rec.lang = 'en-US'; rec.interimResults = true; rec.continuous = false;
    const before = input.value ? `${input.value.trim()} ` : '';
    micB.classList.add('is-on');
    rec.onresult = (e) => { let t = ''; for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; input.value = before + t; store.set(draftKey, input.value || null); grow(); };
    rec.onend = () => { rec = null; micB.classList.remove('is-on'); if (open) input.focus(); };
    rec.onerror = () => {};
    try { rec.start(); } catch { rec = null; micB.classList.remove('is-on'); }
  });

  /* ---------- people ---------- */
  function wantFaces(ids) {
    const need = ids.filter((id) => id && !faces.has(id));
    if (!need.length) return;
    need.forEach((id) => faces.set(id, null));
    avatarsFor(need).then((m) => { let any = false; m.forEach((url, id) => { if (url) { faces.set(id, url); any = true; } }); if (any && open) { paintPeople(); paintLog(true); } }).catch(() => {});
  }
  const hueOf = (t) => { let x = 0; for (const c of String(t || '?')) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
  function face(id, name, url, cls = 'vc-av') {
    const u = url || faces.get(id);
    return h('span', { class: cls, style: { '--h': hueOf(name) }, 'aria-hidden': 'true' },
      u ? h('img', { src: u, alt: '', draggable: 'false', referrerpolicy: 'no-referrer' }) : String(name || '?').trim().slice(0, 1).toUpperCase());
  }
  function paintPeople() {
    const ppl = prov ? people : [];
    const n = ppl.length || (prov ? 1 : 0);
    status.replaceChildren(h('i', { class: ['vc-dot', prov && 'is-on'] }), prov ? `${n} connected` : 'Away from the Space');
    peopleRow.hidden = ppl.length < 2;
    if (ppl.length < 2) { peopleRow.replaceChildren(); return; }
    wantFaces(ppl.map((p) => p.uid));
    peopleRow.replaceChildren(...ppl.slice(0, 8).map((p) => h('span', { class: ['vc-person', p.self && 'is-self'], title: p.self ? 'You' : p.name },
      face(p.uid, p.name, p.avatar), h('span', { class: 'vc-person-name' }, p.self ? 'You' : (p.name || 'Someone')))));
  }

  /* ---------- the thread ---------- */
  const time = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const dayOf = (ts) => {
    const d = new Date(ts), t = new Date(); const y = new Date(); y.setDate(t.getDate() - 1);
    if (d.toDateString() === t.toDateString()) return 'Today';
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  };
  let lastSig = '';
  function paintLog(force = false) {
    const items = messages();
    const sig = items.map((m) => `${m.id}${m.pending ? 'p' : ''}`).join() + faces.size;
    if (!force && sig === lastSig) return;
    lastSig = sig;
    const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 40;
    if (!items.length) {
      list.replaceChildren(h('div', { class: 'vc-empty' }, h('b', {}, 'No messages yet'), h('span', {}, 'Messages here are read out loud for everyone in the Space.')));
      return;
    }
    wantFaces([...new Set(items.filter((m) => m.by !== meId).map((m) => m.by))]);
    const rows = [];
    let day = '', prev = null;
    for (const m of items) {
      const dl = dayOf(m.ts);
      if (dl !== day) { rows.push(h('div', { class: 'vc-day' }, h('span', {}, dl))); day = dl; prev = null; }
      const mine = m.by === meId;
      const cont = !!prev && prev.by === m.by && m.ts - prev.ts < 5 * 60_000;
      const files = (m.files || []).length ? h('span', { class: 'vc-files' }, icon('paperclip', 11), `${m.files.length} ${m.files[0].kind === 'video' ? 'video' : 'photo'}${m.files.length > 1 ? 's' : ''}`) : null;
      const bubble = h('div', { class: 'vc-bubble', title: m.pending ? 'Waiting — sends when you’re back in the Space' : '', ondblclick: () => { if (m.text) speak(m, { force: true }); } }, m.text || null, files);
      rows.push(h('div', { class: ['vc-msg', mine ? 'is-mine' : 'is-theirs', cont && 'is-cont', m.pending && 'is-pending'], 'data-id': m.id },
        mine ? null : (cont ? h('span', { class: 'vc-av is-gap' }) : face(m.by, m.name)),
        h('div', { class: 'vc-col' },
          cont ? null : h('div', { class: 'vc-meta' }, h('b', {}, mine ? 'You' : (m.name || 'Someone')), h('time', { datetime: new Date(m.ts).toISOString() }, m.pending ? 'sending…' : time(m.ts))),
          bubble)));
      prev = m;
    }
    list.replaceChildren(...rows);
    if (force === 'bottom' || atBottom) list.scrollTop = list.scrollHeight;
  }

  /* ---------- sending ---------- */
  function deliver(text, files) {
    const vc = prov?.spaceChat?.('shared');
    if (!vc) return false;
    vc.send(text, files && files.length ? files : undefined);
    return true;
  }
  function flushQueue() {
    if (!queue.length || !prov) return;
    const q = queue; queue = [];
    for (const m of q) { try { if (!deliver(m.text, m.files)) queue.push(m); } catch { queue.push(m); } }
    paintLog(true);
  }
  function submit(files = null) {
    const text = input.value.trim();
    if (!text && !files?.length) return;
    let sent = false;
    try { sent = deliver(text, files); } catch (e) { toast(e?.message || 'That didn’t send.', { tone: 'error' }); return; }
    if (!sent) queue.push({ id: `q-${Date.now()}`, text, files, ts: Date.now() });
    if (text) { input.value = ''; grow(); store.set(draftKey, null); }
    if (text) store.set(logKey, [...log(), { id: `${Date.now()}`, text, ts: Date.now(), dest: 'space', toLabel: 'Voice Chat' }].slice(-200));
    setTimeout(() => paintLog('bottom'), 120);
    paintLog('bottom');
  }
  attachB.addEventListener('click', async () => {
    const picked = await pickMedia();
    if (!picked?.length) return;
    attachB.classList.add('is-busy');
    const files = [];
    for (const f of picked.slice(0, 6)) { try { const up = await uploadMedia(f); files.push({ kind: up.kind, path: up.path, name: up.name, dur: up.dur }); } catch (e) { toast(e?.message || 'That file didn’t upload.', { tone: 'error' }); } }
    attachB.classList.remove('is-busy');
    if (files.length) submit(files);
  });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
  });
  input.addEventListener('keyup', (e) => e.stopPropagation());
  input.value = store.get(draftKey, '') || '';
  input.addEventListener('input', () => { store.set(draftKey, input.value || null); grow(); });
  sendB.addEventListener('click', () => submit());
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target !== input && !document.querySelector('.menu')) { e.stopPropagation(); setOpen(false); } });
  panel.addEventListener('pointerdown', (e) => e.stopPropagation()); // clicks in the panel never reach the canvas behind it

  /* ---------- open / close: show / hide only ---------- */
  const syncButtons = () => {
    document.querySelectorAll('.vc-btn').forEach((b) => { b.classList.toggle('is-on', open); b.setAttribute('aria-pressed', String(open)); b.setAttribute('data-tip', open ? 'Close Voice Chat' : 'Voice Chat'); });
    document.querySelectorAll('.sb-voice').forEach((b) => { b.classList.toggle('is-open', open); b.setAttribute('aria-pressed', String(open)); });
  };
  function setOpen(on) {
    open = !!on;
    if (open) {
      const saved = store.get(draftKey, '') || '';
      if (saved !== input.value && !rec) input.value = saved;
      paintPeople(); paintLog('bottom'); paintTts();
      requestAnimationFrame(() => { grow(); list.scrollTop = list.scrollHeight; });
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
  const onEvt = () => setOpen(!open);
  window.addEventListener('architect:voice-chat', onEvt);
  // live: the Space's Voice chat object changed (a message from anyone) → repaint
  const onFeed = () => { if (open) paintLog(); else messages(); };
  window.addEventListener('architect:vc-feed', onFeed);
  const onPeople = (e) => { people = e.detail?.list || []; if (open) paintPeople(); };
  window.addEventListener('architect:space-people', onPeople);
  const tick = setInterval(() => { if (open) paintLog(); }, 30_000); // Set-Point expiry, a reconnect that missed an event
  let offAuth = null;
  try { offAuth = api.auth?.onChange?.((s) => { if ((s?.user?.id || null) !== (me?.id || null)) self.hardDestroy(); }); } catch {}

  const self = {
    meId,
    isOpen: () => open,
    setOpen,
    refresh: () => { if (open) { paintPeople(); paintLog(); } },
    bind(o) {
      const token = ++tokenSeq;
      prov = { token, spaceChat: o.spaceChat, feed: o.feed };
      paintPeople(); if (open) paintLog();
      setTimeout(flushQueue, 600);
      return token;
    },
    unbind(token) {
      if (prov?.token !== token) return;
      try { messages(); } catch {}
      prov = null; people = [];
      if (open) { paintPeople(); paintLog(true); }
    },
    button() {
      const b = h('button', { type: 'button', class: 'bp-icon vc-btn', 'aria-label': 'Voice Chat', 'aria-pressed': String(open), 'data-tip': 'Voice Chat', 'data-tip-pos': 'bottom', onclick: (e) => { e.stopPropagation(); setOpen(!open); } }, waveIcon(20));
      b.classList.toggle('is-on', open);
      return b;
    },
    hardDestroy() {
      window.removeEventListener('keydown', onKey, true); window.removeEventListener('architect:voice-chat', onEvt);
      window.removeEventListener('architect:vc-feed', onFeed); window.removeEventListener('architect:space-people', onPeople);
      window.removeEventListener('architect:tts-off', onTtsOff);
      clearTimeout(dayTimer); clearInterval(tick); try { rec?.abort(); } catch {} try { typeof offAuth === 'function' && offAuth(); } catch {}
      panel.remove(); fab.remove();
      if (inst === self) inst = null;
    },
  };
  return self;
}
