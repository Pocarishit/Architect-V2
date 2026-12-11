// Chat objects on the Space canvas.
//   chat  — a thread, optionally connected to another object (a sticky, a widget, a Blueprint portal…).
//           Resizable, scrolls on hover, exports to Markdown / text / JSON.
//   tts   — Voice chat: every message is read out loud (text-to-speech) on everyone's screen,
//           the moment it's sent. Your own plays as you hit Enter. Nov 19: its text side is the same chat
//           as Side Chat and the Variables chat — the same bubbles and composer — and takes images
//           (attach with +, paste, or drop them in).
// Messages live on the widget object itself, so they sync live with the rest of the Space.
// Two people sending at the same moment can overwrite each other; each sender keeps its message
// pending until it shows up in the shared copy and re-adds it if it was lost.
// Order is arrival order (not each device's clock — a clock a minute behind used to file your
// new messages above everyone else's). "… is typing" travels over the live channel only.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { menu, toast, dialog } from '../core/ui.js';
import { getPref, setPref } from '../data/prefs.js';
import { uid, store } from '../core/util.js';
import { bubbleRow, dayRow, chatDayLabel, CHAT_GROUP_MS } from './sidechat.js';
import { uploadMedia, pickMedia, mediaFiles } from './media.js';

const MAX = 400; // messages kept on the object (older ones drop off; export before if you need them all)

/* ---------------- Dec 10: Voice chat messages last until the next Set-Point ----------------
   A shared cutoff, not a timer per message: the Set-Points start at 01:00, 06:00, 13:00 and 19:00 GMT+8 (the
   same for everyone, whatever their device's time zone). A new message carries `exp` — the start of the next
   Set-Point after it was sent — and is gone for everyone from then on (sent 12:59 → gone 13:00; sent 13:00 →
   gone 19:00). Messages without `exp` (everything sent before this update) are left as they are. */
const SP_STARTS = [1, 6, 13, 19].map((h) => h * 3_600_000); // ms after midnight, GMT+8
const GMT8 = 8 * 3_600_000, DAY_MS = 86_400_000;
export function nextSetPointAt(t = Date.now()) {
  const local = t + GMT8;
  const into = ((local % DAY_MS) + DAY_MS) % DAY_MS; // ms since midnight GMT+8
  const next = SP_STARTS.find((b) => b > into) ?? SP_STARTS[0] + DAY_MS;
  return t - into + next;
}
const expired = (m, now = Date.now()) => !!m?.exp && m.exp <= now;

/* ---------------- speech ---------------- */
const spoken = new Set();
export const ttsSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
const voicePref = () => store.get('architect.tts.voice', '');
const ratePref = () => Number(store.get('architect.tts.rate', 1)) || 1;

function voices() {
  try { return window.speechSynthesis.getVoices() || []; } catch { return []; }
}

// Dec 11 — Voice Chat's speaker button: read-aloud on / off for you (this device). It only stops the reading — the
// call, its microphone and Radio are never touched.
const TTS_OFF = 'architect.tts.off';
export const ttsOff = () => !!store.get(TTS_OFF, false);
export function setTtsOff(off) {
  store.set(TTS_OFF, !!off);
  if (off) { try { window.speechSynthesis.cancel(); } catch {} }
  window.dispatchEvent(new CustomEvent('architect:tts-off', { detail: { off: !!off } }));
}
export function speak(m, { force = false } = {}) {
  if (!ttsSupported() || !m?.text) return;
  if (!force && spoken.has(m.id)) return;
  spoken.add(m.id);
  try {
    const u = new SpeechSynthesisUtterance(String(m.text).slice(0, 600));
    const v = voices().find((x) => x.name === voicePref());
    if (v) u.voice = v;
    u.rate = ratePref();
    window.speechSynthesis.speak(u);
  } catch (e) { console.warn('TTS failed', e); }
}

