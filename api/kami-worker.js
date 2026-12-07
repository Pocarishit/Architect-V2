// ARCHITECT — Kami's server life (Dec 6 · Living Purpose, Phase 0). Vercel Function at /api/kami-worker.
// Called on a schedule (pg_cron every 2 min, or Vercel Cron). Each call: claim jobs, run ONE step of each,
// checkpoint it, exit. Long work is many short calls, so it survives a closed laptop and a crashed call: a
// crash loses one step, never the job.
//
// Checkpointing, per step:
//   1. the model proposes the next step → it's written as a `proposed` row (unique job_id+idx) BEFORE anything
//      is done. Two ticks can never both own the same idx.
//   2. the step is carried out. Writes use ids derived from (job, idx): re-running it adds nothing new.
//   3. the row gets its result (`done` / `failed`). A tick that finds a `proposed` row with no result re-runs
//      THAT action; it doesn't ask the model again. So "no step ran twice" holds even across a crash.
// Before every write the job's status is re-read: a cancel from the app stops it for real.
//
// Invariants (spec §0): no Fleeting Moments verb exists here; deletes become a question to you; every write
// goes through the app's own tables/functions (Variables via kami_var_note, which bumps data.rev); a report
// only says what step results show.
//
// Env (Vercel → Settings → Environment Variables):
//   SUPABASE_SERVICE_ROLE_KEY  required — Supabase → Project Settings → API Keys → a secret key (sb_secret_…);
//                              the legacy service_role JWT (eyJ…) also works. sb_ keys go in `apikey` only.
//   CRON_SECRET                required — any long random string; send it as Authorization: Bearer, x-cron-secret,
//                              or ?secret= (see the contract above handler()). Not needed for ?mine=1 or ?health=1.
//   SUPABASE_URL               optional — defaults to the project in config.js
//   KAMI_OFF=1                 optional — kill switch (also: update kami_control set paused = true)
import { createHash } from 'node:crypto';
import { harnessBlock } from '../js/ai/kami-harness.js';

export const config = { maxDuration: 60 };

const DEFAULT_URL = 'https://zponpcmqwabtfhgcqjpw.supabase.co';
export const HUB = { id: '81dea119-642e-4cc4-93f9-6c77a916913b', name: 'Kami', section: 'Kami' };
export const HARNESS_BUILTIN = 'builtin-2026-12-06';
const TIME_BUDGET_MS = 42_000;   // stop starting new steps after this (maxDuration is 60 s)
const MODEL_TIMEOUT_MS = 40_000;
const PROGRESS_EVERY = 10;       // an automatic progress bubble every N steps
const MAX_FAIL_STREAK = 6;       // model/infra failures in a row before the job is marked failed

