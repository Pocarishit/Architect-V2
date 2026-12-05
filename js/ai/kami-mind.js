// ARCHITECT — Kami's mind (Dec 1): what Kami keeps about each person in your Space, on your account.
// Sections, per person:
//   · traits  — who they are: character, preferences, how they work, what drives them (stable, short lines)
//   · vital   — what Kami archived because it will still matter in a month: goals, decisions, commitments
//   · days    — one short summary per day: what moved on their Path, what you and Kami talked about,
//               what was said in Voice Chat
//   · months  — days older than ~6 weeks, folded into one paragraph per month
// Kami only keeps what is important and useful. Each night (the first time Architect opens on a new day) he
// reads the day's raw activity and conversations once, writes the summaries, pulls out any new traits or vital
// facts, and throws the raw material away. Greetings, small talk, repeats and anything already written in
// Architect itself never make it in. Everything lives in your private prefs row (synced to all your devices).
import { api } from '../data/api.js';
import { getPref, setPref, loadPrefs } from '../data/prefs.js';
import { getSettings } from './kami-brain.js';
import { syncMemory } from './kami-jobs.js';

const KEY = 'kamiMind';
const LIMITS = { vital: 80, traits: 30, days: 42, months: 18, rawLines: 80, line: 160, sum: 600 };
const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const meId = () => api.auth.current()?.user?.id || 'me';
const lread = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lwrite = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/* ---------------- storage ---------------- */
const empty = () => ({ v: 1, people: {}, raw: {}, months: {} });
let mem = null;
function blank(person) { return { name: person?.name || '', traits: [], vital: [], days: {} }; }
export function mind() {
  if (mem) return mem;
  const m = getPref(KEY, null);
  mem = m && m.v === 1 ? structuredClone(m) : empty();
  return mem;
}
let loaded = false, loadingMind = null;
/** Read Kami's mind from your account (once). Anything learned before it arrived is merged in, not lost. */
export function loadMind() {
  if (loaded) return Promise.resolve(mind());
  loadingMind ||= (async () => {
    await loadPrefs().catch(() => {});
    const local = mem;
    mem = null;
    const m = mind();
    if (local) mergeInto(m, local);
    migrate(m);
    loaded = true;
    if (local) save();
    return m;
  })();
  return loadingMind;
}
function mergeInto(m, local) {
  for (const [id, lp] of Object.entries(local.people || {})) {
    const p = (m.people[id] ||= blank(lp));
    for (const k of ['traits', 'vital']) for (const x of lp[k] || []) if (!p[k].some((y) => same(y.t, x.t))) p[k].push(x);
    Object.assign(p.days, lp.days || {});
  }
  for (const [day, d] of Object.entries(local.raw || {})) for (const [id, lines] of Object.entries(d.path || {})) {
    const l = (((m.raw[day] ||= { path: {} }).path)[id] ||= []);
    for (const x of lines) if (!l.includes(x)) l.push(x);
  }
}
let saveT = 0;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    if (!loaded) await loadMind(); // never write over your account's mind with a half-loaded copy
    setPref(KEY, mind()).catch(() => {});
    syncMemory(mind()); // Dec 6: kami_memory is the table of record; prefs stays the cache
    window.dispatchEvent(new CustomEvent('architect:kami-mind'));
  }, 1200);
}
export function person(id = meId(), name) {
  const m = mind();
  m.people[id] ||= blank({ name });
  if (name && m.people[id].name !== name) m.people[id].name = name;
  return m.people[id];
}

// Nov 30's archive (settings.memory) becomes the owner's "vital" section, once
function migrate(m) {
  if (m.migrated) return;
  const old = (getSettings().memory || []).filter((x) => x?.text);
  if (old.length) {
    const p = person(meId());
    for (const x of old) if (!p.vital.some((v) => same(v.t, x.text))) p.vital.push({ id: x.id || uid(), t: clip(x.text, 300), at: x.at || Date.now() });
  }
  m.migrated = 1;
  save();
}

