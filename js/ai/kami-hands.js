// ARCHITECT — Kami's hands (Nov 30): Kami changes Architect for you.
// Kami answers in a sentence and, when you ask him to do something, adds an ```actions block (JSON). This module
// finds what each action refers to by name (fuzzy, in your live data — not a stale copy), carries it out through
// the same paths the app itself uses, and gives back an Undo for the whole batch. Deleting anything waits for
// your confirmation; everything else happens at once.
import { api } from '../data/api.js';
import { uid } from '../core/util.js';
import { myVars, myVarsSource, loadMyVars } from '../data/myvars.js';
import { foreignCats, sharedSource } from '../data/varshare.js';
import { invalidateKnowledge } from './kami-brain.js';
import { learn, unlearn, mind, myId } from './kami-mind.js';
import { commission, cancelJob, reopenJob, answerJob, unanswerJob, extendJob, findJob } from './kami-jobs.js';

/* ---------------- the protocol, for the system prompt ---------------- */
export const ACTIONS_PROMPT = `# Your hands
You can change Architect. When the user asks you to do, add, plan, organise, tick, move, rename, write or remove something, DO it: say in one short spoken line what you are doing, then end your reply with a fenced block exactly like this (JSON array, nothing after it):
\`\`\`actions
[{"do":"add_tasks","column":"Today","items":["Record voiceover","Edit short"]}]
\`\`\`
Actions (use the exact names you see in Architect; leave out fields you don't need):
- add_tasks {column?, items:[text], day?:"YYYY-MM-DD" (plan for a later day)} — a checklist on the Path
- complete_task {task, done?:true|false} · edit_task {task, title?, note?, day?} · move_task {task, column} · delete_task {task}
- add_column {name}
- add_note {chat, text} — a note in a Variables chat · add_checklist {chat, title?, items:[text]} — a checklist note in a chat
- create_chat {space, name, note?} — a new Variables chat in that space (or its section) · rename_chat {chat, name} · delete_chat {chat}
- create_blueprint {name, title?, checklist?:[text], notes?:[text]} · add_to_board {board ("space" = the Space on screen), title?, checklist?:[text], notes?:[text]}
- radio {op:"play"|"pause"|"next"|"prev"|"song"|"volume"|"shuffle"|"loop"|"now", song?, volume?:0-100, on?} — the Space's Radio
- timer {op:"set"|"start"|"pause"|"reset"|"add"|"stopwatch"|"setpoint", minutes?|seconds?|hours?} — the Space's Timer ("start" with a length sets and starts it)
- theme {name:"dark"|"light"|"blueprint"|"clyde"|"graphite"}
- go {view:"space"|"personal"|"variables"|"path"|"blueprints"} — switch what's on screen
- remember {text, kind?:"vital"|"trait", about?:name} — keep in your memory something that will still matter in a month: a goal, decision, commitment or date (vital), or who someone is (trait). "about" = a person in the Space (default: the user). Never small talk, moods, or what's already in Architect. · forget {text} — erase a kept memory that is obsolete or wrong
- Never write to Fleeting Moments (there is no action for it): they are the user's alone.
- open {place} — take the user there
- commission {goal, acceptance, budget?:tokens} — work you carry on the server while Architect is closed (many steps, hours). Only when a job is bigger than one reply. acceptance = an observable check anyone could verify; if the user hasn't given one and you can't state one, ask instead of commissioning. Reports arrive in Variables › Kami.
- cancel_job {job?} · answer_job {job?, text} — the user's answer to a job waiting on them · extend_job {job?, tokens} — more budget ("job" = a few words of its goal; leave out when only one is active)
Only act when asked or clearly implied. Never claim you did something without the block. Deleting asks the user to confirm.`;

