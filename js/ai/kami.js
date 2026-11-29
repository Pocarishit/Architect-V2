// ARCHITECT — Kami, the AI System (Nov 29g).
// A floating eye in a fixed corner opens Kami: the eye on top (it beats while Kami speaks), the conversation
// fading out under it, and a text box plus a round voice button at the bottom. Kami answers only from your
// Architect data (see kami-brain.js) and speaks in a deep VoiceStudio voice (see kami-voice.js).
// Settings (the gear): five API keys used in rotation, the voice, and privacy. Saved on this device right away.
// Shortcut: Ctrl/⌘ + Shift + K. Esc closes.
import { icon } from '../core/icons.js';
import { createEye } from './kami-eye.js';
import {
  getSettings, saveSettings, syncSettingsIn, providerOf, PROVIDERS, slotStatus, resetSlot,
  complete, knowledgeFor, systemPrompt, invalidateKnowledge,
} from './kami-brain.js';
import { speak, stopSpeaking, voiceLevel, isSpeaking, onVoice, unlockAudio, listen, canListen, studioReachable } from './kami-voice.js';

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

export function mountKami({ me } = {}) {
  const logKey = `architect.kami.log.${me?.id || 'me'}`;
  const readLog = () => { try { return JSON.parse(localStorage.getItem(logKey)) || []; } catch { return []; } };
  const writeLog = (l) => { try { localStorage.setItem(logKey, JSON.stringify(l.slice(-80))); } catch {} };
  let log = readLog();
  let state = 'idle'; // idle | listening | thinking | speaking
  let open = false;
  let stopEars = null;
  let busy = false;

  // ── floating button (fixed corner, not draggable) ──
  const fabCanvas = el('canvas', { class: 'km-fab-eye', 'aria-hidden': 'true' });
  const fab = el('button', { type: 'button', class: 'km-fab', 'aria-label': 'Open Kami', title: 'Kami (Ctrl+Shift+K)' }, fabCanvas);
  fab.addEventListener('click', () => toggle(true));

  // ── panel ──
  const eyeCanvas = el('canvas', { class: 'km-eye', 'aria-hidden': 'true' });
  const status = el('div', { class: 'km-status', 'aria-live': 'polite' });
  const engineChip = el('button', { type: 'button', class: 'km-engine', hidden: true, title: 'Voice settings' });
  engineChip.addEventListener('click', () => showSettings(true));
  const speakBtn = el('button', { type: 'button', class: 'km-hbtn', 'aria-label': 'Speak replies', title: 'Speak replies' });
  const gearBtn = el('button', { type: 'button', class: 'km-hbtn', 'aria-label': 'Kami settings', title: 'Settings' }, ic('settings', 16));
  const closeBtn = el('button', { type: 'button', class: 'km-hbtn', 'aria-label': 'Close Kami', title: 'Close (Esc)' }, ic('close', 16));
  const paintSpeak = () => { const on = getSettings().speak; speakBtn.replaceChildren(ic(on ? 'speaker' : 'mute', 16)); speakBtn.classList.toggle('is-off', !on); speakBtn.setAttribute('aria-pressed', String(on)); };
  speakBtn.addEventListener('click', () => { saveSettings({ speak: !getSettings().speak }); if (!getSettings().speak) stopSpeaking(); paintSpeak(); });
  gearBtn.addEventListener('click', () => showSettings(!settingsOpen));
  closeBtn.addEventListener('click', () => toggle(false));

  const list = el('div', { class: 'km-log', role: 'log', 'aria-live': 'polite' });
  const input = el('textarea', { class: 'km-input', rows: '1', placeholder: 'Ask Kami…', 'aria-label': 'Ask Kami', maxlength: '4000' });
  const sendBtn = el('button', { type: 'button', class: 'km-send', 'aria-label': 'Send', title: 'Send (Enter)' }, ic('send', 15));
  const waveCanvas = el('canvas', { class: 'km-wave', 'aria-hidden': 'true' });
  const voiceBtn = el('button', { type: 'button', class: 'km-voice', 'aria-label': 'Talk to Kami', title: canListen() ? 'Talk (tap again to stop)' : 'Voice input needs Chrome or Edge' }, waveCanvas);
  const box = el('div', { class: 'km-box' }, input, sendBtn);
  const foot = el('div', { class: 'km-foot' }, box, voiceBtn);

  const settingsView = el('div', { class: 'km-settings', hidden: true });
  const chatView = el('div', { class: 'km-chat' }, list, foot);

  const panel = el('aside', { class: 'km-panel', role: 'dialog', 'aria-label': 'Kami', hidden: true },
    el('header', { class: 'km-head' },
      el('span', { class: 'km-title' }, el('b', { text: 'KAMI' }), el('span', { class: 'km-tag', text: 'ARCHITECT DATA' })),
      el('span', { class: 'km-hright' }, speakBtn, gearBtn, closeBtn)),
    el('div', { class: 'km-eyewrap' }, eyeCanvas, status, engineChip),
    chatView, settingsView);

  document.body.append(fab, panel);
  paintSpeak();

  const level = () => (state === 'speaking' ? voiceLevel() : state === 'listening' ? 0.25 + 0.15 * Math.sin(performance.now() / 160) : 0);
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
      engineChip.hidden = e.engine === 'studio';
      engineChip.textContent = e.engine === 'studio' ? '' : 'BROWSER VOICE · VOICESTUDIO OFFLINE';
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
  function row(m) {
    if (m.role === 'user') return el('div', { class: 'km-msg is-me' }, el('div', { class: 'km-bubble', text: m.content }));
    if (m.role === 'error') return el('div', { class: 'km-msg is-err' }, el('div', { class: 'km-err', text: m.content }),
      m.retry ? el('button', { type: 'button', class: 'km-link', text: 'Retry', onclick: () => send(m.retry, { retry: true }) }) : null);
    return el('div', { class: 'km-msg is-kami' }, richText(m.content), searchedLine(m.searched));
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

  async function send(text, { retry = false, spoken = false } = {}) {
    text = String(text || '').trim();
    if (!text || busy) return;
    unlockAudio();
    stopSpeaking();
    busy = true;
    if (retry) { log = log.filter((m) => m.role !== 'error'); paint(); } else add({ role: 'user', content: text });
    input.value = ''; fit();
    setState('thinking');
    try {
      const history = log.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-12, -1).map((m) => ({ role: m.role, content: m.content }));
      const { context, searched } = await knowledgeFor(text, history);
      const { text: answer } = await complete(systemPrompt(context, me), [...history, { role: 'user', content: text }]);
      add({ role: 'assistant', content: answer, searched });
      setState('idle');
      if (getSettings().speak || spoken) speak(answer);
    } catch (e) {
      add({ role: 'error', content: e?.message || 'Something went wrong.', retry: text });
      setState('idle');
      if (e?.kind === 'nokey') showSettings(true);
    } finally { busy = false; }
  }

  const fit = () => { input.style.height = 'auto'; input.style.height = `${Math.min(120, input.scrollHeight)}px`; };
  input.addEventListener('input', fit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(input.value); } });
  sendBtn.addEventListener('click', () => send(input.value));

  voiceBtn.addEventListener('click', () => {
    unlockAudio();
    if (state === 'speaking') { stopSpeaking(); return; }
    if (state === 'listening') { stopEars?.(); return; }
    if (busy) return;
    setState('listening');
    stopEars = listen({
      onPartial: (t) => { input.value = t; fit(); },
      onFinal: (t) => { setState('idle'); send(t, { spoken: true }); },
      onEnd: () => { stopEars = null; if (state === 'listening') setState('idle'); },
      onError: (m) => { setState('idle', m); setTimeout(() => { if (state === 'idle') status.textContent = ''; }, 3500); },
    });
  });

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
    const saved = el('span', { class: 'km-saved', 'aria-live': 'polite' });
    const flash = () => { saved.textContent = 'Saved'; clearTimeout(savedTimer); savedTimer = setTimeout(() => { saved.textContent = ''; }, 1400); };
    const save = (patch) => { saveSettings(patch); flash(); };

    const keyRows = s.keys.map((k, i) => {
      const chip = el('span', { class: 'km-chip' });
      const dot = el('i', { class: 'km-dot' });
      const keyIn = el('input', { class: 'km-in', type: 'password', value: k.key || '', placeholder: `Key ${i + 1}`, autocomplete: 'off', spellcheck: 'false', 'aria-label': `API key ${i + 1}` });
      const modelIn = el('input', { class: 'km-in km-model', type: 'text', value: k.model || '', autocomplete: 'off', spellcheck: 'false', 'aria-label': `Model for key ${i + 1}` });
      const eyeBtn = el('button', { type: 'button', class: 'km-ibtn', 'aria-label': 'Show key', title: 'Show / hide' }, ic('eye', 14));
      eyeBtn.addEventListener('click', () => { keyIn.type = keyIn.type === 'password' ? 'text' : 'password'; });
      const paintRow = () => {
        const p = providerOf(keyIn.value);
        chip.textContent = p ? PROVIDERS[p].label.toUpperCase() : keyIn.value.trim() ? 'UNKNOWN' : '—';
        modelIn.placeholder = p ? PROVIDERS[p].model : 'model (optional)';
        const st = slotStatus(i);
        dot.dataset.s = st;
        dot.title = { active: 'In use', ready: 'Ready', resting: 'Ran out — resting, will retry', refused: 'Refused — check this key', unknown: 'Unknown key type', empty: 'Empty' }[st];
      };
      const commit = () => {
        const keys = getSettings().keys.map((x) => ({ ...x }));
        const changed = keys[i].key !== keyIn.value.trim();
        keys[i] = { key: keyIn.value.trim(), model: modelIn.value.trim() };
        save({ keys }); if (changed) resetSlot(i); paintRow();
      };
      keyIn.addEventListener('change', commit); modelIn.addEventListener('change', commit);
      keyIn.addEventListener('input', paintRow);
      paintRow();
      return el('div', { class: 'km-keyrow' }, el('span', { class: 'km-num', text: String(i + 1) }), dot, keyIn, eyeBtn, chip, modelIn);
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
    const vsState = el('span', { class: 'km-vs', text: 'Checking…' });
    const checkVS = async () => { vsState.textContent = 'Checking…'; vsState.dataset.ok = ''; const ok = await studioReachable(); vsState.textContent = ok ? 'Connected' : 'Not reachable'; vsState.dataset.ok = ok ? '1' : '0'; };
    checkVS();

    settingsView.replaceChildren(
      el('div', { class: 'km-sethead' },
        el('button', { type: 'button', class: 'km-back', onclick: () => showSettings(false) }, ic('chevronLeft', 16), 'Back'), saved),
      el('section', { class: 'km-sec' },
        el('h3', { text: 'API KEYS' }),
        el('p', { class: 'km-note', text: 'Used in order. When one runs out, Kami switches to the next. Gemini, Claude, OpenAI, Groq and OpenRouter keys are detected automatically. Saved on this device.' }),
        el('div', { class: 'km-keys' }, keyRows)),
      el('section', { class: 'km-sec' },
        el('h3', {}, 'VOICE ', vsState),
        field('VoiceStudio address', s.voiceUrl, (v) => { save({ voiceUrl: v.trim() || 'http://localhost:3900' }); checkVS(); }, { type: 'url' }),
        field('Voice (profile name or id)', s.voice, (v) => save({ voice: v.trim() || 'default' })),
        field('Style', s.voiceStyle, (v) => save({ voiceStyle: v.trim() })),
        field('Speed', s.voiceSpeed, (v) => save({ voiceSpeed: Math.min(1.5, Math.max(0.5, Number(v) || 0.92)) }), { type: 'number', step: '0.02', min: '0.5', max: '1.5' }),
        el('div', { class: 'km-actions' },
          el('button', { type: 'button', class: 'km-btn', text: 'Test voice', onclick: () => { unlockAudio(); speak('I am Kami. Everything in Architect, I see.'); } }),
          el('button', { type: 'button', class: 'km-btn', text: 'Check again', onclick: checkVS }))),
      el('section', { class: 'km-sec' },
        el('h3', { text: 'PRIVACY' }),
        toggleRow('Include private Organs', 'Off: Organs are left out of every search.', s.organs, (v) => { save({ organs: v }); invalidateKnowledge(); }),
        toggleRow('Sync settings to my account', 'Keys and voice follow you to other devices.', s.sync, (v) => save({ sync: v })),
        el('div', { class: 'km-actions' },
          el('button', { type: 'button', class: 'km-btn is-danger', text: 'Clear conversation', onclick: () => { log = []; writeLog(log); paint(); showSettings(false); } }))));
  }

  // ── open / close ──
  function toggle(on = !open) {
    open = on;
    panel.hidden = !on;
    fab.hidden = on;
    document.documentElement.classList.toggle('km-open', on);
    if (on) {
      unlockAudio();
      eye.start(); wave.start(); fabEye.stop();
      if (!list.childElementCount) paint();
      invalidateKnowledge();
      if (!settingsOpen) setTimeout(() => input.focus({ preventScroll: true }), 60);
    } else {
      stopEars?.(); stopSpeaking();
      eye.stop(); wave.stop(); fabEye.start();
    }
  }
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'K' || e.key === 'k')) { e.preventDefault(); toggle(); return; }
    if (open && e.key === 'Escape' && !e.defaultPrevented) {
      if (settingsOpen) showSettings(false); else toggle(false);
    }
  };
  window.addEventListener('keydown', onKey);

  syncSettingsIn().then(paintSpeak);
  paint();

  return {
    open: () => toggle(true),
    close: () => toggle(false),
    destroy() {
      window.removeEventListener('keydown', onKey);
      offVoice(); stopSpeaking(); stopEars?.();
      eye.destroy(); fabEye.destroy(); wave.destroy();
      fab.remove(); panel.remove();
      document.documentElement.classList.remove('km-open');
    },
  };
}