/** Read text aloud and know when it's done (sequence playback). Free browser voices. */
export function sayAloud(text) {
  let u = null;
  const done = new Promise((res) => {
    if (!ttsSupported() || !String(text || '').trim()) { res(); return; }
    try {
      u = new SpeechSynthesisUtterance(String(text).slice(0, 1200));
      const v = voices().find((x) => x.name === voicePref());
      if (v) u.voice = v;
      u.rate = ratePref();
      u.onend = () => res(); u.onerror = () => res();
      window.speechSynthesis.speak(u);
    } catch { res(); }
  });
  return {
    done,
    pause() { try { window.speechSynthesis.pause(); } catch {} },
    resume() { try { window.speechSynthesis.resume(); } catch {} },
    stop() { try { window.speechSynthesis.cancel(); } catch {} },
  };
}

/* ---------------- labels for the object a chat is about ---------------- */
const strip = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
export function labelOf(el) {
  if (!el) return 'Deleted object';
  if (el.type === 'widget') {
    const names = { path: `${el.ownerName || ''} Path`.trim(), fleeting: 'Fleeting Moments', variables: 'Variables', tracker: 'Tracker', tickets: 'Ticket board', blueprints: 'Blueprints', portal: el.name || 'Blueprint', custom: el.title || 'Widget', ticket: 'Ticket', column: 'Path column', ticketcol: 'Ticket column', radio: 'Radio', chat: 'Chat', tts: 'Voice chat' };
    return names[el.kind] || 'Widget';
  }
  if (el.type === 'frame') return el.title || 'Frame';
  if (el.type === 'link' || el.type === 'embed') return el.title || el.provider || el.host || 'Link';
  const t = strip(el.text);
  if (t) return t.length > 48 ? `${t.slice(0, 46)}…` : t;
  return { sticky: 'Sticky note', text: 'Text', shape: 'Shape', image: 'Image', video: 'Video', pdf: el.name || 'PDF', border: 'Border' }[el.type] || 'Object';
}