/* ---------------- finding things by name ---------------- */
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
function score(want, have) {
  const a = norm(want), b = norm(have);
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (b.startsWith(a) || a.startsWith(b)) return 80;
  if (b.includes(a) || a.includes(b)) return 65;
  const wa = new Set(a.split(' ')), wb = new Set(b.split(' '));
  let n = 0; for (const w of wa) if (wb.has(w) || [...wb].some((x) => x.length > 3 && (x.startsWith(w) || w.startsWith(x)))) n++;
  return Math.round((n / Math.max(wa.size, 1)) * 60);
}
function best(list, want, label = (x) => x.name) {
  let top = null, s = 0;
  for (const x of list) { const v = score(want, label(x)); if (v > s) { s = v; top = x; } }
  return s >= 40 ? top : null;
}
const meId = () => api.auth.current()?.user?.id || null;
async function pathData() {
  const [cols, tasks] = await Promise.all([
    api.db.select('path_columns', { filters: meId() ? { user_id: meId() } : {}, order: 'position.asc' }),
    api.db.select('path_tasks', { filters: meId() ? { user_id: meId() } : {}, order: 'position.asc' }),
  ]);
  return { cols: cols || [], tasks: tasks || [] };
}
const colLabel = (c) => c.title || c.name || '';
const pathChanged = () => window.dispatchEvent(new CustomEvent('architect:paths-changed', { detail: { owner: meId(), from: 'kami' } }));
const boardsChanged = () => window.dispatchEvent(new CustomEvent('architect:blueprints-changed'));

/** Every Variables chat you can write to: { src, entry, top } */
async function allChats() {
  try { await loadMyVars(); } catch {}
  const out = [];
  const add = (key, data) => {
    const secs = data?.sections || [];
    for (const e of data?.entries || []) {
      let s = secs.find((x) => x.id === e.section); const trail = [];
      const seen = new Set();
      while (s && !seen.has(s.id)) { seen.add(s.id); trail.unshift(s); s = s.parent ? secs.find((x) => x.id === s.parent) : null; }
      out.push({ key, entry: e, trail });
    }
  };
  add('mine', myVars());
  try { for (const it of foreignCats()) add(it.id, it.data); } catch {}
  return out;
}
const srcOf = (key) => (key === 'mine' ? myVarsSource : sharedSource(key));
function patchEntry(key, id, fn) {
  const src = srcOf(key);
  const cur = src.get();
  src.set({ entries: (cur.entries || []).map((e) => (e.id === id ? fn(e) : e)) });
}
const note = (text) => ({ id: uid(), by: meId(), name: 'Kami', ts: Date.now(), text: String(text).slice(0, 4000), files: [] });
const posAfter = (list) => (list.length ? Math.max(...list.map((t) => Number(t.position) || 0)) + 1024 : 1024);

/* ---------------- blueprint pieces ---------------- */
function piecesAt(c, { title, checklist = [], notes = [] }) {
  const els = [];
  const w = 420;
  const lines = checklist.map((t) => `☐ ${t}`);
  const hgt = 60 + (title ? 44 : 0) + lines.length * 30 + (notes.length ? 190 : 0);
  const x0 = c.x - w / 2, y0 = c.y - hgt / 2;
  els.push({ id: uid(), type: 'frame', x: x0 - 20, y: y0 - 20, w: Math.max(w, notes.length * 180) + 40, h: hgt + 40, title: title || 'Kami', fill: 'none' });
  let y = y0;
  if (title) { els.push({ id: uid(), type: 'text', x: x0, y, w, h: 36, text: title, color: 'auto', fontSize: 26, align: 'left', bold: true }); y += 44; }
  if (lines.length) { els.push({ id: uid(), type: 'text', x: x0, y, w, h: lines.length * 30, text: lines.join('\n'), color: 'auto', fontSize: 18, align: 'left' }); y += lines.length * 30 + 20; }
  notes.forEach((t, i) => els.push({ id: uid(), type: 'sticky', x: x0 + i * 180, y, w: 160, h: 160, fill: '#FFFFFF', text: String(t).slice(0, 500) }));
  return els;
}
/** Add to a board through its open editor if it's on screen; otherwise write it in. */
async function addToBoard(target, spec) {
  const viaEditor = await new Promise((resolve) => {
    const d = { boardId: target === 'space' ? null : target, target: target === 'space' ? 'space' : null, build: (c) => piecesAt(c, spec), done: (ids) => resolve(ids) };
    window.dispatchEvent(new CustomEvent('architect:kami-board', { detail: d }));
    if (!d.handled) resolve(null);
  });
  if (viaEditor) return { ids: viaEditor, undo: () => window.dispatchEvent(new CustomEvent('architect:kami-board', { detail: { boardId: target === 'space' ? null : target, target: target === 'space' ? 'space' : null, removeIds: viaEditor } })) };
  if (target === 'space') throw new Error('Open the Space first, then ask again.');
  const row = await api.db.get('blueprints', target);
  if (!row) throw new Error('That blueprint is gone.');
  const els = piecesAt({ x: 0, y: 0 }, spec);
  const data = { ...(row.data || {}), elements: [...(row.data?.elements || []), ...els] };
  await api.db.update('blueprints', target, { data });
  boardsChanged();
  return {
    ids: els.map((e) => e.id),
    undo: async () => { const r = await api.db.get('blueprints', target); if (!r) return; const gone = new Set(els.map((e) => e.id)); await api.db.update('blueprints', target, { data: { ...(r.data || {}), elements: (r.data?.elements || []).filter((e) => !gone.has(e.id)) } }); boardsChanged(); },
  };
}

