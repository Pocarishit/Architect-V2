// Dec 1o — Variables Libraries live in their own rows (architect_var_libs, supabase/dec01-libsplit.sql).
//
// A chat's Library (Zone Cubes) carries full copies of content and can be megabytes. Kept inside the one
// Variables row (and inside a shared category's row), every small edit rewrote and re-downloaded all of it,
// which stalled the database and made board and Path saves time out behind it.
//
// This sits under the data layer, so nothing else in the app changes shape:
//   · writing architect_variables / a shared Variables category: each big Library (> 16 KB) is saved to its own
//     row — only when it changed — and the Variables row keeps a marker { ext: 1, h, n } in its place;
//   · reading them: markers are swapped back for the Library (cached on this device; downloaded only when its
//     fingerprint changed).
// If the table isn't there yet (SQL not run), everything stays inline exactly as before.

const TABLE = 'architect_var_libs';
const INLINE_MAX = 16_000;            // small Libraries stay inline: not worth a row of their own
const hashes = new WeakMap();          // Library object → fingerprint
const mem = new Map();                 // `${owner}|${entry}` → { h, data }
const sent = new Map();                // `${owner}|${entry}` → fingerprint the server has
let off = false;                       // table missing → keep everything inline
const refused = new Map();             // `${owner}|${entry}` → fingerprint the server refused (kept inline, not retried)

const isMarker = (l) => !!l && typeof l === 'object' && l.ext === 1 && typeof l.h === 'string';
const missing = (e) => /PGRST205|PGRST202|42P01|Could not find the (table|function)|relation .* does not exist/i.test(`${e?.code || ''} ${e?.message || ''}`);

function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36) + str.length.toString(36);
}
function infoOf(lib) {
  let x = hashes.get(lib);
  if (!x) { const j = JSON.stringify(lib); x = { h: fnv(j), size: j.length }; hashes.set(lib, x); }
  return x;
}

/* ---------- a small cache on this device, so a reload doesn't download every Library again ---------- */
function idb(mode, fn) {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.open('architect-varlibs', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onerror = () => resolve(null);
      r.onsuccess = () => {
        try {
          const tx = r.result.transaction('kv', mode);
          const q = fn(tx.objectStore('kv'));
          tx.oncomplete = () => { resolve(q?.result ?? null); r.result.close(); };
          tx.onerror = tx.onabort = () => { resolve(null); r.result.close(); };
        } catch { resolve(null); }
      };
    } catch { resolve(null); }
  });
}
const idbGet = (k) => idb('readonly', (st) => st.get(k));
const idbPut = (k, v) => idb('readwrite', (st) => st.put(v, k));