/* ---------------- text shortcuts (Voice chat) ---------------- */
// Type less, say more: a keyword expands into its full sentence the moment you finish it (space,
// punctuation or Enter). Yours to edit; saved to your account so they follow you.
export const DEFAULT_SHORTCUTS = [
  ['wdym', 'what do you mean'], ['idk', 'I don’t know'], ['brb', 'be right back'], ['tbh', 'to be honest'],
  ['ngl', 'not gonna lie'], ['imo', 'in my opinion'], ['omw', 'on my way'], ['rn', 'right now'], ['nvm', 'never mind'], ['ty', 'thank you'],
];
const shortcuts = () => { const v = getPref('ttsShortcuts', null); return Array.isArray(v) ? v : DEFAULT_SHORTCUTS; };
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Expand the keyword right before the caret, if the character just typed ended it. */
function expandAt(input) {
  const pos = input.selectionStart, v = input.value;
  if (pos == null || pos !== input.selectionEnd || pos < 2) return false;
  const end = v[pos - 1];
  if (!/[\s.,!?;:]/.test(end)) return false;
  const before = v.slice(0, pos - 1);
  for (const [k, full] of shortcuts()) {
    if (!k) continue;
    const m = before.match(new RegExp(`(^|[\\s(“"'])(${escRe(k)})$`, 'i'));
    if (!m) continue;
    const at = before.length - m[2].length;
    const keepCase = m[2][0] === m[2][0].toUpperCase() && m[2][0] !== m[2][0].toLowerCase();
    const out = keepCase ? full.charAt(0).toUpperCase() + full.slice(1) : full;
    input.value = v.slice(0, at) + out + v.slice(pos - 1);
    const c = at + out.length + 1;
    input.setSelectionRange(c, c);
    return true;
  }
  return false;
}
/** Expand a keyword sitting at the very end (for Enter). */
function expandEnd(text) {
  let t = String(text);
  for (const [k, full] of shortcuts()) {
    if (!k) continue;
    const m = t.match(new RegExp(`(^|[\\s(“"'])(${escRe(k)})$`, 'i'));
    if (m) return t.slice(0, t.length - m[2].length) + full;
  }
  return t;
}
async function editShortcuts() {
  let rows = shortcuts().map(([k, v]) => ({ k, v }));
  const list = h('div', { class: 'tts-sc-list' });
  const paint = () => list.replaceChildren(...rows.map((r, i) => h('div', { class: 'tts-sc-row' },
    h('input', { class: 'input sm', value: r.k, maxlength: 20, placeholder: 'wdym', 'aria-label': 'Keyword', oninput: (e) => { r.k = e.target.value.trim(); } }),
    h('span', { class: 'tts-sc-arrow', 'aria-hidden': 'true' }, '→'),
    h('input', { class: 'input sm', value: r.v, maxlength: 200, placeholder: 'what do you mean', 'aria-label': 'Becomes', oninput: (e) => { r.v = e.target.value; } }),
    h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': 'Remove', onclick: () => { rows.splice(i, 1); paint(); } }, icon('close', 13)))));
  paint();
  const add = h('button', { type: 'button', class: 'btn sm', onclick: () => { rows.push({ k: '', v: '' }); paint(); list.lastElementChild?.querySelector('input')?.focus(); } }, icon('plus', 13), h('span', {}, 'Add shortcut'));
  const reset = h('button', { type: 'button', class: 'btn sm', onclick: () => { rows = DEFAULT_SHORTCUTS.map(([k, v]) => ({ k, v })); paint(); } }, 'Defaults');
  const ok = await dialog({
    title: 'Text shortcuts', width: 520, className: 'tts-sc-dlg',
    body: h('div', { class: 'stack' }, h('p', { class: 'muted', style: { margin: 0, fontSize: '12.5px' } }, 'Type the keyword and it becomes the full line as soon as you finish the word.'), list, h('div', { class: 'row', style: { gap: '8px' } }, add, reset)),
    actions: [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, value: true }],
  });
  if (!ok) return;
  const seen = new Set();
  const clean = rows.map((r) => [r.k.trim(), r.v.trim()]).filter(([k, v]) => k && v && !/\s/.test(k) && !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase()));
  setPref('ttsShortcuts', clean);
  toast(`${clean.length} shortcut${clean.length === 1 ? '' : 's'} saved.`, { ms: 1800 });
}

/* ---------------- export ---------------- */
const filesNote = (m) => (m.files?.length ? `[${m.files.length} ${m.files[0].kind === 'video' ? 'video' : 'photo'}${m.files.length > 1 ? 's' : ''}]` : '');
function download(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const stamp = (ts) => new Date(ts).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const fileBase = (title) => (title || 'chat').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'chat';

function exportChat(anchor, title, list) {
  if (!list.length) { toast('Nothing to export yet.'); return; }
  const md = () => [`# ${title}`, `_Exported ${stamp(Date.now())} · ${list.length} message${list.length === 1 ? '' : 's'}_`, '',
    ...list.map((m) => `**${m.name || 'Someone'}** · ${stamp(m.ts)}  \n${String(m.text || filesNote(m)).replace(/\n/g, '  \n')}\n`)].join('\n');
  const txt = () => [title, '', ...list.map((m) => `[${stamp(m.ts)}] ${m.name || 'Someone'}: ${m.text || filesNote(m)}`)].join('\n');
  menu(anchor, [
    { header: 'Export chat' },
    { label: 'Copy as text', icon: 'copy', onSelect: async () => { try { await navigator.clipboard.writeText(txt()); toast('Copied.'); } catch { toast('Couldn’t copy — use a download instead.', { tone: 'error' }); } } },
    { label: 'Download Markdown (.md)', icon: 'download', onSelect: () => download(`${fileBase(title)}.md`, md(), 'text/markdown') },
    { label: 'Download text (.txt)', icon: 'file', onSelect: () => download(`${fileBase(title)}.txt`, txt(), 'text/plain') },
    { label: 'Download JSON', icon: 'json', onSelect: () => download(`${fileBase(title)}.json`, JSON.stringify({ title, exported_at: new Date().toISOString(), messages: list }, null, 2), 'application/json') },
  ], { align: 'end' });
}

/* ---------------- the widget ---------------- */
// w: widget helper from widgets.js · opts.tts: Voice chat
export function mountChat(body, el, w, { tts = false } = {}) {
  const me = w.me || {};
  const ed = () => w.host.editor();
  const mutedKey = `architect.tts.muted.${el.id}`;
  let muted = !!store.get(mutedKey, false);
  const mineSent = new Map();
  const mineAfter = new Map(); // message id → the message it came after when you sent it // everything you sent while this is open: re-added if someone's copy overwrote it
  const known = new Set((el.messages || []).map((m) => m.id));
  (el.messages || []).forEach((m) => spoken.add(m.id)); // history isn't read out on load
  const mountedAt = Date.now();
  let retry = null;

  const list = h('div', { class: ['ch-list', tts && 'sc-list'], 'data-wheel': '', role: 'log', 'aria-live': tts ? 'off' : 'polite' });
  const input = h('textarea', { class: ['ch-input', tts && 'sc-input'], rows: 1, maxlength: 2000, placeholder: tts ? 'Enter your message' : 'Message', 'aria-label': 'Message' });
  const sendBtn = h('button', { class: 'ch-send', type: 'button', 'aria-label': 'Send', onclick: () => send() }, icon('send', 16));
  const about = h('button', { class: 'ch-about', type: 'button', hidden: true, onclick: () => goAbout() });
  const typingRow = h('div', { class: 'ch-typing', 'aria-live': 'polite', hidden: true });
  // Voice chat's composer is the Side Chat composer: + for photos and videos, Enter sends.
  let sending = false;
  const plus = tts ? h('button', { class: 'sc-plus', type: 'button', 'aria-label': 'Add a photo or video', title: 'Add a photo or video', onclick: async () => { const fs = await pickMedia({ accept: 'image/*,video/*' }); if (fs.length) sendFiles(fs); } }, icon('plus', 18)) : null;
  const spNote = tts ? h('div', { class: 'ch-spnote' }, 'Messages disappear at the next Set-Point') : null; // Dec 10
  const root = h('div', { class: ['ch', tts && 'is-tts is-sc'] }, about, list, typingRow, spNote,
    tts ? h('div', { class: 'ch-compose sc-compose' }, plus, input) : h('div', { class: 'ch-compose' }, input, sendBtn));
  body.append(root);
  if (tts) {
    root.addEventListener('paste', (e) => {
      const fs = mediaFiles(e.clipboardData);
      if (!fs.length) return;
      e.preventDefault(); e.stopPropagation();
      sendFiles(fs);
    });
    root.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); e.stopPropagation(); root.classList.add('is-drop'); } });
    root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) root.classList.remove('is-drop'); });
    root.addEventListener('drop', (e) => {
      root.classList.remove('is-drop');
      const fs = mediaFiles(e.dataTransfer);
      if (!fs.length) return;
      e.preventDefault(); e.stopPropagation();
      sendFiles(fs);
    });
  }
  async function sendFiles(fs) {
    if (sending) return;
    sending = true; plus?.classList.add('is-busy');
    const files = [];
    for (const f of fs.slice(0, 10)) {
      try { const up = await uploadMedia(f); files.push({ kind: up.kind, path: up.path, name: up.name, dur: up.dur }); }
      catch (e) { toast(e?.message || 'That file didn’t upload.', { tone: 'error', ms: 4000 }); }
    }
    sending = false; plus?.classList.remove('is-busy');
    if (files.length) send('', files);
  }

  /* "… is typing" — out over the live channel while you type, in from everyone else */
  const typers = new Map(); // uid → { name, until }
  let lastPing = 0, typingTimer = null;
  const signal = (stop = false) => { try { ed()?.emit('signal', { kind: 'typing', chat: el.id, stop, uid: me.id, name: me.username }); } catch {} };
  function pingTyping() {
    const now = Date.now();
    if (!input.value.trim()) { if (lastPing) { lastPing = 0; signal(true); } return; }
    if (now - lastPing > 1500) { lastPing = now; signal(); }
  }
  function stopTyping() { if (lastPing) { lastPing = 0; signal(true); } }
  function paintTyping() {
    const now = Date.now();
    for (const [id, t] of typers) if (t.until < now) typers.delete(id);
    const names = [...typers.values()].map((t) => t.name || 'Someone');
    typingRow.hidden = !names.length;
    if (names.length) typingRow.replaceChildren(h('span', { class: 'ch-dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      h('span', {}, names.length === 1 ? `${names[0]} is typing` : names.length === 2 ? `${names[0]} and ${names[1]} are typing` : 'Several people are typing'));
    clearTimeout(typingTimer);
    if (names.length) typingTimer = setTimeout(paintTyping, 1000);
  }
  let offSignal = null;
  const listen = () => {
    const e = ed();
    if (!e || offSignal) return;
    offSignal = e.on('signal-in', (sig) => {
      if (sig?.kind !== 'typing' || sig.chat !== el.id || sig.uid === me.id) return;
      if (sig.stop) typers.delete(sig.uid); else typers.set(sig.uid, { name: sig.name, until: Date.now() + 4000 });
      paintTyping();
    });
  };
  listen();
  setTimeout(listen, 0); // the editor may hand itself over a tick after the widget mounts
  input.addEventListener('blur', stopTyping);

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    e.stopPropagation(); // typing here never drives canvas shortcuts
  });
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(120, input.scrollHeight)}px`; };
  input.addEventListener('input', (e) => {
    if (tts && e.inputType !== 'insertFromPaste' && !e.isComposing) expandAt(input);
    grow(); pingTyping();
  });

  /* tools in the widget header */
  const muteBtn = tts ? h('button', { class: 'wg-btn', type: 'button', onclick: () => setMuted(!muted) }) : null;
  const paintMute = () => { if (!muteBtn) return; muteBtn.replaceChildren(icon(muted ? 'mute' : 'speaker', 14)); muteBtn.title = muted ? 'Unmute (only for you)' : 'Mute (only for you)'; muteBtn.setAttribute('aria-label', muteBtn.title); };
  function setMuted(v) { muted = v; store.set(mutedKey, v); paintMute(); if (v) try { window.speechSynthesis.cancel(); } catch {} }
  paintMute();
  const exportBtn = h('button', { class: 'wg-btn', type: 'button', title: 'Export chat', 'aria-label': 'Export chat', onclick: (e) => exportChat(e.currentTarget, titleText(), (w.current().messages || [])) }, icon('download', 14));
  const voiceBtn = tts ? h('button', { class: 'wg-btn', type: 'button', title: 'Voice', 'aria-label': 'Voice', onclick: (e) => voiceMenu(e.currentTarget) }, icon('settings', 14)) : null;
  w.tools.append(...[muteBtn, voiceBtn, exportBtn].filter(Boolean));

  function voiceMenu(anchor) {
    const vs = voices().filter((v) => /^en|^fil|^tl/i.test(v.lang)).slice(0, 14);
    menu(anchor, [
      { header: 'Voice (only for you)' },
      { label: 'Default voice', checked: !voicePref(), onSelect: () => store.set('architect.tts.voice', '') },
      ...vs.map((v) => ({ label: v.name, checked: voicePref() === v.name, onSelect: () => { store.set('architect.tts.voice', v.name); speak({ id: uid(), text: 'Like this.' }); } })),
      '-',
      { header: 'Speed' },
      ...[[0.85, 'Slow'], [1, 'Normal'], [1.2, 'Fast'], [1.45, 'Faster']].map(([r, l]) => ({ label: l, checked: ratePref() === r, onSelect: () => store.set('architect.tts.rate', r) })),
      '-',
      { label: 'Text shortcuts…', icon: 'keyboard', onSelect: editShortcuts },
    ], { align: 'end' });
  }

  function titleText() {
    const cur = w.current();
    if (tts) return 'Voice chat';
    return cur.about ? `Chat — ${labelOf(ed()?.byId.get(cur.about))}` : (cur.title || 'Chat');
  }
  function goAbout() {
    const id = w.current().about;
    const e = id && ed()?.byId.get(id);
    if (!e) { toast('That object is gone.'); return; }
    ed().select([id]);
    ed().fitRect(e, { maxZ: 1, pad: 60 });
  }

  /* sending + keeping messages from getting lost */
  function send(text = input.value, files = null) {
    const t = (tts ? expandEnd(String(text || '').trim()) : String(text || '')).trim();
    if (!t && !files?.length) return;
    const now = Date.now();
    const m = { id: uid(), by: me.id, name: me.username || 'Me', text: t.slice(0, 2000), ts: now, ...(tts ? { exp: nextSetPointAt(now) } : {}), ...(files?.length ? { files } : {}) };
    mineSent.set(m.id, m);
    mineAfter.set(m.id, (w.current().messages || []).at(-1)?.id || null); // where it went, in case it has to be put back
    known.add(m.id);
    if (text === input.value) { input.value = ''; grow(); stopTyping(); }
    commit();
    if (tts && !muted && !ttsOff() && m.text) speak(m);
    paint(true);
  }
  function commit() {
    if (tts) for (const [id, m] of mineSent) if (expired(m)) { mineSent.delete(id); mineAfter.delete(id); } // never put back a message whose Set-Point is over
    const all = w.current().messages || [];
    const cur = tts ? all.filter((x) => !expired(x)) : all; // expired ones leave the shared copy with the next write
    const have = new Set(cur.map((x) => x.id));
    const add = [...mineSent.values()].filter((m) => !have.has(m.id));
    if (!add.length) return;
    // Arrival order: a new message goes to the bottom; one lost in a race goes back where it was.
    const next = [...cur];
    for (const m of add) {
      const after = mineAfter.get(m.id);
      const i = after ? next.findIndex((x) => x.id === after) : mineAfter.has(m.id) ? -1 : -2; // -1: it was the very first message
      if (i >= -1 && i < next.length - 1) {
        let j = i + 1;
        while (j < next.length && mineSent.has(next[j].id)) j++; // keep your own messages in the order you sent them
        next.splice(j, 0, m);
      } else next.push(m);
    }
    next.splice(0, Math.max(0, next.length - MAX));
    w.live({ messages: next });
  }
  // Dec 10 — at the Set-Point the expired messages leave the shared copy (one write; the next send does it too).
  function purge() {
    const all = w.current().messages || [];
    if (!all.some((x) => expired(x))) return;
    for (const [id, m] of mineSent) if (expired(m)) { mineSent.delete(id); mineAfter.delete(id); }
    w.live({ messages: all.filter((x) => !expired(x)) });
  }

  /* drawing */
  let lastSig = '';
  function paint(stick = false) {
    const cur = w.current();
    const msgs = tts ? (cur.messages || []).filter((m) => !expired(m)) : (cur.messages || []); // Dec 10: past their Set-Point → gone
    // About-line for chats connected to an object.
    const target = cur.about ? ed()?.byId.get(cur.about) : null;
    about.hidden = !cur.about;
    if (cur.about) about.replaceChildren(icon('link', 13), h('span', {}, labelOf(target)), icon('target', 13));
    w.setTitle(tts ? 'VOICE CHAT' : cur.about ? 'CHAT' : (cur.title || 'CHAT').toUpperCase());
    const sig = msgs.map((m) => m.id).join();
    if (sig === lastSig) return;
    lastSig = sig;
    const atBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 30;
    if (tts) {
      // The Side Chat / Variables bubbles: yours on the right, everyone else's grey on the left with a name.
      const rows = [];
      let lastDay = '', prev = null;
      for (const m of msgs) {
        const dl = chatDayLabel(m.ts);
        if (dl !== lastDay) { rows.push(dayRow(m.ts)); lastDay = dl; prev = null; }
        const mine = m.by === me.id;
        const cont = !!prev && prev.by === m.by && m.ts - prev.ts < CHAT_GROUP_MS;
        rows.push(bubbleRow({ id: m.id, text: m.text, files: m.files, at: m.ts }, {
          cont, theirs: !mine, who: m.name || 'Someone',
          onAsset: () => { lastSig = ''; paint(); },
          onDbl: (e) => { if (m.text && !e.target.closest('.sc-file')) speak(m, { force: true }); },
          onMenu: (e) => m.text && menu({ x: e.clientX, y: e.clientY }, [
            m.text ? { label: 'Play again', icon: 'play', onSelect: () => speak(m, { force: true }) } : null,
            m.text ? { label: 'Copy', icon: 'copy', onSelect: async () => { try { await navigator.clipboard.writeText(m.text); toast('Copied.', { ms: 1400 }); } catch {} } } : null,
          ].filter(Boolean)),
        }));
        prev = m;
      }
      list.replaceChildren(...(rows.length ? rows : [h('p', { class: 'sc-empty' }, 'Messages here are read out loud for everyone in the Space. Photos and videos can go in too.')]));
      if (stick || atBottom) list.scrollTop = list.scrollHeight;
      return;
    }
    let day = '';
    const rows = [];
    let prev = null;
    for (const m of msgs) {
      const d = new Date(m.ts).toDateString();
      if (d !== day) { day = d; prev = null; rows.push(h('div', { class: 'ch-day' }, new Date(m.ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))); }
      const mine = m.by === me.id;
      const cont = prev && prev.by === m.by && m.ts - prev.ts < 5 * 60_000;
      rows.push(h('div', { class: ['ch-msg', mine && 'is-mine', cont && 'is-cont'] },
        cont ? null : h('div', { class: 'ch-meta' },
          h('span', { class: 'ch-av', 'aria-hidden': 'true' }, (m.name || '?').slice(0, 1).toUpperCase()),
          h('b', {}, mine ? 'You' : (m.name || 'Someone')),
          h('time', {}, new Date(m.ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }))),
        h('div', { class: 'ch-bubble' }, m.text,
          tts ? h('button', { class: 'ch-replay', type: 'button', title: 'Play again', 'aria-label': 'Play again', onclick: () => speak(m, { force: true }) }, icon('play', 11)) : null)));
      prev = m;
    }
    list.replaceChildren(...(rows.length ? rows : [h('p', { class: 'ch-empty' }, tts ? 'Messages here are read out loud for everyone in the Space.' : cur.about ? 'Talk about the connected object here.' : 'No messages yet.')]));
    if (stick || atBottom) list.scrollTop = list.scrollHeight;
  }
  paint(true);
  if (tts) setTimeout(() => window.dispatchEvent(new CustomEvent('architect:vc-feed', { detail: { id: el.id } })), 0);

  // Dec 10 — repaint at each Set-Point start (no refresh needed), and when the tab comes back (timers sleep in
  // the background). A small random delay spreads the purge writes from everyone's open boards.
  let spTimer = 0;
  const atSetPoint = () => { paint(); setTimeout(purge, 400 + Math.random() * 2600); };
  const armSetPoint = () => { clearTimeout(spTimer); spTimer = setTimeout(() => { atSetPoint(); armSetPoint(); }, Math.max(1000, nextSetPointAt() - Date.now() + 250)); };
  const onVis = () => { if (document.visibilityState === 'visible') { paint(); armSetPoint(); } };
  if (tts) { armSetPoint(); document.addEventListener('visibilitychange', onVis); setTimeout(purge, 1500 + Math.random() * 2000); }

  return {
    update(next) {
      const msgs = next.messages || [];
      const ids = new Set(msgs.map((m) => m.id));
      for (const m of msgs) {
        if (known.has(m.id)) continue;
        known.add(m.id);
        if (typers.delete(m.by)) paintTyping();
        if (tts && !muted && !ttsOff() && m.text && m.by !== me.id && m.ts > mountedAt - 15_000 && !expired(m)) speak(m);
      }
      // Lost in a simultaneous send (their copy didn't have yours yet): add it back.
      if ([...mineSent.entries()].some(([id, m]) => !ids.has(id) && !(tts && expired(m)))) { clearTimeout(retry); retry = setTimeout(commit, 250 + Math.random() * 250); }
      paint();
      if (tts) window.dispatchEvent(new CustomEvent('architect:vc-feed', { detail: { id: el.id } })); // Dec 11b: the global Voice Chat panel follows
    },
    destroy() { clearTimeout(retry); clearTimeout(typingTimer); clearTimeout(spTimer); document.removeEventListener('visibilitychange', onVis); stopTyping(); offSignal?.(); },
    send,
  };
}
