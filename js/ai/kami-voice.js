// ARCHITECT — Kami's voice and ears (Nov 29g).
// Speaks through VoiceStudio running on this computer (its OpenAI-style /v1/audio/speech, default
// http://localhost:3900), with a deep voice-design style ("male, middle-aged, very low pitch"). Text is split
// into sentences; the next one is generated while the current one plays, so Kami starts talking quickly.
// If VoiceStudio can't be reached, Kami says so (a chip in the panel) and uses the deepest browser voice
// instead — never silently. Listening uses the browser's speech recognition (Chrome / Edge).
import { getSettings } from './kami-brain.js';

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
      response_format: 'mp3', speed: Number(s.voiceSpeed) || 0.92, seed: 7,
    }),
  });
  if (!res.ok) throw new Error(`VoiceStudio ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
  return URL.createObjectURL(await res.blob());
}

function playUrl(url, id) {
  return new Promise((resolve) => {
    if (id !== queueId) { URL.revokeObjectURL(url); resolve(); return; }
    const done = () => { audio.onended = audio.onerror = null; URL.revokeObjectURL(url); resolve(); };
    audio.onended = done; audio.onerror = done;
    audio.src = url;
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
      u.pitch = 0.35; u.rate = 0.9;
      u.onboundary = () => { pulse = 0.55; };
      u.onend = next; u.onerror = next;
      speechSynthesis.speak(u);
    };
    next();
  });
}

/** Speak a reply. Resolves when done (or interrupted). Emits {type:'engine', engine:'studio'|'browser', reason?}. */
export async function speak(text) {
  stopSpeaking();
  const id = ++queueId;
  const parts = sentences(text);
  if (!parts.length) return;
  unlockAudio();
  speaking = true;
  emit({ type: 'start' });

  let useStudio = Date.now() > downUntil;
  if (useStudio) {
    const ctl = new AbortController();
    const kill = () => ctl.abort();
    const watch = setInterval(() => { if (id !== queueId) kill(); }, 120);
    try {
      let nextClip = studioClip(parts[0], ctl.signal);
      for (let i = 0; i < parts.length; i++) {
        const url = await nextClip;
        if (i + 1 < parts.length) { nextClip = studioClip(parts[i + 1], ctl.signal); nextClip.catch(() => {}); }
        if (i === 0) emit({ type: 'engine', engine: 'studio' });
        await playUrl(url, id);
        if (id !== queueId) break;
      }
      clearInterval(watch);
      if (id === queueId) { speaking = false; emit({ type: 'end' }); }
      return;
    } catch (e) {
      clearInterval(watch);
      if (id !== queueId) return;
      downUntil = Date.now() + 30_000;
      emit({ type: 'engine', engine: 'browser', reason: e?.message || 'VoiceStudio isn’t reachable' });
    }
  } else emit({ type: 'engine', engine: 'browser', reason: 'VoiceStudio isn’t reachable' });

  if ('speechSynthesis' in window) await speakBrowser(parts, id);
  if (id === queueId) { speaking = false; emit({ type: 'end' }); }
}

/** Quick check: is VoiceStudio answering? */
export async function studioReachable() {
  const base = String(getSettings().voiceUrl || '').replace(/\/+$/, '');
  const ctl = new AbortController();
  const stop = setTimeout(() => ctl.abort(), 2500);
  try { const r = await fetch(`${base}/v1/models`, { signal: ctl.signal }); if (r.ok) downUntil = 0; return r.ok; } catch { return false; } finally { clearTimeout(stop); }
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
