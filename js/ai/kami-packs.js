// ARCHITECT — Kami's knowledge packs (Nov 30 v): feed Kami from inside Architect instead of the GitHub repo.
// Kami settings → Knowledge → Add knowledge: drop a .zip of lessons (like Kami_LLM.zip), .md / .txt files, or a
// .jsonl of {title, course, text}. Architect reads it in this browser, cuts it into passages, indexes it word by word
// and compresses it into one pack file. The pack is kept on this device (IndexedDB) and uploaded to your media
// storage, so your other devices download it once and search it offline. Nothing goes to GitHub.
import { api } from '../data/api.js';
import { getPref, setPref, loadPrefs } from '../data/prefs.js';
import { libTokens } from './kami-library.js';

const PREF = 'kamiPacks';
const enc = new TextEncoder();
const dec = new TextDecoder();
const tick = () => new Promise((r) => setTimeout(r, 0));

// ── compression (built into the browser) ──
async function pipe(bytes, stream) {
  const s = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(s).arrayBuffer());
}
const deflate = (b) => pipe(b, new CompressionStream('deflate-raw'));
const inflate = (b) => pipe(b, new DecompressionStream('deflate-raw'));

// ── reading what you drop in ──
async function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('That isn’t a zip file Architect can read.');
  const n = dv.getUint16(e + 10, true); let off = dv.getUint32(e + 16, true);
  if (off === 0xffffffff) throw new Error('This zip is too big (ZIP64). Split it into smaller zips.');
  const out = [];
  for (let k = 0; k < n && dv.getUint32(off, true) === 0x02014b50; k++) {
    const flags = dv.getUint16(off + 8, true), method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
    const nlen = dv.getUint16(off + 28, true), xlen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), lho = dv.getUint32(off + 42, true);
    const name = dec.decode(u8.subarray(off + 46, off + 46 + nlen));
    off += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || flags & 1 || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const data = u8.subarray(start, start + csize);
    out.push({ name, read: async () => dec.decode(method === 8 ? await inflate(data) : data) });
  }
  return out;
}
const cleanTitle = (s) => String(s || '').replace(/\.[a-z0-9]+$/i, '').replace(/^[A-Z]{1,6}-\d{2,5}\s*-\s*/, '').replace(/^[\d.\s]+/, '').trim();
function docsFromJson(text, fallbackCourse) {
  const rows = text.trim().startsWith('[') ? JSON.parse(text) : text.split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } });
  return rows.filter((d) => d && typeof d.text === 'string' && d.text.trim())
    .map((d, i) => ({ id: String(d.id || i + 1), title: cleanTitle(d.title) || d.title || `Lesson ${i + 1}`, course: d.course || fallbackCourse, text: d.text }));
}
function docFromText(name, text, fallbackCourse) {
  const parts = name.split('/');
  const file = parts.pop();
  const head = (text.match(/^#\s+(.+)$/m) || [])[1];
  return { id: file, title: cleanTitle(head) || cleanTitle(file) || file, course: parts.pop() || fallbackCourse, text };
}
/** Files (from an <input type=file>) → lessons: [{ id, title, course, text }] */
export async function readSources(files, packName, onStep = () => {}) {
  const entries = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) { onStep(`Opening ${f.name}…`); entries.push(...await unzip(await f.arrayBuffer())); }
    else entries.push({ name: f.name, read: () => f.text() });
  }
  const usable = entries.filter((e) => /\.(md|markdown|txt|jsonl|json)$/i.test(e.name));
  if (!usable.length) throw new Error('No .md, .txt, .json or .jsonl files in there.');
  // a .jsonl / .json index already holds every lesson (Kami_LLM.zip ships _KAMI.jsonl next to the .md copies)
  const json = usable.filter((e) => /\.(jsonl|json)$/i.test(e.name));
  const docs = [];
  if (json.length) for (const e of json) { onStep(`Reading ${e.name}…`); docs.push(...docsFromJson(await e.read(), packName)); }
  if (!docs.length) {
    let i = 0;
    for (const e of usable.filter((x) => !/\.(jsonl|json)$/i.test(x.name))) {
      const t = (await e.read()).trim();
      if (t) docs.push(docFromText(e.name, t, packName));
      if (++i % 200 === 0) { onStep(`Reading files… ${i}/${usable.length}`); await tick(); }
    }
  }
  if (!docs.length) throw new Error('Those files are empty.');
  return docs;
}

// ── building a pack (same method as kami-kb/BUILD-kami-kb.py) ──
function chunkDoc(text) {
  const out = []; let cur = '';
  const flush = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (let p of text.trim().split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean)) {
    if (p.startsWith('# ') && !cur) continue;
    while (p.length > 1800) {
      let cut = p.lastIndexOf('. ', 1500); cut = cut > 500 ? cut + 1 : 1500;
      if (cur && cur.length + cut > 1500) flush();
      cur += (cur ? ' ' : '') + p.slice(0, cut); flush(); p = p.slice(cut).trim();
    }
    if (cur.length + p.length > 1500 && cur) flush();
    cur += (cur ? '\n' : '') + p;
  }
  flush();
  return out;
}
function varint(n, out) { for (;;) { const b = n & 0x7f; n = Math.floor(n / 128); if (n) out.push(b | 0x80); else { out.push(b); return; } } }

