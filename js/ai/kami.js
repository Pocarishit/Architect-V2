// ARCHITECT — Kami, the AI System (Nov 29g).
// A floating eye in a fixed corner opens Kami: the eye on top (it beats while Kami speaks), the conversation
// fading out under it, and a text box plus a round voice button at the bottom. Kami answers only from your
// Architect data (see kami-brain.js) and speaks in a deep VoiceStudio voice (see kami-voice.js).
// Settings (the gear): five API keys used in rotation, the voice, and privacy. Saved on this device right away.
// Shortcuts (Dec 1): X (when not typing), Alt+K or Ctrl/⌘+Shift+K open/close · Alt+M talk · Alt+S settings · Alt+N new chat ·
// ↑ in an empty box edits your last message · Esc stops, then closes.
import { icon } from '../core/icons.js';
import { createEye } from './kami-eye.js';
import { parseActions, parseLookups, runActions, spokenPart, quickCommand } from './kami-hands.js';
import { activeSnapshot, ACTIONS_FOR } from './kami-context.js';
import { wantsRun, runTask } from './kami-run.js';
import {
  getSettings, saveSettings, syncSettingsIn, providerOf, PROVIDERS, slotStatus, resetSlot,
  complete, knowledgeFor, locate, vocabulary, systemPrompt, invalidateKnowledge, warmKnowledge, testSlot, forgetModels,
} from './kami-brain.js';
import { speak, speakLive, stopSpeaking, voiceLevel, isSpeaking, onVoice, unlockAudio, listen, canListen, studioReachable, listenLevel, testGroqKey, hearingEngine, microphones, micTest, previewVoice, VOICE_CHOICES } from './kami-voice.js';
import * as kv from './kami-voice.js';
import { libraryMeta, searchLibrary } from './kami-library.js';
import { listPacks, addPack, removePack, setPackOn } from './kami-packs.js';

// css/kami.css, loaded once next to the app's own styles
(() => {
  if (document.querySelector('link[data-kami]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet'; l.href = new URL('../../css/kami.css', import.meta.url).href; l.dataset.kami = '';
  document.head.append(l);
})();

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'text') n.textContent = v;
    else if (v === true) n.setAttribute(k, '');
    else n.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}
const ic = (name, size = 16) => { try { return icon(name, size); } catch { return el('span'); } };

