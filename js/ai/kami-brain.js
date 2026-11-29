// ARCHITECT — Kami's brain (Nov 29g).
// 1) What Kami knows: your Architect data only — Spaces and Blueprints, Path columns and tasks, and Variables.
//    Each question pulls the most relevant pieces (with a list of everything that was searched), so answers stay
//    grounded and the request stays small.
// 2) Who answers: up to five API keys, used in order. When one runs out (quota / rate limit) or is refused,
//    Kami moves to the next and remembers which one is working. Keys are detected from their prefix:
//    AIza… / AQ.… Gemini · nvapi-… NVIDIA · sk-ant-… Claude · gsk_… Groq · sk-or-… OpenRouter · sk-… OpenAI.
//    Nov 29h: Gemini and NVIDIA pick their newest chat model by themselves ("auto"); NVIDIA goes through
//    /api/kami on your Vercel site, because NVIDIA's API refuses calls made straight from a browser.
import { api } from '../data/api.js';
import { loadMyVars, myVars } from '../data/myvars.js';
import { getPref, setPref, loadPrefs } from '../data/prefs.js';

// ── settings (this device first; your account too if you turn on sync; config.js as a fallback) ──────────────
const SKEY = 'architect.kami.settings';
const RKEY = 'architect.kami.rotation';
export const DEFAULTS = {
  keys: [{ key: '', model: '' }, { key: '', model: '' }, { key: '', model: '' }, { key: '', model: '' }, { key: '', model: '' }],
  voiceUrl: 'http://localhost:3900',
  voice: 'default',
  voiceStyle: 'male, middle-aged, very low pitch',
  voiceSpeed: 0.92,
  voiceSource: 'auto', // auto (Gemini → VoiceStudio → browser) | gemini | studio | browser
  geminiVoice: 'Charon',
  voiceDepth: 0.9, // (unused since Nov 30)
  voiceRate: 1.15, // Nov 30: how fast Kami talks (pitch unchanged)
  voicePrompt: '',
  speak: true,
  organs: false,
  sync: true, // Nov 29i: keys and voice follow your account to every device (your private prefs row)
};
const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

let settings = null;
export function getSettings() {
  if (settings) return settings;
  const saved = read(SKEY, {});
  const cfg = (window.ARCHITECT_CONFIG || {}).kami || {};
  settings = { ...DEFAULTS, ...saved };
  const keys = Array.from({ length: 5 }, (_, i) => ({ key: '', model: '', provider: '', ...(saved.keys?.[i] || {}) }));
  // config.js → ARCHITECT_CONFIG.kami = { keys: ['AIza…', 'sk-…'], voiceUrl: '…' } fills any empty slot
  (cfg.keys || []).forEach((k, i) => { if (i < 5 && !keys[i].key) keys[i] = typeof k === 'string' ? { key: k, model: '' } : { key: k.key || '', model: k.model || '' }; });
  settings.keys = keys;
  if (cfg.voiceUrl && !saved.voiceUrl) settings.voiceUrl = cfg.voiceUrl;
  return settings;
}
export function saveSettings(patch) {
  settings = { ...getSettings(), ...patch, updatedAt: Date.now() };
  write(SKEY, settings);
  if (settings.sync !== false) setPref('kami', settings).catch(() => {});
  return settings;
}
const hasKeys = (st) => !!st?.keys?.some((k) => cleanKey(k?.key));
let syncing = null;
/** Keys follow your account: pull them on a device that has none (or older ones); push this device's if newer. */
export function syncSettingsIn() {
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      await loadPrefs();
      const remote = getPref('kami', null);
      const local = getSettings();
      const localSaved = read(SKEY, null);
      if (remote && remote.sync !== false && hasKeys(remote) && (!hasKeys(localSaved) || (remote.updatedAt || 0) > (localSaved?.updatedAt || 0))) {
        settings = null;
        const merged = { ...DEFAULTS, ...remote, keys: Array.from({ length: 5 }, (_, i) => ({ key: '', model: '', provider: '', ...(remote.keys?.[i] || {}) })) };
        write(SKEY, merged);
        getSettings();
        return 'pulled';
      }
      if (local.sync !== false && hasKeys(localSaved) && (!remote || (localSaved.updatedAt || 0) >= (remote.updatedAt || 0))) {
        await setPref('kami', { ...local, updatedAt: localSaved.updatedAt || Date.now() });
        return 'pushed';
      }
    } catch {} finally { setTimeout(() => { syncing = null; }, 0); }
    return 'none';
  })();
  return syncing;
}