/* ---------------- the actions ---------------- */
const DANGER = new Set(['delete_task', 'delete_chat']);
const HANDLERS = {
  async add_tasks(a) {
    const items = (a.items || (a.title ? [a.title] : [])).map(String).filter(Boolean).slice(0, 40);
    if (!items.length) throw new Error('No tasks given.');
    const { cols, tasks } = await pathData();
    let col = a.column ? best(cols, a.column, colLabel) : null;
    let made = null;
    if (!col && a.column) { col = { id: uid(), title: String(a.column).slice(0, 60), position: posAfter(cols) }; await api.db.insert('path_columns', col); made = col; }
    col = col || cols[0];
    if (!col) { col = { id: uid(), title: 'Today', position: 1024 }; await api.db.insert('path_columns', col); made = col; }
    const inCol = tasks.filter((t) => t.column_id === col.id);
    let pos = posAfter(inCol);
    const rows = items.map((title) => ({ id: uid(), column_id: col.id, title: title.slice(0, 500), note: '', done: false, position: (pos += 1024), ...(a.day ? { day: a.day } : {}) }));
    await api.db.insert('path_tasks', rows);
    pathChanged();
    return {
      label: `Added ${rows.length} task${rows.length === 1 ? '' : 's'} to Path › ${colLabel(col)}${a.day ? ` for ${a.day}` : ''}`,
      go: { kind: 'view', view: 'path' },
      undo: async () => { await api.db.remove('path_tasks', rows.map((r) => r.id)); if (made) await api.db.remove('path_columns', [made.id]); pathChanged(); },
    };
  },
  async complete_task(a) {
    const { tasks } = await pathData();
    const t = best(tasks, a.task, (x) => x.title);
    if (!t) throw new Error(`No task like “${a.task}”.`);
    const done = a.done !== false;
    await api.db.update('path_tasks', t.id, { done });
    pathChanged();
    return { label: `${done ? 'Ticked' : 'Unticked'} “${t.title}”`, go: { kind: 'view', view: 'path' }, undo: async () => { await api.db.update('path_tasks', t.id, { done: !!t.done }); pathChanged(); } };
  },
  async edit_task(a) {
    const { tasks } = await pathData();
    const t = best(tasks, a.task, (x) => x.title);
    if (!t) throw new Error(`No task like “${a.task}”.`);
    const patch = {};
    if (a.title) patch.title = String(a.title).slice(0, 500);
    if (a.note != null) patch.note = String(a.note).slice(0, 4000);
    if (a.day !== undefined) patch.day = a.day || null;
    if (!Object.keys(patch).length) throw new Error('Nothing to change.');
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, t[k] ?? null]));
    await api.db.update('path_tasks', t.id, patch);
    pathChanged();
    return { label: `Updated “${patch.title || t.title}”`, go: { kind: 'view', view: 'path' }, undo: async () => { await api.db.update('path_tasks', t.id, before); pathChanged(); } };
  },
  async move_task(a) {
    const { cols, tasks } = await pathData();
    const t = best(tasks, a.task, (x) => x.title);
    const c = best(cols, a.column, colLabel);
    if (!t) throw new Error(`No task like “${a.task}”.`);
    if (!c) throw new Error(`No Path column like “${a.column}”.`);
    const position = posAfter(tasks.filter((x) => x.column_id === c.id));
    await api.db.update('path_tasks', t.id, { column_id: c.id, position });
    pathChanged();
    return { label: `Moved “${t.title}” to ${colLabel(c)}`, go: { kind: 'view', view: 'path' }, undo: async () => { await api.db.update('path_tasks', t.id, { column_id: t.column_id, position: t.position }); pathChanged(); } };
  },
  async delete_task(a) {
    const { tasks } = await pathData();
    const t = best(tasks, a.task, (x) => x.title);
    if (!t) throw new Error(`No task like “${a.task}”.`);
    await api.db.remove('path_tasks', [t.id]);
    pathChanged();
    const { created_at, updated_at, user_id, ...back } = t;
    return { label: `Deleted “${t.title}”`, undo: async () => { await api.db.insert('path_tasks', back); pathChanged(); } };
  },
  async add_column(a) {
    const { cols } = await pathData();
    const c = { id: uid(), title: String(a.name || 'New').slice(0, 60), position: posAfter(cols) };
    await api.db.insert('path_columns', c);
    pathChanged();
    return { label: `Added the Path column “${c.title}”`, go: { kind: 'view', view: 'path' }, undo: async () => { await api.db.remove('path_columns', [c.id]); pathChanged(); } };
  },
  async add_note(a) {
    const hit = best(await allChats(), a.chat, (x) => x.entry.name);
    if (!hit) throw new Error(`No Variables chat like “${a.chat}”.`);
    const n = note(a.text || '');
    patchEntry(hit.key, hit.entry.id, (e) => ({ ...e, notes: [...(e.notes || []), n].slice(-600) }));
    return { label: `Wrote in ${hit.entry.name}`, go: goVar(hit), undo: () => patchEntry(hit.key, hit.entry.id, (e) => ({ ...e, notes: (e.notes || []).filter((x) => x.id !== n.id) })) };
  },
  async add_checklist(a) {
    const items = (a.items || []).map(String).filter(Boolean);
    if (!items.length) throw new Error('No checklist items.');
    return HANDLERS.add_note({ chat: a.chat, text: `${a.title ? `${a.title}\n` : ''}${items.map((t) => `☐ ${t}`).join('\n')}` });
  },
  async create_chat(a) {
    try { await loadMyVars(); } catch {}
    const data = myVars();
    const secs = data.sections || [];
    const sec = best(secs, a.space || a.section, (x) => x.name);
    if (!sec) throw new Error(`No Variables space like “${a.space || a.section}”.`);
    const x = { id: uid(), section: sec.id, name: String(a.name || 'New chat').slice(0, 120), photo: null, notes: a.note ? [note(a.note)] : [], at: Date.now() };
    myVarsSource.set({ entries: [...(data.entries || []), x] });
    return { label: `Created the chat ${x.name} in ${sec.name}`, go: goVar({ key: 'mine', entry: x, trail: [sec] }), undo: () => myVarsSource.set({ entries: (myVars().entries || []).filter((e) => e.id !== x.id) }) };
  },
  async rename_chat(a) {
    const hit = best(await allChats(), a.chat, (x) => x.entry.name);
    if (!hit) throw new Error(`No Variables chat like “${a.chat}”.`);
    const old = hit.entry.name;
    patchEntry(hit.key, hit.entry.id, (e) => ({ ...e, name: String(a.name).slice(0, 120) }));
    return { label: `Renamed ${old} to ${a.name}`, go: goVar(hit), undo: () => patchEntry(hit.key, hit.entry.id, (e) => ({ ...e, name: old })) };
  },
  async delete_chat(a) {
    const hit = best(await allChats(), a.chat, (x) => x.entry.name);
    if (!hit) throw new Error(`No Variables chat like “${a.chat}”.`);
    if (hit.key !== 'mine') throw new Error('Only the owner of a shared space can delete its chats.');
    const keep = hit.entry;
    myVarsSource.set({ entries: (myVars().entries || []).filter((e) => e.id !== keep.id) });
    return { label: `Deleted the chat ${keep.name}`, undo: () => myVarsSource.set({ entries: [...(myVars().entries || []), keep], gone: (myVars().gone || []).filter((g) => g !== keep.id) }) };
  },
  // Dec 1: Fleeting Moments are yours alone — Kami may read them but never adds one (an old reply asking still
  // gets a clear no instead of writing)
  async add_ideas() {
    throw new Error('Fleeting Moments are yours alone — I don’t add to them.');
  },
  async create_blueprint(a) {
    const els = piecesAt({ x: 0, y: 0 }, { title: a.title || a.name, checklist: a.checklist || [], notes: a.notes || [] });
    const row = { id: uid(), name: String(a.name || 'Untitled board').slice(0, 120), folder_id: null, pinned: false, data: { v: 1, elements: els }, preview: [] };
    await api.db.insert('blueprints', row);
    boardsChanged();
    return { label: `Created the blueprint ${row.name}`, go: { kind: 'board', id: row.id }, undo: async () => { await api.db.remove('blueprints', [row.id]); boardsChanged(); } };
  },
  async add_to_board(a) {
    let target = 'space', name = 'the Space';
    if (a.board && !/^(the )?(architect )?space$/i.test(String(a.board).trim())) {
      const rows = await api.db.select('blueprints', { columns: 'id,name,kind', order: 'updated_at.desc', limit: 400 });
      const b = best((rows || []).filter((r) => !r.kind || r.kind === 'board'), a.board, (x) => x.name);
      if (!b) throw new Error(`No blueprint like “${a.board}”.`);
      target = b.id; name = b.name;
    }
    const r = await addToBoard(target, { title: a.title, checklist: a.checklist || [], notes: a.notes || [] });
    return { label: `Added to ${name}`, go: target === 'space' ? { kind: 'space' } : { kind: 'board', id: target }, undo: r.undo };
  },
  // Dec 1: memories go into Kami's mind (kami-mind.js) — only what's worth keeping, newest wins over a repeat
  async remember(a) {
    const text = String(a.text || '').trim();
    if (!text) throw new Error('Nothing to remember.');
    let who = myId(), name;
    if (a.about && !/^(me|myself|the user|user|you)$/i.test(String(a.about).trim())) {
      const hit = best(Object.entries(mind().people).map(([id, p]) => ({ id, name: p.name })), a.about);
      if (hit) { who = hit.id; name = hit.name; }
    }
    const kind = a.kind === 'trait' ? 'trait' : 'vital';
    const r = learn({ who, name, text, kind });
    if (!r.ok) throw new Error(r.why);
    const list = () => mind().people[who][kind === 'trait' ? 'traits' : 'vital'];
    return { label: `${r.replaced ? 'Updated' : kind === 'trait' ? 'Learned' : 'Archived'}: ${r.item.t}`, undo: () => { const l = list(); const i = l.findIndex((x) => x.id === r.item.id); if (i >= 0) l.splice(i, 1); } };
  },
  async forget(a) {
    const hit = unlearn(String(a.text || ''));
    if (!hit) throw new Error(`Nothing kept like “${a.text}”.`);
    return { label: `Erased: ${hit.x.t}`, undo: () => hit.restore() };
  },
  // Dec 6: commissions — units of work Kami carries on the server (kami-jobs.js, api/kami-worker.js)
  async commission(a) {
    const j = await commission({ goal: a.goal, acceptance: a.acceptance, budget: a.budget, maxSteps: a.max_steps });
    return { label: `Commissioned: ${j.goal}`, undo: () => cancelJob(j.id) };
  },
  async cancel_job(a) {
    const j = await findJob(a.job);
    if (!j) throw new Error(a.job ? `No job like “${a.job}”.` : 'Which job? More than one is active.');
    if (!(await cancelJob(j.id))) throw new Error('That job had already finished.');
    return { label: `Stopped: ${j.goal}`, undo: () => reopenJob(j.id) };
  },
  async answer_job(a) {
    const j = await findJob(a.job);
    if (!j) throw new Error('No job is waiting on you.');
    if (!(await answerJob(j.id, a.text))) throw new Error('That job isn’t waiting for an answer.');
    return { label: `Answered: ${j.goal}`, undo: () => unanswerJob(j.id) };
  },
  async extend_job(a) {
    const j = await findJob(a.job);
    if (!j) throw new Error('Which job?');
    const n = Math.max(1000, Math.round(Number(a.tokens) || 40000));
    const b = await extendJob(j.id, n);
    if (b == null) throw new Error('That job had already finished.');
    return { label: `Budget for “${j.goal}” is now ${b} tokens`, undo: () => extendJob(j.id, -n) };
  },
  async open(a) {
    return { label: `Opening ${a.place}`, open: a.place };
  },
  // the Space's live objects answer these themselves (the one on screen first)
  async radio(a) {
    const d = widget('architect:kami-radio', { op: a.op, song: a.song, volume: a.volume, on: a.on });
    if (!d.handled) throw new Error('There’s no Radio on your Space — add one from the Space’s Add menu.');
    return { label: d.result || 'Radio' };
  },
  async timer(a) {
    const d = widget('architect:kami-timer', { op: a.op, minutes: a.minutes, seconds: a.seconds, hours: a.hours, start: a.start });
    if (!d.handled) throw new Error('There’s no Timer on your Space — add one from the Space’s Add menu.');
    return { label: d.result || 'Timer' };
  },
  async theme(a) {
    const id = String(a.name || '').toLowerCase().trim();
    if (!['dark', 'light', 'blueprint', 'clyde', 'graphite'].includes(id)) throw new Error(`No theme called “${a.name}”.`);
    const { setTheme, currentTheme } = await import('../views/shell.js');
    const was = currentTheme();
    setTheme(id);
    return { label: `Theme: ${id[0].toUpperCase()}${id.slice(1)}`, undo: () => setTheme(was) };
  },
  async go(a) {
    const v = String(a.view || 'space').toLowerCase();
    const target = v === 'personal' ? { kind: 'space', mode: 'personal' } : v === 'space' || v === 'shared' ? { kind: 'space', mode: 'shared' } : { kind: 'view', view: v };
    window.dispatchEvent(new CustomEvent('architect:kami-go', { detail: target }));
    return { label: `Showing ${v[0].toUpperCase()}${v.slice(1)}` };
  },
};
function widget(evt, detail) {
  const d = { ...detail, visibleOnly: true };
  window.dispatchEvent(new CustomEvent(evt, { detail: d }));
  if (!d.handled) { d.visibleOnly = false; window.dispatchEvent(new CustomEvent(evt, { detail: d })); }
  return d;
}
const goVar = (hit) => ({ kind: 'var', src: hit.key, cat: hit.key === 'mine' ? hit.trail?.[0]?.id : `s:${hit.key}`, entry: hit.entry.id });

