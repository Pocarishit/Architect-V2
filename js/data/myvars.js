// Your Variables — one copy per account, the same in your personal and shared Space.
// Lives in `architect_variables` (one row per user, owner-only: nobody else can read it).
// Every Variables object you open shows *your* sections and entries; in the shared Space each
// person sees their own. Changes reach the other Space instantly (same tab) and your other devices
// within seconds (polled while the tab is visible).
// If the table hasn't been created yet it still works, kept in this browser only.
// Nov 18: the same row also carries your personal Fleeting Ideas (`ideas`), so an idea you drop in one
// Space is the same idea in the other. Subscribers get the keys that changed, so Variables doesn't
// repaint every time an idea glides.
import { api, configured } from './api.js';
import { store } from '../core/util.js';

const TABLE = 'architect_variables';
const POLL_MS = 15_000;
const SAVE_MS = 450;

let uidKey = null;     // whose data is loaded
let data = null;       // { sections, entries, rev }
let row = null;        // remote row { id, ... }
let remote = true;
let loading = null;
let timer = 0, poller = 0, dirty = false, saving = Promise.resolve();
// Nov 27 — 'loading' | 'ok' | 'error' (couldn't reach your account yet: retrying) | 'local' (no table).
// While it isn't 'ok', nothing is saved, so a failed load on one device can never overwrite (or duplicate)
// what your account already has.
let status = 'loading', retryT = 0, retryN = 0;
export const myVarsStatus = () => status;
const subs = new Set();
// Nov 30 — saving that can't lose edits:
//   · base: the copy your account last had that we know of (last read or last confirmed write). Before writing,
//     Architect checks the account still has that copy (compare-and-swap on updated_at). If another device or tab
//     wrote meanwhile, its changes are merged with yours (per section, chat and message) instead of overwritten.
//   · Edits not yet confirmed are marked "unsynced" in this device's copy, so a reload or a tab switch never
//     drops them: on the next load they're merged into your account's copy and sent.
//   · sync: 'saved' | 'saving' | 'retrying' | 'failed' — the Variables header shows it. Saved means the server
//     confirmed the write.
let base = null, inFlight = false;
let sync = { state: 'saved', fails: 0, at: 0 };
const syncSubs = new Set();
const setSync = (p) => { sync = { ...sync, ...p }; for (const fn of syncSubs) { try { fn(sync); } catch {} } };
export const myVarsSync = () => sync;
export function onMyVarsSync(fn) { syncSubs.add(fn); return () => syncSubs.delete(fn); }
const keepLocal = () => { try { store.set(localKey(), dirty ? { ...data, unsynced: true } : data); } catch {} };

const me = () => api.auth.current()?.user || null;
const localKey = () => `architect.myvars.${uidKey || 'anon'}`;
const missing = (e) => /relation .* does not exist|Could not find the table|42P01|PGRST205/i.test(`${e?.code || ''} ${e?.message || e || ''}`);
const emit = (keys = null) => { for (const fn of subs) { try { fn(data, keys); } catch {} } };

function reset() {
  past.length = 0; future.length = 0;
  clearTimeout(timer); clearInterval(poller);
  data = null; row = null; remote = true; loading = null; dirty = false; poller = 0;
  status = 'loading'; clearTimeout(retryT); retryN = 0;
  base = null; inFlight = false; sync = { state: 'saved', fails: 0, at: 0 };
}

// The newest row wins if an account ever ended up with more than one.
const pickRow = (rows) => (rows || []).slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))[0] || null;
// Nov 29c: edits kept on this device while your account was unreachable are newer than the account's copy:
// keep them and upload them, instead of letting the older account copy overwrite them.
function adopt(r, local) {
  const remoteD = r?.data ? normal(r.data) : null;
  const localD = local ? normal(local) : null;
  // Nov 30: edits this device never got confirmed are merged in (not compared by clock), so neither side's
  // changes are lost.
  if (localD && local.unsynced) { data = remoteD ? mergeVars(null, localD, remoteD) : localD; base = remoteD; dirty = true; return; }
  if (localD && (!remoteD || localD.rev > remoteD.rev)) { data = remoteD ? mergeVars(null, localD, remoteD) : localD; base = remoteD; dirty = true; return; }
  if (remoteD) { data = remoteD; base = remoteD; }
}