// ── providers ───────────────────────────────────────────────────────────────────────────────────────────
export const PROVIDERS = {
  gemini: { label: 'Gemini', model: 'auto' },
  nvidia: { label: 'NVIDIA', model: 'auto' },
  anthropic: { label: 'Claude', model: 'claude-haiku-4-5' },
  groq: { label: 'Groq', model: 'llama-3.3-70b-versatile' },
  openrouter: { label: 'OpenRouter', model: 'openrouter/auto' },
  openai: { label: 'OpenAI', model: 'gpt-4.1-mini' },
};
// Nov 30: a key pasted with its header around it ("Authorization: Bearer …", "Bearer …") is trimmed to the key.
export const cleanKey = (key) => String(key || '')
  .replace(/^\s*(authorization\s*:\s*)?bearer\s+/i, '')
  .replace(/^["'\s]+|["'\s,;]+$/g, '').replace(/\s+/g, '');
// models that live on NVIDIA's catalogue, for keys whose service can't be told from the key itself
const NV_MODEL = /\/|glm|nemotron|llama|kimi|deepseek|qwen|mistral|mixtral|gemma|phi-|minimax|gpt-oss/i;
export function providerOf(key, forced, model) {
  if (forced && PROVIDERS[forced]) return cleanKey(key) ? forced : null;
  const k = cleanKey(key);
  if (!k) return null;
  // Gemini: classic keys start with AIza; Google AI Studio now issues "auth keys" that start with AQ.
  if (k.startsWith('AIza') || k.startsWith('AQ.')) return 'gemini';
  if (k.startsWith('nvapi-')) return 'nvidia';
  if (k.startsWith('sk-ant-')) return 'anthropic';
  if (k.startsWith('gsk_')) return 'groq';
  if (k.startsWith('sk-or-')) return 'openrouter';
  if (k.startsWith('sk-')) return 'openai';
  // anything else (NVIDIA hands out keys in more than one shape): NVIDIA if its model is one of theirs
  if (model && NV_MODEL.test(model)) return 'nvidia';
  if (/^bearer_/i.test(k)) return 'nvidia';
  return null;
}

class KeyError extends Error { constructor(msg, kind, status) { super(msg); this.kind = kind; this.status = status; } }

function classify(status, text, data) {
  const msg = String(data?.error?.message || data?.error?.detail || (typeof data?.error === 'string' ? data.error : '') || data?.detail || data?.message || text || '').slice(0, 300) || `HTTP ${status}`;
  // Nov 30: "overloaded" / "high demand" means the model is busy right now — not that your key ran out
  const busy = status === 503 || status === 529 || /overload|high demand|currently unavailable|try again later|capacity|temporarily/i.test(msg);
  const quota = !busy && (status === 429 || status === 402 || /quota|exceed|insufficient|credit|billing|rate.?limit|exhausted/i.test(msg));
  const auth = status === 401 || status === 403 || /api.?key|unauthori[sz]ed|permission|invalid.*key|authentication/i.test(msg);
  const model = status === 404 || /model.*(not.?found|does not exist|unsupported|not available)|unknown model|no such model/i.test(msg);
  return new KeyError(msg, busy ? 'busy' : quota ? 'quota' : auth ? 'auth' : model ? 'model' : status >= 500 ? 'server' : 'other', status);
}
const relayMissing = (url, res, text, data) => url.startsWith('/api/kami') && (res.status === 404 || res.status === 405 || (data === null && /<html/i.test(text)));
const RELAY_MSG = 'NVIDIA keys need the /api/kami relay on your Vercel site. Push api/kami.js from the update, then try again.';

async function post(url, headers, body, ms = 60_000) {
  const ctl = new AbortController();
  const stop = setTimeout(() => ctl.abort(), ms);
  let res;
  try {
    res = await fetch(url, body === undefined
      ? { method: 'GET', headers, signal: ctl.signal }
      : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
  } catch {
    throw new KeyError(ctl.signal.aborted ? 'The model took too long to answer.' : 'Can’t reach the model. Check your connection.', 'network', 0);
  } finally { clearTimeout(stop); }
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  if (relayMissing(url, res, text, data)) throw new KeyError(RELAY_MSG, 'relay', res.status);
  if (!res.ok) throw classify(res.status, text, data);
  return data;
}

/**
 * Nov 30 — streamed answers: text shows as it's written instead of after the whole reply.
 * Reads a server-sent-events body and hands each JSON event to onEvent. Gives up if nothing arrives for
 * `firstMs` (first byte) or `idleMs` (between chunks).
 */
async function streamPost(url, headers, body, onEvent, { firstMs = 30_000, idleMs = 30_000 } = {}) {
  const ctl = new AbortController();
  let timer = setTimeout(() => ctl.abort(), firstMs);
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
  } catch {
    clearTimeout(timer);
    throw new KeyError(ctl.signal.aborted ? 'The model took too long to start answering.' : 'Can’t reach the model. Check your connection.', 'network', 0);
  }
  if (!res.ok || !res.body) {
    clearTimeout(timer);
    const text = await res.text().catch(() => '');
    let data = null; try { data = JSON.parse(text); } catch {}
    if (relayMissing(url, res, text, data)) throw new KeyError(RELAY_MSG, 'relay', res.status);
    throw classify(res.status, text, data);
  }
  // some servers ignore "stream" and answer in one piece
  if (!/event-stream/i.test(res.headers.get('content-type') || '')) {
    clearTimeout(timer);
    const text = await res.text();
    let data = null; try { data = JSON.parse(text); } catch {}
    if (data) onEvent(data, true);
    return;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      clearTimeout(timer); timer = setTimeout(() => ctl.abort(), idleMs);
      let r;
      try { r = await reader.read(); } catch { throw new KeyError('The answer stopped coming through.', ctl.signal.aborted ? 'network' : 'server', 0); }
      if (r.done) break;
      buf += dec.decode(r.value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        let ev = null; try { ev = JSON.parse(payload); } catch { continue; }
        if (ev?.error) throw classify(Number(ev.error.code) || 500, '', ev);
        onEvent(ev, false);
      }
    }
  } finally { clearTimeout(timer); try { reader.releaseLock(); } catch {} }
}

// ── model discovery (Nov 29h): providers retire model names, so "auto" asks the key which models exist ──
const MKEY = 'architect.kami.models';
const keyTag = (key) => `${key.slice(0, 6)}…${key.slice(-4)}`;
function cachedModel(provider, key, kind = 'chat') {
  const all = read(MKEY, {});
  const hit = all[`${provider}:${kind}:${keyTag(key)}`];
  return hit && hit.exp > Date.now() ? hit.model : null;
}
function rememberModel(provider, key, model, kind = 'chat') {
  const all = read(MKEY, {});
  all[`${provider}:${kind}:${keyTag(key)}`] = { model, exp: Date.now() + 24 * 3600_000 };
  write(MKEY, all);
}
export function forgetModels() { write(MKEY, {}); }
const verOf = (name) => { const m = String(name).match(/(\d+(?:\.\d+)?)/); return m ? parseFloat(m[1]) : 0; };

async function geminiModels(key) {
  const d = await post(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(key)}`, {}, undefined, 15_000);
  return (d?.models || []).map((m) => ({ id: String(m.name || '').replace(/^models\//, ''), methods: m.supportedGenerationMethods || [] }));
}
// Nov 30: Gemini keeps a short list of chat models, best first, so a busy model ("high demand") falls back to
// the next one instead of failing.
async function geminiChatList(key) {
  const all = read(MKEY, {});
  const tag = `gemini:list:${keyTag(key)}`;
  if (all[tag]?.exp > Date.now() && all[tag].list?.length) return all[tag].list;
  let list = [];
  try {
    const ms = (await geminiModels(key)).filter((m) => m.methods.includes('generateContent'));
    const chat = ms.filter((m) => /^gemini-[\d.]+-flash/i.test(m.id) && !/tts|image|live|audio|embed|exp|thinking|robotics|computer/i.test(m.id));
    // stable before preview; the newest Flash first; full Flash before Flash-Lite
    chat.sort((a, b) => (/preview/.test(a.id) - /preview/.test(b.id)) || verOf(b.id) - verOf(a.id) || (/lite/.test(a.id) - /lite/.test(b.id)));
    list = chat.map((m) => m.id);
    // keep a Flash-Lite near the front of the fallbacks: it's the least likely to be busy
    const lite = list.find((id) => /lite/.test(id) && !/preview/.test(id));
    if (lite) list = [...list.filter((id) => id !== lite).slice(0, 1), lite, ...list.filter((id) => id !== lite).slice(1)];
  } catch (e) {
    if (e.kind === 'auth' || e.kind === 'quota') throw e;
  }
  if (!list.length) list = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
  list = list.slice(0, 5);
  const now = read(MKEY, {}); now[tag] = { list, exp: Date.now() + 24 * 3600_000 }; write(MKEY, now);
  return list;
}
export async function geminiModel(key, kind = 'chat') {
  if (kind === 'chat') return (await geminiChatList(key))[0];
  const c = cachedModel('gemini', key, kind);
  if (c) return c;
  let pick = null;
  try {
    const list = (await geminiModels(key)).filter((m) => m.methods.includes('generateContent'));
    const tts = list.filter((m) => /tts/i.test(m.id));
    tts.sort((a, b) => (/flash/.test(b.id) - /flash/.test(a.id)) || (/lite/.test(a.id) - /lite/.test(b.id)) || verOf(b.id) - verOf(a.id));
    pick = tts[0]?.id;
  } catch (e) {
    if (e.kind === 'auth' || e.kind === 'quota') throw e;
  }
  pick = pick || 'gemini-3.1-flash-tts-preview';
  rememberModel('gemini', key, pick, kind);
  return pick;
}
// a model that just said "busy" sits out for a minute (on this device)
const BUSY = new Map();
const isBusy = (m) => (BUSY.get(m) || 0) > Date.now();
const markBusy = (m) => BUSY.set(m, Date.now() + 60_000);

const NV_PREFER = [/llama-3\.3-70b-instruct$/i, /nemotron.*super/i, /llama-3\.1-70b-instruct$/i, /qwen.*instruct/i, /kimi/i, /deepseek/i, /mistral.*large/i, /nemotron/i];
async function nvidiaIds(key) {
  const all = read(MKEY, {});
  if (all['nvidia:ids']?.exp > Date.now()) return all['nvidia:ids'].ids;
  const d = await post('/api/kami?to=nvidia&path=models', { Authorization: `Bearer ${key}` }, undefined, 15_000);
  const ids = (d?.data || []).map((m) => m.id).filter(Boolean);
  const now = read(MKEY, {}); now['nvidia:ids'] = { ids, exp: Date.now() + 24 * 3600_000 }; write(MKEY, now);
  return ids;
}
// Nov 30: a model typed without its publisher ("glm-5.3-flash") is matched to NVIDIA's full id ("z-ai/glm-5.3-flash")
async function nvidiaResolve(key, typed) {
  const want = String(typed || '').trim();
  if (!want || want.includes('/')) return want;
  try {
    const ids = await nvidiaIds(key);
    const w = want.toLowerCase();
    return ids.find((id) => id.toLowerCase().endsWith(`/${w}`))
      || ids.find((id) => id.toLowerCase().split('/').pop().startsWith(w))
      || ids.find((id) => id.toLowerCase().includes(w))
      || want;
  } catch { return want; }
}
async function nvidiaModel(key) {
  const c = cachedModel('nvidia', key);
  if (c) return c;
  let pick = null;
  try {
    const d = await post('/api/kami?to=nvidia&path=models', { Authorization: `Bearer ${key}` }, undefined, 15_000);
    const ids = (d?.data || []).map((m) => m.id).filter((id) => id && !/embed|rerank|guard|reward|parse|clip|vision|vl\b|tts|asr|whisper|safety|retriev|nv-|cosmos|sdxl|flux|translate/i.test(id));
    for (const re of NV_PREFER) { pick = ids.find((id) => re.test(id)); if (pick) break; }
    pick = pick || ids[0];
  } catch (e) {
    if (e.kind === 'auth' || e.kind === 'quota' || e.kind === 'relay') throw e;
  }
  pick = pick || 'meta/llama-3.3-70b-instruct';
  rememberModel('nvidia', key, pick);
  return pick;
}

const stripThink = (t) => String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();

// thinking makes answers slow; Kami's answers are short lookups, so it's kept to a minimum
function geminiThinking(model) {
  if (/gemini-2\.5/i.test(model)) return { thinkingBudget: 0 };
  if (/gemini-3/i.test(model)) return { thinkingLevel: 'low' };
  return null;
}
const NO_THINK = new Set(); // models that refused the thinking setting
// streamed text from a reasoning model: hide everything until its <think> block closes
const visibleText = (raw) => {
  const t = String(raw || '');
  if (/<think>/i.test(t) && !/<\/think>/i.test(t)) return '';
  return stripThink(t);
};

async function askOnce(provider, key, model, system, messages, onText) {
  let raw = '';
  const emit = (piece) => { if (!piece) return; raw += piece; onText?.(provider === 'gemini' || provider === 'anthropic' ? raw : visibleText(raw)); };
  if (provider === 'gemini') {
    const think = NO_THINK.has(model) ? null : geminiThinking(model);
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { temperature: 0.4, maxOutputTokens: 4096, ...(think ? { thinkingConfig: think } : {}) },
    };
    let blocked = false;
    try {
      await streamPost(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`, {}, body, (d) => {
        const cand = d?.candidates?.[0];
        if (d?.promptFeedback?.blockReason || cand?.finishReason === 'SAFETY') blocked = true;
        emit((cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join(''));
      }, { firstMs: 25_000, idleMs: 20_000 });
    } catch (e) {
      if (think && e.status === 400 && /thinking/i.test(e.message)) { NO_THINK.add(model); return askOnce(provider, key, model, system, messages, onText); }
      throw e;
    }
    if (!raw.trim() && blocked) throw new KeyError('Gemini blocked this answer for safety reasons.', 'other', 200);
    return raw.trim();
  }
  if (provider === 'anthropic') {
    await streamPost('https://api.anthropic.com/v1/messages', {
      'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
    }, { model, system, messages, max_tokens: 1200, temperature: 0.3, stream: true }, (d, whole) => {
      if (whole) emit((d?.content || []).map((p) => p.text || '').join(''));
      else if (d?.type === 'content_block_delta') emit(d.delta?.text || '');
    });
    return raw.trim();
  }
  const noThinkKw = provider === 'nvidia' && !NO_THINK.has(`nv:${model}`);
  const body = {
    model, temperature: 0.3, max_tokens: provider === 'nvidia' ? 2048 : 1200, stream: true,
    messages: [{ role: 'system', content: system }, ...messages],
    // reasoning models on NVIDIA (GLM, DeepSeek, Qwen…) answer much faster with thinking off
    ...(noThinkKw ? { chat_template_kwargs: { thinking: false, enable_thinking: false } } : {}),
  };
  const onChunk = (d, whole) => {
    if (whole) emit(d?.choices?.[0]?.message?.content || '');
    else emit(d?.choices?.[0]?.delta?.content || '');
  };
  if (provider === 'nvidia') {
    try {
      await streamPost('/api/kami?to=nvidia&path=chat', { Authorization: `Bearer ${key}` }, body, onChunk, { firstMs: 45_000, idleMs: 30_000 });
    } catch (e) {
      if (noThinkKw && e.status === 400 && !raw) { NO_THINK.add(`nv:${model}`); return askOnce(provider, key, model, system, messages, onText); }
      throw e;
    }
    return stripThink(raw);
  }
  const base = provider === 'groq' ? 'https://api.groq.com/openai/v1' : provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1';
  const extra = provider === 'openrouter' ? { 'HTTP-Referer': location.origin, 'X-Title': 'Architect' } : {};
  await streamPost(`${base}/chat/completions`, { Authorization: `Bearer ${key}`, ...extra }, body, onChunk);
  return stripThink(raw);
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function ask(provider, key, model, system, messages, onText) {
  const auto = !model || model === 'auto';
  // what to try, in order: Gemini's short list on auto; otherwise the model you typed (or the service's default)
  let tries;
  if (provider === 'gemini') tries = auto ? await geminiChatList(key) : [model];
  else if (provider === 'nvidia') tries = [auto ? await nvidiaModel(key) : await nvidiaResolve(key, model)];
  else tries = [auto ? PROVIDERS[provider].model : model];
  const fresh = tries.filter((m) => !isBusy(m));
  const order = fresh.length ? fresh : tries;
  let lastErr = null;
  for (let i = 0; i < order.length; i++) {
    const m = order[i];
    try {
      return { text: await askOnce(provider, key, m, system, messages, onText), model: m };
    } catch (e) {
      lastErr = e;
      if (e.kind === 'busy') {
        markBusy(m);
        // one more chance for a single model after a short breath; with a list, go straight to the next model
        if (order.length === 1) { await pause(900); try { return { text: await askOnce(provider, key, m, system, messages, onText), model: m }; } catch (e2) { lastErr = e2; } }
        continue;
      }
      // the model was retired (remembered or typed in) → find the newest one that exists, once
      if (e.kind === 'model' && (provider === 'gemini' || provider === 'nvidia')) {
        forgetModels();
        const m2 = provider === 'gemini' ? (await geminiChatList(key))[0] : await nvidiaModel(key);
        if (m2 && m2 !== m) return { text: await askOnce(provider, key, m2, system, messages, onText), model: m2 };
      }
      throw e;
    }
  }
  throw lastErr || new KeyError('No model could answer.', 'other', 0);
}