/** Lessons → one pack file (Uint8Array). onStep(text, fraction) reports progress. */
export async function buildPack(name, docs, onStep = () => {}) {
  const chunks = []; const first = [];
  docs.forEach((d, di) => { first.push(chunks.length); for (const t of chunkDoc(d.text)) chunks.push([di, t]); });
  const N = chunks.length;
  if (!N) throw new Error('Nothing to index.');
  const tfs = new Array(N), lens = new Array(N), df = new Map();
  for (let i = 0; i < N; i++) {
    const [di, t] = chunks[i]; const title = docs[di].title;
    const tt = libTokens(`${title} ${title} ${t}`); const c = new Map();
    for (const w of tt) c.set(w, (c.get(w) || 0) + 1);
    tfs[i] = c; lens[i] = tt.length;
    for (const w of c.keys()) df.set(w, (df.get(w) || 0) + 1);
    if (i % 500 === 0) { onStep(`Indexing passages… ${i.toLocaleString()} / ${N.toLocaleString()}`, 0.1 + 0.5 * i / N); await tick(); }
  }
  const avg = lens.reduce((a, b) => a + b, 0) / N;
  const post = new Map();
  for (let i = 0; i < N; i++) {
    for (const [t, f] of tfs[i]) {
      const n = df.get(t);
      if ((N >= 50 && n < 2) || (N >= 20 && n > N * 0.25)) continue; // small packs keep every word
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      let l = post.get(t); if (!l) post.set(t, l = []);
      l.push([idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * lens[i] / avg)), i]);
    }
    tfs[i] = null;
  }
  onStep('Packing the index…', 0.65); await tick();
  const index = []; const terms = {};
  for (const t of [...post.keys()].sort()) {
    const lst = post.get(t).sort((a, b) => b[0] - a[0]).slice(0, 400).sort((a, b) => a[1] - b[1]);
    const one = []; let prev = 0;
    for (const [w, i] of lst) { varint(i - prev, one); one.push(Math.max(1, Math.min(255, Math.round(w * 20)))); prev = i; }
    terms[t] = [index.length, one.length]; for (const b of one) index.push(b);
  }
  const lib = []; const dmeta = []; let size = 0;
  for (let di = 0; di < docs.length; di++) {
    const d = docs[di]; const mine = [];
    for (let i = first[di]; i < N && chunks[i][0] === di; i++) mine.push(chunks[i][1]);
    if (!mine.length) { dmeta.push([d.id, d.title, d.course, -1, 0, 0]); continue; }
    const blk = await deflate(enc.encode(mine.join('\x00')));
    dmeta.push([d.id, d.title, d.course, first[di], size, blk.length]); lib.push(blk); size += blk.length;
    if (di % 300 === 0) { onStep(`Compressing lessons… ${di.toLocaleString()} / ${docs.length.toLocaleString()}`, 0.7 + 0.25 * di / docs.length); await tick(); }
  }
  const idx = new Uint8Array(index);
  const head = await deflate(enc.encode(JSON.stringify({ v: 1, name, n: N, docs: dmeta, terms, indexLen: idx.length, libLen: size })));
  // file: "KPK1" | head length (4 bytes) | head | index | lessons
  const out = new Uint8Array(8 + head.length + idx.length + size);
  out.set(enc.encode('KPK1'), 0); new DataView(out.buffer).setUint32(4, head.length, true);
  out.set(head, 8); out.set(idx, 8 + head.length);
  let at = 8 + head.length + idx.length; for (const b of lib) { out.set(b, at); at += b.length; }
  onStep('Done', 1);
  return { bytes: out, docs: docs.length, passages: N, courses: [...new Set(docs.map((d) => d.course))] };
}

// ── this device's copy (IndexedDB) ──
let dbP = null;
const db = () => (dbP ||= new Promise((res, rej) => {
  const r = indexedDB.open('architect-kami', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('packs');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
}));
async function idb(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const tx = d.transaction('packs', mode); const q = fn(tx.objectStore('packs')); tx.oncomplete = () => res(q?.result); tx.onerror = () => rej(tx.error); });
}
const idbGet = (id) => idb('readonly', (s) => s.get(id));
const idbPut = (id, v) => idb('readwrite', (s) => s.put(v, id));
const idbDel = (id) => idb('readwrite', (s) => s.delete(id));

// ── the list (your account, so every device sees it) ──
export async function listPacks() { await loadPrefs(); return getPref(PREF, []) || []; }
async function savePacks(list) { await setPref(PREF, list); loaded.clear(); }

