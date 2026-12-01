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
const POLL_MS = 30_000; // Dec 1m (egress): 15 s → 30 s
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
// Nov 30 — the copy your account last confirmed (for merging when another device saved first), and how
// saving is going, for the app's status chip: { status, dirty, saving, failed }.
let base = null, inFlight = false, failedAt = 0;
const stateSubs = new Set();
export const myVarsSync = () => ({ status, loading: !!loading, dirty: dirty || inFlight, saving: inFlight, failed: !!failedAt });
export function onMyVarsSync(fn) { stateSubs.add(fn); return () => stateSubs.delete(fn); }
const emitSync = () => { const st = myVarsSync(); for (const fn of stateSubs) { try { fn(st); } catch {} } };

const me = () => api.auth.current()?.user || null;
const localKey = () => `architect.myvars.${uidKey || 'anon'}`;
/* Dec 1 — your unsaved Variables edits survive a reload even when they're big. They were kept in localStorage
   only, which silently refuses anything past ~5 MB — so a large Variables copy that hadn't reached your account
   yet could be lost on reload. Now, when localStorage can't hold it, it's kept in IndexedDB instead. */
function varsIdb(mode, fn) {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.open('architect-vars', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onerror = () => resolve(null);
      r.onsuccess = () => {
        try { const tx = r.result.transaction('kv', mode); const q = fn(tx.objectStore('kv')); tx.oncomplete = () => { resolve(q?.result ?? null); r.result.close(); }; tx.onerror = tx.onabort = () => { resolve(null); r.result.close(); }; }
        catch { resolve(null); }
      };
    } catch { resolve(null); }
  });
}
let bigT = 0, localT = 0, localD = null;
/* Dec 1j: every Variables change (each drag step, each idea bump) used to stringify the WHOLE Variables copy
   into localStorage right away, which froze the page on big copies. Now it's batched; leaving the page
   writes it at once so nothing is lost. */
function keepLocalSoon(d) {
  localD = d;
  if (localT) return;
  localT = setTimeout(() => { localT = 0; const x = localD; localD = null; if (x) keepLocal(x); }, 400);
}
function keepLocalNow() { if (!localT) return; clearTimeout(localT); localT = 0; const x = localD; localD = null; if (x) keepLocal(x); }
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', keepLocalNow);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keepLocalNow(); });
}
function keepLocal(d) {
  if (localT) { clearTimeout(localT); localT = 0; localD = null; } // a newer copy wins over a batched older one
  const k = localKey();
  let ok = false;
  try { localStorage.setItem(k, JSON.stringify(d)); ok = true; } catch {}
  clearTimeout(bigT);
  if (ok) { varsIdb('readwrite', (st) => st.delete(k)); return; }
  try { localStorage.removeItem(k); } catch {} // never leave an older copy behind to win on reload
  bigT = setTimeout(() => varsIdb('readwrite', (st) => st.put(d, k)), 200);
}
const readLocal = async () => store.get(localKey(), null) || (await varsIdb('readonly', (st) => st.get(localKey())));
const missing = (e) => /relation .* does not exist|Could not find the table|42P01|PGRST205/i.test(`${e?.code || ''} ${e?.message || e || ''}`);
const emit = (keys = null) => { for (const fn of subs) { try { fn(data, keys); } catch {} } emitSync(); };

function reset() {
  past.length = 0; future.length = 0;
  clearTimeout(timer); clearInterval(poller);
  data = null; row = null; remote = true; loading = null; dirty = false; poller = 0;
  status = 'loading'; clearTimeout(retryT); retryN = 0; base = null; inFlight = false; failedAt = 0;
}

