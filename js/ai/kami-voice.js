// ARCHITECT — Kami's voice and ears (Nov 29g; Gemini voice Nov 29h).
// Nov 29h: Auto speaks with Gemini's text-to-speech (deep "Charon" voice, pitched down a little) using your
// Gemini keys from the API KEYS list — nothing to install. VoiceStudio stays available as a choice.
// Speaks through VoiceStudio running on this computer (its OpenAI-style /v1/audio/speech, default
// http://localhost:3900), with a deep voice-design style ("male, middle-aged, very low pitch"). Text is split
// into sentences; the next one is generated while the current one plays, so Kami starts talking quickly.
// If VoiceStudio can't be reached, Kami says so (a chip in the panel) and uses the deepest browser voice
// instead — never silently. Listening uses the browser's speech recognition (Chrome / Edge).
import { getSettings, providerOf, geminiModel, cleanKey } from './kami-brain.js';

let ctx = null, analyser = null, audio = null, buf = null;
let synthLevel = 0, synthTimer = 0;
let speaking = false;
let queueId = 0;
let downUntil = 0; // VoiceStudio marked unreachable until…
let groqDownUntil = 0; // Groq voice resting after a failure
export let lastEngine = ''; export let lastReason = '';
const listeners = new Set();
export const onVoice = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (e) => listeners.forEach((fn) => { try { fn(e); } catch {} });

/** Call from a click/keypress so audio is allowed to play. */
export function unlockAudio() {
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.6;
      buf = new Uint8Array(analyser.fftSize);
      audio = new Audio();
      audio.preload = 'auto';
      const src = ctx.createMediaElementSource(audio);
      src.connect(analyser); analyser.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch {}
}

/** 0..1 — how loud Kami is right now (drives the eye and the wave). */
export function voiceLevel() {
  if (!speaking) return 0;
  if (analyser && audio && !audio.paused) {
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    return Math.min(1, Math.sqrt(sum / buf.length) * 4.2);
  }
  return synthLevel;
}
export const isSpeaking = () => speaking;

export function stopSpeaking() {
  queueId++;
  speaking = false;
  try { audio?.pause(); } catch {}
  try { speechSynthesis.cancel(); } catch {}
  clearInterval(synthTimer); synthLevel = 0;
  emit({ type: 'end' });
}

function sentences(text) {
  const clean = String(text).replace(/^\s*-\s+/gm, '').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 2400);
  const parts = clean.match(/[^.!?…]+[.!?…]+["”’)]*|[^.!?…]+$/g) || [clean];
  const out = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + ' ' + p).trim().length > 220 && cur) { out.push(cur.trim()); cur = p; } else cur = `${cur} ${p}`;
  }
  if (cur.trim()) out.push(cur.trim());
  // the first piece short, so the voice starts fast
  if (out[0] && out[0].length > 140) {
    const cut = out[0].lastIndexOf(',', 120);
    if (cut > 30) out.splice(0, 1, out[0].slice(0, cut + 1), out[0].slice(cut + 1).trim());
  }
  return out.filter(Boolean);
}

async function studioClip(text, signal) {
  const s = getSettings();
  const base = String(s.voiceUrl || 'http://localhost:3900').replace(/\/+$/, '');
  const res = await fetch(`${base}/v1/audio/speech`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'omnivoice', input: text, voice: s.voice || 'default',
      instruct: s.voiceStyle || undefined, instructions: s.voiceStyle || undefined,
      response_format: 'mp3', speed: 1, seed: 7,
    }),
  });
  if (!res.ok) throw new Error(`VoiceStudio ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
  return URL.createObjectURL(await res.blob());
}

const voiceRate = () => Math.min(1.6, Math.max(0.8, Number(getSettings().voiceRate) || 1.15));
function playUrl(url, id) {
  return new Promise((resolve) => {
    if (id !== queueId) { URL.revokeObjectURL(url); resolve(); return; }
    const done = () => { audio.onended = audio.onerror = null; URL.revokeObjectURL(url); resolve(); };
    audio.onended = done; audio.onerror = done;
    audio.src = url;
    // Nov 30: speed without changing the voice (pitch kept) — no more slowed-down playback
    const rate = voiceRate();
    audio.preservesPitch = true; audio.mozPreservesPitch = true; audio.webkitPreservesPitch = true;
    audio.defaultPlaybackRate = rate; audio.playbackRate = rate;
    audio.play().catch(done);
  });
}

function deepestVoice() {
  const vs = speechSynthesis.getVoices();
  const lang = (navigator.language || 'en').slice(0, 2);
  const pref = [/daniel/i, /george/i, /guy/i, /david/i, /brian/i, /arthur/i, /male/i, /fred/i];
  const same = vs.filter((v) => v.lang?.startsWith(lang));
  for (const re of pref) { const v = same.find((x) => re.test(x.name)); if (v) return v; }
  return same[0] || vs[0] || null;
}

function speakBrowser(parts, id) {
  return new Promise((resolve) => {
    let i = 0;
    clearInterval(synthTimer);
    let pulse = 0;
    synthTimer = setInterval(() => { pulse *= 0.82; synthLevel = id === queueId && speaking ? 0.18 + pulse + Math.random() * 0.12 : 0; }, 50);
    const next = () => {
      if (id !== queueId || i >= parts.length) { clearInterval(synthTimer); synthLevel = 0; resolve(); return; }
      const u = new SpeechSynthesisUtterance(parts[i++]);
      const v = deepestVoice(); if (v) u.voice = v;
      u.pitch = 0.1; u.rate = Math.min(1.6, voiceRate()); // the browser's voice can't be processed: its lowest pitch
      u.onboundary = () => { pulse = 0.55; };
      u.onend = next; u.onerror = next;
      speechSynthesis.speak(u);
    };
    next();
  });
}

// ── Gemini text-to-speech: raw 24 kHz PCM back → wrapped as WAV for the audio element ──
const TTS_COOL = 'architect.kami.ttscool';
const coolMap = () => { try { return JSON.parse(localStorage.getItem(TTS_COOL)) || {}; } catch { return {}; } };
const setCool = (m) => { try { localStorage.setItem(TTS_COOL, JSON.stringify(m)); } catch {} };
export const hasGeminiKey = () => getSettings().keys.some((k) => providerOf(k.key, k.provider) === 'gemini');

function pcmToWav(b64, rate = 24000) {
  const bin = atob(b64);
  const n = bin.length;
  const out = new Uint8Array(44 + n);
  const v = new DataView(out.buffer);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) out[o + i] = t.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) out[44 + i] = bin.charCodeAt(i);
  return new Blob([out], { type: 'audio/wav' });
}

async function geminiClip(text, signal, opts = {}) {
  const s = getSettings();
  const keys = s.keys.map((k, i) => ({ key: cleanKey(k.key), i, p: providerOf(k.key, k.provider) })).filter((k) => k.p === 'gemini');
  if (!keys.length) throw new Error('No Gemini key for the voice');
  const cool = coolMap();
  let last = null;
  for (const k of keys) {
    if (cool[k.i] > Date.now()) { last = new Error('Gemini voice is out of quota for now'); continue; }
    const model = await geminiModel(k.key, 'tts');
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(k.key)}`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        // Nov 30: just the words. A spoken style instruction in front ("Say in a deep… voice:") was sometimes read
        // out loud as an intro, and made it slow; the deep voice comes from the voice itself (Charon).
        contents: [{ parts: [{ text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: opts.voice || s.geminiVoice || 'Algenib' } } } },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = String(data?.error?.message || res.statusText);
      last = new Error(`Gemini voice ${res.status}: ${msg.slice(0, 140)}`);
      if (res.status === 429 || /quota|exhaust|rate/i.test(msg)) { cool[k.i] = Date.now() + 10 * 60_000; setCool(cool); }
      continue;
    }
    const part = (data?.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
    if (!part) { last = new Error('Gemini sent no audio'); continue; }
    const rate = Number(String(part.inlineData.mimeType || '').match(/rate=(\d+)/)?.[1]) || 24000;
    const raw = URL.createObjectURL(pcmToWav(part.inlineData.data, rate));
    return opts.raw ? raw : deepen(raw);
  }
  throw last || new Error('Gemini voice failed');
}