/** Add knowledge: files → pack → this device + your storage. Returns the list entry. */
export async function addPack(files, name, onStep = () => {}) {
  name = String(name || '').trim() || cleanTitle(files[0]?.name) || 'Knowledge';
  onStep('Reading…', 0.02);
  const docs = await readSources(files, name, (t) => onStep(t, 0.05));
  const built = await buildPack(name, docs, onStep);
  const id = `kp_${Date.now().toString(36)}`;
  await idbPut(id, built.bytes);
  const entry = { id, name, docs: built.docs, passages: built.passages, courses: built.courses.slice(0, 20), bytes: built.bytes.length, on: true, at: Date.now(), path: null };
  onStep('Uploading so your other devices get it…', 0.97);
  try {
    if (built.bytes.length > (api.media?.maxBytes || 50 * 1024 * 1024)) throw new Error('too big');
    const up = await api.media.upload(new File([built.bytes], `${name.replace(/[^\w-]+/g, '_')}.kpk`, { type: 'application/octet-stream' }));
    entry.path = up.path;
  } catch { entry.path = null; } // still works on this device
  await savePacks([...(await listPacks()), entry]);
  return entry;
}
export async function setPackOn(id, on) { await savePacks((await listPacks()).map((p) => (p.id === id ? { ...p, on } : p))); }
export async function removePack(id) { await savePacks((await listPacks()).filter((p) => p.id !== id)); try { await idbDel(id); } catch {} }

// ── searching ──
const loaded = new Map();
async function bytesOf(p) {
  let b = await idbGet(p.id).catch(() => null);
  if (b) return b;
  if (!p.path) return null; // made on another device and never uploaded
  const url = (await api.media.sign([p.path]))[p.path];
  const res = await fetch(url);
  if (!res.ok) throw new Error(`pack ${res.status}`);
  b = new Uint8Array(await res.arrayBuffer());
  idbPut(p.id, b).catch(() => {});
  return b;
}
function openPack(p) {
  if (!loaded.has(p.id)) {
    const q = (async () => {
      const raw = await bytesOf(p);
      if (!raw) return null;
      const b = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      if (dec.decode(b.subarray(0, 4)) !== 'KPK1') return null;
      const hl = new DataView(b.buffer, b.byteOffset).getUint32(4, true);
      const head = JSON.parse(dec.decode(await inflate(b.subarray(8, 8 + hl))));
      const index = b.subarray(8 + hl, 8 + hl + head.indexLen);
      const lib = b.subarray(8 + hl + head.indexLen);
      const starts = head.docs.map((d, i) => [d[3], i]).filter((x) => x[0] >= 0);
      return { p, head, index, lib, starts, texts: new Map() };
    })();
    loaded.set(p.id, q); q.catch(() => loaded.delete(p.id));
  }
  return loaded.get(p.id);
}
function postings(bytes) {
  const out = []; let i = 0, id = 0;
  while (i < bytes.length) { let n = 0, sh = 0, b; do { b = bytes[i++]; n += (b & 0x7f) * 2 ** sh; sh += 7; } while (b & 0x80); id += n; out.push(id, bytes[i++]); }
  return out;
}
async function lesson(pk, di) {
  if (!pk.texts.has(di)) { const d = pk.head.docs[di]; pk.texts.set(di, inflate(pk.lib.subarray(d[4], d[4] + d[5])).then((b) => dec.decode(b).split('\x00'))); }
  return pk.texts.get(di);
}

/** Passages from your packs: [{ course, title, id, text, score, pack }] */
export async function searchPacks(terms, { k = 6, min = 12 } = {}) {
  let list; try { list = (await listPacks()).filter((p) => p.on !== false); } catch { return []; }
  if (!list.length || !terms.length) return [];
  const packs = (await Promise.all(list.map((p) => openPack(p).catch(() => null)))).filter(Boolean);
  const found = [];
  for (const pk of packs) {
    const score = new Map(), hits = new Map();
    for (const t of terms) {
      const e = pk.head.terms[t]; if (!e) continue;
      const l = postings(pk.index.subarray(e[0], e[0] + e[1]));
      for (let i = 0; i < l.length; i += 2) { score.set(l[i], (score.get(l[i]) || 0) + l[i + 1] / 20); hits.set(l[i], (hits.get(l[i]) || 0) + 1); }
    }
    const docOf = (id) => { const s = pk.starts; let lo = 0, hi = s.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m][0] <= id) lo = m; else hi = m - 1; } return s[lo]?.[1]; };
    const scale = 1 / Math.min(1, Math.log(1 + pk.head.n) / Math.log(30000)); // small packs score lower: lift them to the same scale
    const perDoc = new Map(); let n = 0;
    for (const [id, s0] of [...score].map(([id, s]) => [id, scale * s * (1 + 0.35 * ((hits.get(id) || 1) - 1))]).sort((a, b) => b[1] - a[1])) {
      if (s0 < min || n >= k) break;
      const di = docOf(id); if (di == null) continue;
      const c = perDoc.get(di) || 0; if (c >= 2) continue;
      perDoc.set(di, c + 1); n++;
      found.push({ pk, id, di, s: s0 });
    }
  }
  const texts = await Promise.all(found.map(async (x) => ((await lesson(x.pk, x.di))[x.id - x.pk.head.docs[x.di][3]] || '')));
  return found.map((x, i) => { const [id, title, course] = x.pk.head.docs[x.di]; return { course, title, id, text: texts[i], score: Math.round(x.s), pack: x.pk.p.name }; }).filter((x) => x.text);
}
