// ARCHITECT — Kami's library (Nov 30): the Kami_LLM pack — 5,333 lessons across Business Mastery, Hero Rants,
// Profit Systems, AI Automation, AI Creative, Trading, Crypto, Health & Fitness, Strategic Marketing, E-commerce —
// cut into ~34,000 passages, indexed word by word and compressed (kami-kb/, built by kami-kb/BUILD-kami-kb.py).
// A question reads only the index entries for its words and the handful of passages that match best, so the whole
// library is searchable without ever downloading it.
import { searchPacks } from './kami-packs.js';
const BASE = new URL('../../kami-kb/', import.meta.url).href;
const STOP = new Set('the a an and or of to in on for with is are was were be been being my me i you your what whats which who when where how why do does did can could should would about from this that these those it its at by as have has had any all some there their them they our we us he she his her him so if but not no just like get got will one up out more then than also into very really because there here thats dont im youre theyre were going go know think want people thing things lot way make made yeah okay right well now even much'.split(' '));
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\x00-\x7f]/g, '').replace(/'/g, '');
function stem(w) {
  for (const suf of ['ingly', 'edly', 'ing', 'ed', 'es', 's', 'ly']) if (w.endsWith(suf) && w.length - suf.length >= 3) return w.slice(0, -suf.length);
  return w;
}
// Nov 30 (w): what people say → what the lessons say. Phrases are joined first, then each word brings its kin.
const PHRASES = [[/\b(burn(?:t|ed|ing)?\s*out|burnt|burned out)\b/g, 'burnout'], [/\bworn\s*out\b/g, 'exhausted'], [/\bgive\s*up\b/g, 'quit'], [/\bside\s*hustle\b/g, 'business'], [/\bput(?:ting)?\s*off\b/g, 'procrastinate']];
const KIN_WORDS = [
  ['burnout', 'burnt', 'exhausted', 'tired', 'rest', 'recovery'], ['tired', 'exhausted', 'energy', 'sleep'], ['exhausted', 'tired', 'burnout'],
  ['lazy', 'procrastination', 'procrastinate', 'discipline'], ['procrastinate', 'procrastination', 'procrastinating', 'lazy', 'distraction', 'discipline'],
  ['procrastination', 'procrastinate', 'lazy', 'discipline'], ['motivation', 'motivated', 'discipline'], ['unmotivated', 'motivation', 'discipline'],
  ['quit', 'quitting', 'persevere'], ['depressed', 'depression', 'sad', 'lonely'], ['sad', 'depressed'], ['stress', 'stressed', 'anxiety', 'pressure'],
  ['anxious', 'anxiety', 'stress', 'fear'], ['fear', 'scared', 'courage'], ['money', 'cash', 'income'], ['broke', 'money', 'poor'],
  ['clients', 'client', 'customers', 'prospects'], ['customers', 'clients'], ['sell', 'sales', 'closing'], ['sales', 'sell', 'closing'],
  ['focus', 'distraction', 'attention'], ['gym', 'workout', 'training'], ['workout', 'gym', 'training'], ['diet', 'eating', 'food', 'nutrition'], ['fat', 'weight', 'diet'],
];
const KIN = {};
for (const [k, ...rest] of KIN_WORDS) KIN[stem(k)] = [...new Set([k, ...rest].map(stem))];
// words about asking, not about the subject ("what does the Kami LLM say about…")
const QUERY_STOP = new Set(['kami', 'llm', 'library', 'lesson', 'lesson', 'teach', 'say', 'said', 'tell', 'hello', 'hi', 'hey', 'yo', 'sup', 'please', 'explain', 'mean', 'means', 'feel', 'handle', 'deal', 'keep', 'help', 'need', 'give', 'show', 'something', 'anything', 'architect', 'thank', 'thanks'].map(stem));
export function queryTerms(question) {
  let q = norm(question);
  for (const [re, to] of PHRASES) q = q.replace(re, to);
  const base = libTokens(q).filter((w) => !QUERY_STOP.has(w));
  const out = [];
  for (const w of base) { out.push(w); for (const k of KIN[w] || KIN[`${w}e`] || []) out.push(k); }
  return [...new Set(out)].slice(0, 32);
}
export const libTokens = (s) => (norm(s).match(/[a-z0-9]+/g) || []).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

// Nov 30 (s): v4 — compressed and cut into ~1 MB files (GitHub's web uploader refused the big ones): meta.bin, index-N.bin
// and lib-N.bin. Each lesson's passages are one deflate block; Kami reads just the bytes he needs with HTTP range requests.
async function inflate(bytes, json = false) {
  if (json && bytes[0] === 0x7b) return bytes; // already plain JSON (the host decompressed it)
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
let metaP = null;
let metaOk = false;
export const builtInReady = () => metaOk;
export const libraryMeta = () => (metaP ||= (async () => {
  const r = await fetch(BASE + 'meta.bin');
  if (r.ok) { const m = JSON.parse(new TextDecoder().decode(await inflate(new Uint8Array(await r.arrayBuffer()), true))); metaOk = true; return m; }
  const old = await fetch(BASE + 'meta.json'); // v3 library, if that's what's deployed
  if (!old.ok) throw new Error(`library ${r.status}`);
  const m = await old.json(); metaOk = true; return m;
})().catch((e) => { metaP = null; throw e; }));
const ranges = new Map();
// Nov 30 (u): the batches went up as their folders ("2 - library part 1/kami-kb/…"); read them from there until they're moved
const ROOT = new URL('../../', import.meta.url).href;
const where = new Map();
function altPaths(file) {
  const n = +((file.match(/^lib-(\d+)\.bin$/) || [])[1] || 0);
  const part = n ? Math.ceil(n / 5) : 0;
  const folders = part ? [`${part + 1} - library part ${part}`] : ['1 - code + index'];
  return folders.map((f) => `${ROOT}${encodeURIComponent(f)}/kami-kb/${file}`);
}
async function readRange(file, start, len) {
  const key = `${file}:${start}:${len}`;
  if (ranges.has(key)) return ranges.get(key);
  const p = (async () => {
    const get = (url) => fetch(url, { headers: { Range: `bytes=${start}-${start + len - 1}` } });
    let res = await get(where.get(file) || BASE + file);
    if (res.status === 404 && !where.has(file)) { // Nov 30 (u): the library may still sit in its upload folders
      for (const alt of altPaths(file)) { const r = await get(alt); if (r.status === 206) { where.set(file, alt); res = r; break; } }
    }
    if (res.status !== 206) { try { res.body?.cancel(); } catch {} throw new Error('no range support'); } // never pull a whole file
    return new Uint8Array(await res.arrayBuffer());
  })();
  ranges.set(key, p);
  p.catch(() => ranges.delete(key));
  if (ranges.size > 600) ranges.delete(ranges.keys().next().value);
  return p;
}
function postings(bytes) {
  const out = []; let i = 0, id = 0;
  while (i < bytes.length) {
    let n = 0, shift = 0, b;
    do { b = bytes[i++]; n |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
    id += n; out.push(id, bytes[i++]);
  }
  return out;
}
const dec = new TextDecoder();

/** The best passages for a question: [{ course, title, id, text, score }] (empty when nothing really matches). */
export async function searchLibrary(question, { k = 6, min = 10 } = {}) {
  const terms = queryTerms(question);
  if (!terms.length) return [];
  // Nov 30 (v): the built-in library + every knowledge pack added in Kami settings, best passages first
  const [own, packs] = await Promise.all([searchBuiltIn(terms, { k, min }).catch(() => []), searchPacks(terms, { k, min }).catch(() => [])]);
  const seen = new Set();
  const all = [...own, ...packs].sort((a, b) => b.score - a.score);
  const bar = Math.max(min, (all[0]?.score || 0) * 0.45); // Nov 30 (w): keep what's close to the best match
  return all.filter((x) => x.score >= bar)
    .filter((x) => { const key = `${x.title}|${x.text.slice(0, 80)}`; if (seen.has(key)) return false; seen.add(key); return true; }) // same lesson in two places
    .slice(0, k);
}

async function searchBuiltIn(terms, { k, min }) {
  let meta;
  try { meta = await libraryMeta(); } catch { return []; }
  // v3: the index is split into small parts — a term is [part, start, length]
  const at = (t) => { const e = meta.terms[t]; if (!e) return null; return e.length === 3 ? [meta.index[e[0]], e[1], e[2]] : ['index.bin', e[0], e[1]]; };
  const lists = await Promise.all(terms.map((t) => { const a = at(t); return a ? readRange(a[0], a[1], a[2]).then(postings).catch(() => null) : null; }));
  const score = new Map(), hits = new Map();
  for (const list of lists) {
    if (!list) continue;
    for (let i = 0; i < list.length; i += 2) { const id = list[i]; score.set(id, (score.get(id) || 0) + list[i + 1] / 20); hits.set(id, (hits.get(id) || 0) + 1); }
  }
  const ranked = [...score.entries()].map(([id, s]) => [id, s * (1 + 0.35 * ((hits.get(id) || 1) - 1))]).sort((a, b) => b[1] - a[1]);
  const out = []; const perDoc = new Map();
  const docOf = meta.v >= 4 ? chunkDoc(meta) : (id) => (meta.chunks[id] || [])[0];
  for (const [id, s] of ranked) {
    if (s < min || out.length >= k) break;
    const di = docOf(id);
    if (di == null) continue;
    const n = perDoc.get(di) || 0;
    if (n >= 2) continue; // at most two passages from one lesson
    perDoc.set(di, n + 1);
    out.push({ id, di, s });
  }
  const texts = await Promise.all(out.map((x) => passage(meta, x.id, x.di).catch(() => '')));
  return out.map((x, i) => { const [docId, title, course] = meta.docs[x.di] || []; return { course, title, id: docId, text: texts[i], score: Math.round(x.s) }; }).filter((x) => x.text);
}

// v4: docs[i] = [id, title, course, firstPassage, fileNo, start, len]; passages are numbered lesson by lesson
let starts = null;
function chunkDoc(meta) {
  if (!starts || starts.meta !== meta) {
    const list = []; meta.docs.forEach((d, i) => { if (d[3] >= 0) list.push([d[3], i]); });
    starts = { meta, list };
  }
  const list = starts.list;
  return (id) => { let lo = 0, hi = list.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (list[mid][0] <= id) lo = mid; else hi = mid - 1; } return list[lo]?.[1]; };
}
const lessons = new Map();
async function passage(meta, id, di) {
  if (meta.v < 4) { const [, fileNo, start, len] = meta.chunks[id]; return dec.decode(await readRange(meta.files[fileNo], start, len)); }
  const d = meta.docs[di];
  if (!lessons.has(di)) {
    const p = readRange(meta.files[d[4]], d[5], d[6]).then(inflate).then((b) => dec.decode(b).split('\x00'));
    lessons.set(di, p); p.catch(() => lessons.delete(di));
    if (lessons.size > 200) lessons.delete(lessons.keys().next().value);
  }
  return (await lessons.get(di))[id - d[3]] || '';
}
