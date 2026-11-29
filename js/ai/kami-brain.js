// ARCHITECT — Kami's brain (Nov 29g).
// 1) What Kami knows: your Architect data only — Spaces and Blueprints, Path columns and tasks, and Variables.
//    Each question pulls the most relevant pieces (with a list of everything that was searched), so answers stay
//    grounded and the request stays small.
// 2) Who answers: up to five API keys, used in order. When one runs out (quota / rate limit) or is refused,
//    Kami moves to the next and remembers which one is working. Keys are detected from their prefix:
//    AIza… Gemini · sk-ant-… Claude · gsk_… Groq · sk-or-… OpenRouter · sk-… OpenAI.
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
  speak: true,
  organs: false,
  sync: false,
};
const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

let settings = null;
export function getSettings() {
  if (settings) return settings;
  const saved = read(SKEY, {});
  const cfg = (window.ARCHITECT_CONFIG || {}).kami || {};
  settings = { ...DEFAULTS, ...saved };
  const keys = Array.from({ length: 5 }, (_, i) => ({ key: '', model: '', ...(saved.keys?.[i] || {}) }));
  // config.js → ARCHITECT_CONFIG.kami = { keys: ['AIza…', 'sk-…'], voiceUrl: '…' } fills any empty slot
  (cfg.keys || []).forEach((k, i) => { if (i < 5 && !keys[i].key) keys[i] = typeof k === 'string' ? { key: k, model: '' } : { key: k.key || '', model: k.model || '' }; });
  settings.keys = keys;
  if (cfg.voiceUrl && !saved.voiceUrl) settings.voiceUrl = cfg.voiceUrl;
  return settings;
}
export function saveSettings(patch) {
  settings = { ...getSettings(), ...patch };
  write(SKEY, settings);
  if (settings.sync) setPref('kami', settings).catch(() => {});
  return settings;
}
/** Pull synced settings from your account (only if sync was turned on somewhere). */
export async function syncSettingsIn() {
  try {
    await loadPrefs();
    const remote = getPref('kami', null);
    if (remote && remote.sync) { settings = { ...getSettings(), ...remote }; write(SKEY, settings); }
  } catch {}
}

// ── providers ───────────────────────────────────────────────────────────────────────────────────────────
export const PROVIDERS = {
  gemini: { label: 'Gemini', model: 'gemini-2.5-flash' },
  anthropic: { label: 'Claude', model: 'claude-haiku-4-5' },
  groq: { label: 'Groq', model: 'llama-3.3-70b-versatile' },
  openrouter: { label: 'OpenRouter', model: 'openrouter/auto' },
  openai: { label: 'OpenAI', model: 'gpt-4.1-mini' },
};
export function providerOf(key) {
  const k = String(key || '').trim();
  if (!k) return null;
  if (k.startsWith('AIza')) return 'gemini';
  if (k.startsWith('sk-ant-')) return 'anthropic';
  if (k.startsWith('gsk_')) return 'groq';
  if (k.startsWith('sk-or-')) return 'openrouter';
  if (k.startsWith('sk-')) return 'openai';
  return null;
}

class KeyError extends Error { constructor(msg, kind, status) { super(msg); this.kind = kind; this.status = status; } }

async function post(url, headers, body, ms = 60_000) {
  const ctl = new AbortController();
  const stop = setTimeout(() => ctl.abort(), ms);
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
  } catch {
    throw new KeyError(ctl.signal.aborted ? 'The model took too long to answer.' : 'Can’t reach the model. Check your connection.', 'network', 0);
  } finally { clearTimeout(stop); }
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  if (!res.ok) {
    const msg = String(data?.error?.message || data?.error || data?.message || text || res.statusText).slice(0, 300);
    const quota = res.status === 429 || res.status === 402 || /quota|exceed|insufficient|credit|billing|rate.?limit|exhausted/i.test(msg);
    const auth = res.status === 401 || res.status === 403 || /api.?key|unauthori[sz]ed|permission|invalid.*key/i.test(msg);
    const model = res.status === 404 || /model.*(not.?found|does not exist|unsupported)/i.test(msg);
    throw new KeyError(msg, quota ? 'quota' : auth ? 'auth' : model ? 'model' : res.status >= 500 ? 'server' : 'other', res.status);
  }
  return data;
}