// The newest row wins if an account ever ended up with more than one.
const pickRow = (rows) => (rows || []).slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))[0] || null;
// Nov 29c: edits kept on this device while your account was unreachable are newer than the account's copy:
// keep them and upload them, instead of letting the older account copy overwrite them.
function adopt(r, local) {
  const remoteD = r?.data ? normal(r.data) : null;
  const localD = local ? normal(local) : null;
  base = remoteD;
  // Nov 30: keep your unsaved edits *and* whatever your other devices saved meanwhile — merged, nothing dropped
  if (localD && (!remoteD || localD.rev > remoteD.rev)) { data = remoteD ? mergeVars(localD, remoteD, null) : localD; dirty = true; return; }
  if (remoteD) data = remoteD;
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
      if (!dirty) { adopt(row, await readLocal()); keepLocal(data); }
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
    const local = await readLocal();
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
    }
    loading = null;
    emitSync();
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
  keepLocalSoon(data);
  dirty = true;
  emit(Object.keys(patch));
  emitSync();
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
/* Nov 30 — three-way merge (yours, the account's, and the copy both started from) for when another device
   saved first. A change on one side wins; when both changed the same chat, yours wins but no note is lost
   (notes merge by id); anything deleted on either side stays deleted. */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function mergeList(L = [], R = [], B = [], gone, notes) {
  const lm = new Map(L.map((x) => [x.id, x])), rm = new Map(R.map((x) => [x.id, x])), bm = new Map((B || []).map((x) => [x.id, x]));
  const order = [...L.map((x) => x.id)];
  R.forEach((x, i) => { if (!lm.has(x.id)) { const prev = R[i - 1]?.id; const at = prev ? order.indexOf(prev) : -1; order.splice(at + 1, 0, x.id); } });
  const out = [];
  for (const id of order) {
    if (!id || gone.has(id)) continue;
    const l = lm.get(id), r = rm.get(id), b = bm.get(id);
    let v;
    if (l && r) v = same(l, b) ? r : same(r, b) ? l : l;
    else if (l) v = b && same(l, b) ? null : l;   // gone on the account and unchanged here → gone
    else v = b && same(r, b) ? null : r;          // deleted here and unchanged there → gone
    if (!v) continue;
    if (notes && l && r) {
      const seen = new Set(), all = [];
      for (const n of [...(l.notes || []), ...(r.notes || [])]) if (n?.id && !seen.has(n.id) && !gone.has(n.id)) { seen.add(n.id); all.push(n); }
      all.sort((a, b2) => (a.ts || 0) - (b2.ts || 0));
      v = { ...v, notes: all.slice(-600) };
    }
    out.push(v);
  }
  return out;
}
function mergeVars(L, R, B) {
  const gone = new Set([...(L.gone || []), ...(R.gone || [])]);
  const out = { ...R, ...L };
  for (const k of new Set([...Object.keys(L), ...Object.keys(R)])) {
    if (k === 'sections' || k === 'entries' || k === 'gone' || k === 'rev') continue;
    out[k] = B && same(L[k], B[k]) ? R[k] : L[k];
  }
  out.sections = L.sections || R.sections ? mergeList(L.sections || [], R.sections || [], B?.sections || [], gone, false) : null;
  if (out.sections && !out.sections.length) out.sections = null;
  out.entries = mergeList(L.entries || [], R.entries || [], B?.entries || [], gone, true);
  out.gone = [...gone].slice(-GONE_MAX);
  out.rev = Math.max(L.rev || 0, R.rev || 0, Date.now());
  return out;
}

/* Dec 1k — fast saves: send only what changed since the copy the account last confirmed (`base`): the
   top-level parts that changed and the chats/variables added, changed or removed — not every note you've ever
   written. Goes through myvars_patch (supabase/dec01-fastsave.sql). If another device saved first the server
   writes nothing and the full merge below runs as before; until the SQL is run this quietly does nothing. */
let fastVarsOff = false, baseSigsFor = null, baseSigs = null;
async function varsDelta(snapshot) {
  if (fastVarsOff || !base || !row?.id || !api.rpc || api.mode === 'local') return null;
  if (baseSigsFor !== base) { baseSigs = new Map((base.entries || []).map((e) => [e.id, JSON.stringify(e)])); baseSigsFor = base; }
  const keys = {};
  for (const k of new Set([...Object.keys(snapshot), ...Object.keys(base)])) {
    if (k === 'entries') continue;
    if (!same(snapshot[k], base[k])) keys[k] = snapshot[k] === undefined ? null : snapshot[k];
  }
  const ents = snapshot.entries || [];
  const seen = new Set(), entUp = [], entDel = [];
  for (const e of ents) { seen.add(e.id); if (baseSigs.get(e.id) !== JSON.stringify(e)) entUp.push(e); }
  for (const id of baseSigs.keys()) if (!seen.has(id)) entDel.push(id);
  const order = ents.map((e) => e.id).join('\n'), was = (base.entries || []).map((e) => e.id).join('\n');
  try {
    const ts = await api.rpc('myvars_patch', { r: row.id, expect: row.updated_at || null, keys, ent_up: entUp, ent_del: entDel, ent_ids: order !== was ? ents.map((e) => e.id) : null });
    return ts || 'conflict';
  } catch (e) {
    if (/PGRST202|Could not find the function/i.test(`${e?.code || ''} ${e?.message || ''}`)) { fastVarsOff = true; return null; }
    throw e;
  }
}