/* ── Nov 30: Groq — the fastest voice (Orpheus) and the ears (Whisper) ─────────────────────────────────────── */
/** The Groq key: the one in Speech settings, else any Groq key among the five. */
export function groqKey() {
  const s = getSettings();
  const own = cleanKey(s.sttKey);
  if (own) return own;
  const k = s.keys.find((x) => providerOf(x.key, x.provider) === 'groq');
  return k ? cleanKey(k.key) : '';
}
const GROQ = 'https://api.groq.com/openai/v1';
const GROQ_TONE = '[authoritatively]';
/** Pieces short enough for Orpheus (200 characters with the direction): split at commas, then words. */
function groqPieces(list) {
  const MAX = 200 - GROQ_TONE.length - 2;
  const out = [];
  for (const s0 of list) {
    let rest = String(s0 || '').trim();
    while (rest.length > MAX) {
      let cut = Math.max(rest.lastIndexOf(', ', MAX), rest.lastIndexOf('; ', MAX), rest.lastIndexOf(' — ', MAX));
      if (cut < MAX * 0.4) cut = rest.lastIndexOf(' ', MAX);
      if (cut <= 0) cut = MAX;
      out.push(rest.slice(0, cut + 1).trim()); rest = rest.slice(cut + 1).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}
async function groqError(res) {
  const t = await res.text().catch(() => '');
  let m = ''; try { m = JSON.parse(t)?.error?.message || ''; } catch {}
  m = m || t.slice(0, 200) || `HTTP ${res.status}`;
  if (/terms|accept/i.test(m)) m = `${m} — accept the model's terms once in the Groq console (Playground).`;
  return new Error(`Groq: ${m}`);
}
/* ── Nov 30: Kami's register ──────────────────────────────────────────────────────────────────────────────────
   Each clip is lowered a few semitones (and given a little more chest) without slowing it down: it's resampled
   lower, then put back to its original speed with WSOLA (overlap-add that lines up each slice of the waveform with
   the last), so the voice sounds deep, not slowed. Settings → Voice → Depth. */
const pitchSemis = () => { const v = Number(getSettings().voicePitch); return Number.isFinite(v) ? Math.max(-8, Math.min(0, v)) : -4; };
function wsola(x, alpha, sr) {
  const N = Math.round(0.032 * sr) & ~1, Hs = N >> 1, Ha = Hs * alpha, tol = Math.round(0.009 * sr);
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const outLen = Math.ceil(x.length / alpha) + N;
  const out = new Float32Array(outLen), wsum = new Float32Array(outLen);
  let prev = 0;
  for (let k = 0; ; k++) {
    const nominal = Math.round(k * Ha);
    if (nominal + N + tol >= x.length) break;
    let pick = nominal;
    if (k > 0) {
      const target = prev + Hs;
      let bestC = -Infinity;
      for (let d = -tol; d <= tol; d += 2) {
        const c0 = nominal + d;
        if (c0 < 0 || c0 + N >= x.length || target + N >= x.length) continue;
        let c = 0; for (let i = 0; i < N; i += 4) c += x[target + i] * x[c0 + i];
        if (c > bestC) { bestC = c; pick = c0; }
      }
    }
    const o = k * Hs;
    for (let i = 0; i < N && o + i < outLen; i++) { out[o + i] += x[pick + i] * win[i]; wsum[o + i] += win[i]; }
    prev = pick;
  }
  let end = outLen; while (end > 0 && wsum[end - 1] < 1e-3) end--;
  const y = new Float32Array(end);
  for (let i = 0; i < end; i++) y[i] = wsum[i] > 1e-3 ? out[i] / wsum[i] : 0;
  return y;
}
function wavOf(f32, sr) {
  const n = f32.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(f32[i]));
  const g = peak > 0.98 ? 0.98 / peak : 1;
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, f32[i] * g)) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}
// Nov 30 (b): Kami's voice is rebuilt, not just lowered — the main voice a few semitones down, a quiet second
// voice an octave below it (the "god" chest), less hiss up top, and a short dark room around it.
export let voiceFx = { ok: null, why: '' }; // what happened to the last clip (shown in Settings → Voice)
function roomImpulse(ctx, sec = 0.45) {
  const len = Math.round(ctx.sampleRate * sec), ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * 0.6; }
  return ir;
}
export async function deepen(url) {
  const semis = pitchSemis();
  if (!semis || typeof OfflineAudioContext === 'undefined') { voiceFx = { ok: true, why: 'natural' }; return url; }
  try {
    const bytes = await (await fetch(url)).arrayBuffer();
    const sr = 24000;
    const src0 = await new OfflineAudioContext(1, 1, sr).decodeAudioData(bytes);
    const lower = async (st) => {
      const r = 2 ** (st / 12);
      const off = new OfflineAudioContext(1, Math.ceil(src0.length / r) + 64, src0.sampleRate);
      const node = off.createBufferSource(); node.buffer = src0; node.playbackRate.value = r;
      node.connect(off.destination); node.start();
      const low = await off.startRendering();
      return wsola(low.getChannelData(0), 1 / r, src0.sampleRate); // back to the original speed
    };
    const main = await lower(semis);
    const sub = await lower(semis - 12);
    const n = main.length, rate = src0.sampleRate;
    // mix: main voice, the octave-down layer underneath, chest up, hiss down, a dark room
    const mix = new OfflineAudioContext(1, n + Math.round(rate * 0.3), rate); // a short tail, so sentences don't wait on the echo
    const bufOf = (arr) => { const b = mix.createBuffer(1, arr.length, rate); b.copyToChannel(arr, 0); return b; };
    const a = mix.createBufferSource(); a.buffer = bufOf(main);
    const b = mix.createBufferSource(); b.buffer = bufOf(sub.length > n ? sub.subarray(0, n) : sub);
    const subLow = mix.createBiquadFilter(); subLow.type = 'lowpass'; subLow.frequency.value = 900;
    const subGain = mix.createGain(); subGain.gain.value = 0.22;
    const chest = mix.createBiquadFilter(); chest.type = 'lowshelf'; chest.frequency.value = 220; chest.gain.value = 5;
    const box = mix.createBiquadFilter(); box.type = 'peaking'; box.frequency.value = 2600; box.Q.value = 0.8; box.gain.value = -3; // less nasal
    const air = mix.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 7000; air.gain.value = -4;
    const dry = mix.createGain(); dry.gain.value = 0.9;
    const verb = mix.createConvolver(); verb.buffer = roomImpulse(mix);
    const wet = mix.createGain(); wet.gain.value = 0.16;
    const bus = mix.createGain();
    a.connect(bus); b.connect(subLow).connect(subGain).connect(bus);
    bus.connect(chest).connect(box).connect(air);
    air.connect(dry).connect(mix.destination);
    air.connect(verb).connect(wet).connect(mix.destination);
    a.start(); b.start();
    const out = await mix.startRendering();
    URL.revokeObjectURL(url);
    voiceFx = { ok: true, why: `${semis} semitones + octave layer` };
    return URL.createObjectURL(wavOf(out.getChannelData(0), rate));
  } catch (e) { voiceFx = { ok: false, why: e?.message || 'the effect failed' }; console.warn('Kami voice effect failed', e); return url; }
}