async function ask(provider, key, model, system, messages) {
  if (provider === 'gemini') {
    const d = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {}, {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { temperature: 0.3, maxOutputTokens: 900 },
    });
    return (d?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  }
  if (provider === 'anthropic') {
    const d = await post('https://api.anthropic.com/v1/messages', {
      'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
    }, { model, system, messages, max_tokens: 900, temperature: 0.3 });
    return (d?.content || []).map((p) => p.text || '').join('').trim();
  }
  const base = provider === 'groq' ? 'https://api.groq.com/openai/v1' : provider === 'openrouter' ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1';
  const extra = provider === 'openrouter' ? { 'HTTP-Referer': location.origin, 'X-Title': 'Architect' } : {};
  const d = await post(`${base}/chat/completions`, { Authorization: `Bearer ${key}`, ...extra }, {
    model, temperature: 0.3, max_tokens: 900, messages: [{ role: 'system', content: system }, ...messages],
  });
  return String(d?.choices?.[0]?.message?.content || '').trim();
}

// rotation state: { active, cool: { i: untilMs }, dead: { i: reason } } — on this device
export const rotation = () => read(RKEY, { active: 0, cool: {}, dead: {} });
const setRotation = (r) => write(RKEY, r);
/** Clear a slot's failure marks (after you edit its key). */
export function resetSlot(i) { const r = rotation(); delete r.cool[i]; delete r.dead[i]; setRotation(r); }
export function slotStatus(i) {
  const s = getSettings().keys[i];
  if (!s?.key?.trim()) return 'empty';
  if (!providerOf(s.key)) return 'unknown';
  const r = rotation();
  if (r.dead[i]) return 'refused';
  if (r.cool[i] && r.cool[i] > Date.now()) return 'resting';
  return r.active === i ? 'active' : 'ready';
}

/** Ask the first working key; rotate on quota / refusal. Returns { text, slot, provider }. */
export async function complete(system, messages) {
  const keys = getSettings().keys;
  const usable = keys.map((k, i) => ({ ...k, i, p: providerOf(k.key) })).filter((k) => k.p);
  if (!usable.length) throw new KeyError('Add an API key in Kami’s settings first.', 'nokey', 0);
  const r = rotation();
  const start = Math.max(0, usable.findIndex((k) => k.i === r.active));
  const order = [...usable.slice(start), ...usable.slice(0, start)];
  const now = Date.now();
  let lastErr = null;
  // first pass skips resting/refused keys; if every key is resting, try them anyway
  const fresh = order.filter((k) => !r.dead[k.i] && !(r.cool[k.i] > now));
  for (const k of fresh.length ? fresh : order.filter((x) => !r.dead[x.i])) {
    try {
      const text = await ask(k.p, k.key.trim(), (k.model || '').trim() || PROVIDERS[k.p].model, system, messages);
      const r2 = rotation(); r2.active = k.i; delete r2.cool[k.i]; setRotation(r2);
      if (!text) throw new KeyError('The model sent back an empty answer.', 'other', 200);
      return { text, slot: k.i, provider: k.p };
    } catch (e) {
      lastErr = e;
      const r2 = rotation();
      if (e.kind === 'quota') r2.cool[k.i] = Date.now() + 10 * 60_000;
      else if (e.kind === 'auth') r2.dead[k.i] = e.message;
      else if (e.kind === 'server' || e.kind === 'network') r2.cool[k.i] = Date.now() + 30_000;
      else if (e.kind === 'model') { setRotation(r2); throw new KeyError(`Key ${k.i + 1}: the model “${(k.model || PROVIDERS[k.p].model)}” isn’t available. Set another model for it in settings.`, 'model', e.status); }
      setRotation(r2);
    }
  }
  const why = lastErr?.kind === 'quota' ? 'Every key has run out for now.' : lastErr?.kind === 'auth' ? 'Every key was refused. Check them in settings.' : lastErr?.message || 'No key could answer.';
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
export function invalidateKnowledge() { cache = null; }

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
    'You are Kami — the all-knowing mind of Architect, the user\'s personal system. You speak with calm, deep, unhurried authority. Few words. No filler. No emojis.',
    `The user is ${me?.username || 'the owner'}. It is ${now.toLocaleString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}.`,
    'RULES:',
    '1. Your ONLY source of information is the Architect data below. Never use outside knowledge to state facts about the user, their work or their plans.',
    '2. If the answer is not in the data, say plainly that it is not in Architect, and name what you did find that is closest.',
    '3. Keep found facts, your inferences and your ideas distinct — mark inferences with "I infer" and ideas with "An idea".',
    '4. You may think with the user: challenge, compare, plan and draft — but you cannot send messages, browse, edit the workspace or act outside Architect. Say so if asked.',
    '5. Answers are read aloud: plain sentences, short (2–5 sentences unless asked for more). Use "- " lines only for lists. No markdown headings, tables or bold.',
    '6. When you cite something, name where it lives (e.g. "in the Path, Today column" or "on the Launch blueprint").',
    '',
    context,
  ].join('\n');
}
