// ARCHITECT — Kami's commissions (Dec 6 · Living Purpose, Phase 0), the browser side.
// A commission is a unit of work Kami carries on the server (api/kami-worker.js) while Architect is closed:
// goal + acceptance check + budget. Its steps, reasons and results live in Supabase (supabase/kami-life.sql);
// progress and the closing report arrive as bubbles in Variables › Kami. This module creates, cancels, answers
// and extends jobs, and gives Kami's prompt a short view of what is in flight.
import { api } from '../data/api.js';
import { store } from '../core/util.js';

const ACTIVE = ['pending', 'running', 'waiting'];
let cache = { at: 0, jobs: [] };
const live = () => api.mode !== 'local' && !!api.rpc;
const meId = () => api.auth.current()?.user?.id || null;
const missing = (e) => /relation .* does not exist|Could not find the (table|function)|42P01|42883|PGRST20[25]/i.test(`${e?.code || ''} ${e?.message || e || ''}`);
const SETUP = 'Kami’s server life isn’t set up yet — run supabase/kami-life.sql and add the worker (see UPDATES-dec06b.md).';

export async function listJobs({ all = false, limit = 12 } = {}) {
  if (!live() || !meId()) return [];
  try {
    const rows = await api.db.select('kami_jobs', {
      columns: 'id,goal,acceptance,status,spent_tokens,budget_tokens,next_step,report,created_at,started_at,heartbeat_at,last_error',
      filters: all ? { user_id: meId() } : { user_id: meId(), status: ACTIVE },
      order: 'created_at.desc', limit,
    });
    cache = { at: Date.now(), jobs: rows || [] };
    return cache.jobs;
  } catch (e) { if (missing(e)) cache = { at: Date.now(), jobs: [] }; return cache.jobs; }
}
/** Refresh the cache now and then (the prompt reads it synchronously). */
export function refreshJobs(maxAgeMs = 30_000) { if (Date.now() - cache.at > maxAgeMs) return listJobs(); return Promise.resolve(cache.jobs); }

/** Find a job by a few words of its goal (or the only active one). */
export async function findJob(words) {
  const jobs = await listJobs({ all: true, limit: 30 });
  const w = String(words || '').toLowerCase().trim();
  if (!w) { const act = jobs.filter((j) => ACTIVE.includes(j.status)); return act.length === 1 ? act[0] : jobs.find((j) => j.status === 'waiting') || null; }
  return jobs.find((j) => j.id === w || j.id.startsWith(w)) || jobs.find((j) => j.goal.toLowerCase().includes(w)) || null;
}

export async function commission({ goal, acceptance, budget, maxSteps } = {}) {
  goal = String(goal || '').trim(); acceptance = String(acceptance || '').trim();
  if (!goal) throw new Error('A commission needs a goal.');
  // spec §2: without an observable check it isn't assignable yet
  if (!acceptance) throw new Error('A commission needs an acceptance check — how anyone can tell it’s done. Ask for one.');
  if (!live()) throw new Error('Commissions need your account (Supabase), not Local mode.');
  let tz = 'UTC'; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch {}
  const row = { goal: goal.slice(0, 1000), acceptance: acceptance.slice(0, 1000), tz };
  if (budget) row.budget_tokens = Math.max(1000, Math.min(2_000_000, Math.round(Number(budget)) || 80_000));
  if (maxSteps) row.max_steps = Math.max(1, Math.min(200, Math.round(Number(maxSteps)) || 60));
  try {
    const made = await api.db.insert('kami_jobs', row);
    cache.at = 0;
    return made;
  } catch (e) { throw new Error(missing(e) ? SETUP : e?.message || String(e)); }
}

const call = async (fn, args) => { try { return await api.rpc(fn, args); } catch (e) { throw new Error(missing(e) ? SETUP : e?.message || String(e)); } };
export const cancelJob = async (id) => { const ok = await call('kami_cancel', { j: id }); cache.at = 0; return ok; };
export const reopenJob = async (id) => { const ok = await call('kami_reopen', { j: id }); cache.at = 0; return ok; };
export const answerJob = async (id, text) => { const ok = await call('kami_answer', { j: id, answer: String(text || '').slice(0, 4000) }); cache.at = 0; return ok; };
export const unanswerJob = async (id) => { const ok = await call('kami_unanswer', { j: id }); cache.at = 0; return ok; };
export const extendJob = async (id, extra) => { const b = await call('kami_extend', { j: id, extra: Math.round(Number(extra) || 0) }); cache.at = 0; return b; };