/* ---------------- only what matters ---------------- */
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set('the a an and or of to in on for with is are was were be my me i you your it its at by as that this they he she we our his her them'.split(' '));
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
/** Two lines say the same thing (word overlap ≥ 70% of the shorter one). */
export function same(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return norm(a) === norm(b);
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size) >= 0.7;
}
const TRIVIA = /^(hi|hey|hello|yo|sup|thanks?|thank you|ok(ay)?|cool|nice|lol|lmao|haha|good (morning|night|evening)|bye|test(ing)?|sure|yes|no|yep|nope)\b[\s!.?]*$/i;
/** Is this worth keeping? Short, empty, small talk, or a passing mood → no. */
export function worthKeeping(text) {
  const t = String(text || '').trim();
  if (t.length < 10 || words(t).size < 2) return false;
  if (TRIVIA.test(t)) return false;
  if (/\b(right now|at the moment|today i feel|i'?m (tired|bored|hungry|sleepy))\b/i.test(t) && t.length < 60) return false;
  return true;
}

/** Keep a trait or a vital fact. A line that says the same as one already kept replaces it (newest wins). */
export function learn({ who = meId(), name, text, kind = 'vital' } = {}) {
  text = clip(text, 300);
  if (!worthKeeping(text)) return { ok: false, why: 'Not important enough to keep.' };
  const p = person(who, name);
  const list = kind === 'trait' ? p.traits : p.vital;
  const i = list.findIndex((x) => same(x.t, text));
  const item = { id: i >= 0 ? list[i].id : uid(), t: text, at: Date.now() };
  if (i >= 0) list.splice(i, 1);
  list.push(item);
  const cap = kind === 'trait' ? LIMITS.traits : LIMITS.vital;
  while (list.length > cap) list.shift(); // the oldest goes first
  save();
  return { ok: true, item, replaced: i >= 0 };
}
/** Erase the kept line closest to `text` (any person, any section). */
export function unlearn(text) {
  const m = mind();
  let best = null, s = 0;
  for (const [id, p] of Object.entries(m.people)) for (const kind of ['vital', 'traits']) for (const x of p[kind]) {
    const A = words(text), B = words(x.t); let n = 0; for (const w of A) if (B.has(w)) n++;
    const sc = A.size ? n / A.size : 0;
    if (sc > s) { s = sc; best = { id, kind, x }; }
  }
  if (!best || s < 0.4) return null;
  const list = m.people[best.id][best.kind];
  list.splice(list.indexOf(best.x), 1);
  save();
  return { ...best, restore: () => { m.people[best.id][best.kind].push(best.x); save(); } };
}
export function forgetItem(personId, kind, id) {
  const p = mind().people[personId];
  if (!p) return;
  p[kind] = (p[kind] || []).filter((x) => x.id !== id);
  save();
}

/* ---------------- the day's raw activity (Path) ---------------- */
function rawLine(day, who, line) {
  const m = mind();
  const d = (m.raw[day] ||= { path: {} });
  const l = (d.path[who] ||= []);
  line = clip(line, LIMITS.line);
  if (l.includes(line)) return;
  l.push(line);
  if (l.length > LIMITS.rawLines) l.splice(0, l.length - LIMITS.rawLines);
}

// Path: compare what's there now with the last look (kept on this device) → added / done / undone / moved / removed
const SNAP = () => `architect.kami.pathsnap.${meId()}`;
let scanning = null;
export function scanPath() {
  if (scanning) return scanning;
  scanning = (async () => {
    try {
      const [tasks, cols, people] = await Promise.all([
        api.db.select('path_tasks', { order: 'position.asc' }).catch(() => null),
        api.db.select('path_columns', { order: 'position.asc' }).catch(() => []),
        api.db.select('profiles', { limit: 200 }).catch(() => []),
      ]);
      if (!Array.isArray(tasks)) return;
      const names = new Map((people || []).map((p) => [p.id, p.username || p.name || p.display_name || '']));
      for (const [id, n] of names) if (n && mind().people[id]) mind().people[id].name = n;
      const colName = new Map((cols || []).map((c) => [c.id, c.name || c.title || 'Path']));
      const now = {};
      for (const t of tasks) {
        const title = clip(t.title || t.name || t.text || '', 120);
        if (!t.id || !title) continue;
        const done = !!(t.done || t.completed || t.checked || t.status === 'done');
        now[t.id] = { u: t.user_id || meId(), t: title, d: done ? 1 : 0, c: t.column_id || '' };
      }
      const prev = lread(SNAP(), null);
      lwrite(SNAP(), now);
      if (!prev) return; // the first look only sets the baseline
      const day = dayKey();
      const col = (c) => colName.get(c) || 'Path';
      for (const [id, x] of Object.entries(now)) {
        const p = prev[id];
        if (!p) rawLine(day, x.u, `added “${x.t}” to ${col(x.c)}`);
        else {
          if (!p.d && x.d) rawLine(day, x.u, `completed “${x.t}”`);
          else if (p.d && !x.d) rawLine(day, x.u, `reopened “${x.t}”`);
          if (p.c !== x.c) rawLine(day, x.u, `moved “${x.t}” to ${col(x.c)}`);
          if (p.t !== x.t) rawLine(day, x.u, `renamed “${p.t}” to “${x.t}”`);
        }
      }
      for (const [id, p] of Object.entries(prev)) if (!now[id]) rawLine(day, p.u, `removed “${p.t}”${p.d ? ' (it was done)' : ''}`);
      for (const [id, n] of names) if (mind().raw[day]?.path?.[id]) person(id, n);
      save();
    } catch {} finally { scanning = null; }
  })();
  return scanning;
}
let watching = false;
export function watchPath() {
  if (watching) return;
  watching = true;
  let t = 0;
  const soon = () => { clearTimeout(t); t = setTimeout(scanPath, 4000); };
  window.addEventListener('architect:paths-changed', soon);
  setInterval(() => { if (!document.hidden) scanPath(); }, 30 * 60_000); // Dec 1l (egress): changes still trigger it
  setTimeout(scanPath, 2500);
}

/* ---------------- the nightly digest ---------------- */
const DIGEST_SYSTEM = `You are the memory of Kami, the god of Architect. You read one day of raw material and keep only what is important and useful for the future. Rules:
- Keep: progress, decisions, commitments, deadlines, problems and their causes, plans that changed, wins, patterns worth noticing, what the person cares about.
- Drop: greetings, small talk, thanks, jokes, repeats, test messages, passing moods, and anything that only restates a task title without meaning.
- Write tight, factual, past-tense notes. No opinions, no advice, no flattery. Never invent.
- Traits: only durable facts about who a person is (how they work, what they value, preferences, recurring struggles) that this day clearly shows. Usually zero; at most 3.
- Vital: only facts that will still matter in a month (a goal set, a decision made, a commitment, an important date). Usually zero; at most 3.
- If a part has nothing worth keeping, leave it as "".
Reply with ONLY this JSON (no code fence):
{"path":{"<person name>":"<1-2 sentences>"},"talk":"<1-3 sentences>","voice":"<1-2 sentences>","traits":[{"who":"<person name>","text":"..."}],"vital":[{"who":"<person name>","text":"..."}]}`;

const DONE = () => `architect.kami.digested.${meId()}`;
export const VC_PENDING = (id = meId()) => `architect.vc.pending.${id}`;
const KAMI_LOG = (id = meId()) => `architect.kami.log.${id}`;

function materialFor(day) {
  const m = mind();
  const names = (id) => m.people[id]?.name || (id === meId() ? 'You' : 'Someone');
  const path = Object.entries(m.raw[day]?.path || {}).filter(([, l]) => l.length).map(([id, l]) => ({ id, name: names(id), lines: l }));
  const done = lread(DONE(), {});
  const inDay = (t) => t && dayKey(t) === day;
  const talk = done[`${day}:talk`] ? [] : (lread(KAMI_LOG(), []) || []).filter((x) => (x.role === 'user' || x.role === 'assistant') && inDay(x.at) && (x.role === 'assistant' || worthKeeping(x.content)))
    .map((x) => `${x.role === 'user' ? 'Them' : 'Kami'}: ${clip(x.content, 320)}`).slice(-60);
  const voice = (lread(VC_PENDING(), []) || []).filter((x) => inDay(x.ts)).map((x) => `→ ${x.toLabel || 'Space'}: ${clip(x.text, 280)}`).slice(-80);
  return { path, talk, voice };
}
/** Days with material still waiting (never today). */
export function pendingDays() {
  const today = dayKey();
  const days = new Set(Object.keys(mind().raw).filter((d) => d < today));
  const done = lread(DONE(), {});
  for (const x of lread(KAMI_LOG(), []) || []) if (x.at && (x.role === 'user' || x.role === 'assistant')) { const d = dayKey(x.at); if (d < today && !done[`${d}:talk`]) days.add(d); }
  for (const x of lread(VC_PENDING(), []) || []) if (x.ts) { const d = dayKey(x.ts); if (d < today) days.add(d); }
  return [...days].sort().slice(-10);
}
function parseJson(text) {
  const t = String(text || '').replace(/```(json)?/gi, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}
// no key / the model failed for days: a plain count is still better than losing the day
function plainSummary(lines) {
  const n = (re) => lines.filter((l) => re.test(l)).length;
  const done = lines.filter((l) => /^completed/.test(l)).map((l) => l.replace(/^completed /, '')).slice(0, 4);
  const parts = [];
  if (n(/^completed/)) parts.push(`completed ${n(/^completed/)}${done.length ? ` (${done.join(', ')})` : ''}`);
  if (n(/^added/)) parts.push(`added ${n(/^added/)}`);
  if (n(/^moved/)) parts.push(`moved ${n(/^moved/)}`);
  if (n(/^removed/)) parts.push(`removed ${n(/^removed/)}`);
  return parts.length ? `${parts.join(', ')[0].toUpperCase()}${parts.join(', ').slice(1)}.` : '';
}
function setDay(id, day, patch) {
  const p = person(id);
  const d = (p.days[day] ||= {});
  for (const [k, v] of Object.entries(patch)) {
    const s = clip(v, LIMITS.sum);
    if (!s) continue;
    d[k] = d[k] && !same(d[k], s) ? clip(`${d[k]} ${s}`, LIMITS.sum) : s;
  }
  if (!Object.keys(d).length) delete p.days[day];
}
function finishDay(day) {
  const m = mind();
  delete m.raw[day];
  const done = lread(DONE(), {}); done[`${day}:talk`] = 1;
  // keep the done-marks short
  for (const k of Object.keys(done)) if (k.slice(0, 10) < dayKey(Date.now() - 60 * 86400_000)) delete done[k];
  lwrite(DONE(), done);
  lwrite(VC_PENDING(), (lread(VC_PENDING(), []) || []).filter((x) => !x.ts || dayKey(x.ts) !== day));
}

let digesting = null;
/**
 * Summarise every finished day still waiting. `complete(system, messages)` is Kami's model call (any provider).
 * Runs quietly in the background; returns how many days it wrote.
 */
export function digest(complete) {
  if (digesting) return digesting;
  digesting = (async () => {
    let wrote = 0;
    try {
      for (const day of pendingDays()) {
        const mat = materialFor(day);
        if (!mat.path.length && !mat.talk.length && !mat.voice.length) { finishDay(day); continue; }
        const body = [
          `Day: ${day}`,
          mat.path.length ? `PATH ACTIVITY\n${mat.path.map((p) => `${p.name}:\n${p.lines.map((l) => `- ${l}`).join('\n')}`).join('\n')}` : 'PATH ACTIVITY: none',
          mat.talk.length ? `CONVERSATION WITH KAMI\n${mat.talk.join('\n')}` : 'CONVERSATION WITH KAMI: none',
          mat.voice.length ? `VOICE CHAT (messages sent)\n${mat.voice.join('\n')}` : 'VOICE CHAT: none',
        ].join('\n\n');
        let out = null;
        try { out = parseJson((await complete(DIGEST_SYSTEM, [{ role: 'user', content: body }])).text); } catch (e) {
          // no key, or every key resting: keep the material for later — but not past three days
          const age = (Date.now() - new Date(`${day}T12:00:00`).getTime()) / 86400_000;
          if (age < 3) break;
        }
        const byName = new Map(Object.entries(mind().people).map(([id, p]) => [norm(p.name), id]));
        const idOf = (name) => byName.get(norm(name)) || (/^(you|them|me|owner)$/i.test(String(name || '').trim()) ? meId() : null);
        if (out) {
          for (const p of mat.path) {
            const s = out.path?.[p.name] ?? Object.entries(out.path || {}).find(([k]) => norm(k) === norm(p.name))?.[1];
            setDay(p.id, day, { path: s || '' });
          }
          setDay(meId(), day, { talk: out.talk || '', voice: out.voice || '' });
          for (const x of (out.traits || []).slice(0, 3)) { const id = idOf(x.who); if (id) learn({ who: id, text: x.text, kind: 'trait' }); }
          for (const x of (out.vital || []).slice(0, 3)) { const id = idOf(x.who); if (id) learn({ who: id, text: x.text, kind: 'vital' }); }
        } else {
          for (const p of mat.path) setDay(p.id, day, { path: plainSummary(p.lines) });
          if (mat.voice.length) setDay(meId(), day, { voice: `${mat.voice.length} Voice Chat message${mat.voice.length === 1 ? '' : 's'} sent.` });
        }
        finishDay(day);
        wrote++;
      }
      roll();
      save();
    } catch {} finally { digesting = null; }
    return wrote;
  })();
  return digesting;
}
// days older than LIMITS.days fold into their month; old months drop off
function roll() {
  const m = mind();
  const cutoff = dayKey(Date.now() - LIMITS.days * 86400_000);
  for (const p of Object.values(m.people)) {
    p.months ||= {};
    for (const day of Object.keys(p.days).sort()) {
      if (day >= cutoff) continue;
      const mo = day.slice(0, 7), d = p.days[day];
      const line = [d.path, d.talk, d.voice].filter(Boolean).map((s) => s.split(/(?<=\.)\s/)[0]).join(' ');
      if (line) p.months[mo] = clip(`${p.months[mo] ? `${p.months[mo]} ` : ''}${day.slice(8)}: ${line}`, 1200);
      delete p.days[day];
    }
    const mos = Object.keys(p.months).sort();
    while (mos.length > LIMITS.months) delete p.months[mos.shift()];
  }
  // raw material older than a week with no model to read it: drop it
  for (const day of Object.keys(m.raw)) if (day < dayKey(Date.now() - 7 * 86400_000)) delete m.raw[day];
}

/* ---------------- what Kami reads (his prompt) ---------------- */
const fmtDay = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
/** The memory block for Kami's system prompt — the owner in full, everyone else briefly. */
export function mindPrompt(name) {
  const m = mind();
  const me = meId();
  const p = m.people[me] || blank();
  const out = [];
  out.push(`# Your memory of ${name}\nYou keep this yourself. Use it the way someone who knows ${name} well would: let it shape your answer, don't recite it.`);
  if (p.traits.length) out.push(`Who ${name} is:\n${p.traits.map((x) => `- ${x.t}`).join('\n')}`);
  if (p.vital.length) out.push(`Archived (vital):\n${p.vital.slice(-40).map((x) => `- ${x.t}`).join('\n')}`);
  const days = Object.keys(p.days).sort().slice(-7).reverse();
  if (days.length) out.push(`Recent days:\n${days.map((d) => { const x = p.days[d]; return `- ${fmtDay(d)}: ${[x.path && `Path — ${x.path}`, x.talk && `With you — ${x.talk}`, x.voice && `Voice Chat — ${x.voice}`].filter(Boolean).join(' · ')}`; }).join('\n')}`);
  const today = m.raw[dayKey()]?.path?.[me] || [];
  if (today.length) out.push(`Today so far on ${name}'s Path:\n${today.slice(-12).map((l) => `- ${l}`).join('\n')}`);
  const mos = Object.keys(p.months || {}).sort().slice(-2);
  if (mos.length) out.push(`Earlier:\n${mos.map((mo) => `- ${mo}: ${p.months[mo]}`).join('\n')}`);
  const others = Object.entries(m.people).filter(([id]) => id !== me).slice(0, 12);
  if (others.length) {
    out.push(`Others in the Space:\n${others.map(([id, o]) => {
      const last = Object.keys(o.days).sort().pop();
      const todayL = m.raw[dayKey()]?.path?.[id] || [];
      const bits = [o.traits.slice(-3).map((x) => x.t).join('; '), last && o.days[last].path ? `${fmtDay(last)}: ${o.days[last].path}` : '', todayL.length ? `today: ${todayL.slice(-4).join('; ')}` : ''].filter(Boolean);
      return `- ${o.name || 'Someone'}${bits.length ? ` — ${bits.join(' · ')}` : ''}`;
    }).join('\n')}`);
  }
  return out.length > 1 ? out.join('\n\n') : '';
}

/** For settings: the sections, sizes. */
export function mindStats() {
  const m = mind();
  const p = m.people[meId()] || blank();
  return {
    traits: p.traits, vital: p.vital, days: Object.keys(p.days).length, months: Object.keys(p.months || {}).length,
    people: Object.keys(m.people).length, bytes: JSON.stringify(m).length, waiting: pendingDays().length,
  };
}
export const myId = meId;