function flush() {
  if (!remote || !dirty) return saving;
  if (status !== 'ok') { clearTimeout(timer); timer = setTimeout(flush, 3000); emitSync(); return saving; }
  const at = Date.now(); // everything changed up to now is in this write
  dirty = false; inFlight = true; emitSync();
  saving = saving.then(async () => {
    let snapshot = data;
    try {
      if (!row) {
        // Never a second row for the same account: look again right before creating one.
        const again = await api.db.select(TABLE, { filters: { user_id: uidKey } }).catch(() => null);
        if (again === null) throw new Error('offline');
        row = pickRow(again);
        if (row?.data) snapshot = mergeVars(snapshot, normal(row.data), base);
      }
      const fastTs = row ? await varsDelta(snapshot) : null;
      if (fastTs && fastTs !== 'conflict') row = { ...row, updated_at: fastTs };
      else if (row && api.db.updateIf) {
        // write only over the version we last saw; if another device saved first, merge and try again
        for (let attempt = 0; ; attempt++) {
          const ts = new Date().toISOString();
          const wrote = await api.db.updateIf(TABLE, row.id, row.updated_at || null, { data: snapshot, updated_at: ts });
          if (wrote.length) { row = { ...row, updated_at: wrote[0].updated_at || ts }; break; }
          if (attempt >= 3) throw new Error('conflict');
          const rows = await api.db.select(TABLE, { filters: { user_id: uidKey } });
          const r = pickRow(rows);
          if (!r) { row = await api.db.insert(TABLE, { data: snapshot }); break; } // the row was removed: start it again
          snapshot = mergeVars(snapshot, normal(r.data || {}), base);
          row = r;
        }
      } else if (row) { const ts = new Date().toISOString(); await api.db.update(TABLE, row.id, { data: snapshot, updated_at: ts }); row = { ...row, updated_at: ts }; }
      else row = await api.db.insert(TABLE, { data: snapshot });
      base = snapshot;
      // what was merged in from the account shows here too (edits made during the write stay on top)
      if (snapshot !== data) { data = dirty ? mergeVars(data, snapshot, null) : snapshot; keepLocal(data); emit(); }
      failedAt = 0;
      saved(true, at); // only now — the account has it
    } catch (e) {
      if (missing(e)) { remote = false; saved(true, at); } else { dirty = true; failedAt = Date.now(); clearTimeout(timer); timer = setTimeout(flush, Math.min(30_000, 4000 * (1 + Math.floor((Date.now() - at) / 20_000)))); saved(false, at); }
    } finally { inFlight = false; emitSync(); }
  });
  return saving;
}
function flushNow() {
  if (!remote || !dirty || !row || status !== 'ok') return;
  // a keepalive request can't carry more than ~64 KB; bigger copies stay on this device and upload on next open
  const body = JSON.stringify({ data });
  if (body.length > 60_000) return;
  dirty = false;
  const at = Date.now();
  const go = api.db.updateIf ? api.db.updateIf(TABLE, row.id, row.updated_at || null, { data, updated_at: new Date().toISOString() }).then((w) => { if (!w.length) throw new Error('conflict'); }) : api.db.update(TABLE, row.id, { data, updated_at: new Date().toISOString() }, { keepalive: true });
  try { Promise.resolve(go).then(() => saved(true, at), () => { dirty = true; saved(false, at); }); } catch {}
}

// Pick up edits made on your other devices.
async function pull() {
  if (!remote || !data || dirty || document.hidden || !uidKey) return;
  try {
    // Egress (Nov 22): ask "changed?" first; the whole row only comes down when it did.
    if (row?.updated_at && api.mode !== 'local') {
      const st = await api.db.select(TABLE, { columns: 'updated_at', filters: { user_id: uidKey } });
      if (st[0]?.updated_at === row.updated_at) return;
    }
    const rows = await api.db.select(TABLE, { filters: { user_id: uidKey } });
    const r = pickRow(rows);
    if (!r?.data || dirty || inFlight) return;
    row = r;
    const next = normal(r.data);
    base = next;
    // Nov 30: the account's copy is the truth whenever nothing here is waiting to save
    if (!same(next, data)) { data = next; keepLocal(data); emit(); }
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