/** Send a tiny request with one slot's key. → { ok, model, message } */
export async function testSlot(i) {
  const k = getSettings().keys[i];
  const p = providerOf(k?.key, k?.provider, k?.model);
  if (!p) return { ok: false, message: k?.key ? 'Unknown key type — pick the service from the menu on the right.' : 'Empty.' };
  try {
    const r = await ask(p, cleanKey(k.key), (k.model || '').trim(), 'Reply with the single word: ready', [{ role: 'user', content: 'Status?' }]);
    resetSlot(i);
    return { ok: true, model: r.model, message: r.text ? `Works · ${r.model}` : `Answered empty · ${r.model}` };
  } catch (e) {
    return { ok: false, message: `${e.kind === 'quota' ? 'Out of quota' : e.kind === 'busy' ? 'Busy right now' : e.kind === 'auth' ? 'Refused' : e.kind === 'model' ? 'Model not found' : e.kind === 'relay' ? 'Relay missing' : 'Error'}${e.status ? ` (${e.status})` : ''}: ${e.message}` };
  }
}

// rotation state: { active, cool: { i: untilMs }, dead: { i: reason } } — on this device
export const rotation = () => read(RKEY, { active: 0, cool: {}, dead: {} });
const setRotation = (r) => write(RKEY, r);
/** Clear a slot's failure marks (after you edit its key). */
export function resetSlot(i) { const r = rotation(); delete r.cool[i]; delete r.dead[i]; setRotation(r); }
export function slotStatus(i) {
  const s = getSettings().keys[i];
  if (!cleanKey(s?.key)) return 'empty';
  if (!providerOf(s.key, s.provider, s.model)) return 'unknown';
  const r = rotation();
  if (r.dead[i]) return 'refused';
  if (r.cool[i] && r.cool[i] > Date.now()) return 'resting';
  return r.active === i ? 'active' : 'ready';
}