/** Render a reply: paragraphs and "- " lists, nothing else. */
function richText(text) {
  const box = el('div', { class: 'km-text' });
  let list = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, '$1').trim();
    if (!line) { list = null; continue; }
    const m = line.match(/^[-•*]\s+(.*)/);
    if (m) { if (!list) { list = el('ul'); box.append(list); } list.append(el('li', { text: m[1] })); }
    else { list = null; box.append(el('p', { text: line.replace(/^#+\s*/, '') })); }
  }
  return box;
}

export const KAMI_BUILD = '2026-12-03b';
export function mountKami({ me } = {}) {
  const logKey = `architect.kami.log.${me?.id || 'me'}`;
  const readLog = () => { try { return JSON.parse(localStorage.getItem(logKey)) || []; } catch { return []; } };
  const writeLog = (l) => { try { localStorage.setItem(logKey, JSON.stringify(l.slice(-80).map(({ undo, pending, ...m }) => m))); } catch {} };
  let log = readLog();
  let state = 'idle'; // idle | listening | thinking | speaking
  let open = false;
  let stopEars = null;
  let busy = false;

  // ── floating button (fixed corner, not draggable) ──
  const fabCanvas = el('canvas', { class: 'km-fab-eye', 'aria-hidden': 'true' });
  const fab = el('button', { type: 'button', class: 'km-fab', 'aria-label': 'Open Kami', title: 'Kami (X)' }, fabCanvas);
  fab.addEventListener('click', () => toggle());

  // ── panel ──
  const eyeCanvas = el('canvas', { class: 'km-eye', 'aria-hidden': 'true' });
  const status = el('div', { class: 'km-status', 'aria-live': 'polite' });
  const engineChip = el('button', { type: 'button', class: 'km-engine', hidden: true, title: 'Voice settings' });
  engineChip.addEventListener('click', () => showSettings(true));
  // Nov 30: one control up top — the eye opens settings (speaking replies is switched there). The floating
  // button stays where it is and closes Kami again; on a phone, where Kami fills the screen, a small close shows.
  const gearBtn = el('button', { type: 'button', class: 'km-hbtn km-gear', 'aria-label': 'Kami settings', title: 'Settings (Alt+S)' }, ic('eye', 18));
  const closeBtn = el('button', { type: 'button', class: 'km-hbtn km-close', 'aria-label': 'Close Kami', title: 'Close (Esc)' }, ic('close', 16));
  const paintSpeak = () => {};
  gearBtn.addEventListener('click', () => showSettings(!settingsOpen));
  closeBtn.addEventListener('click', () => toggle(false));

  const list = el('div', { class: 'km-log', role: 'log', 'aria-live': 'polite' });
  const input = el('textarea', { class: 'km-input', rows: '1', placeholder: 'Ask Kami…', 'aria-label': 'Ask Kami', maxlength: '4000' });
  const sendBtn = el('button', { type: 'button', class: 'km-send', 'aria-label': 'Send', title: 'Send (Enter)' }, ic('send', 15));
  const waveCanvas = el('canvas', { class: 'km-wave', 'aria-hidden': 'true' });
  const voiceBtn = el('button', { type: 'button', class: 'km-voice', 'aria-label': 'Talk to Kami', title: canListen() ? 'Talk (Alt+M · tap again to send)' : 'Voice input needs Chrome or Edge' }, waveCanvas);
  const box = el('div', { class: 'km-box' }, input, sendBtn);
  const foot = el('div', { class: 'km-foot' }, box, voiceBtn);

  const settingsView = el('div', { class: 'km-settings', hidden: true });
  const chatView = el('div', { class: 'km-chat' }, list, foot);

  const panel = el('aside', { class: 'km-panel', role: 'dialog', 'aria-label': 'Kami', hidden: true },
    el('header', { class: 'km-head' }, closeBtn, gearBtn),
    // Nov 30: nothing written over the eye — its motion shows what Kami is doing (the status stays for screen readers)
    el('div', { class: 'km-eyewrap' }, eyeCanvas, status),
    chatView, settingsView);

  document.body.append(fab, panel);
  paintSpeak();

  const level = () => (state === 'speaking' ? voiceLevel() : state === 'listening' ? Math.max(0.15, listenLevel()) : 0);
  const eye = createEye(eyeCanvas, { mode: 'full', level, state: () => state });
  const fabEye = createEye(fabCanvas, { mode: 'mini', level, state: () => state });
  const wave = createEye(waveCanvas, { mode: 'wave', level, state: () => state });
  fabEye.start();

  const setState = (s, msg = '') => {
    state = s;
    panel.dataset.state = s; fab.dataset.state = s;
    status.textContent = msg || ({ listening: 'Listening…', thinking: 'Searching Architect…', speaking: '' }[s] || '');
    voiceBtn.classList.toggle('is-on', s === 'listening' || s === 'speaking');
    voiceBtn.setAttribute('aria-label', s === 'listening' ? 'Stop listening' : s === 'speaking' ? 'Stop speaking' : 'Talk to Kami');
  };
  setState('idle');

  const offVoice = onVoice((e) => {
    if (e.type === 'start') setState('speaking');
    if (e.type === 'end' && state === 'speaking') setState('idle');
    if (e.type === 'engine') {
      // Nov 30: never switch to the browser's voice silently — say why, once per reason, and how to fix it
      if (e.engine === 'browser' && getSettings().voiceSource !== 'browser') {
        const r = String(e.reason || '');
        const key = r.slice(0, 60) || 'none';
        if (!voiceWarned.has(key)) {
          voiceWarned.add(key);
          const fix = /terms|accept/i.test(r) ? 'Open console.groq.com → Playground, pick the model canopylabs/orpheus-v1-english once and accept its terms.'
            : /groq/i.test(r) ? 'Check the Groq key in my settings (Speech to text · Groq → Test).'
            : /quota|429|exhaust/i.test(r) ? 'The Gemini voice ran out of free quota. Paste your Groq key in my settings (Speech to text · Groq) — that is my real voice.'
            : 'Paste your Groq key in my settings (Speech to text · Groq) — that is my real voice.';
          add({ role: 'error', content: `This is the browser’s voice, not mine${r && r !== 'Browser voice' ? ` (${r})` : ''}. ${fix}` });
        }
      }
      engineChip.hidden = e.engine !== 'browser' || getSettings().voiceSource === 'browser';
      const r = String(e.reason || '');
      const why = /quota|429|exhaust/i.test(r) ? 'GEMINI VOICE OUT OF QUOTA' : /no gemini key/i.test(r) ? 'NO GEMINI KEY' : /voicestudio/i.test(r) ? 'VOICESTUDIO OFFLINE' : /gemini/i.test(r) ? 'GEMINI VOICE FAILED' : 'VOICE UNAVAILABLE';
      engineChip.textContent = `BROWSER VOICE · ${why}`;
      engineChip.title = e.reason ? `${e.reason} — open voice settings` : 'Voice settings';
    }
  });

  // ── conversation ──
  function searchedLine(s) {
    if (!s) return null;
    const bits = [];
    if (s.spaces) bits.push(`${s.spaces} SPACE${s.spaces === 1 ? '' : 'S'}`);
    if (s.blueprints) bits.push(`${s.blueprints} BLUEPRINT${s.blueprints === 1 ? '' : 'S'}`);
    if (s.tasks) bits.push(`${s.tasks} TASK${s.tasks === 1 ? '' : 'S'}`);
    if (s.variables) bits.push('VARIABLES');
    const d = el('details', { class: 'km-src' },
      el('summary', { text: `SEARCHED ${bits.join(' · ') || 'ARCHITECT'} — USED ${s.used?.length || 0}` }),
      el('ul', {}, (s.used || []).map((u) => el('li', { text: u }))));
    return d;
  }
  // Nov 30 — Kami knows where everything lives: the places in an answer are buttons that take you there
  function goTo(target) {
    if (!target) return;
    window.dispatchEvent(new CustomEvent('architect:kami-go', { detail: target }));
    if (matchMedia('(max-width: 720px), (hover: none) and (pointer: coarse)').matches) toggle(false);
  }
  function goChips(list) {
    if (!list?.length) return null;
    return el('div', { class: 'km-go' }, list.slice(0, 3).map((t) => el('button', {
      type: 'button', class: 'km-gochip', title: `Open ${t.where}`, onclick: () => goTo(t.go),
    }, ic('external', 12), el('span', { text: t.where.split(' › ').slice(-2).join(' › ') }))));
  }
  // Nov 30 — what Kami did: each change with a door to it, Undo for the batch, and Confirm for a deletion
  function actionsRow(m) {
    const box = el('div', { class: 'km-acts' });
    for (const r of m.results || []) box.append(el('div', { class: ['km-act', r.ok ? 'is-ok' : 'is-err'].join(' ') },
      ic(r.ok ? 'check' : 'close', 13), el('span', { text: r.ok ? r.label : `${r.label}: ${r.error}` }),
      r.ok && r.go ? el('button', { type: 'button', class: 'km-link', text: 'Open', onclick: () => goTo(r.go) }) : null));
    for (const a of m.pending || []) {
      const b = el('button', { type: 'button', class: 'km-btn is-danger', text: 'Confirm' });
      b.addEventListener('click', async () => {
        b.disabled = true;
        const { label, ...act } = a;
        const out = await runActions([act], { confirmed: true });
        b.closest('.km-act')?.remove();
        add({ role: 'actions', results: out.results, undo: out.undo });
      });
      box.append(el('div', { class: 'km-act is-ask' }, ic('trash', 13), el('span', { text: `${a.label}?` }), b));
    }
    if (m.undo) {
      const u = el('button', { type: 'button', class: 'km-link km-undo', text: 'Undo' });
      u.addEventListener('click', async () => { u.disabled = true; u.textContent = 'Undoing…'; await m.undo(); m.undo = null; u.replaceWith(el('span', { class: 'km-undone', text: 'Undone' })); });
      box.append(u);
    }
    return el('div', { class: 'km-msg is-kami is-acts' }, box);
  }
  function row(m) {
    if (m.role === 'actions') return actionsRow(m);
    if (m.role === 'user') return el('div', { class: 'km-msg is-me' }, el('div', { class: 'km-bubble', text: m.content }));
    if (m.role === 'error') return el('div', { class: 'km-msg is-err' }, el('div', { class: 'km-err', text: m.content }),
      m.retry ? el('button', { type: 'button', class: 'km-link', text: 'Retry', onclick: () => send(m.retry, { retry: true }) }) : null);
    return el('div', { class: 'km-msg is-kami' }, richText(m.content),
      m.lib?.length ? el('div', { class: 'km-lib', text: `Library · ${m.lib.join(' · ')}` }) : null, goChips(m.go));
  }
  function paint() {
    list.replaceChildren(...(log.length ? log.map(row) : [el('div', { class: 'km-empty' },
      el('b', { text: 'Ask anything about your Architect.' }),
      el('span', { text: 'Kami only knows what lives here — Spaces, Blueprints, Path and Variables.' }),
      el('div', { class: 'km-sugs' }, ['What’s on my Path today?', 'Summarise my latest blueprint', 'What have I left unfinished?'].map((q) =>
        el('button', { type: 'button', class: 'km-sug', text: q, onclick: () => send(q) }))))]));
    list.scrollTop = list.scrollHeight;
  }
  const add = (m) => { log.push(m); if (m.role !== 'error') writeLog(log.filter((x) => x.role !== 'error')); list.querySelector('.km-empty')?.remove(); list.append(row(m)); list.scrollTop = list.scrollHeight; };

  let lastSent = { text: '', at: 0 };
  let warnedEars = false;
  const voiceWarned = new Set();
  async function send(text, { retry = false, spoken = false } = {}) {
    text = String(text || '').trim();
    if (!text) return;
    // Dec 1g — /clear (typed, or said "slash clear") wipes the whole conversation with Kami. Nothing goes to the model.
    if (/^\s*(\/|slash\s*)clear[.!]?\s*$/i.test(text)) {
      try { stopSpeaking(); } catch {}
      log = []; writeLog(log); input.value = ''; fit(); paint();
      setState('idle');
      if (settingsOpen) showSettings(false);
      return;
    }
    if (busy) return;
    // Nov 30: one message once — a voice final plus a tap (or a phone keyboard's double Enter) can't send it twice
    if (!retry && text === lastSent.text && Date.now() - lastSent.at < 2500) return;
    lastSent = { text, at: Date.now() };
    unlockAudio();
    stopSpeaking();
    busy = true;
    if (retry) { log = log.filter((m) => m.role !== 'error'); paint(); } else add({ role: 'user', content: text });
    input.value = ''; fit();
    setState('thinking');
    let live = null, liveText = '', raf = 0;
    // Dec 3: what you're working on, frozen now — the target of whatever this turns into
    const snap = activeSnapshot();
    try {
      const history = log.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-12, -1).map((m) => ({ role: m.role, content: m.content }));
      // radio / timer / theme / "go to…" said plainly: done at once, no model
      const quick = quickCommand(text);
      if (quick) {
        const out = await runActions(quick);
        const ok = out.results.filter((r) => r.ok).map((r) => r.label);
        const reply = ok.length ? `${ok.join('. ')}.` : out.results[0]?.error || 'That did not answer.';
        add({ role: 'assistant', content: reply });
        setState('idle');
        if (getSettings().speak || spoken) speak(reply);
        return;
      }
      // Dec 3 — a request with several steps (or about "this", or Fleeting Moments) runs as an operation:
      // Architect holds the steps, checks and carries out each one, and reports only what really happened.
      if (wantsRun(text, snap)) {
        setState('thinking', 'Working…');
        const out = await runTask(text, { snap, me, onStep: (l) => setState('thinking', l) });
        add({ role: 'assistant', content: out.report, go: out.go || [] });
        setState('idle');
        if (getSettings().speak || spoken) speak(out.report.split('\n')[0]);
        return;
      }
      // "where is…" / "open…" / "find…": answered from the index at once — no model, no waiting
      const loc = await locate(text).catch(() => null);
      if (loc?.found) {
        const best = loc.hits[0];
        let reply;
        if (loc.open && loc.sure) { reply = `Opening ${best.where}.`; goTo(best.go); }
        else reply = loc.hits.length > 1 && !loc.sure ? `${best.where}. Also: ${loc.hits.slice(1).map((x) => x.where).join('; ')}.` : `${best.where}.`;
        add({ role: 'assistant', content: reply, go: loc.hits.filter((x) => x.go) });
        setState('idle');
        if (getSettings().speak || spoken) speak(reply.replace(/ › /g, ', '));
        return;
      }
      const { context, searched, top, library } = await knowledgeFor(text, history);
      const voice = getSettings().speak || spoken ? speakLive() : null;
      // Nov 30: the answer streams in as it's written
      const paintLive = () => {
        raf = 0;
        if (!liveText) { live?.remove(); live = null; return; }
        const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
        const n = el('div', { class: 'km-msg is-kami is-live' }, richText(liveText));
        if (live) live.replaceWith(n); else list.append(n);
        live = n;
        if (stick) list.scrollTop = list.scrollHeight;
        if (state === 'thinking') setState('idle', '');
      };
      // Dec 3: Kami knows where you are and what's selected (and what each kind of object allows)
      const here = `WHAT THE USER IS WORKING ON: ${snap.view}${snap.place ? ` · ${snap.place}` : ''}${snap.items.length ? `\nSelected / active: ${snap.items.map((x) => `${x.type}${x.name ? ` “${x.name}”` : ''}${x.text ? ` — “${x.text.slice(0, 300)}”` : ''} (can: ${(ACTIONS_FOR[x.type] || ['read']).join(', ')})`).join('; ')}\nIf the user says “this” and more than one of these could match, ask which one.` : ''}`;
      const ask = (ctx) => complete(systemPrompt(`${here}\n\n${ctx}`, me), [...history, { role: 'user', content: text }], {
        onText: (t) => { liveText = spokenPart(t); voice?.update(liveText.replace(/ › /g, ', ')); if (!raf) raf = requestAnimationFrame(paintLive); },
      });
      let { text: answer } = await ask(context);
      // Nov 30 (w): the passages he was shown didn't cover it — he searches his library himself, then answers
      const lookups = parseLookups(answer);
      let looked = [];
      if (lookups.length) {
        setState('thinking', 'Searching the library…');
        looked = (await Promise.all(lookups.map((a) => searchLibrary(String(a.q), { k: 6, min: 6 }).catch(() => [])))).flat();
        const body = looked.length ? looked.map((x) => `### ${x.course} › ${x.title}\n${x.text}`).join('\n\n').slice(0, 12000) : '(your library holds nothing on this)';
        liveText = '';
        ({ text: answer } = await ask(`${context}\n\nLIBRARY SEARCH — you searched for: ${lookups.map((a) => a.q).join('; ')}\n${body}\n\nAnswer now from these passages (name the lesson you use). Do not search again.`));
      }
      cancelAnimationFrame(raf); live?.remove();
      // Open buttons: the places the answer names first, then the best matches
      const said = spokenPart(answer) || 'Done.';
      const acts = parseActions(answer);
      const named = (top || []).filter((t) => said.includes(t.where) || said.includes(t.where.split(' › ').pop()));
      const go = acts.length ? [] : named.length ? named.slice(0, 3) : (top || []).slice(0, 2);
      // Nov 30 (t): show the lessons he drew on (the ones his answer names; else the best match)
      const libAll = [...looked.map((x) => `${x.course} › ${x.title}`), ...(library || [])];
      const libNamed = libAll.filter((l) => said.toLowerCase().includes(l.split(' › ').pop().toLowerCase()));
      const lib = [...new Set(libNamed.length ? libNamed : libAll.slice(0, 1))].slice(0, 3);
      add({ role: 'assistant', content: said, searched, go, lib });
      setState('idle');
      voice?.done(said.replace(/ › /g, ', '));
      // his hands: carry out what he said he'd do
      if (acts.length) {
        const out = await runActions(acts.filter((a) => a.do !== 'open'));
        for (const a of acts.filter((x) => x.do === 'open')) { const loc = await locate(`open ${a.place}`).catch(() => null); if (loc?.found) { goTo(loc.hits[0].go); out.results.push({ ok: true, label: `Opened ${loc.hits[0].where}`, go: null }); } }
        add({ role: 'actions', results: out.results, pending: out.pending, undo: out.undo });
      }
    } catch (e) {
      cancelAnimationFrame(raf); live?.remove();
      try { stopSpeaking(); } catch {}
      add({ role: 'error', content: e?.message || 'Something went wrong.', retry: text });
      setState('idle');
      if (e?.kind === 'nokey') showSettings(true);
    } finally { busy = false; }
  }

  const fit = () => { input.style.height = 'auto'; input.style.height = `${Math.min(120, input.scrollHeight)}px`; };
  input.addEventListener('input', fit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(input.value); } });
  sendBtn.addEventListener('click', () => send(input.value));

  function talk() {
    if (state === 'speaking') { unlockAudio(); stopSpeaking(); return; }
    if (state === 'listening') { stopEars?.(); return; }
    if (busy) return;
    setState('listening');
    let mine = null;
    mine = stopEars = listen({
      names: vocabulary(2000).split(', '),
      onPartial: (t) => { input.value = t; fit(); },
      onFinal: (t) => { setState('idle'); send(t, { spoken: true }); },
      onEnd: () => { if (stopEars === mine || !mine) stopEars = null; if (state === 'listening') setState('idle'); },
      onError: (m) => { setState('idle'); add({ role: 'error', content: m }); },
    });
    unlockAudio(); // after the recogniser has started (Notebook starts it first too); still inside your click
  }
  voiceBtn.addEventListener('click', talk);

  // ── Nov 30 (v): knowledge packs — feed Kami from here, no GitHub ──
  function knowledgeSection(libLine) {
    const list = el('div', { class: 'km-packs' });
    const fmt = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
    const paintList = async () => {
      const packs = await listPacks().catch(() => []);
      list.replaceChildren(...packs.map((p) => {
        const del = el('button', { type: 'button', class: 'km-ibtn', 'aria-label': `Remove ${p.name}`, title: 'Remove' }, ic('close', 12));
        let armed = false;
        del.addEventListener('click', async () => {
          if (!armed) { armed = true; del.classList.add('is-armed'); del.title = 'Click again to remove'; setTimeout(() => { armed = false; del.classList.remove('is-armed'); }, 3000); return; }
          await removePack(p.id); paintList();
        });
        const sw = el('button', { type: 'button', class: 'km-switch', role: 'switch', 'aria-checked': String(p.on !== false), title: 'Use this knowledge' }, el('i'));
        sw.addEventListener('click', async () => { const v = sw.getAttribute('aria-checked') !== 'true'; sw.setAttribute('aria-checked', String(v)); await setPackOn(p.id, v); });
        return el('div', { class: 'km-pack' },
          el('div', { class: 'km-packtext' }, el('b', { text: p.name }),
            el('span', { text: `${p.docs.toLocaleString()} lessons · ${p.passages.toLocaleString()} passages · ${fmt(p.bytes)} · ${p.path ? 'on all your devices' : 'this device only'}` })),
          sw, del);
      }));
    };
    const name = el('input', { class: 'km-in', placeholder: 'Name (e.g. Kami LLM)', autocomplete: 'off' });
    const pick = el('input', { type: 'file', multiple: true, accept: '.zip,.md,.markdown,.txt,.json,.jsonl', hidden: true });
    const bar = el('div', { class: 'km-prog', hidden: true }, el('i'));
    const msg = el('p', { class: 'km-note km-packmsg' });
    const add = el('button', { type: 'button', class: 'km-btn', text: 'Add knowledge', onclick: () => pick.click() });
    pick.addEventListener('change', async () => {
      const files = [...pick.files]; pick.value = '';
      if (!files.length) return;
      add.disabled = true; bar.hidden = false; msg.dataset.ok = '';
      const step = (t, f) => { msg.textContent = t; if (f != null) bar.firstChild.style.width = `${Math.round(f * 100)}%`; };
      try {
        const e = await addPack(files, name.value, step);
        msg.dataset.ok = '1';
        msg.textContent = `Added “${e.name}”: ${e.docs.toLocaleString()} lessons. Kami uses it from his next answer.${e.path ? '' : ' (Couldn’t upload it, so it’s on this device only.)'}`;
        name.value = ''; paintList();
      } catch (err) { msg.dataset.ok = '0'; msg.textContent = err?.message || 'Couldn’t read those files.'; }
      finally { add.disabled = false; bar.hidden = true; }
    });
    paintList();
    return el('section', { class: 'km-sec' },
      el('h3', { text: 'KNOWLEDGE' }),
      el('p', { class: 'km-note', text: 'Feed Kami right here — no GitHub. Drop a .zip of lessons (like Kami_LLM.zip), .md / .txt files, or a .jsonl. It’s indexed in this browser, kept on this device and uploaded to your storage so your other devices get it too.' }),
      libLine, list,
      el('div', { class: 'km-packadd' }, name, add, pick), bar, msg);
  }

  // ── settings ──
  let settingsOpen = false;
  function showSettings(on) {
    settingsOpen = on;
    settingsView.hidden = !on; chatView.hidden = on;
    panel.classList.toggle('is-settings', on);
    gearBtn.classList.toggle('is-on', on);
    if (on) buildSettings();
  }
  let savedTimer = 0;
  function buildSettings() {
    const s = getSettings();
    const libLine = el('p', { class: 'km-note km-libstat', text: 'Library: checking…' });
    const saved = el('span', { class: 'km-saved', 'aria-live': 'polite' });
    const flash = () => { saved.textContent = 'Saved'; clearTimeout(savedTimer); savedTimer = setTimeout(() => { saved.textContent = ''; }, 1400); };
    const save = (patch) => { saveSettings(patch); flash(); };

    const testers = [];
    const keyRows = s.keys.map((k, i) => {
      const chip = el('select', { class: 'km-chip', 'aria-label': `Service for key ${i + 1}`, title: 'Detected automatically — pick one if it’s wrong' },
        el('option', { value: '', text: '—' }), Object.entries(PROVIDERS).map(([id, p]) => el('option', { value: id, text: p.label.toUpperCase() })));
      const dot = el('i', { class: 'km-dot' });
      const keyIn = el('input', { class: 'km-in', type: 'password', value: k.key || '', placeholder: `Key ${i + 1}`, autocomplete: 'off', spellcheck: 'false', 'aria-label': `API key ${i + 1}` });
      const modelIn = el('input', { class: 'km-in km-model', type: 'text', value: k.model || '', autocomplete: 'off', spellcheck: 'false', 'aria-label': `Model for key ${i + 1}` });
      const eyeBtn = el('button', { type: 'button', class: 'km-ibtn', 'aria-label': 'Show key', title: 'Show / hide' }, ic('eye', 14));
      eyeBtn.addEventListener('click', () => { keyIn.type = keyIn.type === 'password' ? 'text' : 'password'; });
      const paintRow = () => {
        const forced = getSettings().keys[i]?.provider || '';
        const p = providerOf(keyIn.value, forced);
        // shows what's in use; an unrecognised key shows UNKNOWN until you pick its service
        if (!chip.querySelector('option[value="?"]')) chip.prepend(el('option', { value: '?', text: 'UNKNOWN', hidden: true }));
        chip.value = p || (keyIn.value.trim() ? '?' : '');
        chip.classList.toggle('is-unknown', !p && !!keyIn.value.trim());
        chip.classList.toggle('is-forced', !!forced);
        modelIn.placeholder = p ? `model: ${PROVIDERS[p].model}` : 'model (optional)';
        const st = slotStatus(i);
        dot.dataset.s = st;
        dot.title = { active: 'In use', ready: 'Ready', resting: 'Ran out — resting, will retry', refused: 'Refused — check this key', unknown: 'Unknown key type', empty: 'Empty' }[st];
      };
      const commit = () => {
        const keys = getSettings().keys.map((x) => ({ ...x }));
        const changed = keys[i].key !== keyIn.value.trim();
        keys[i] = { key: keyIn.value.trim(), model: modelIn.value.trim(), provider: keys[i].provider || '' };
        save({ keys }); if (changed) { resetSlot(i); forgetModels(); result.textContent = ''; } paintRow();
      };
      const result = el('div', { class: 'km-result', 'aria-live': 'polite' });
      testers.push(async () => {
        if (!keyIn.value.trim()) { result.textContent = ''; return; }
        result.dataset.ok = ''; result.textContent = 'Testing…';
        const r = await testSlot(i);
        result.dataset.ok = r.ok ? '1' : '0'; result.textContent = r.message; paintRow();
      });
      keyIn.addEventListener('change', commit); modelIn.addEventListener('change', commit);
      chip.addEventListener('change', () => {
        const keys = getSettings().keys.map((x) => ({ ...x }));
        // choosing the detected service again clears the override
        const auto = providerOf(keyIn.value);
        keys[i] = { ...keys[i], provider: chip.value && chip.value !== '?' && chip.value !== auto ? chip.value : '' };
        save({ keys }); resetSlot(i); forgetModels(); result.textContent = ''; paintRow();
      });
      let typing = 0;
      keyIn.addEventListener('input', () => { paintRow(); clearTimeout(typing); typing = setTimeout(commit, 700); });
      paintRow();
      return el('div', { class: 'km-keyrow' }, el('span', { class: 'km-num', text: String(i + 1) }), dot, keyIn, eyeBtn, chip, modelIn, result);
    });

    const field = (label, value, onChange, attrs = {}) => {
      const inp = el('input', { class: 'km-in', value: value ?? '', autocomplete: 'off', spellcheck: 'false', ...attrs });
      inp.addEventListener('change', () => onChange(inp.value));
      return el('label', { class: 'km-field' }, el('span', { class: 'km-lab', text: label }), inp);
    };
    const toggleRow = (label, sub, value, onChange) => {
      const b = el('button', { type: 'button', class: 'km-switch', role: 'switch', 'aria-checked': String(!!value) }, el('i'));
      b.addEventListener('click', () => { const v = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(v)); onChange(v); });
      return el('div', { class: 'km-trow' }, el('div', {}, el('b', { text: label }), el('span', { text: sub })), b);
    };
    const select = (label, value, options, onChange) => {
      const sel = el('select', { class: 'km-in km-select' }, options.map(([v, t]) => el('option', { value: v, selected: v === value, text: t })));
      sel.addEventListener('change', () => onChange(sel.value));
      return el('label', { class: 'km-field' }, el('span', { class: 'km-lab', text: label }), sel);
    };
    const vsState = el('span', { class: 'km-vs' });
    const checkVS = async () => { vsState.textContent = 'Checking…'; vsState.dataset.ok = ''; const ok = await studioReachable(); vsState.textContent = ok ? 'Connected' : 'Not reachable'; vsState.dataset.ok = ok ? '1' : '0'; };
    const studioBox = el('div', { class: 'km-sub' },
      el('div', { class: 'km-subhead' }, el('span', { text: 'VoiceStudio' }), vsState),
      field('Address', s.voiceUrl, (v) => { save({ voiceUrl: v.trim() || 'http://localhost:3900' }); checkVS(); }, { type: 'url' }),
      field('Voice (profile name or id)', s.voice, (v) => save({ voice: v.trim() || 'default' })),
      field('Style', s.voiceStyle, (v) => save({ voiceStyle: v.trim() })));
    const geminiBox = el('div', { class: 'km-sub' },
      select('Gemini voice', s.geminiVoice || 'Charon', [['Charon', 'Charon — deep, measured'], ['Algieba', 'Algieba — smooth'], ['Alnilam', 'Alnilam — firm'], ['Iapetus', 'Iapetus — clear'], ['Orus', 'Orus — firm'], ['Fenrir', 'Fenrir — intense'], ['Enceladus', 'Enceladus — breathy'], ['Gacrux', 'Gacrux — mature']], (v) => save({ geminiVoice: v })));
    const paintSource = (src) => {
      geminiBox.hidden = !(src === 'auto' || src === 'gemini');
      studioBox.hidden = src !== 'studio';
      if (src === 'studio') checkVS();
    };
    paintSource(s.voiceSource || 'auto');

    settingsView.replaceChildren(
      el('div', { class: 'km-sethead' },
        el('button', { type: 'button', class: 'km-back', onclick: () => showSettings(false) }, ic('chevronLeft', 16), 'Back'), saved),
      el('section', { class: 'km-sec' },
        el('h3', { text: 'YOU' }),
        field('What Kami calls you', s.nickname || '', (v) => save({ nickname: v.trim().slice(0, 40) }), { placeholder: me?.username || 'Your nickname' })),
      knowledgeSection(libLine),
      el('section', { class: 'km-sec' },
        el('h3', { text: 'API KEYS' }),
        el('p', { class: 'km-note', text: 'Saved to your account, so every device gets them. Used in order. When one runs out, Kami switches to the next. The service is detected from the key (Gemini AIza… or AQ.…, NVIDIA, Claude, OpenAI, Groq, OpenRouter); if it shows UNKNOWN, pick it from the menu. Gemini and NVIDIA pick their newest model by themselves.' }),
        el('div', { class: 'km-keys' }, keyRows),
        el('div', { class: 'km-actions' },
          el('button', { type: 'button', class: 'km-btn', text: 'Test keys', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; await Promise.all(testers.map((t) => t())); b.disabled = false; } }))),
      el('section', { class: 'km-sec' },
        el('h3', { text: 'VOICE' }),
        toggleRow('Speak replies', 'Kami reads each answer aloud. Voice questions are always answered aloud.', s.speak, (v) => { save({ speak: v }); if (!v) stopSpeaking(); }),
        select('Voice source', s.voiceSource || 'auto', [['auto', 'Auto — Groq (fastest), then Gemini, then browser'], ['groq', 'Groq voice (fastest)'], ['gemini', 'Gemini voice'], ['studio', 'VoiceStudio (on this PC)'], ['browser', 'Browser voice']], (v) => { save({ voiceSource: v }); paintSource(v); }),
        select('Depth', String(s.voicePitch ?? -4), [['-4', 'God (default)'], ['-3', 'Deep'], ['-5', 'Deeper'], ['-7', 'Abyss'], ['-2', 'A little deeper'], ['0', 'Natural']], (v) => save({ voicePitch: Number(v) })),
        (() => {
          // Nov 30 — the voice lab: hear every voice Kami can use, with and without his effect, and pick one
          const lab = el('div', { class: 'km-lab-list' });
          const isOn = (c) => { const st = getSettings(); return st.voiceSource === c.engine && (c.engine === 'groq' ? st.groqVoice : st.geminiVoice) === c.voice; };
          const paintLab = () => lab.replaceChildren(...VOICE_CHOICES.map((c) => {
            const res = el('div', { class: 'km-result', 'aria-live': 'polite' });
            const play = (raw) => async (e) => {
              const b = e.currentTarget; b.disabled = true; res.dataset.ok = ''; res.textContent = raw ? 'Playing the raw voice…' : 'Playing with Kami’s effect…';
              const r = await previewVoice({ engine: c.engine, voice: c.voice, raw });
              b.disabled = false; res.dataset.ok = r.ok ? '1' : '0';
              res.textContent = r.ok ? (raw ? 'Raw voice, no effect.' : `With effect: ${r.fx}`) : r.error;
            };
            return el('div', { class: `km-labrow${isOn(c) ? ' is-on' : ''}` },
              el('span', { class: 'km-labname', text: c.label }),
              el('button', { type: 'button', class: 'km-ibtn', title: 'Play with Kami’s effect', 'aria-label': `Play ${c.voice} with effect`, onclick: play(false) }, ic('play', 13)),
              el('button', { type: 'button', class: 'km-link', text: 'raw', title: 'Play without the effect', onclick: play(true) }),
              el('button', { type: 'button', class: 'km-btn km-use', text: isOn(c) ? 'In use' : 'Use', disabled: isOn(c), onclick: () => { save(c.engine === 'groq' ? { voiceSource: 'groq', groqVoice: c.voice } : { voiceSource: 'gemini', geminiVoice: c.voice }); paintLab(); } }),
              res);
          }));
          paintLab();
          return el('div', { class: 'km-field' }, el('span', { class: 'km-lab', text: 'Kami’s voice — press ▶ to hear, Use to choose' }), lab);
        })(),
        studioBox,
        field('Speed (1 normal · 1.15 default · 1.6 fastest)', s.voiceRate ?? 1.15, (v) => save({ voiceRate: Math.min(1.6, Math.max(0.8, Number(v) || 1.15)) }), { type: 'number', step: '0.05', min: '0.8', max: '1.6' }),
        el('div', { class: 'km-actions' },
          el('button', { type: 'button', class: 'km-btn', text: 'Test voice', onclick: (e) => {
            unlockAudio();
            const line = e.currentTarget.parentElement.querySelector('.km-result') || e.currentTarget.parentElement.appendChild(el('div', { class: 'km-result', 'aria-live': 'polite' }));
            line.textContent = 'Speaking…';
            speak('I am Kami. Everything in Architect, I see.').then(() => {
              const eng = kv.lastEngine;
              line.dataset.ok = eng === 'browser' ? '0' : '1';
              line.textContent = eng === 'groq' ? `Groq voice (${getSettings().groqVoice || 'troy'}) · ${kv.voiceFx.ok === false ? `effect failed: ${kv.voiceFx.why}` : kv.voiceFx.why}`
                : eng === 'gemini' ? `Gemini voice · ${kv.voiceFx.ok === false ? `effect failed: ${kv.voiceFx.why}` : kv.voiceFx.why}`
                : `Browser voice — the deep effect can't apply to it${kv.lastReason ? ` (${kv.lastReason})` : ''}. Add a Groq key below for Kami's real voice.`;
            });
          } }))),
      el('section', { class: 'km-sec' },
        el('h3', { text: 'HEARING' }),
        el('p', { class: 'km-note', text: 'Your Groq key makes Kami hear clearly (Whisper corrects words while you talk and knows the names in your Architect) and gives him the fastest voice. Saved to your account like the other keys.' }),
        (() => {
          const inp = el('input', { class: 'km-in', type: 'password', value: s.sttKey || '', placeholder: 'gsk_…', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Groq key' });
          const res = el('div', { class: 'km-result', 'aria-live': 'polite' });
          const eye = el('button', { type: 'button', class: 'km-ibtn', 'aria-label': 'Show key', title: 'Show / hide' }, ic('eye', 14));
          eye.addEventListener('click', () => { inp.type = inp.type === 'password' ? 'text' : 'password'; });
          let t = 0;
          const commit = () => save({ sttKey: inp.value.trim() });
          inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(commit, 600); });
          inp.addEventListener('change', commit);
          const test = el('button', { type: 'button', class: 'km-btn', text: 'Test', onclick: async () => { commit(); res.dataset.ok = ''; res.textContent = 'Testing…'; const r = await testGroqKey(); res.dataset.ok = r.ok ? '1' : '0'; res.textContent = r.message; } });
          return el('div', { class: 'km-sttrow' }, el('div', { class: 'km-sttkey' }, inp, eye, test), res);
        })(),
        select('Kami hears with', s.hearing || 'chrome', [['chrome', 'Chrome speech (Google) — recommended, same as Tomo'], ['groq', 'Groq Whisper — for long talks / non-Chrome browsers']], (v) => { save({ hearing: v }); buildSettings(); }),
        el('div', { class: 'km-result', 'data-ok': '1', text: hearingEngine() === 'chrome' ? 'Hearing with Chrome speech (Google, English US). It uses your system’s default microphone.' : hearingEngine() === 'groq' ? 'Hearing with Groq Whisper (the microphone below).' : 'No speech recognition in this browser — use Chrome or Edge, or add a Groq key.' }),
        (() => {
          // Nov 30: pick the microphone (a new mic isn't always the one the browser uses) and test it
          const sel = el('select', { class: 'km-in km-select', 'aria-label': 'Microphone' }, el('option', { value: '', text: 'Default microphone' }));
          const fill = async () => {
            const mics = await microphones();
            const cur = getSettings().micId || '';
            sel.replaceChildren(el('option', { value: '', text: 'Default microphone' }), ...mics.filter((m) => m.id && m.id !== 'default').map((m) => el('option', { value: m.id, text: m.label, selected: m.id === cur })));
          };
          fill();
          sel.addEventListener('change', () => save({ micId: sel.value }));
          const meter = el('div', { class: 'km-meter' }, el('i'));
          const res = el('div', { class: 'km-result', 'aria-live': 'polite' });
          const test = el('button', { type: 'button', class: 'km-btn', text: 'Test microphone', onclick: async () => {
            test.disabled = true; res.dataset.ok = ''; res.textContent = 'Say “test, mic, one two three”…';
            const r = await micTest({ onLevel: (v) => { meter.firstChild.style.width = `${Math.round(v * 100)}%`; }, seconds: 4 });
            meter.firstChild.style.width = '0%';
            await fill(); // labels appear once the mic has been allowed
            res.dataset.ok = r.text ? '1' : '0';
            res.textContent = r.error ? r.error : r.text ? `Heard: “${r.text}”${r.peak < 0.15 ? ' — your mic is quiet; move closer or raise its input level' : ''}` : `Heard nothing${r.peak < 0.05 ? ' — no sound reached me from this microphone. Pick another above.' : '.'}`;
            test.disabled = false;
          } });
          return el('div', { class: 'km-field' }, el('span', { class: 'km-lab', text: 'Microphone' }), sel, el('div', { class: 'km-mictest' }, test, meter), res);
        })(),
        select('Model (final pass)', s.sttModel || 'whisper-large-v3', [['whisper-large-v3', 'Whisper Large v3 — most accurate'], ['whisper-large-v3-turbo', 'Whisper Large v3 Turbo — fastest']], (v) => save({ sttModel: v })),
        select('Language', s.sttLang ?? 'en', [['en', 'English'], ['', 'Detect automatically'], ['tl', 'Filipino'], ['ja', 'Japanese'], ['es', 'Spanish']], (v) => save({ sttLang: v }))),
      el('section', { class: 'km-sec' },
        el('h3', { text: 'WHAT KAMI REMEMBERS' }),
        (() => {
          const box = el('div', { class: 'km-mem' });
          const paintMem = () => {
            const mem = getSettings().memory || [];
            box.replaceChildren(...(mem.length ? mem.slice().reverse().map((m) => el('div', { class: 'km-memrow' }, el('span', { text: m.text }),
              el('button', { type: 'button', class: 'km-ibtn', 'aria-label': 'Forget this', title: 'Forget', onclick: () => { save({ memory: (getSettings().memory || []).filter((x) => x.id !== m.id) }); paintMem(); } }, ic('close', 12))))
              : [el('p', { class: 'km-note', text: 'Nothing yet. Tell Kami "remember …" and it stays here, on your account.' })]));
          };
          paintMem();
          return box;
        })()),
      el('section', { class: 'km-sec' },
        el('h3', { text: 'PRIVACY' }),
        toggleRow('Include private Organs', 'Off: Organs are left out of every search.', s.organs, (v) => { save({ organs: v }); invalidateKnowledge(); }),
        toggleRow('Sync settings to my account', 'On: add keys once, every device has them.', s.sync !== false, (v) => save({ sync: v })),
        el('div', { class: 'km-actions' },
          el('button', { type: 'button', class: 'km-btn is-danger', text: 'Clear conversation', onclick: () => { log = []; writeLog(log); paint(); showSettings(false); } }))),
      el('section', { class: 'km-sec' },
        el('h3', { text: 'SHORTCUTS' }),
        el('div', { class: 'km-keys' }, [
          ['X', 'Open / close Kami (when not typing) · also Alt + K'], ['Alt + M', 'Talk (again to send)'], ['Alt + S', 'Settings'], ['Alt + N', 'New conversation'],
          ['↑', 'Edit your last message (empty box)'], ['/clear', 'Clear the whole conversation'], ['Esc', 'Stop talking/listening, then close'],
        ].map(([k, d]) => el('div', { class: 'km-key' }, el('kbd', { text: k }), el('span', { text: d }))))),
      el('p', { class: 'km-note km-build', text: `Kami build ${KAMI_BUILD} — if this isn’t the newest, reload with Ctrl+Shift+R.` }));
    libraryMeta().then((m) => { libLine.textContent = `Built-in library: ${m.docs.length.toLocaleString()} lessons ✓`; libLine.classList.add('is-ok'); })
      .catch(() => { libLine.textContent = 'Built-in library: not on the site (fine — add knowledge below instead).'; });
  }

  // ── open / close ──
  function toggle(on = !open) {
    open = on;
    panel.hidden = !on;
    fab.classList.toggle('is-open', on);
    fab.setAttribute('aria-label', on ? 'Close Kami' : 'Open Kami');
    fab.setAttribute('aria-expanded', String(on));
    document.documentElement.classList.toggle('km-open', on);
    if (on) {
      unlockAudio();
      eye.start(); wave.start();
      if (!list.childElementCount) paint();
      warmKnowledge(); // read Architect in the background while you type
      if (!settingsOpen) setTimeout(() => input.focus({ preventScroll: true }), 60);
    } else {
      stopEars?.(); stopSpeaking();
      eye.stop(); wave.stop();
    }
  }
  // Dec 1 — shortcuts. Alt+letter works in every browser (Ctrl+Shift+K duplicates the tab in Edge). Listened to
  // in the capture phase so a board or text box that swallows keys can't block them. e.code, so Mac's ⌥ works.
  const typing = (t) => {
    const a = t?.nodeType === 1 ? t : document.activeElement;
    return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || !!a.closest?.('[contenteditable="true"], [contenteditable=""]'));
  };
  const onKey = (e) => {
    if (e.isComposing || e.repeat) return;
    const alt = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    const code = e.code;
    // Dec 1b: X on its own opens / closes Kami — unless you're typing somewhere (a text box, a note, a chat)
    const plain = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    if (plain && code === 'KeyX' && !typing(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); toggle(); return; }
    if ((alt && code === 'KeyK') || ((e.ctrlKey || e.metaKey) && e.shiftKey && code === 'KeyK')) { e.preventDefault(); e.stopImmediatePropagation(); toggle(); return; }
    if (alt && code === 'KeyM') { e.preventDefault(); e.stopImmediatePropagation(); if (!open) toggle(true); talk(); return; }
    if (!open) return;
    if (alt && code === 'KeyS') { e.preventDefault(); e.stopImmediatePropagation(); showSettings(!settingsOpen); return; }
    if (alt && code === 'KeyN') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (busy) return;
      stopSpeaking(); log = []; writeLog(log); paint(); showSettings(false); input.focus({ preventScroll: true }); return;
    }
    if (e.key === 'Escape' && !e.defaultPrevented) {
      // one step at a time: stop talking/listening → close settings → close Kami
      if (state === 'listening') { e.preventDefault(); stopEars?.(); return; }
      if (state === 'speaking') { e.preventDefault(); stopSpeaking(); return; }
      if (settingsOpen) showSettings(false); else toggle(false);
      return;
    }
    if (e.key === 'ArrowUp' && e.target === input && !input.value && !e.shiftKey) {
      const last = [...log].reverse().find((m) => m.role === 'user');
      if (last) { e.preventDefault(); input.value = last.content; fit(); input.setSelectionRange(input.value.length, input.value.length); }
    }
  };
  window.addEventListener('keydown', onKey, true);

  syncSettingsIn().then((r) => { paintSpeak(); if (r === 'pulled' && settingsOpen) buildSettings(); });
  // Dec 1: Architect is no longer read the moment the app loads (that big download competed with your saves);
  // Kami reads it when you open him, and remembers it on this device between visits.
  paint();

  return {
    open: () => toggle(true),
    close: () => toggle(false),
    destroy() {
      window.removeEventListener('keydown', onKey, true);
      offVoice(); stopSpeaking(); stopEars?.();
      eye.destroy(); fabEye.destroy(); wave.destroy();
      fab.remove(); panel.remove();
      document.documentElement.classList.remove('km-open');
    },
  };
}