/* ───────────────────────────── utilities ───────────────────────────── */
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const estTokens = (s) => Math.ceil(String(s || '').length / 4);
/** A stable uuid from a string: the same (job, idx) always maps to the same row id. */
export function stableUuid(s) {
  const h = createHash('sha1').update(String(s)).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/* ───────────────────────────── Supabase (service role) ───────────────────────────── */
export function supabase({ url, key, fetchImpl = fetch }) {
  const base = `${url.replace(/\/$/, '')}/rest/v1`;
  async function rest(path, { method = 'GET', body, prefer } = {}) {
    const res = await fetchImpl(`${base}/${path}`, {
      method,
      headers: { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', Accept: 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) { const e = new Error(`${method} ${path.split('?')[0]} → ${res.status} ${clip(data?.message || text, 200)}`); e.status = res.status; e.code = data?.code; throw e; }
    return data;
  }
  const qs = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return {
    rest,
    rpc: (name, args = {}) => rest(`rpc/${name}`, { method: 'POST', body: args }),
    select: (table, params = {}) => rest(`${table}?${qs({ select: '*', ...params })}`),
    insert: (table, rows, { ignoreDuplicates = false, onConflict } = {}) =>
      rest(`${table}${onConflict ? `?on_conflict=${onConflict}` : ''}`, { method: 'POST', body: rows, prefer: `return=representation${ignoreDuplicates ? ',resolution=ignore-duplicates' : ''}` }),
    update: (table, filters, patch) => rest(`${table}?${qs(filters)}`, { method: 'PATCH', body: patch, prefer: 'return=representation' }),
  };
}

/* ───────────────────────────── the model (the user's own keys, from their prefs) ───────────────────────────── */
const cleanKey = (k) => String(k || '').replace(/^\s*(authorization\s*:\s*)?bearer\s+/i, '').replace(/^["'\s]+|["'\s,;]+$/g, '').replace(/\s+/g, '');
const NV_MODEL = /\/|glm|nemotron|llama|kimi|deepseek|qwen|mistral|mixtral|gemma|phi-|minimax|gpt-oss/i;
const PROVIDERS = ['gemini', 'nvidia', 'anthropic', 'groq', 'openrouter', 'openai'];
export function providerOf(key, forced, model) {
  const k = cleanKey(key);
  if (!k) return null;
  if (forced && PROVIDERS.includes(forced)) return forced;
  if (k.startsWith('AIza') || k.startsWith('AQ.')) return 'gemini';
  if (k.startsWith('nvapi-')) return 'nvidia';
  if (k.startsWith('sk-ant-')) return 'anthropic';
  if (k.startsWith('gsk_')) return 'groq';
  if (k.startsWith('sk-or-')) return 'openrouter';
  if (k.startsWith('sk-')) return 'openai';
  if ((model && NV_MODEL.test(model)) || /^bearer_/i.test(k)) return 'nvidia';
  return null;
}
const DEFAULT_MODEL = { gemini: 'gemini-2.5-flash', nvidia: 'meta/llama-3.3-70b-instruct', anthropic: 'claude-haiku-4-5', groq: 'llama-3.3-70b-versatile', openrouter: 'openrouter/auto', openai: 'gpt-4.1-mini' };
const pickModel = (p, m) => (!m || m === 'auto' ? DEFAULT_MODEL[p] : m);
const stripThink = (t) => String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();

async function postJSON(fetchImpl, url, headers, body) {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout?.(MODEL_TIMEOUT_MS) });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch {}
  if (!res.ok) { const e = new Error(clip(data?.error?.message || data?.error || text, 200) || `HTTP ${res.status}`); e.status = res.status; throw e; }
  return data;
}
async function askProvider(fetchImpl, p, key, model, system, user) {
  const m = pickModel(p, model);
  if (p === 'gemini') {
    const d = await postJSON(fetchImpl, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, { 'x-goog-api-key': key },
      { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 2048 } });
    const text = (d?.candidates?.[0]?.content?.parts || []).filter((x) => !x.thought).map((x) => x.text || '').join('');
    return { text, tokens: d?.usageMetadata?.totalTokenCount || estTokens(system + user + text), model: m };
  }
  if (p === 'anthropic') {
    const d = await postJSON(fetchImpl, 'https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      { model: m, max_tokens: 2048, temperature: 0.3, system, messages: [{ role: 'user', content: user }] });
    const text = (d?.content || []).map((x) => x.text || '').join('');
    return { text, tokens: (d?.usage?.input_tokens || 0) + (d?.usage?.output_tokens || 0) || estTokens(system + user + text), model: m };
  }
  const base = { nvidia: 'https://integrate.api.nvidia.com/v1', groq: 'https://api.groq.com/openai/v1', openrouter: 'https://openrouter.ai/api/v1', openai: 'https://api.openai.com/v1' }[p];
  const d = await postJSON(fetchImpl, `${base}/chat/completions`, { Authorization: `Bearer ${key}`, ...(p === 'openrouter' ? { 'X-Title': 'Architect' } : {}) },
    { model: m, temperature: 0.3, max_tokens: 2048, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });
  const text = stripThink(d?.choices?.[0]?.message?.content || '');
  return { text, tokens: d?.usage?.total_tokens || estTokens(system + user + text), model: m };
}
/** Try each of the user's five key slots in order; the first that answers wins. */
export async function complete({ keys, system, user, fetchImpl = fetch, model: injected }) {
  if (injected) return injected(system, user); // tests
  const slots = (keys || []).map((k) => ({ key: cleanKey(k?.key), model: k?.model, p: providerOf(k?.key, k?.provider, k?.model) })).filter((k) => k.p);
  if (!slots.length) { const e = new Error('No Kami key on your account. Add one in Kami → Settings (with "sync to my account" on).'); e.kind = 'nokey'; throw e; }
  let last;
  for (const s of slots) {
    try {
      const r = await askProvider(fetchImpl, s.p, s.key, s.model, system, user);
      if (r.text.trim()) return { ...r, provider: s.p };
      last = new Error('empty answer');
    } catch (e) { last = e; }
  }
  throw last || new Error('No key answered.');
}

/* ───────────────────────────── the step protocol ───────────────────────────── */
export const STEP_VERBS = ['read_path', 'read_vars', 'read_memory', 'think', 'add_task', 'note', 'ask', 'finish'];
const WRITE_VERBS = new Set(['add_task', 'note']);

export function stepSystem(name, liveBlocks = {}) {
  const persona = liveBlocks.persona || harnessBlock(name);
  const flow = liveBlocks.flow || `# How you run a commissioned job (server side, no one watching)
You are working on a job ${name} gave you while they're away. Each call you take exactly ONE step; Architect carries
it out and shows you the real result next time. Another Kami, on another day, may continue from your record, so
every step states why, what you predict, and the next step.
- Start by reading what you need (read_path, read_vars, read_memory) before you write anything.
- Prefer few, solid writes over many small ones. Never repeat a write whose result says OK.
- If a step failed, try a different way once; then ask or finish honestly.
- Post a short note to ${name} when something meaningful lands (not every step).
- Anything that deletes, or a decision only ${name} can make → ask. You cannot delete.
- Fleeting Moments are ${name}'s alone: you can't read or write them from here.
- Finish when the acceptance check is met (done: true) or can't be met (done: false), with a report that only claims what the step results show.`;
  return `${persona}\n\n${flow}\n\nReply with ONE fenced block and nothing else:
\`\`\`step
{"do":"<verb>", "intent":"<5–10 words>", "why":"<the reasoning>", "predicted":"<what you expect this step to produce>", "next_step":"<the single step after this one>", ...fields}
\`\`\`
Verbs:
- read_path {} — every Path column and task (title, note, done)
- read_vars {"q":"words"} — Variables chats whose name or notes match
- read_memory {} — what you've archived about ${name}
- think {"text":"…", "artifact":"<title, optional>"} — reason, plan or draft; with "artifact" the text is kept as a named artifact of the job
- add_task {"column":"<existing column name>", "title":"…", "note":"…"} — one Path task
- note {"text":"…"} — a bubble in the Kami chat in Variables, for ${name} to read
- ask {"question":"…"} — stop and wait for ${name}
- finish {"done":true|false, "report":"<what was done, checked against the acceptance>"}`;
}

export function stepUser(job, steps, now = new Date()) {
  const real = steps.filter((s) => s.status !== 'skipped');
  const shown = real.slice(-14);
  const older = real.length - shown.length;
  const line = (s) => s.intent === 'answer'
    ? `#${s.idx} ${job.name || 'They'} answered: ${clip(s.observed, 1200)}`
    : `#${s.idx} ${JSON.stringify({ do: s.action_json?.do, ...stripMeta(s.action_json) })}\n   why: ${clip(s.why, 300)}\n   predicted: ${clip(s.predicted, 200)}\n   observed (${s.status}): ${clip(s.observed, 1600)}`;
  let when = now.toISOString();
  try { when = now.toLocaleString('en-GB', { timeZone: job.tz || 'UTC', dateStyle: 'full', timeStyle: 'short' }); } catch {}
  return `JOB ${job.id}
GOAL: ${job.goal}
ACCEPTANCE (how anyone can tell it's done): ${job.acceptance}
BUDGET: ${job.spent_tokens}/${job.budget_tokens} tokens spent · step ${real.length} of at most ${job.max_steps}
NOW: ${when}
ARTIFACTS SO FAR: ${(job.artifacts || []).map((a) => `${a.title} (${a.where})`).join('; ') || 'none'}
${older ? `(${older} earlier steps not shown; the newest are below)\n` : ''}STEPS SO FAR:
${shown.map(line).join('\n') || '(none yet — this is the first step)'}

Take the next step.`;
}
const stripMeta = (a) => { const { do: _d, intent: _i, why: _w, predicted: _p, next_step: _n, ...rest } = a || {}; return rest; };

const FENCE = /```(?:step|json)?\s*([\s\S]*?)```/i;
export function parseStep(text) {
  const m = String(text || '').match(FENCE);
  const raw = (m ? m[1] : String(text || '')).trim();
  try {
    const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
    if (!j || typeof j.do !== 'string') return null;
    j.do = j.do.trim().toLowerCase();
    return j;
  } catch { return null; }
}

/* ───────────────────────────── carrying a step out ───────────────────────────── */
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
function bestByName(list, want, label) {
  const a = norm(want);
  if (!a) return null;
  let top = null, s = 0;
  for (const x of list) {
    const b = norm(label(x));
    const v = a === b ? 100 : b.startsWith(a) || a.startsWith(b) ? 80 : b.includes(a) || a.includes(b) ? 65 : 0;
    if (v > s) { s = v; top = x; }
  }
  return s >= 65 ? top : null;
}

export async function postNote(db, job, idx, text, tag = 's') {
  const note = { id: `kj-${job.id.slice(0, 8)}-${tag}${idx}`, by: 'kami', name: 'Kami', ts: Date.now(), text: clip(text, 4000), files: [], job: job.id };
  await db.rpc('kami_var_note', { u: job.user_id, entry_id: HUB.id, entry_name: HUB.name, section_name: HUB.section, note });
  return note.id;
}

/** Carry out one step. Returns { ok, observed, status?:'waiting'|'done'|'failed', artifact?, report? }. */
export async function perform(db, job, idx, step) {
  const verb = step.do;
  if (/^(delete|remove|erase|drop)/.test(verb)) {
    const q = `I need your confirmation before deleting anything: ${clip(step.intent || verb, 200)}. Tell me in Kami to go ahead, or tell me not to.`;
    await postNote(db, job, idx, q);
    return { ok: true, observed: 'Deletes wait for the user. Asked instead.', status: 'waiting', next: 'Wait for the user’s confirmation' };
  }
  if (/fleeting|moment/.test(verb)) return { ok: false, observed: 'Fleeting Moments are the user’s alone; there is no way to write them.' };
  switch (verb) {
    case 'read_path': {
      const [cols, tasks] = await Promise.all([
        db.select('path_columns', { user_id: `eq.${job.user_id}`, order: 'position.asc', select: 'id,title' }),
        db.select('path_tasks', { user_id: `eq.${job.user_id}`, order: 'position.asc', select: 'id,column_id,title,note,done' }),
      ]);
      if (!cols.length) return { ok: true, observed: 'The Path has no columns.' };
      const out = cols.map((c) => {
        const t = tasks.filter((x) => x.column_id === c.id);
        return `${c.title} (${t.length}):\n${t.map((x) => `  ${x.done ? '☑' : '☐'} ${x.title}${x.note ? ` — ${clip(x.note.replace(/\s+/g, ' '), 140)}` : ''}`).join('\n') || '  (empty)'}`;
      }).join('\n');
      return { ok: true, observed: clip(out, 6000) };
    }
    case 'read_vars': {
      const q = norm(step.q || '');
      const rows = await db.select('architect_variables', { user_id: `eq.${job.user_id}`, select: 'data', order: 'updated_at.desc', limit: 1 });
      const d = rows?.[0]?.data || {};
      const secs = new Map((d.sections || []).map((s) => [s.id, s.name]));
      const words = q.split(' ').filter((w) => w.length > 2);
      const hits = [];
      for (const e of d.entries || []) {
        const name = `${secs.get(e.section) ? `${secs.get(e.section)} › ` : ''}${e.name}`;
        const notes = (e.notes || []).filter((n) => n.text);
        const nameHit = words.length ? words.some((w) => norm(name).includes(w)) : true;
        const noteHits = words.length ? notes.filter((n) => words.some((w) => norm(n.text).includes(w))) : notes.slice(-3);
        if (nameHit || noteHits.length) hits.push(`${name}${e.owner === 'kami' ? ' (yours)' : ''}:\n${(nameHit ? notes.slice(-6) : noteHits.slice(-6)).map((n) => `  - ${clip(n.text.replace(/\s+/g, ' '), 300)}`).join('\n') || '  (no notes)'}`);
        if (hits.length >= 12) break;
      }
      return { ok: true, observed: hits.length ? clip(hits.join('\n'), 6000) : `No Variables chat matches “${step.q}”.` };
    }
    case 'read_memory': {
      const rows = await db.select('kami_memory', { user_id: `eq.${job.user_id}`, person: `eq.${job.user_id}`, kind: 'in.(trait,vital,month,pattern)', order: 'last_seen.desc', limit: 60, select: 'kind,text' });
      return { ok: true, observed: rows.length ? rows.map((r) => `[${r.kind}] ${r.text}`).join('\n') : 'Nothing archived yet.' };
    }
    case 'think': {
      const text = clip(step.text || '', 8000);
      if (!text.trim()) return { ok: false, observed: 'think needs text.' };
      if (step.artifact) {
        const title = clip(step.artifact, 80);
        return { ok: true, observed: `Kept “${title}” as an artifact of this job (step #${idx}).`, artifact: { title, where: `kami_steps #${idx}`, step: idx } };
      }
      return { ok: true, observed: 'Noted.' };
    }
    case 'add_task': {
      const cols = await db.select('path_columns', { user_id: `eq.${job.user_id}`, select: 'id,title', order: 'position.asc' });
      const col = bestByName(cols, step.column, (c) => c.title);
      if (!col) return { ok: false, observed: `No Path column like “${step.column}”. Columns: ${cols.map((c) => c.title).join(', ') || 'none'}.` };
      const title = clip(String(step.title || '').trim(), 300);
      if (!title) return { ok: false, observed: 'add_task needs a title.' };
      const id = stableUuid(`${job.id}:${idx}:task`);
      const last = await db.select('path_tasks', { column_id: `eq.${col.id}`, select: 'position', order: 'position.desc', limit: 1 });
      const row = { id, user_id: job.user_id, column_id: col.id, title, note: clip(step.note || '', 2000), done: false, position: (Number(last?.[0]?.position) || 0) + 1024 };
      const made = await db.insert('path_tasks', [row], { ignoreDuplicates: true, onConflict: 'id' });
      return { ok: true, observed: `${made?.length ? 'Added' : 'Already added earlier (not repeated):'} “${title}” to Path › ${col.title}.`, artifact: { title: `Path task: ${title}`, where: `path_tasks ${id}` }, write: true };
    }
    case 'note': {
      const text = String(step.text || '').trim();
      if (!text) return { ok: false, observed: 'note needs text.' };
      const nid = await postNote(db, job, idx, text);
      return { ok: true, observed: `Posted to Variables › Kami (note ${nid}).`, write: true };
    }
    case 'ask': {
      const q = clip(String(step.question || '').trim() || 'I need a decision from you to continue.', 1200);
      await postNote(db, job, idx, `${q}\n\n(Job: ${clip(job.goal, 120)} — answer me in Kami.)`);
      return { ok: true, observed: `Asked: ${q}`, status: 'waiting', next: 'Wait for the user’s answer' };
    }
    case 'finish': {
      const done = step.done !== false;
      const report = clip(String(step.report || (done ? 'Done.' : 'I couldn’t finish this.')), 3000);
      return { ok: true, observed: report, status: done ? 'done' : 'failed', report };
    }
    default:
      return { ok: false, observed: `“${verb}” isn’t a step I can run here. Use one of: ${STEP_VERBS.join(', ')}.` };
  }
}

/* ───────────────────────────── one tick of one job ───────────────────────────── */
async function stillRunning(db, job) {
  const r = await db.select('kami_jobs', { id: `eq.${job.id}`, select: 'status' });
  return r?.[0]?.status === 'running';
}
async function patchJob(db, job, patch, { guard = true } = {}) {
  const rows = await db.update('kami_jobs', guard ? { id: `eq.${job.id}`, status: 'eq.running' } : { id: `eq.${job.id}` }, patch);
  if (rows?.[0]) Object.assign(job, rows[0]);
  return !!rows?.length;
}
async function release(db, job, patch = {}) { await patchJob(db, job, { status: 'pending', heartbeat_at: null, ...patch }); }

/** Close a job: the closing report in the chat, and a kami_runs row. */
async function closeJob(db, job, status, report, idx) {
  const what = status === 'done' ? 'Done' : status === 'failed' ? 'Couldn’t finish' : 'Paused';
  const arts = (job.artifacts || []).map((a) => `• ${a.title}`).join('\n');
  await postNote(db, job, idx, `${what}: ${clip(job.goal, 160)}\n\n${report}${arts ? `\n\nMade:\n${arts}` : ''}`, 'end');
  await patchJob(db, job, { status, report, next_step: null, heartbeat_at: new Date().toISOString() });
  if (status === 'done' || status === 'failed') await db.insert('kami_runs', [{ job_id: job.id, harness_version: job.harness_version, outcome: status, notes: clip(report, 2000) }]).catch(() => {});
}

export async function tick(db, job, { keys, name, liveBlocks = {}, harnessVersion = HARNESS_BUILTIN, model, fetchImpl, now = () => new Date() } = {}) {
  job.name = name;
  let steps = await db.select('kami_steps', { job_id: `eq.${job.id}`, order: 'idx.asc' });
  let row = steps.at(-1);
  let tokens = 0, step;

  if (!steps.length) await postNote(db, job, 0, `On it: ${clip(job.goal, 300)}\nDone when: ${clip(job.acceptance, 300)}`, 'start');

  if (row && row.status === 'proposed') {
    // resume: a previous tick wrote the step but died before finishing it → run THAT step again (idempotent)
    step = row.action_json;
  } else {
    const real = steps.filter((s) => s.intent !== 'answer').length;
    if (real >= job.max_steps) { await closeJob(db, job, 'waiting', `I reached the step limit (${job.max_steps}) before the acceptance check was met. Tell me to continue (I can extend it) or to stop.`, steps.length); return { job: job.id, closed: 'step-limit' }; }
    if (job.spent_tokens >= job.budget_tokens) { await closeJob(db, job, 'waiting', `I used this job’s budget (${job.spent_tokens}/${job.budget_tokens} tokens). Give me more budget to continue, or tell me to stop.`, steps.length); return { job: job.id, closed: 'budget' }; }
    const t0 = Date.now();
    let reply;
    try {
      reply = await complete({ keys, system: stepSystem(name, liveBlocks), user: stepUser(job, steps, now()), fetchImpl, model });
    } catch (e) {
      const streak = (job.fail_streak || 0) + 1;
      if (e.kind === 'nokey' || streak >= MAX_FAIL_STREAK) {
        await patchJob(db, job, { fail_streak: streak, last_error: clip(e.message, 500) });
        await closeJob(db, job, e.kind === 'nokey' ? 'waiting' : 'failed', `The model didn’t answer (${clip(e.message, 200)}). ${e.kind === 'nokey' ? 'Add a key, then tell me to continue.' : 'I stopped after several tries.'}`, steps.length);
        return { job: job.id, closed: 'model' };
      }
      // back off and let a later tick try again; no step index is used up
      await release(db, job, { fail_streak: streak, last_error: clip(e.message, 500), next_wake_at: new Date(Date.now() + streak * 60_000).toISOString() });
      return { job: job.id, retry: e.message };
    }
    tokens = reply.tokens || 0;
    step = parseStep(reply.text);
    const idx = steps.length;
    if (!step) {
      await db.insert('kami_steps', [{ job_id: job.id, idx, intent: 'unreadable', action_json: { do: 'unreadable' }, result_json: { ok: false }, status: 'failed', observed: 'That reply was not one ```step block. Reply with exactly one.', tokens, ms: Date.now() - t0 }], { ignoreDuplicates: true, onConflict: 'job_id,idx' });
      await patchJob(db, job, { spent_tokens: job.spent_tokens + tokens, heartbeat_at: new Date().toISOString() });
      return { job: job.id, idx, unreadable: true };
    }
    const made = await db.insert('kami_steps', [{ job_id: job.id, idx, intent: clip(step.intent || step.do, 200), action_json: step, status: 'proposed', why: clip(step.why, 2000), predicted: clip(step.predicted, 1000), tokens, ms: Date.now() - t0 }], { ignoreDuplicates: true, onConflict: 'job_id,idx' });
    if (!made?.length) return { job: job.id, idx, lost: 'another tick owns this step' }; // never two owners of one idx
    row = made[0];
    await patchJob(db, job, { spent_tokens: job.spent_tokens + tokens, heartbeat_at: new Date().toISOString(), fail_streak: 0, last_error: null, next_step: clip(step.next_step, 500), why: clip(step.why, 2000), harness_version: harnessVersion });
  }

  // a cancel (or anything else) since the claim wins over the write
  if (!(await stillRunning(db, job))) return { job: job.id, idx: row.idx, stopped: true };

  const t1 = Date.now();
  let r;
  try { r = await perform(db, job, row.idx, step); }
  catch (e) { r = { ok: false, observed: `Error: ${clip(e.message, 400)}`, infra: true }; }
  await db.update('kami_steps', { id: `eq.${row.id}` }, { status: r.ok ? 'done' : 'failed', result_json: { ok: r.ok, ...(r.artifact ? { artifact: r.artifact } : {}) }, observed: clip(r.observed, 8000), ms: (row.ms || 0) + Date.now() - t1 });

  if (r.infra) { // the database or a network call failed: the step stays failed; try again later
    const streak = (job.fail_streak || 0) + 1;
    if (streak >= MAX_FAIL_STREAK) { await closeJob(db, job, 'failed', `Architect kept refusing my writes (${clip(r.observed, 200)}).`, row.idx + 1); return { job: job.id, closed: 'infra' }; }
    await release(db, job, { fail_streak: streak, last_error: clip(r.observed, 500), next_wake_at: new Date(Date.now() + streak * 60_000).toISOString() });
    return { job: job.id, idx: row.idx, retry: r.observed };
  }
  const artifacts = r.artifact ? [...(job.artifacts || []), r.artifact].slice(-60) : job.artifacts;
  if (r.artifact) await patchJob(db, job, { artifacts });

  if (r.status === 'done' || r.status === 'failed') { await closeJob(db, job, r.status, r.report, row.idx + 1); return { job: job.id, idx: row.idx, closed: r.status }; }
  if (r.status === 'waiting') { await patchJob(db, job, { status: 'waiting', next_step: r.next, heartbeat_at: new Date().toISOString() }); return { job: job.id, idx: row.idx, waiting: true }; }

  const n = steps.filter((s) => s.intent !== 'answer').length + 1;
  if (n % PROGRESS_EVERY === 0) await postNote(db, job, row.idx, `Step ${n} of ≤${job.max_steps} on “${clip(job.goal, 80)}”: ${clip(step.intent || step.do, 120)}. Next: ${clip(step.next_step || '…', 160)}`, 'p');
  await release(db, job);
  return { job: job.id, idx: row.idx, ok: r.ok };
}

/* ───────────────────────────── the scheduled entry point ───────────────────────────── */
async function userContext(db, userId, cache) {
  if (cache.has(userId)) return cache.get(userId);
  const [prefs, prof, live] = await Promise.all([
    db.select('architect_prefs', { user_id: `eq.${userId}`, select: 'data', limit: 1 }).catch(() => []),
    db.select('profiles', { id: `eq.${userId}`, select: 'username', limit: 1 }).catch(() => []),
    db.select('kami_harness', { user_id: `eq.${userId}`, status: 'eq.live', select: 'block,version,text' }).catch(() => []),
  ]);
  const kami = prefs?.[0]?.data?.kami || {};
  const nick = String(kami.nickname || '').trim();
  const u = prof?.[0]?.username || '';
  const liveBlocks = Object.fromEntries((live || []).map((b) => [b.block, b.text]));
  const ctx = {
    keys: kami.keys || [],
    name: nick || (u ? u[0].toUpperCase() + u.slice(1) : 'you'),
    liveBlocks,
    harnessVersion: live?.length ? live.map((b) => `${b.block}@${b.version}`).sort().join(',') : HARNESS_BUILTIN,
  };
  cache.set(userId, ctx);
  return ctx;
}

export async function runWorker({ db, owner = 'worker', limit = 4, model, fetchImpl, timeBudgetMs = TIME_BUDGET_MS, userId = null } = {}) {
  const started = Date.now();
  const jobs = userId ? await db.rpc('kami_claim_user', { u: userId, n: limit, owner }) : await db.rpc('kami_claim', { n: limit, owner });
  const out = [];
  const cache = new Map();
  for (const job of jobs || []) {
    if (Date.now() - started > timeBudgetMs) { await release(db, job).catch(() => {}); out.push({ job: job.id, deferred: true }); continue; }
    try {
      const ctx = await userContext(db, job.user_id, cache);
      out.push(await tick(db, job, { ...ctx, model, fetchImpl }));
    } catch (e) {
      out.push({ job: job.id, error: clip(e.message, 300) });
      await release(db, job, { last_error: clip(e.message, 500), next_wake_at: new Date(Date.now() + 60_000).toISOString() }).catch(() => {});
    }
  }
  return { claimed: (jobs || []).length, results: out, ms: Date.now() - started };
}

/* ───────────────────────────── auth + entry points (Dec 7) ─────────────────────────────
 * Contract — one of these, all three accepted, compared after trimming whitespace/quotes on BOTH sides:
 *   Authorization: Bearer <CRON_SECRET>      ·   x-cron-secret: <CRON_SECRET>   ·   ?secret=<CRON_SECRET>
 * GET  /api/kami-worker?health=1             no secret. Which env vars are set, a fingerprint of CRON_SECRET
 *                                            (first 8 hex of sha256) to compare with yours, last tick time.
 * POST /api/kami-worker?mine=1               Authorization: Bearer <your Supabase access token>. Runs ONE tick
 *                                            for your own jobs only. Needs no CRON_SECRET and no pg_cron.
 */
const PUBLISHABLE = 'sb_publishable_-i8zqVpYeHwlYgvo3Vx0Vg_dQ1NVwRn'; // same public key as config.js
const tidy = (v) => String(v ?? '').trim().replace(/^["']+|["']+$/g, '').trim();
const fp = (v) => (v ? createHash('sha256').update(v).digest('hex').slice(0, 8) : null);
function sameSecret(a, b) {
  const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest();
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0 && a.length === b.length;
}
function presented(req, url) {
  const auth = req.headers.get('authorization') || '';
  const m = auth.match(/^\s*bearer\s+(.+)$/i);
  if (m) return { via: 'bearer', value: tidy(m[1]) };
  if (req.headers.get('x-cron-secret')) return { via: 'x-cron-secret', value: tidy(req.headers.get('x-cron-secret')) };
  if (url.searchParams.get('secret')) return { via: 'query', value: tidy(url.searchParams.get('secret')) };
  return { via: 'none', value: '' };
}
const envOn = (k) => !!tidy(process.env[k]);
async function stampTick(db, via) {
  await db.update('kami_control', { id: 'eq.1' }, { last_tick_at: new Date().toISOString(), last_tick_via: via }).catch(() => {});
}
async function health() {
  const secret = tidy(process.env.CRON_SECRET), key = tidy(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const out = {
    ok: false, build: '2026-12-07',
    env: { CRON_SECRET: !!secret, SUPABASE_SERVICE_ROLE_KEY: !!key, SUPABASE_URL: envOn('SUPABASE_URL'), KAMI_OFF: envOn('KAMI_OFF') },
    cron_secret: secret ? { length: secret.length, sha256_8: fp(secret) } : null,
    model: 'No model env var: each job uses its owner’s own Kami keys (Settings › Kami, synced to architect_prefs.data.kami.keys).',
    problems: [],
  };
  if (!secret) out.problems.push('CRON_SECRET is not set on Vercel (or the site wasn’t redeployed after setting it).');
  if (!key) out.problems.push('SUPABASE_SERVICE_ROLE_KEY is not set on Vercel.');
  if (key) {
    try {
      const db = supabase({ url: tidy(process.env.SUPABASE_URL) || DEFAULT_URL, key });
      const [c] = await db.select('kami_control', { id: 'eq.1', select: '*' });
      out.paused = !!c?.paused; out.last_tick_at = c?.last_tick_at ?? null; out.last_tick_via = c?.last_tick_via ?? null;
      if (c && !('last_tick_at' in c)) out.problems.push('Run supabase/kami-life-dec07.sql (adds last_tick_at and kami_claim_user).');
      else if (!out.last_tick_at) out.problems.push('No tick has ever reached the worker — the schedule (pg_cron + pg_net) is not running.');
      else if (Date.now() - Date.parse(out.last_tick_at) > 10 * 60_000) out.problems.push(`The last tick was at ${out.last_tick_at} — the schedule has stopped.`);
      if (out.paused) out.problems.push('Kami is paused (kami_control.paused = true).');
    } catch (e) { out.problems.push(`The worker can’t read Supabase with its key: ${clip(e.message, 160)}`); }
  }
  if (out.env.KAMI_OFF) out.problems.push('KAMI_OFF is set on Vercel (kill switch).');
  out.ok = !out.problems.length;
  return out;
}
async function userOf(token) {
  const base = tidy(process.env.SUPABASE_URL) || DEFAULT_URL;
  const res = await fetch(`${base}/auth/v1/user`, { headers: { apikey: PUBLISHABLE, Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const u = await res.json().catch(() => null);
  return u?.id || null;
}

async function handler(req) {
  const url = new URL(req.url);
  if (url.searchParams.has('health')) return json(200, await health());
  if (/^(1|true|yes|on)$/i.test(tidy(process.env.KAMI_OFF))) return json(200, { paused: 'KAMI_OFF' });
  const key = tidy(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!key) return json(500, { error: 'Set SUPABASE_SERVICE_ROLE_KEY on Vercel first.' });
  const db = supabase({ url: tidy(process.env.SUPABASE_URL) || DEFAULT_URL, key });

  // manual tick: the signed-in user's own jobs, one tick, no CRON_SECRET involved
  if (url.searchParams.has('mine')) {
    if (req.method !== 'POST') return json(405, { error: 'Use POST.' });
    const p = presented(req, url);
    const userId = p.via === 'bearer' ? await userOf(p.value) : null;
    if (!userId) return json(401, { error: 'Sign in: send your Supabase access token as Authorization: Bearer <token>.' });
    try {
      const out = await runWorker({ db, owner: `manual-${userId.slice(0, 8)}`, userId });
      await stampTick(db, 'manual');
      return json(200, { mode: 'manual', user: userId, ...out });
    } catch (e) { return json(500, { error: clip(e.message, 300) }); }
  }

  const secret = tidy(process.env.CRON_SECRET);
  if (!secret) return json(500, { error: 'Set CRON_SECRET on Vercel first (then redeploy).' });
  const p = presented(req, url);
  if (!p.value || !sameSecret(p.value, secret)) {
    return json(401, {
      error: 'Not allowed.', got: p.via, got_length: p.value.length,
      expected: { length: secret.length, sha256_8: fp(secret) },
      hint: 'Send CRON_SECRET as Authorization: Bearer <s>, x-cron-secret: <s>, or ?secret=<s>. Compare: printf %s "<s>" | sha256sum | cut -c1-8',
    });
  }
  try {
    const out = await runWorker({ db, owner: `cron-${Math.random().toString(36).slice(2, 8)}` });
    await stampTick(db, `cron:${p.via}`);
    return json(200, { mode: 'cron', ...out });
  } catch (e) {
    return json(500, { error: clip(e.message, 300) });
  }
}

export const GET = handler;
export const POST = handler;