async function groqClip(text, signal, opts = {}) {
  const key = groqKey();
  if (!key) throw new Error('No Groq key for the voice');
  const res = await fetch(`${GROQ}/audio/speech`, {
    method: 'POST', signal, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    // Orpheus takes at most 200 characters per request; a 1–2 word direction in brackets sets the delivery and
    // isn't spoken. Kami speaks with calm authority.
    body: JSON.stringify({ model: 'canopylabs/orpheus-v1-english', voice: opts.voice || getSettings().groqVoice || 'troy', input: `${GROQ_TONE} ${text}`.slice(0, 200), response_format: 'wav' }),
  });
  if (!res.ok) throw await groqError(res);
  const raw = URL.createObjectURL(await res.blob());
  return opts.raw ? raw : deepen(raw);
}

function enginesFor() {
  const src = getSettings().voiceSource || 'auto';
  if (src === 'browser') return ['browser'];
  if (src === 'gemini') return ['gemini', 'browser'];
  if (src === 'groq') return ['groq', 'browser'];
  if (src === 'studio') return ['studio', 'browser'];
  const list = [];
  if (groqKey() && Date.now() > groqDownUntil) list.push('groq'); // fastest first
  if (hasGeminiKey()) list.push('gemini');
  if (studioSeen && Date.now() > downUntil) list.push('studio');
  list.push('browser');
  return list;
}
let studioSeen = false; // VoiceStudio answered at least once on this device

/** Speak a reply. Resolves when done (or interrupted). Emits {type:'engine', engine:'gemini'|'studio'|'browser', reason?}. */
/**
 * speak(text, { rest }) — say `text`; `rest` (optional) is a promise for what comes after it, so Kami can start
 * talking on the first sentence while the rest of the answer is still being written (Nov 30).
 */