/** Ask the first working key; rotate on quota / refusal. Returns { text, slot, provider }. */
export async function complete(system, messages, { onText } = {}) {
  if (!hasKeys(getSettings())) await syncSettingsIn();
  const keys = getSettings().keys;
  const usable = keys.map((k, i) => ({ ...k, key: cleanKey(k.key), i, p: providerOf(k.key, k.provider, k.model) })).filter((k) => k.p);
  if (!usable.length) {
    const filled = keys.filter((k) => cleanKey(k.key)).length;
    throw new KeyError(filled
      ? 'Your key’s service wasn’t recognised. Open settings and pick it from the menu next to the key.'
      : 'No API key on this device yet. Paste one in settings — it syncs to your account, so you only add it once.', 'nokey', 0);
  }
  const r = rotation();
  const start = Math.max(0, usable.findIndex((k) => k.i === r.active));
  const order = [...usable.slice(start), ...usable.slice(0, start)];
  const now = Date.now();
  let lastErr = null;
  // first pass skips resting/refused keys; if every key is resting, try them anyway
  const fresh = order.filter((k) => !r.dead[k.i] && !(r.cool[k.i] > now));
  for (const k of fresh.length ? fresh : order.filter((x) => !r.dead[x.i])) {
    try {
      onText?.(''); // a fresh start for each key tried
      const { text, model } = await ask(k.p, k.key.trim(), (k.model || '').trim(), system, messages, onText);
      const r2 = rotation(); r2.active = k.i; delete r2.cool[k.i]; setRotation(r2);
      if (!text) throw new KeyError('The model sent back an empty answer.', 'other', 200);
      return { text, slot: k.i, provider: k.p, model };
    } catch (e) {
      lastErr = e;
      const r2 = rotation();
      if (e.kind === 'quota') r2.cool[k.i] = Date.now() + 10 * 60_000;
      else if (e.kind === 'auth') r2.dead[k.i] = e.message;
      else if (e.kind === 'server' || e.kind === 'network') r2.cool[k.i] = Date.now() + 30_000;
      else if (e.kind === 'busy') r2.cool[k.i] = Date.now() + 20_000;
      else if (e.kind === 'model') { setRotation(r2); throw new KeyError(`Key ${k.i + 1}: the model “${k.model || 'auto'}” isn’t available. Clear its model field (auto) or type another.`, 'model', e.status); }
      else if (e.kind === 'relay') r2.cool[k.i] = Date.now() + 60_000;
      setRotation(r2);
    }
  }
  const why = lastErr?.kind === 'relay' ? lastErr.message : lastErr?.kind === 'busy' ? 'The models are busy right now (the service is under heavy load). Try again in a minute — or add a key from another service as a backup.' : lastErr?.kind === 'quota' ? 'Every key has run out for now.' : lastErr?.kind === 'auth' ? 'Every key was refused. Check them in settings.' : lastErr?.message || 'No key could answer.';
  throw new KeyError(why, lastErr?.kind || 'other', lastErr?.status || 0);
}