/* ---------------- merging two copies ---------------- */
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const idsOf = (list) => (list || []).map((x) => x?.id);
/** Three-way merge of lists of { id } items. base null = unknown: nothing counts as deleted (tombstones decide). */
function mergeList(b0, m0, t0, item, gone) {
  const B = new Map((b0 || []).map((x) => [x.id, x])), M = new Map((m0 || []).map((x) => [x.id, x])), T = new Map((t0 || []).map((x) => [x.id, x]));
  const known = !!b0;
  const pick = (id) => {
    const b = B.get(id), m = M.get(id), t = T.get(id);
    if (gone.has(id)) return null;
    if (m && t) return same(m, t) ? m : item(b, m, t);
    if (m) return known && b && same(b, m) ? null : m; // they deleted it: gone, unless you changed it since
    if (t) return known && b && same(b, t) ? null : t; // you deleted it: gone, unless they changed it since
    return null;
  };
  // order: yours if you reordered, otherwise theirs; anything only on the other side is appended
  const mineMoved = known && !same(idsOf(b0).filter((id) => M.has(id)), idsOf(m0).filter((id) => B.has(id)));
  const first = mineMoved ? m0 || [] : t0 || [], second = mineMoved ? t0 || [] : m0 || [];
  const out = [], seen = new Set();
  for (const x of [...first, ...second]) {
    if (!x?.id || seen.has(x.id)) continue;
    seen.add(x.id);
    const v = pick(x.id);
    if (v) out.push(v);
  }
  return out;
}
function mergeFields(b, m, t, deep = {}) {
  const out = { ...t };
  for (const k of new Set([...Object.keys(m || {}), ...Object.keys(t || {})])) {
    if (deep[k]) { out[k] = deep[k](b?.[k], m?.[k], t?.[k]); continue; }
    if (!b) { if (m && k in m) out[k] = m[k]; continue; } // no common copy: yours where you have it, theirs otherwise
    if (!same(b[k], m?.[k])) { if (m && k in m) out[k] = m[k]; else delete out[k]; } // you changed it → yours
  }
  return out;
}
/** Merge your copy (mine) with your account's newer copy (theirs), given the copy both started from (base). */
export function mergeVars(b, m, t) {
  const gone = new Set([...(m?.gone || []), ...(t?.gone || [])]);
  // something you brought back (undo) isn't gone for you
  for (const x of m?.sections || []) gone.delete(x.id);
  for (const e of m?.entries || []) { gone.delete(e.id); for (const n of e.notes || []) gone.delete(n.id); }
  // messages keep time order whichever side they came from
  const notes = (nb, nm, nt) => mergeList(nb || (b ? [] : null), nm, nt, (x, y) => y, gone).map((n, i) => [n, i]).sort((p, q) => ((p[0].ts || 0) - (q[0].ts || 0)) || p[1] - q[1]).map((x) => x[0]);
  const entry = (eb, em, et) => mergeFields(eb, em, et, { notes });
  const out = {
    sections: (m?.sections || t?.sections) ? mergeList(b?.sections, m?.sections, t?.sections, (x, y, z) => mergeFields(x, y, z), gone) : null,
    entries: mergeList(b?.entries, m?.entries, t?.entries, entry, gone),
    ideas: (m?.ideas || t?.ideas) ? mergeList(b?.ideas, m?.ideas, t?.ideas, (x, y) => y, new Set()) : null,
    vfree: b && same(b.vfree, m?.vfree) ? !!t?.vfree : !!m?.vfree,
    gone: [...new Set([...(m?.gone || []), ...(t?.gone || [])])].slice(-GONE_MAX),
    rev: Date.now(),
  };
  if (out.sections && !out.sections.length) out.sections = null;
  return out;
}
function scheduleRetry() {
  clearTimeout(retryT);
  const wait = [1500, 4000, 10_000, 20_000][Math.min(retryN++, 3)];
  retryT = setTimeout(async () => {
    if (!uidKey) return;
    try {
      const rows = await api.db.select(TABLE, { filters: { user_id: uidKey } });
      row = pickRow(rows);
      status = 'ok'; retryN = 0;
      // Reached your account: its data wins, unless you changed something meanwhile — then yours is saved.
      if (!dirty) { adopt(row, store.get(localKey(), null)); keepLocal(); }
      else if (row?.data) { const theirs = normal(row.data); data = mergeVars(null, data, theirs); base = theirs; keepLocal(); } // edits made while unreachable join your account's copy
      if (dirty) { clearTimeout(timer); timer = setTimeout(flush, 50); }
      emit();
    } catch { scheduleRetry(); emit(); }
  }, wait);
}