export function wrapLibSplit(api) {
  if (api.mode === 'local' || !api.db || !api.rpc) return api;
  const db = api.db;
  const rpc = api.rpc.bind(api);
  const me = () => api.auth?.current?.()?.user?.id || null;

  async function put(owner, entryId, lib, h) {
    await rpc('var_lib_put', { k: owner, e: String(entryId), d: lib, hh: h });
    const k = `${owner}|${entryId}`;
    sent.set(k, h); mem.set(k, { h, data: lib });
    idbPut(k, { h, data: lib });
  }

  /** Big Libraries → their own rows; returns the data to write (markers in their place). */
  async function strip(owner, data) {
    if (off || !owner || !data || !Array.isArray(data.entries)) return data;
    let changed = false;
    const entries = [];
    for (const e of data.entries) {
      const lib = e?.library;
      if (!lib || typeof lib !== 'object') { entries.push(e); continue; }
      if (isMarker(lib)) { entries.push({ ...e, library: { ext: 1, h: lib.h, n: lib.n || 0 } }); changed = true; continue; } // never attached here: leave the server's copy alone
      const { h, size } = infoOf(lib);
      if (size <= INLINE_MAX) { entries.push(e); continue; }
      const k = `${owner}|${e.id}`;
      if (refused.get(k) === h) { entries.push(e); continue; }
      if (sent.get(k) !== h) {
        try { await put(owner, e.id, lib, h); }
        catch (err) {
          if (missing(err)) { off = true; return data; }
          // Dec 1p: a Library that can't be moved (no access yet, a hiccup) stays inline — the save itself
          // must never fail because of this layer. Not retried until the Library changes.
          refused.set(k, h); console.warn('[libsplit] kept inline:', k, err?.code || '', err?.message || err);
          entries.push(e); continue;
        }
      }
      entries.push({ ...e, library: { ext: 1, h, n: (lib.cubes || []).length } });
      changed = true;
    }
    return changed ? { ...data, entries } : data;
  }

  /** Markers → the Libraries (from memory, this device's cache, or the server — only what changed). */
  async function attach(owner, data) {
    if (!owner || !data || !Array.isArray(data.entries) || !data.entries.some((e) => isMarker(e?.library))) return data;
    const want = [];
    for (const e of data.entries) {
      if (!isMarker(e?.library)) continue;
      const k = `${owner}|${e.id}`;
      if (mem.get(k)?.h === e.library.h) continue;
      const local = await idbGet(k);
      if (local?.h === e.library.h) { mem.set(k, local); sent.set(k, local.h); continue; }
      want.push(String(e.id));
    }
    for (let i = 0; i < want.length; i += 40) {
      try {
        const rows = await db.select(TABLE, { columns: 'entry_id,h,data', filters: { owner_key: owner, entry_id: want.slice(i, i + 40) } });
        for (const r of rows || []) {
          const k = `${owner}|${r.entry_id}`;
          mem.set(k, { h: r.h, data: r.data }); sent.set(k, r.h);
          idbPut(k, { h: r.h, data: r.data });
        }
      } catch (err) { if (missing(err)) { off = true; break; } }
    }
    return {
      ...data,
      entries: data.entries.map((e) => {
        if (!isMarker(e?.library)) return e;
        const hit = mem.get(`${owner}|${e.id}`);
        if (!hit) return e; // couldn't get it: the marker stays (saves leave the server's copy alone)
        if (hit.data && typeof hit.data === 'object') hashes.set(hit.data, { h: hit.h, size: INLINE_MAX + 1 });
        return { ...e, library: hit.data };
      }),
    };
  }

  const ownerOfRow = (table, r) => (table === 'architect_variables' ? (r?.user_id ? `u:${r.user_id}` : null) : table === 'shared_items' ? (r?.id ? `s:${r.id}` : null) : null);
  const ownerOfWrite = (table, id) => (table === 'architect_variables' ? (me() ? `u:${me()}` : null) : table === 'shared_items' ? `s:${id}` : null);
  const ours = (table) => table === 'architect_variables' || table === 'shared_items';
  async function onRows(table, rows) {
    if (!ours(table) || !Array.isArray(rows)) return rows;
    return Promise.all(rows.map(async (r) => (r?.data?.entries ? { ...r, data: await attach(ownerOfRow(table, r), r.data) } : r)));
  }
  const leanPatch = async (table, id, patch) => (ours(table) && patch?.data?.entries ? { ...patch, data: await strip(ownerOfWrite(table, id), patch.data) } : patch);

  const wrapped = {
    ...db,
    async select(table, opts) { return onRows(table, await db.select(table, opts)); },
    async get(table, id, columns) { const r = await db.get(table, id, columns); return r && ours(table) ? (await onRows(table, [r]))[0] : r; },
    async update(table, id, patch, o) { return db.update(table, id, await leanPatch(table, id, patch), o); },
    async insert(table, rows) {
      if (!ours(table)) return db.insert(table, rows);
      const list = Array.isArray(rows) ? rows : [rows];
      // A new shared category's row doesn't exist yet, so its Libraries can't be filed under it: they go in
      // inline, and its next save moves them out.
      const lean = await Promise.all(list.map(async (r) => (r?.data?.entries && table === 'architect_variables' ? { ...r, data: await strip(ownerOfWrite(table), r.data) } : r)));
      const out = await db.insert(table, Array.isArray(rows) ? lean : lean[0]);
      return Array.isArray(out) ? onRows(table, out) : (out?.data?.entries ? (await onRows(table, [out]))[0] : out);
    },
  };
  if (db.updateIf) wrapped.updateIf = async (table, id, expect, patch) => db.updateIf(table, id, expect, await leanPatch(table, id, patch));
  api.db = wrapped;

  api.rpc = async (name, args = {}) => {
    if (name === 'myvars_patch' && Array.isArray(args.ent_up) && args.ent_up.length && me()) {
      const lean = await strip(`u:${me()}`, { entries: args.ent_up });
      args = { ...args, ent_up: lean.entries };
    }
    return rpc(name, args);
  };
  return api;
}