// ── what Kami knows ─────────────────────────────────────────────────────────────────────────────────────
const TEXT_KEYS = new Set(['text', 'title', 'name', 'label', 'body', 'content', 'note', 'notes', 'description', 'desc', 'caption', 'html', 'value', 'message', 'msg', 'idea', 'summary', 'question', 'answer', 'prompt', 'heading', 'subtitle', 'due', 'date', 'when', 'status', 'tag', 'tags', 'kind', 'type']);
const SKIP_KEYS = new Set(['id', 'x', 'y', 'w', 'h', 'width', 'height', 'rotation', 'style', 'color', 'fill', 'stroke', 'points', 'src', 'path', 'preview', 'avatar', 'url_signed', 'thumb', 'poster', 'z', 'zIndex', 'font', 'size', 'opacity', 'from', 'to', 'user_id', 'owner', 'created_at']);
const KEEP_SHORT = new Set(['kind', 'type', 'status', 'due', 'date', 'when', 'tag', 'tags']);
const strip = (s) => String(s).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const isOrgan = (o) => o && typeof o === 'object' && ['name', 'title', 'kind', 'type', 'category', 'space', 'label'].some((k) => typeof o[k] === 'string' && /\borgans?\b/i.test(o[k]));

function textOf(node, out = [], depth = 0, organs = false) {
  if (depth > 9 || out.length > 4000 || node == null) return out;
  if (typeof node === 'string') { const s = strip(node); if (s && s.length > 1 && !s.startsWith('data:') && !/^[A-Za-z0-9+/=]{80,}$/.test(s)) out.push(s); return out; }
  if (Array.isArray(node)) { for (const x of node) textOf(x, out, depth + 1, organs); return out; }
  if (typeof node !== 'object') return out;
  if (!organs && isOrgan(node)) return out;
  for (const [k, v] of Object.entries(node)) {
    if (SKIP_KEYS.has(k)) continue;
    if (typeof v === 'string') {
      if (!TEXT_KEYS.has(k)) continue;
      if (KEEP_SHORT.has(k) && v.length > 40) continue;
      if (k === 'kind' || k === 'type') continue; // shape names add noise
      textOf(v, out, depth + 1, organs);
    } else if (typeof v === 'boolean' && /done|complete|checked/i.test(k)) {
      if (v) out.push('[done]');
    } else if (v && typeof v === 'object') textOf(v, out, depth + 1, organs);
  }
  return out;
}
const dedupe = (arr) => { const seen = new Set(); return arr.filter((s) => (seen.has(s) ? false : (seen.add(s), true))); };