/** Load (once per account). Resolves to { data, fresh } — fresh: this account has never saved Variables. */
export function loadMyVars() {
  const id = me()?.id || null;
  if (uidKey !== id) { reset(); uidKey = id; }
  if (data) return Promise.resolve({ data, fresh: false });
  loading ||= (async () => {
    const local = store.get(localKey(), null);
    let fresh = false;
    try {
      const rows = await api.db.select(TABLE, id ? { filters: { user_id: id } } : {});
      row = pickRow(rows);
      adopt(row, local);
      if (!data) fresh = true;
      status = 'ok';
      if (dirty) { clearTimeout(timer); timer = setTimeout(flush, 50); }
    } catch (e) {
      if (!configured || missing(e)) { remote = false; status = 'local'; }
      else { status = 'error'; console.warn('Variables: your account couldn’t be reached yet — retrying', e); scheduleRetry(); }
      if (local) data = normal(local); else fresh = status === 'local';
    }
    data ||= { sections: null, entries: [], ideas: null, vfree: false, gone: [], rev: 0 };
    if (remote && !poller) {
      poller = setInterval(pull, POLL_MS);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });
      window.addEventListener('pagehide', flushNow);
      // Nov 30: back online (or Retry pressed) → send what's waiting now, not on the next timer
      window.addEventListener('architect:retry', () => { if (dirty || sync.state !== 'saved' || status === 'error') retryMyVars(); });
      let wasConn = api.offline?.state?.().conn;
      api.offline?.on?.((st) => { if (st.conn === 'online' && wasConn !== 'online' && (dirty || status === 'error')) retryMyVars(); wasConn = st.conn; });
    }
    loading = null;
    return { data, fresh };
  })();
  return loading;
}

const normal = (d) => ({
  sections: Array.isArray(d.sections) && d.sections.length ? d.sections : null,
  entries: Array.isArray(d.entries) ? d.entries : [],
  ideas: Array.isArray(d.ideas) ? d.ideas : null, // null: never saved (your old personal-Space ideas move in once)
  vfree: !!d.vfree, // Variables' object-level Free View is on (Nov 18)
  gone: Array.isArray(d.gone) ? d.gone : [], // ids you deleted (Nov 25): tombstones for shared categories
  rev: Number(d.rev) || 0,
});

/* Tombstones (Nov 25). Deleting a chat, a subsection or a note records its id on your account (not this
   device), so a shared copy can never bring it back — from any of your devices. Restoring it (undo)
   takes the id off again. */
const GONE_MAX = 4000;
function idsIn(d, withNotes = true) {
  const out = new Set();
  for (const s of d?.sections || []) if (s?.id) out.add(s.id);
  for (const e of d?.entries || []) {
    if (!e?.id) continue;
    out.add(e.id);
    if (withNotes) for (const n of e.notes || []) if (n?.id) out.add(n.id);
  }
  return out;
}
/** next.gone after an edit from prev to next: what disappeared is added, what came back is removed. */
export function nextGone(prev, next, gone = []) {
  const a = idsIn(prev), b = idsIn(next);
  const set = new Set(gone);
  for (const id of a) if (!b.has(id)) set.add(id);
  for (const id of b) set.delete(id);
  return [...set].slice(-GONE_MAX);
}

export const myVars = () => data;
export const myVarsRemote = () => remote;
export function onMyVars(fn) { subs.add(fn); return () => subs.delete(fn); }

