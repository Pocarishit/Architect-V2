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
      u.pitch = 0.5; u.rate = Math.min(1.6, voiceRate());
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

async function geminiClip(text, signal) {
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
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: s.geminiVoice || 'Charon' } } } },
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
    return URL.createObjectURL(pcmToWav(part.inlineData.data, rate));
  }
  throw last || new Error('Gemini voice failed');
}

function enginesFor() {
  const src = getSettings().voiceSource || 'auto';
  if (src === 'browser') return ['browser'];
  if (src === 'gemini') return ['gemini', 'browser'];
  if (src === 'studio') return ['studio', 'browser'];
  const list = [];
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
    // Gemini: few, larger pieces (each piece is one request against your quota); VoiceStudio: sentence by sentence
    const pieces = rest
      ? (engine === 'gemini' ? [parts.join(' '), restP] : [...parts, restP])
      : (engine === 'gemini' ? [parts[0], parts.slice(1).join(' ')].filter(Boolean) : parts);
    const clip = engine === 'gemini' ? geminiClip : studioClip;
    const ctl = new AbortController();
    const watch = setInterval(() => { if (id !== queueId) ctl.abort(); }, 120);
    const fetchPiece = (pc) => Promise.resolve(pc).then((t) => (String(t || '').trim() ? clip(String(t).trim(), ctl.signal) : null));
    let played = 0;
    try {
      let next = fetchPiece(pieces[0]);
      for (let i = 0; i < pieces.length; i++) {
        const url = await next;
        if (i + 1 < pieces.length) { next = fetchPiece(pieces[i + 1]); next.catch(() => {}); }
        if (i === 0) emit({ type: 'engine', engine });
        if (url) await playUrl(url, id);
        played = i + 1;
        if (id !== queueId) break;
      }
      clearInterval(watch);
      if (engine === 'studio') studioSeen = true;
      if (id === queueId) { speaking = false; emit({ type: 'end' }); }
      return;
    } catch (e) {
      clearInterval(watch);
      if (id !== queueId) return;
      if (engine === 'studio') downUntil = Date.now() + 30_000;
      reason = e?.message || `${engine} voice failed`;
      const left = (await Promise.all(pieces.slice(played))).join(' ');
      parts.splice(0, parts.length, ...(left.match(/[^.!?…]+[.!?…]*/g) || []));
      if (rest) { rest = null; } // what's left is all in `parts` now
    }
  }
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
export const canListen = () => !!Rec;
let rec = null;
/** listen({ onPartial(text), onFinal(text), onEnd(), onError(msg) }) → stop() */
export function listen({ onPartial, onFinal, onEnd, onError }) {
  if (!Rec) { onError?.('Voice input needs Chrome or Edge.'); return () => {}; }
  try { rec?.abort(); } catch {}
  rec = new Rec();
  rec.lang = navigator.language || 'en-US';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
    }
    onPartial?.((finalText + ' ' + interim).trim());
  };
  rec.onerror = (e) => { if (e.error !== 'aborted' && e.error !== 'no-speech') onError?.(e.error === 'not-allowed' ? 'Microphone access is blocked for this site.' : `Voice input: ${e.error}`); };
  rec.onend = () => { const t = finalText.trim(); if (t) onFinal?.(t); onEnd?.(); rec = null; };
  try { rec.start(); } catch (e) { onError?.('Voice input couldn’t start.'); }
  return () => { try { rec?.stop(); } catch {} };
}