let cache = null; // { at, chunks, counts }
let inflight = null;
export function invalidateKnowledge() { cache = null; }
/** Nov 30: start reading Architect as soon as Kami opens, so the first answer doesn't wait for it. */
export function warmKnowledge() {
  if (inflight || (cache && Date.now() - cache.at < 90_000)) return;
  inflight = gather().then((c) => { cache = c; }).catch(() => {}).finally(() => { inflight = null; });
}

async function gather() {
  const organs = !!getSettings().organs;
  const chunks = [];
  const counts = { blueprints: 0, spaces: 0, tasks: 0, columns: 0, variables: 0 };
  const push = (source, title, text, updated) => {
    text = text.trim();
    if (!text) return;
    for (let i = 0; i < text.length; i += 1800) chunks.push({ source, title, text: text.slice(i, i + 1800), updated: updated || '' });
  };

  const [bps, cols, tasks] = await Promise.all([
    api.db.select('blueprints', { columns: 'id,name,kind,updated_at,data', order: 'updated_at.desc', limit: 300 })
      .catch(() => api.db.select('blueprints', { columns: 'id,name,updated_at,data', order: 'updated_at.desc', limit: 300 }).catch(() => [])),
    api.db.select('path_columns', { order: 'position.asc' }).catch(() => []),
    api.db.select('path_tasks', { order: 'position.asc' }).catch(() => []),
  ]);
  for (const b of bps || []) {
    const space = b.kind === 'space';
    if (!organs && isOrgan(b)) continue;
    if (space) counts.spaces++; else counts.blueprints++;
    push(space ? 'Space' : b.kind === 'personal' ? 'Personal board' : 'Blueprint', b.name || 'Untitled', dedupe(textOf(b.data, [], 0, organs)).join(' · '), b.updated_at);
  }
  const colName = new Map((cols || []).map((c) => [c.id, c.name || c.title || 'Column']));
  counts.columns = (cols || []).length;
  const byCol = new Map();
  for (const tk of tasks || []) {
    counts.tasks++;
    const title = strip(tk.title || tk.name || tk.text || '');
    if (!title) continue;
    const done = tk.done || tk.completed || tk.checked || tk.status === 'done';
    const due = tk.due || tk.due_at || tk.deadline || tk.date || '';
    const extra = dedupe(textOf({ notes: tk.notes, description: tk.description, body: tk.body, tags: tk.tags })).join(' · ');
    const line = `- [${done ? 'x' : ' '}] ${title}${due ? ` (due ${String(due).slice(0, 16)})` : ''}${extra ? ` — ${extra}` : ''}`;
    const key = colName.get(tk.column_id) || 'Path';
    if (!byCol.has(key)) byCol.set(key, []);
    byCol.get(key).push(line);
  }
  for (const [name, lines] of byCol) push('Path', name, lines.join('\n'));

  try { await loadMyVars(); } catch {}
  const vars = (() => { try { return myVars(); } catch { return null; } })();
  if (vars && typeof vars === 'object') {
    const top = Array.isArray(vars) ? vars.map((v, i) => [v?.name || v?.title || `Item ${i + 1}`, v]) : Object.entries(vars);
    const add = (title, v) => {
      if (!organs && (isOrgan(v) || /\borgans?\b/i.test(title))) return;
      const txt = dedupe(textOf(v, [], 0, organs)).join(' · ');
      if (txt) { counts.variables++; push('Variables', title, txt); }
    };
    for (const [k, v] of top) {
      // a list of named spaces / categories → one piece each, so the right one can be found
      const items = Array.isArray(v) ? v : null;
      if (items && items.length && items.every((x) => x && typeof x === 'object' && (x.name || x.title))) items.forEach((x) => add(`${x.name || x.title}`, x));
      else add((v && (v.name || v.title)) || k, v);
    }
  }
  return { at: Date.now(), chunks, counts };
}