/** For the system prompt: what Kami is carrying right now (synchronous; from the last refresh). */
export function jobsPrompt() {
  const act = cache.jobs.filter((j) => ACTIVE.includes(j.status));
  if (!act.length) return '';
  const line = (j) => `- [${j.status}${j.status === 'waiting' ? ' — needs the user' : ''}] ${j.goal} · done when: ${j.acceptance} · ${j.spent_tokens}/${j.budget_tokens} tokens${j.next_step ? ` · next: ${j.next_step}` : ''} (id ${j.id.slice(0, 8)})`;
  return `# Your commissions in flight (they run on the server; reports arrive in Variables › Kami)\n${act.map(line).join('\n')}\n`;
}

/** The memory table mirrors kami-mind (prefs stays the cache). */
export async function syncMemory(mind) {
  if (!live() || !meId() || !mind?.people) return;
  const rows = [];
  for (const [person, p] of Object.entries(mind.people)) {
    for (const x of p.traits || []) rows.push({ person, kind: 'trait', key: x.id, text: x.t, at: x.at });
    for (const x of p.vital || []) rows.push({ person, kind: 'vital', key: x.id, text: x.t, at: x.at });
    for (const [day, d] of Object.entries(p.days || {})) {
      const t = [d.path && `Path — ${d.path}`, d.talk && `With you — ${d.talk}`, d.voice && `Voice Chat — ${d.voice}`].filter(Boolean).join(' · ');
      if (t) rows.push({ person, kind: 'day', key: day, text: t });
    }
    for (const [mo, t] of Object.entries(p.months || {})) if (t) rows.push({ person, kind: 'month', key: mo, text: String(t) });
  }
  try { await api.rpc('kami_memory_sync', { rows }); } catch { /* not set up yet: prefs alone, as before */ }
}

/* ── Dec 7: make a silent worker visible ─────────────────────────────────────────────────────────────────── */
const STALL_MS = 10 * 60_000;
const ago = (t) => { const m = Math.round((Date.now() - Date.parse(t)) / 60_000); return m < 60 ? `${m} min` : `${Math.round(m / 60)} h`; };
let wcache = { at: 0, v: null };
/** null when everything is fine; otherwise { text, problems[], health } for the Variables › Kami banner. */
export async function workerStatus({ fresh = false } = {}) {
  if (!fresh && Date.now() - wcache.at < 60_000) return wcache.v;
  const jobs = await listJobs();
  const stuck = jobs.filter((j) => (j.status === 'pending' || j.status === 'running')
    && Date.now() - Date.parse(j.heartbeat_at || j.created_at) > STALL_MS);
  let v = null;
  if (stuck.length) {
    const j = stuck[stuck.length - 1];
    let health = null, problems = [];
    try {
      const r = await fetch('/api/kami-worker?health=1', { cache: 'no-store' });
      if (r.status === 404) problems = ['The worker isn’t deployed (api/kami-worker.js → 404).'];
      else { health = await r.json().catch(() => null); problems = health?.problems || [`The worker answered HTTP ${r.status}.`]; }
    } catch { problems = ['Couldn’t reach /api/kami-worker.']; }
    const what = j.heartbeat_at ? `no tick for ${ago(j.heartbeat_at)}` : `no tick yet — queued ${ago(j.created_at)} ago`;
    v = { text: `Waiting for the worker — ${what} (“${j.goal.slice(0, 80)}”${stuck.length > 1 ? ` +${stuck.length - 1} more` : ''}).`, problems, health };
  }
  wcache = { at: Date.now(), v };
  return v;
}
/** Run ONE tick of your own jobs now (no CRON_SECRET, no pg_cron). */
export async function tickNow() {
  const token = (await api.live?.token?.().catch(() => null)) || store.get('architect.sb.session')?.access_token;
  if (!token) throw new Error('Sign in first.');
  const r = await fetch('/api/kami-worker?mine=1', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  const body = await r.json().catch(() => ({}));
  wcache.at = 0; cache.at = 0;
  if (!r.ok) throw new Error(body.error || `HTTP ${r.status}`);
  return body;
}