/* ---------------- parsing and running ---------------- */
const FENCE = /```actions\s*([\s\S]*?)(```|$)/i;
/** The answer without its actions block (for showing and speaking — also mid-stream). */
export const spokenPart = (text) => String(text || '').split(/```actions/i)[0].replace(/```\s*$/, '').trim();
export function parseActions(text) {
  const m = String(text || '').match(FENCE);
  if (!m) return [];
  try {
    const raw = JSON.parse(m[1].trim());
    return (Array.isArray(raw) ? raw : [raw]).filter((a) => a && typeof a.do === 'string' && HANDLERS[a.do]).slice(0, 20);
  } catch { return []; }
}
/** Nov 30 (w): Kami asking to search his library: [{ do:"library", q }] */
export function parseLookups(text) {
  const m = String(text || '').match(FENCE);
  if (!m) return [];
  try { const raw = JSON.parse(m[1].trim()); return (Array.isArray(raw) ? raw : [raw]).filter((a) => a?.do === 'library' && String(a.q || '').trim()).slice(0, 2); } catch { return []; }
}
export const needsConfirm = (a) => DANGER.has(a.do);
const describe = (a) => ({
  delete_task: `Delete the task “${a.task}”`, delete_chat: `Delete the chat “${a.chat}”`,
}[a.do] || a.do);