export async function speak(text, { rest = null } = {}) {
  stopSpeaking();
  const id = ++queueId;
  const parts = sentences(text);
  if (!parts.length && !rest) return;
  unlockAudio();
  speaking = true;
  emit({ type: 'start' });
  let reason = '';
  const engines = enginesFor();
  if (getSettings().voiceSource === 'studio' && Date.now() < downUntil) reason = 'VoiceStudio isn’t reachable';
  // what to say, as pieces that may still be on their way
  const restP = rest ? Promise.resolve(rest).catch(() => '') : Promise.resolve('');

  for (const engine of engines) {
    if (engine === 'browser') break;
    if (engine === 'studio' && Date.now() < downUntil) continue;
    // Gemini: few, larger pieces (each piece is one request against your quota); Groq and VoiceStudio: sentence by
    // sentence. The next piece is always being made while the current one plays; a streamed rest joins the queue.
    const queue = engine === 'groq' ? groqPieces(parts) : rest ? (engine === 'gemini' ? [parts.join(' ')] : [...parts]) : (engine === 'gemini' ? [parts[0], parts.slice(1).join(' ')].filter(Boolean) : [...parts]);
    const clip = engine === 'gemini' ? geminiClip : engine === 'groq' ? groqClip : studioClip;
    const ctl = new AbortController();
    const watch = setInterval(() => { if (id !== queueId) ctl.abort(); }, 120);
    const fetchPiece = (t) => (String(t || '').trim() ? clip(String(t).trim(), ctl.signal) : Promise.resolve(null));
    let restDone = !rest;
    const pullRest = rest ? restP.then((t) => { const more = String(t || '').trim() ? (engine === 'gemini' ? [t] : engine === 'groq' ? groqPieces(sentences(t)) : sentences(t)) : []; queue.push(...more); restDone = true; }) : Promise.resolve();
    let played = 0;
    try {
      if (!queue.length) await pullRest;
      let next = queue.length ? fetchPiece(queue[0]) : Promise.resolve(null);
      for (let i = 0; i < queue.length; i++) {
        const url = await next;
        if (i + 1 < queue.length) next = fetchPiece(queue[i + 1]);
        else if (!restDone) next = pullRest.then(() => (queue[i + 1] ? fetchPiece(queue[i + 1]) : null));
        next.catch(() => {});
        if (i === 0) { lastEngine = engine; emit({ type: 'engine', engine }); }
        if (url) await playUrl(url, id);
        played = i + 1;
        if (id !== queueId) break;
        if (i + 1 >= queue.length && !restDone) await pullRest; // the rest may still be on its way
      }
      clearInterval(watch);
      if (engine === 'studio') studioSeen = true;
      if (id === queueId) { speaking = false; emit({ type: 'end' }); }
      return;
    } catch (e) {
      clearInterval(watch);
      if (id !== queueId) return;
      if (engine === 'studio') downUntil = Date.now() + 30_000;
      if (engine === 'groq') groqDownUntil = Date.now() + 60_000;
      reason = e?.message || `${engine} voice failed`;
      if (!restDone) await pullRest;
      const left = queue.slice(played).join(' ');
      parts.splice(0, parts.length, ...(left.match(/[^.!?…]+[.!?…]*/g) || []));
      rest = null; // what's left is all in `parts` now
    }
  }
  lastEngine = 'browser'; lastReason = reason || '';
  emit({ type: 'engine', engine: 'browser', reason: reason || 'Browser voice' });
  if ('speechSynthesis' in window) {
    if (parts.length) await speakBrowser(parts, id);
    if (rest && id === queueId) { const more = sentences(await restP); if (more.length) await speakBrowser(more, id); }
  }
  if (id === queueId) { speaking = false; emit({ type: 'end' }); }
}

/** Nov 30 — speak an answer while it streams: the first full sentence starts at once, the rest follows. */
export function speakLive() {
  let first = null, give = null;
  const rest = new Promise((r) => { give = r; });
  return {
    update(t) {
      if (first != null) return;
      const m = String(t || '').match(/^[\s\S]*?[.!?…](?=\s|$)/);
      if (m && m[0].trim().length >= 12) { first = m[0]; speak(first, { rest }); }
    },
    done(full) { if (first == null) { first = ''; give(''); return speak(full); } give(String(full || '').slice(first.length)); return null; },
    cancel() { give?.(''); },
  };
}


/** Quick check: is VoiceStudio answering? */
export async function studioReachable() {
  const base = String(getSettings().voiceUrl || '').replace(/\/+$/, '');
  const ctl = new AbortController();
  const stop = setTimeout(() => ctl.abort(), 2500);
  try { const r = await fetch(`${base}/v1/models`, { signal: ctl.signal }); if (r.ok) { downUntil = 0; studioSeen = true; } return r.ok; } catch { return false; } finally { clearTimeout(stop); }
}

// ── ears ────────────────────────────────────────────────────────────────────────────────────────────────
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
/** listen({ onPartial(text), onFinal(text), onEnd(), onError(msg) }) → stop() */
/* ── Nov 30: listening with Groq Whisper ─────────────────────────────────────────────────────────────────────
   While you talk: the browser's own recogniser shows words instantly, and every couple of seconds Whisper
   re-hears everything so far and corrects them in place (names, half-heard words). Whisper is primed with the
   names in your Architect (chats, spaces, blueprints) and with Kami's last answer, so it expects your words.
   It stops by itself after a short pause; the final text is one clean Whisper pass, without the ums and uhs. */