/* Undo / redo (Nov 24): every change to your Variables (renames, colors, moves, resizes, reordering, Free View
   layouts, notes) can be stepped back with Ctrl/⌘+Z while you're in Variables — separately from the
   Blueprint's own undo. Changes that land within a moment of each other (a drag) undo together. */
const past = [], future = [];
let lastAt = 0, stepping = false;
const snapOf = (d) => ({ sections: d.sections, entries: d.entries, vfree: d.vfree });
function remember(patch) {
  const keys = Object.keys(patch);
  if (stepping || !data || keys.every((k) => k === 'ideas')) return;
  if (Date.now() - lastAt > 700 || !past.length) { past.push(snapOf(data)); if (past.length > 80) past.shift(); }
  lastAt = Date.now();
  future.length = 0;
}
function step(from, to) {
  if (!data || !from.length) return false;
  to.push(snapOf(data));
  const snap = from.pop();
  stepping = true;
  try { setMyVars(snap); } finally { stepping = false; }
  lastAt = 0;
  return true;
}
export const undoMyVars = () => step(past, future);
export const redoMyVars = () => step(future, past);
export const canUndoMyVars = () => past.length > 0;
export const canRedoMyVars = () => future.length > 0;

/** Replace (part of) your Variables. Every open Variables object repaints at once; the save is batched. */
export function setMyVars(patch) {
  if (!data) return;
  remember(patch);
  const touches = 'sections' in patch || 'entries' in patch;
  const gone = touches && !('gone' in patch) ? nextGone(data, { ...data, ...patch }, data.gone || []) : (patch.gone || data.gone || []);
  data = { ...data, ...patch, gone, rev: Date.now() };
  dirty = true;
  keepLocal();
  emit(Object.keys(patch));
  clearTimeout(timer);
  timer = setTimeout(flush, SAVE_MS);
  if (!remote) { const at = Date.now(); setTimeout(() => saved(true, at), 0); } // kept on this device only: nothing is waiting
}

/** Save now (Nov 26: a deletion must survive an immediate reload). */
export function flushMyVars() { clearTimeout(timer); return flush(); }

// Nov 29: save results, so an open chat can show a message as sending / not sent (with Retry).
const saveSubs = new Set();
export function onMyVarsSaved(fn) { saveSubs.add(fn); return () => saveSubs.delete(fn); }
const saved = (ok, at = Date.now()) => { for (const fn of saveSubs) { try { fn(ok, at); } catch {} } };
export const myVarsDirty = () => dirty;