/** Run a batch. Returns { results:[{ label, ok, error?, go?, open? }], undo(), pending:[action] } */
export async function runActions(actions, { confirmed = false } = {}) {
  const results = [], undos = [], pending = [];
  for (const a of actions) {
    if (needsConfirm(a) && !confirmed) { pending.push({ ...a, label: describe(a) }); continue; }
    try {
      const r = await HANDLERS[a.do](a);
      results.push({ ok: true, label: r.label, go: r.go || null, open: r.open || null });
      if (r.undo) undos.push(r.undo);
    } catch (e) { results.push({ ok: false, label: a.do.replace(/_/g, ' '), error: e?.message || String(e) }); }
  }
  invalidateKnowledge();
  return {
    results, pending,
    undo: undos.length ? async () => { for (const u of undos.reverse()) { try { await u(); } catch {} } invalidateKnowledge(); } : null,
  };
}

/* ---------------- plain commands, done without the model (instant) ---------------- */
const UNITS = { s: 1, sec: 1, second: 1, m: 60, min: 60, minute: 60, h: 3600, hr: 3600, hour: 3600 };
export function quickCommand(text) {
  const t = String(text || '').toLowerCase().replace(/[.!?]+$/, '').replace(/^(hey |ok |okay )?kami[, ]*/, '').trim();
  if (t.length > 80) return null;
  let m;
  const music = '(radio|music|song|track|playlist)';
  if (new RegExp(`^(pause|stop|mute)( the)? ${music}$|^pause$`).test(t)) return [{ do: 'radio', op: 'pause' }];
  if (new RegExp(`^(play|resume|unpause|start|turn on)( the)? ${music}$|^(play|resume)$`).test(t)) return [{ do: 'radio', op: 'play' }];
  if (/^(next|skip)( (song|track))?( please)?$|^skip (this|the) (song|track)$|^play the next (song|track)$/.test(t)) return [{ do: 'radio', op: 'next' }];
  if (/^(previous|last|go back)( (song|track))?$|^play the (previous|last) (song|track)$/.test(t)) return [{ do: 'radio', op: 'prev' }];
  if ((m = t.match(/^(?:set )?(?:the )?(?:radio |music )?volume (?:to )?(\d{1,3})%?$/))) return [{ do: 'radio', op: 'volume', volume: Number(m[1]) }];
  if ((m = t.match(/^(shuffle|loop) (on|off)$/))) return [{ do: 'radio', op: m[1], on: m[2] === 'on' }];
  if ((m = t.match(/^play (.{2,60}) on (?:the )?radio$/))) return [{ do: 'radio', op: 'song', song: m[1] }];
  if (/^what('s| is) (playing|this song)$/.test(t)) return [{ do: 'radio', op: 'now' }];
  if ((m = t.match(/^(?:start|set)(?: a| the)? (\d+(?:\.\d+)?) ?(s|sec|second|m|min|minute|h|hr|hour)s?(?: timer)?$|^(?:start |set )?(?:a |the )?timer (?:for )?(\d+(?:\.\d+)?) ?(s|sec|second|m|min|minute|h|hr|hour)s?$/))) {
    const n = Number(m[1] || m[3]), u = UNITS[m[2] || m[4]];
    return [{ do: 'timer', op: 'start', seconds: Math.round(n * u) }];
  }
  if ((m = t.match(/^(pause|stop|reset|resume|start)( the)? timer$/))) return [{ do: 'timer', op: m[1] }];
  if ((m = t.match(/^(?:switch to |change to |use |set )?(?:the )?(dark|light|blueprint|clyde|graphite)(?: theme| mode)?$/)) && /theme|mode|switch|change|use|set/.test(t)) return [{ do: 'theme', name: m[1] }];
  if ((m = t.match(/^(?:go to|show|open|switch to)(?: my| the)? (variables|path|blueprints|personal space|shared space|space)$/))) return [{ do: 'go', view: m[1].replace(' space', '').replace('shared', 'space') }];
  return null;
}