export const canListen = () => !!Rec || !!navigator.mediaDevices?.getUserMedia;
const FILLERS = /(^|[\s,])(?:um+|uh+|erm+|ah+|hmm+|uh-huh)(?=[\s,.!?]|$)[,]?/gi;
const tidy = (t) => String(t || '').replace(FILLERS, '$1').replace(/\s{2,}/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
// Nov 30 (hearing fix): no word lists in Whisper's prompt — a list of names makes it hear names ("Tess, Mike" for
// "test, mike"), and feeding the half-heard partial back in made the final repeat its mistakes. Whisper hears the
// audio plain; names from your Architect are matched afterwards, only when a phrase is a near-exact sound-alike.
async function whisper(blob, { prompt = '', final = false } = {}) {
  const key = groqKey();
  const fd = new FormData();
  fd.append('file', blob, `speech.${(blob.type.split('/')[1] || 'webm').split(';')[0]}`);
  // the final pass uses the most accurate model; the live corrections the fastest
  fd.append('model', final ? (getSettings().sttModel || 'whisper-large-v3') : 'whisper-large-v3-turbo');
  fd.append('response_format', 'json');
  fd.append('temperature', '0');
  const lang = getSettings().sttLang ?? 'en';
  if (lang) fd.append('language', lang);
  if (prompt) fd.append('prompt', prompt.slice(-800));
  const res = await fetch(`${GROQ}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd });
  if (!res.ok) throw await groqError(res);
  const d = await res.json();
  return final ? tidy(d.text) : String(d.text || '').trim();
}
export async function testGroqKey() {
  if (!groqKey()) return { ok: false, message: 'No Groq key.' };
  try {
    const res = await fetch(`${GROQ}/models`, { headers: { Authorization: `Bearer ${groqKey()}` } });
    if (!res.ok) throw await groqError(res);
    const ids = ((await res.json())?.data || []).map((m) => m.id);
    const stt = ids.some((i) => /whisper/.test(i)), tts = ids.some((i) => /orpheus/.test(i));
    return { ok: stt, message: `${stt ? 'Speech-to-text ready' : 'No Whisper model on this key'}${tts ? ' · Groq voice ready' : ''}` };
  } catch (e) { return { ok: false, message: e.message }; }
}

/** Swap a near sound-alike for one of your Architect names ("radical use fullness" → "Radical Usefulness").
 *  Only multi-word or long names, only when the letters almost match — ordinary words are left alone. */
function fixNames(text, names = []) {
  let out = String(text || '');
  const simp = (x) => x.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const lev = (a, b) => { const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n); let prev = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; } return prev[n]; };
  const words = out.split(/(\s+)/);
  for (const name of names) {
    const target = simp(name);
    if (target.length < 8 || !/\s/.test(name.trim())) continue;
    const nw = name.trim().split(/\s+/).length;
    // the closest-sounding stretch of words wins (never swallowing a neighbouring word)
    let pick = null;
    for (let span = Math.max(1, nw - 1); span <= nw + 1; span++) {
      for (let i = 0; i < words.length; i += 2) {
        const piece = words.slice(i, i + span * 2 - 1).join('');
        const sp = simp(piece);
        if (!sp || Math.abs(sp.length - target.length) > 3) continue;
        const d = lev(sp, target) / target.length + Math.abs(span - nw) * 0.01;
        if (d <= 0.2 && (!pick || d < pick.d)) pick = { i, span, d, piece };
      }
    }
    if (pick && pick.piece.replace(/[.,!?]+$/, '').trim() !== name.trim()) {
      const trail = pick.piece.match(/[.,!?]+$/)?.[0] || '';
      words.splice(pick.i, pick.span * 2 - 1, name.trim() + trail);
    }
  }
  return words.join('');
}

/* ── Nov 30 (hearing, rebuilt) ───────────────────────────────────────────────────────────────────────────────
   What was wrong, found by following a word from the mic to Whisper:
   1. The start of what you said was lost: the mic takes a moment to open after the tap, and recording only began
      once it had — "test" arrived as "est"/"tess". Now the mic stays warm for a while after you've used it, a short
      stretch from just before the tap is kept, and Kami only shows he's listening once sound is really flowing.
   2. Chrome's noise suppression and auto-gain clip soft consonants (the "t" in test, the "k" in mic). They're off;
      Kami levels the volume himself instead (echo cancellation stays on, so he doesn't hear his own voice).
   3. Compressed audio (Opus) at the start of a recording smears the first syllable, and very short clips make Whisper
      guess. Kami now sends clean 16 kHz WAV — the format Whisper works in — trimmed, levelled and padded with a
      little silence, which is what Whisper hears best.
   4. The browser's own recogniser was running alongside, showing its weaker guesses; it's gone — Whisper's live
      text shows instead.
   5. A new microphone isn't always the one Chrome uses. Settings → Speech to text → Microphone picks it, with a
      level meter and a mic test. */
const WORKLET = `class Tap extends AudioWorkletProcessor { process(i) { const c = i[0] && i[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; } } registerProcessor('kami-tap', Tap);`;
let warm = null; // { stream, ac, node, deviceId, ring: Float32Array[], sinks:Set, idleT }
async function openMic() {
  const deviceId = getSettings().micId || '';
  if (warm && warm.deviceId === deviceId && warm.stream.getAudioTracks().some((t) => t.readyState === 'live')) { clearTimeout(warm.idleT); return warm; }
  closeMic();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: false,
  } });
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  if (ac.state === 'suspended') await ac.resume().catch(() => {});
  const src = ac.createMediaStreamSource(stream);
  const m = { stream, ac, deviceId, ring: [], ringLen: 0, sinks: new Set(), idleT: 0, rate: ac.sampleRate };
  const feed = (f) => {
    m.ring.push(f); m.ringLen += f.length;
    while (m.ringLen - m.ring[0].length > m.rate * 0.6) m.ringLen -= m.ring.shift().length; // keep ~0.6 s from before the tap
    for (const fn of m.sinks) fn(f);
  };
  try {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await ac.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(ac, 'kami-tap');
    node.port.onmessage = (e) => feed(e.data);
    src.connect(node); m.node = node;
  } catch {
    const node = ac.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = (e) => feed(e.inputBuffer.getChannelData(0).slice(0));
    src.connect(node); node.connect(ac.destination); m.node = node;
  }
  warm = m;
  return m;
}
function closeMic() {
  if (!warm) return;
  clearTimeout(warm.idleT);
  try { warm.node?.disconnect(); } catch {}
  warm.stream.getTracks().forEach((t) => t.stop());
  try { warm.ac.close(); } catch {}
  warm = null;
}
const releaseLater = () => { if (warm) { clearTimeout(warm.idleT); warm.idleT = setTimeout(closeMic, 45_000); } };
document.addEventListener('visibilitychange', () => { if (document.hidden) closeMic(); });

const join = (parts) => { let n = 0; for (const p of parts) n += p.length; const o = new Float32Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
/** 48 kHz float → clean 16 kHz WAV: trimmed, levelled, padded. */
async function toWav16(f32, rate, { trim = true } = {}) {
  let x = f32;
  if (rate !== 16000 && typeof OfflineAudioContext !== 'undefined' && x.length) {
    const len = Math.max(1, Math.ceil((x.length * 16000) / rate));
    const off = new OfflineAudioContext(1, len, 16000);
    const b = off.createBuffer(1, x.length, rate); b.copyToChannel(x, 0);
    const n = off.createBufferSource(); n.buffer = b;
    const hp = off.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 70; // rumble and desk thumps out
    n.connect(hp).connect(off.destination); n.start();
    x = (await off.startRendering()).getChannelData(0);
  }
  const sr = rate !== 16000 ? 16000 : rate;
  if (trim) { // cut long silence at both ends, keep 0.25 s around the speech
    const win = 320, thr = 0.012;
    let a = 0, b = x.length;
    for (let i = 0; i + win < x.length; i += win) { let e = 0; for (let j = i; j < i + win; j++) e += x[j] * x[j]; if (Math.sqrt(e / win) > thr) { a = i; break; } }
    for (let i = x.length - win; i > 0; i -= win) { let e = 0; for (let j = i; j < i + win; j++) e += x[j] * x[j]; if (Math.sqrt(e / win) > thr) { b = i + win; break; } }
    a = Math.max(0, a - sr * 0.25); b = Math.min(x.length, b + sr * 0.25);
    if (b > a) x = x.subarray(a, b);
  }
  let peak = 0; for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const gain = peak > 0.001 ? Math.min(12, 0.89 / peak) : 1; // level quiet mics up to −1 dB
  const pad = Math.round(sr * 0.35);
  const out = new Float32Array(x.length + pad * 2);
  for (let i = 0; i < x.length; i++) out[pad + i] = x[i] * gain;
  return wavOf(out, sr);
}

function listenGroq({ onPartial, onFinal, onEnd, onError, onReady, names = [] }) {
  let stopped = false, mic = null, vadT = 0, refineT = 0, inflight = false;
  const parts = [];
  let refined = '', refinedAt = 0, heard = false, flowing = false, lastVoice = 0, startedAt = performance.now();
  let floor = 0.004, speechMs = 0, lastLevelAt = performance.now();
  const sink = (f) => {
    parts.push(f);
    if (!flowing) { flowing = true; onReady?.(); }
    let e = 0; for (let i = 0; i < f.length; i++) e += f[i] * f[i];
    const rms = Math.sqrt(e / f.length);
    const now = performance.now();
    if (!heard) floor = Math.min(0.05, floor * 0.95 + rms * 0.05); else floor = Math.min(floor, rms * 1.2 + 0.0005) * 0.999 + floor * 0.001;
    micLevel = Math.min(1, rms * 8);
    if (rms > Math.max(0.006, floor * 2.5)) { speechMs += now - lastLevelAt; if (speechMs > 90) { heard = true; lastVoice = now; } }
    else speechMs = Math.max(0, speechMs - (now - lastLevelAt));
    lastLevelAt = now;
  };
  const audio = () => join(parts);
  const finish = async () => {
    if (stopped) return; stopped = true;
    clearInterval(vadT); clearInterval(refineT);
    mic?.sinks.delete(sink); releaseLater();
    micLevel = 0;
    let text = '';
    const x = audio();
    if (heard && x.length > (mic?.rate || 48000) * 0.25) {
      try { text = fixNames(await whisper(await toWav16(x, mic.rate), { final: true }), names); }
      catch (e) { text = tidy(refined); if (!text) onError?.(e.message); }
    }
    // Whisper's well-known guesses on silence
    if (text && !/^(thanks? (you )?for watching[.!]?|thank you\.?|you\.?|bye\.?|\.+|subtitles? by.*)$/i.test(text.trim())) onFinal?.(text);
    else if (!heard) onError?.('I heard nothing — check the microphone in my settings (Speech to text → Microphone).');
    onEnd?.();
  };
  (async () => {
    try { mic = await openMic(); }
    catch (e) { onError?.(e?.name === 'NotAllowedError' ? 'Microphone access is blocked for this site.' : e?.name === 'OverconstrainedError' || e?.name === 'NotFoundError' ? 'That microphone isn’t connected — pick another in my settings.' : `The microphone didn’t open: ${e?.message || e}`); onEnd?.(); stopped = true; return; }
    if (stopped) { releaseLater(); return; }
    for (const f of mic.ring) parts.push(f); // the moment just before the tap
    mic.sinks.add(sink);
    vadT = setInterval(() => {
      const now = performance.now();
      const said = refined.replace(/[.!?]+$/, '').trim();
      const midThought = /(,|\b(and|but|so|or|because|the|a|an|to|of|for|with|like|um|uh|then|if|that|my|is|are))$/i.test(said);
      const pause = !said ? 1400 : midThought ? 2100 : 1200;
      if ((heard && now - lastVoice > pause && now - startedAt > 800) || now - startedAt > 60_000 || (!heard && now - startedAt > 7000)) finish();
    }, 80);
    // Whisper re-hears what you've said so far about once a second and shows it as you talk
    refineT = setInterval(async () => {
      if (stopped || inflight || !heard) return;
      const sec = (performance.now() - startedAt) / 1000;
      if (sec - refinedAt < 1.0) return;
      inflight = true; refinedAt = sec;
      try { const t = await whisper(await toWav16(audio(), mic.rate, { trim: false })); if (!stopped && t) { refined = fixNames(t, names); onPartial?.(tidy(refined)); } }
      catch {} finally { inflight = false; }
    }, 250);
  })();
  return () => finish();
}

/** Settings: the microphones on this device, and a quick test (level + what Whisper heard). */
export async function microphones() {
  try { const all = await navigator.mediaDevices.enumerateDevices(); return all.filter((d) => d.kind === 'audioinput').map((d) => ({ id: d.deviceId, label: d.label || 'Microphone' })); }
  catch { return []; }
}
export function micTest({ onLevel, seconds = 3 } = {}) {
  return new Promise((resolve) => {
    let peak = 0, t0 = performance.now();
    const stop = listen({ // the same ears Kami uses (Chrome speech or Whisper)
      onPartial: () => {}, onReady: () => {},
      onFinal: (t) => resolve({ text: t, peak }),
      onError: (m) => resolve({ error: m, peak }),
      onEnd: () => setTimeout(() => resolve({ text: '', peak }), 50),
    });
    const iv = setInterval(() => { peak = Math.max(peak, micLevel); onLevel?.(micLevel); if (performance.now() - t0 > seconds * 1000) { clearInterval(iv); stop(); } }, 60);
  });
}
let micLevel = 0;
export const listenLevel = () => micLevel;

/* Nov 30 — which ears: your Tomo app hears well because it uses Chrome's own recogniser (Google's speech service,
   the same one behind Google voice typing) with English (US), one phrase at a time. Kami now does exactly that by
   default. Before, he sent your voice to Whisper — strong on long recordings, weaker on short commands like
   "test, mic" — and his browser fallback used your device's language setting instead of English (US).
   Whisper (Groq) stays available for browsers without Chrome's recogniser (Firefox, some Safari), or by choice. */
const LANG_TAG = { en: 'en-US', tl: 'fil-PH', ja: 'ja-JP', es: 'es-ES', '': 'en-US' };
export const hearingEngine = () => {
  const pick = getSettings().hearing || 'chrome';
  if (pick === 'chrome' && Rec) return 'chrome';
  if (groqKey() && navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext)) return 'groq';
  return Rec ? 'chrome' : 'none';
};
/* Dec 1 — Kami couldn't receive voice messages. Chrome's recogniser was run one phrase at a time
   (continuous = false), so it ended on its own at the first short breath, after ~5 s of quiet before you
   started, or on a network blip — and when that happened with nothing final yet, Kami dropped what you'd said
   and went back to idle without a word. Now:
   · on a computer it listens continuously and restarts itself whenever Chrome ends a session early, keeping
     every word heard so far; Kami decides you're done after a real pause (≈1.3 s, longer after "and/so/the…")
   · the half-heard words are kept if Chrome never marks them final, so nothing you said is lost
   · tap the button again = send what's been heard right away
   · it never fails silently: no sound → "I didn't catch anything", blocked mic / no mic / no connection → why
   · if Chrome's speech service can't be reached and you have a Groq key, Kami switches to Groq Whisper on the
     spot and keeps listening
   · an older listening session can no longer end a newer one (that reset Kami to idle mid-sentence) */
let listenSession = 0;
const PHONE_EARS = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;
export function listen(opts) {
  if (hearingEngine() === 'groq') return listenGroq(opts);
  return listenChrome(opts);
}
/* Dec 1b — still couldn't hear you. Chrome's recogniser only ever listens to Windows' DEFAULT microphone and
   ignores the mic picked in Kami's settings, so with a new mic it heard silence. Now, alongside Chrome, Kami
   records the mic you picked himself:
   · if that mic hears you talking but Chrome hasn't produced a word after ~2 s, Kami takes over with Groq
     Whisper on that recording (from the very start of what you said) — you don't lose anything
   · if the picked mic is silent, he tells you the mic is silent instead of "didn't catch anything"
   · the eye moves with your voice while you talk, so you can see he's hearing you */
const SILENCE_GUESS = /^(thanks? (you )?for watching[.!]?|thank you\.?|you\.?|bye\.?|\.+|subtitles? by.*)$/i;
function listenChrome(opts) {
  const { onPartial, onFinal, onEnd, onError } = opts;
  const canWhisper = !!(groqKey() && navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext));
  if (!Rec) {
    if (canWhisper) return listenGroq(opts);
    onError?.('Voice input needs Chrome or Edge — or add a Groq key in Kami’s settings.'); onEnd?.(); return () => {};
  }
  const my = ++listenSession;
  try { rec?.abort(); } catch {}
  let r = null, ended = false, errMsg = '', fatal = false, whisperMode = false;
  // Dec 1d — a hearing check: when nothing comes through, the message says exactly what happened (which
  // recogniser, its errors, whether your mic gave any sound, whether a Groq key is set), so a failure can be
  // pinned down instead of guessed at. Also on window.__kamiHearing for the console.
  const ua = navigator.userAgent;
  const diag = { browser: /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : 'other', errors: [], restarts: 0, mic: 'not opened', peak: 0, groq: canWhisper, mode: 'Chrome speech' };
  const report = () => {
    const errs = diag.errors.length ? [...new Set(diag.errors)].map((x) => `${x}×${diag.errors.filter((y) => y === x).length}`).join(', ') : 'none';
    window.__kamiHearing = { ...diag };
    return `Hearing check · ${diag.mode} in ${diag.browser} · recogniser errors: ${errs} · restarts: ${diag.restarts} · your mic: ${diag.mic}${diag.mic === 'open' ? `, loudest ${Math.round(diag.peak * 100)}%` : ''} · Groq key: ${diag.groq ? 'yes' : 'no'}`;
  };
  let prev = '', fin = '', partial = '', heard = false, lastHeard = 0, restarts = 0;
  const startedAt = performance.now();
  const text = () => [prev, fin, partial].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  let quietT = 0;
  let own = null; // Kami's own recording of the picked mic: { mic, sink, parts, voiced, first, last }
  const stopChrome = () => { if (r) { r.onresult = r.onerror = r.onend = null; try { r.abort(); } catch {} } if (rec === r) rec = null; };
  const stopOwn = () => { if (own) { own.mic.sinks.delete(own.sink); releaseLater(); own = null; } };
  const shut = () => { clearInterval(quietT); stopChrome(); stopOwn(); micLevel = 0; };
  const end = (why) => {
    if (ended) return; ended = true;
    const t = tidy(text());
    const silentMic = own && !own.voiced;
    shut();
    if (my !== listenSession) return; // a newer session took over — this one says nothing
    if (t) onFinal?.(t);
    else if (why) onError?.(`${silentMic && !fatal ? 'Your microphone is silent — I got no sound at all. Pick the right one in my settings (Speech to text → Microphone), or set it as the default input in Windows sound settings.' : why}\n\n${report()}`);
    onEnd?.();
  };
  const endWhisper = async () => {
    if (ended) return; ended = true;
    clearInterval(quietT);
    const R = own; own = null;
    stopChrome();
    if (R) { R.mic.sinks.delete(R.sink); releaseLater(); }
    micLevel = 0;
    if (my !== listenSession) return;
    let t = '';
    try { if (R) t = tidy(await whisper(await toWav16(join(R.parts), R.mic.rate), { final: true })); }
    catch (e) { diag.mode = 'Groq Whisper'; onError?.(`Groq Whisper couldn’t hear it: ${e?.message || e}\n\n${report()}`); onEnd?.(); return; }
    if (t && !SILENCE_GUESS.test(t.trim())) onFinal?.(fixNames(t, opts.names || []));
    else onError?.('I heard sound but couldn’t make out words — try again a little closer to the mic.');
    onEnd?.();
  };
  // Kami's own ears on the picked mic, running alongside Chrome
  if (canWhisper) (async () => {
    try {
      const mic = await openMic();
      if (ended) { releaseLater(); return; }
      const R = { mic, parts: [...mic.ring], voiced: false, first: 0, last: 0, floor: 0.004, speechMs: 0, at: performance.now() };
      R.sink = (f) => {
        R.parts.push(f);
        let e = 0; for (let i = 0; i < f.length; i++) e += f[i] * f[i];
        const rms = Math.sqrt(e / f.length), now = performance.now();
        if (!R.voiced) R.floor = Math.min(0.05, R.floor * 0.95 + rms * 0.05);
        micLevel = Math.min(1, rms * 8);
        if (micLevel > diag.peak) diag.peak = micLevel;
        if (rms > Math.max(0.006, R.floor * 2.5)) { R.speechMs += now - R.at; if (R.speechMs > 90) { if (!R.voiced) { R.voiced = true; R.first = now; } R.last = now; } }
        else R.speechMs = Math.max(0, R.speechMs - (now - R.at));
        R.at = now;
      };
      mic.sinks.add(R.sink);
      own = R; diag.mic = 'open';
    } catch (e) { diag.mic = `failed (${e?.name || e?.message || 'error'})`; /* Chrome still listens on the default mic */ }
  })();
  const start = () => {
    r = rec = new Rec();
    r.lang = LANG_TAG[getSettings().sttLang ?? 'en'] || 'en-US';
    r.interimResults = true;
    // Dec 1d: one phrase per session, exactly like Tomo (which hears you fine on this computer). Edge's recogniser
    // doesn't handle continuous mode well and phones repeat words in it; Kami restarts between phrases instead.
    r.continuous = false;
    r.maxAlternatives = 1;
    // rebuilt from every result each time — adding up "final" pieces repeats words on Android
    r.onresult = (e) => {
      let f = '', p = '';
      for (let i = 0; i < e.results.length; i++) { const x = e.results[i]; if (x.isFinal) f += ` ${x[0].transcript}`; else p += ` ${x[0].transcript}`; }
      fin = f.trim(); partial = p.trim();
      if (fin || partial) { heard = true; lastHeard = performance.now(); if (!own) micLevel = 0.5; }
      onPartial?.(text());
    };
    r.onerror = (e) => {
      diag.errors.push(e.error || 'unknown');
      if (e.error === 'aborted' || e.error === 'no-speech') return; // onend restarts or reports
      if ((e.error === 'network' || e.error === 'service-not-allowed' || e.error === 'language-not-supported') && !heard && canWhisper) {
        whisperMode = true; stopChrome(); onPartial?.('…'); return; // Chrome's service is out: Kami's own recording carries on
      }
      fatal = true;
      errMsg = e.error === 'not-allowed' ? 'Microphone access is blocked for this site — allow it in the address bar.'
        : e.error === 'network' ? 'Chrome’s speech service couldn’t be reached. Check your connection — or add a Groq key in my settings so I can hear you without it.'
        : e.error === 'audio-capture' ? 'No microphone found. Check that it’s plugged in and set as the default input in Windows sound settings.'
        : `Voice input: ${e.error}`;
    };
    r.onend = () => {
      if (ended || whisperMode) return;
      prev = text(); fin = ''; partial = ''; // keep what this session heard, then carry on listening
      const tooLong = performance.now() - startedAt > 60_000;
      if (!fatal && !tooLong && restarts < 25 && !(PHONE_EARS && heard)) {
        restarts++; diag.restarts = restarts;
        try { start(); return; } catch (e) { diag.errors.push(`restart failed: ${e?.name || e}`); }
      }
      end(errMsg || (heard ? '' : 'I didn’t catch anything — Chrome listens to Windows’ default microphone. Set your mic as the default, or add a Groq key so I use the mic picked in my settings.'));
    };
    r.start();
  };
  quietT = setInterval(() => {
    if (ended) return;
    const now = performance.now();
    if (whisperMode) { // Kami's own recording decides when you've finished
      if (!own) { if (now - startedAt > 3000) end('The microphone didn’t open — pick another in my settings.'); return; }
      if ((own.voiced && now - own.last > 1300) || now - startedAt > 60_000 || (!own.voiced && now - startedAt > 9000)) {
        if (own.voiced) endWhisper(); else end('I didn’t catch anything.');
      }
      return;
    }
    // your picked mic hears you, Chrome has nothing: Whisper takes over (with everything recorded so far)
    if (!heard && own?.voiced && now - own.first > 2000) { whisperMode = true; diag.mode = 'Groq Whisper (Chrome heard nothing)'; stopChrome(); onPartial?.('…'); return; }
    const said = text().replace(/[.!?]+$/, '');
    const mid = /(,|\b(and|but|so|or|because|the|a|an|to|of|for|with|like|um|uh|then|if|that|my|is|are))$/i.test(said);
    if (heard && now - lastHeard > (mid ? 2100 : 1300)) end();
    else if (!heard && now - startedAt > 9000) end('I didn’t catch anything — Chrome listens to Windows’ default microphone. Set your mic as the default, or add a Groq key so I use the mic picked in my settings.');
  }, 100);
  try { start(); } catch { if (canWhisper) { whisperMode = true; } else end('Voice input couldn’t start.'); }
  return () => { if (whisperMode && own?.voiced) endWhisper(); else end(''); };
}

/* ── Nov 30: the voice lab (Settings → Voice) ──────────────────────────────────────────────────────────────────
   Every voice Kami can use, playable on the spot — with or without his effect — so you can hear for yourself which
   one fits, and see at once if a voice service is refusing (no key, out of quota, terms not accepted). */
export const VOICE_CHOICES = [
  { engine: 'gemini', voice: 'Algenib', label: 'Algenib — gravelly (Gemini)' },
  { engine: 'gemini', voice: 'Gacrux', label: 'Gacrux — mature (Gemini)' },
  { engine: 'gemini', voice: 'Charon', label: 'Charon — informative (Gemini)' },
  { engine: 'gemini', voice: 'Orus', label: 'Orus — firm (Gemini)' },
  { engine: 'gemini', voice: 'Alnilam', label: 'Alnilam — firm (Gemini)' },
  { engine: 'gemini', voice: 'Rasalgethi', label: 'Rasalgethi — informative (Gemini)' },
  { engine: 'groq', voice: 'daniel', label: 'Daniel (Groq)' },
  { engine: 'groq', voice: 'austin', label: 'Austin (Groq)' },
  { engine: 'groq', voice: 'troy', label: 'Troy (Groq)' },
];
export async function previewVoice({ engine, voice, raw = false, text = 'I am Kami. I made this world, and I see all of it.' }) {
  unlockAudio();
  stopSpeaking();
  const id = ++queueId;
  try {
    const url = engine === 'groq' ? await groqClip(text, undefined, { voice, raw }) : await geminiClip(text, undefined, { voice, raw });
    speaking = true; emit({ type: 'start' });
    await playUrl(url, id);
    if (id === queueId) { speaking = false; emit({ type: 'end' }); }
    return { ok: true, fx: raw ? 'raw' : voiceFx.ok === false ? `effect failed: ${voiceFx.why}` : voiceFx.why };
  } catch (e) {
    speaking = false;
    return { ok: false, error: e?.message || String(e) };
  }
}