let slowT = 0;
function flush() {
  if (!remote || !dirty) return saving;
  if (status !== 'ok') { clearTimeout(timer); timer = setTimeout(flush, 3000); if (sync.state === 'saved') setSync({ state: 'retrying' }); return saving; }
  saving = saving.then(write);
  return saving;
}
async function write() {
  if (!remote || !dirty || status !== 'ok') return;
  const at = Date.now(); // everything changed up to now is in this write
  dirty = false; inFlight = true;
  clearTimeout(slowT);
  // "Saving…" only when it takes a moment — a quick save shows nothing
  slowT = setTimeout(() => { if (inFlight) setSync({ state: sync.fails ? 'retrying' : 'saving' }); }, 900);
  try {
    for (let attempt = 0; ; attempt++) {
      const snapshot = data;
      if (!row) {
        // Never a second row for the same account: look again right before creating one.
        const again = await api.db.select(TABLE, { filters: { user_id: uidKey } }).catch(() => null);
        if (again === null) throw new Error('offline');
        row = pickRow(again);
        if (row?.data) { data = mergeVars(null, data, normal(row.data)); base = normal(row.data); continue; }
      }
      const ts = new Date().toISOString();
      if (row) {
        const okW = row.updated_at && api.db.updateIf
          ? await api.db.updateIf(TABLE, row.id, { data: snapshot, updated_at: ts }, { updated_at: row.updated_at })
          : (await api.db.update(TABLE, row.id, { data: snapshot, updated_at: ts }), true);
        if (!okW) {
          // someone else (another device or tab) saved first: merge their copy with yours, then try again
          if (attempt >= 4) throw new Error('conflict');
          const r = pickRow(await api.db.select(TABLE, { filters: { user_id: uidKey } }));
          if (!r) { row = null; continue; }
          row = r;
          const theirs = normal(r.data || {});
          data = mergeVars(base, data, theirs);
          base = theirs;
          keepLocal(); emit();
          continue;
        }
        row = { ...row, updated_at: ts };
      } else row = await api.db.insert(TABLE, { data: snapshot });
      base = snapshot;
      break;
    }
    inFlight = false; clearTimeout(slowT);
    if (!dirty) keepLocal(); // confirmed: this device's copy is no longer "unsynced"
    setSync({ state: dirty ? sync.state : 'saved', fails: 0, at: Date.now() });
    saved(true, at); // later edits report when their own write lands
  } catch (e) {
    inFlight = false; clearTimeout(slowT);
    if (missing(e)) { remote = false; saved(true, at); setSync({ state: 'saved', fails: 0 }); return; }
    dirty = true; keepLocal();
    const fails = sync.fails + 1;
    // retry on its own (4 s → 30 s); after a few tries say so plainly, with Retry — the edit stays here
    setSync({ state: fails >= 3 ? 'failed' : 'retrying', fails });
    clearTimeout(timer); timer = setTimeout(flush, Math.min(30_000, 4000 * 2 ** Math.min(fails - 1, 3)));
    saved(false, at);
  }
}
/** The Retry button: try again now. */
export function retryMyVars() {
  if (!uidKey) return Promise.resolve();
  if (status !== 'ok') { clearTimeout(retryT); retryN = 0; scheduleRetry(); setSync({ state: 'retrying' }); return Promise.resolve(); }
  dirty = dirty || sync.state !== 'saved';
  setSync({ state: 'saving' });
  clearTimeout(timer);
  return flush();
}
function flushNow() {
  if (!remote || !dirty || !row || status !== 'ok') return;
  keepLocal(); // if this last-moment write doesn't land, the next load still has it as unsynced
  try {
    const call = row.updated_at && api.db.updateIf
      ? api.db.updateIf(TABLE, row.id, { data, updated_at: new Date().toISOString() }, { updated_at: row.updated_at }, { keepalive: true })
      : api.db.update(TABLE, row.id, { data, updated_at: new Date().toISOString() }, { keepalive: true });
    Promise.resolve(call).catch(() => {});
  } catch {}
}


// Pick up edits made on your other devices.
const sameTime = (a, b) => !!a && !!b && (a === b || Date.parse(a) === Date.parse(b));
async function pull() {
  if (!remote || !data || dirty || inFlight || document.hidden || !uidKey || status !== 'ok') return;
  try {
    // Egress (Nov 22): ask "changed?" first; the whole row only comes down when it did.
    // Nov 30: compared as times — the server writes "+00:00" where this device wrote "Z", which used to look
    // like a change on every poll.
    if (row?.updated_at && api.mode !== 'local') {
      const st = await api.db.select(TABLE, { columns: 'updated_at', filters: { user_id: uidKey } });
      if (sameTime(st[0]?.updated_at, row.updated_at)) return;
    }
    const rows = await api.db.select(TABLE, { filters: { user_id: uidKey } });
    const r = pickRow(rows);
    if (!r?.data || dirty || inFlight) return;
    const changed = !sameTime(r.updated_at, row?.updated_at);
    row = r;
    const next = normal(r.data);
    // Nothing unsaved here, and your account changed since we last saw it: its copy is the newer one (no clock
    // comparison — another device's clock may be behind).
    if (changed || next.rev > (data.rev || 0)) { data = next; base = next; keepLocal(); emit(); }
  } catch {}
}

/** Your Variables as a data source (the same shape a shared category uses — data/varshare.js). */
export const myVarsSource = {
  foreign: false,
  get: () => data,
  set: (p) => setMyVars(p),
  on: (fn) => onMyVars(fn),
  load: () => loadMyVars(),
  undo: () => undoMyVars(),
  redo: () => redoMyVars(),
  canUndo: () => canUndoMyVars(),
  canRedo: () => canRedoMyVars(),
};