const STOP = new Set('the a an and or of to in on for with is are was were be my me i you your what whats which who when where how why do does did can could should would about from this that these those it its at by as have has had any all some there their them they our we us tell show give list find please kami'.split(' '));
const words = (s) => String(s).toLowerCase().match(/[a-z0-9][a-z0-9'’-]{1,}/g)?.filter((w) => !STOP.has(w)) || [];

/** Pick what's relevant to the question. Returns { context, searched } */
export async function knowledgeFor(question, history = []) {
  if (inflight) await inflight;
  if (!cache || Date.now() - cache.at > 90_000) cache = await gather();
  const { chunks, counts } = cache;
  const q = words([question, ...history.slice(-2).map((m) => m.content)].join(' '));
  const qs = new Set(q);
  const scored = chunks.map((c, i) => {
    const hay = `${c.title} ${c.text}`.toLowerCase();
    let s = 0;
    for (const w of qs) {
      if (!w) continue;
      const n = hay.split(w).length - 1;
      if (n) s += Math.min(6, n) + (c.title.toLowerCase().includes(w) ? 4 : 0);
    }
    if (/\b(task|todo|to-do|path|plate|today|due|deadline)s?\b/.test(question.toLowerCase()) && c.source === 'Path') s += 5;
    if (/\bvariables?\b/.test(question.toLowerCase()) && c.source === 'Variables') s += 5;
    return { c, s, i };
  });
  const BUDGET = 26_000;
  let used = 0;
  const pick = [];
  const ranked = scored.filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i);
  const fill = ranked.length ? ranked : scored; // nothing matched → the most recent material
  for (const x of fill) { if (used + x.c.text.length > BUDGET) continue; pick.push(x.c); used += x.c.text.length; if (used > BUDGET - 300) break; }

  const index = dedupe(chunks.map((c) => `${c.source}: ${c.title}`)).slice(0, 220).join('\n');
  const body = pick.map((c) => `### ${c.source} — ${c.title}${c.updated ? ` (updated ${String(c.updated).slice(0, 10)})` : ''}\n${c.text}`).join('\n\n');
  const context = `EVERYTHING IN ARCHITECT (titles only):\n${index || '(nothing yet)'}\n\nRELEVANT CONTENT:\n${body || '(no matching content)'}`;
  return {
    context,
    searched: { ...counts, used: dedupe(pick.map((c) => `${c.source}: ${c.title}`)) },
  };
}

export function systemPrompt(context, me) {
  const now = new Date();
  return [
    'You are Kami — the all-knowing mind of Architect, the user\'s personal system. You speak with calm, deep authority. Few words. No filler. No emojis.',
    `The user is ${me?.username || 'the owner'}. It is ${now.toLocaleString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}.`,
    'RULES:',
    '1. Your ONLY source of information is the Architect data below. Never use outside knowledge to state facts about the user, their work or their plans.',
    '2. If the answer is not in the data, say plainly that it is not in Architect, and name what you did find that is closest.',
    '3. Keep found facts, your inferences and your ideas distinct — mark inferences with "I infer" and ideas with "An idea".',
    '4. You may think with the user: challenge, compare, plan and draft — but you cannot send messages, browse, edit the workspace or act outside Architect. Say so if asked.',
    '5. Answers are read aloud: plain sentences, short (2–5 sentences unless asked for more). Use "- " lines only for lists. No markdown headings, tables or bold.',
    '7. Start with the answer itself. Never open with a preamble, greeting or restatement ("Based on your Architect…", "Looking at your data…", "Certainly", "Great question", "Here is…"). No sign-off.',
    '6. When you cite something, name where it lives (e.g. "in the Path, Today column" or "on the Launch blueprint").',
    '',
    context,
  ].join('\n');
}
