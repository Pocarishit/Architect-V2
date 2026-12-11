import { h, delegate, isTypingTarget } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { menu, toast, promptDialog, confirmDialog, dialog, popover, closeFloating } from '../core/ui.js';
import { uid, posBetween, fmtDate, plural } from '../core/util.js';
import { go } from '../core/router.js';
import { api, friendlyError } from '../data/api.js';
import { loadPrefs, getPref, setPref, prefsOf } from '../data/prefs.js';
import { printToPdf, pdfHint } from '../core/print.js';
import { windowOf, stateOf, clock, logSetpoints, dayStart, spDayKey, keyOf } from '../data/setpoints.js';
import { anytypeOn, loadImports, importsFor, importStatus, checkOf, setCheck, onAnytype, anytypeLink, mappingsFor, twoWayReady, renameItem, addItem, deleteItem, hideItem, dropOp, requestSync } from '../data/anytype.js';

export const DEFAULT_PATHS = ['Morning', 'Afternoon', 'Atemporal', 'Futures', 'Cache'];
const DEFAULT_TITLE = 'Paths';

let seeding = null;
const rolling = new Map(); // owner|day → the rollover running for it (several widgets mount the same paths)

// Embedded (space widget) options:
//   owner      whose paths to show (default: you). Someone else's paths are read-only.
//   exclude    column ids shown elsewhere on the canvas (detached columns)
//   only       show just this one column (a detached column widget)
//   onDetach(colId, at)  pull a column out onto the canvas · onSnap()  put a detached column back
export function mountPaths(root, initialOpen = null, opts = {}) {
  const embedded = !!opts.embedded;
  const me = api.auth.current()?.user?.id;
  const owner = opts.owner || me;
  const readOnly = owner !== me;
  const instance = Math.random().toString(36).slice(2);
  let exclude = new Set(opts.exclude || []);
  let ownerTimes = null;       // someone else's setpoint windows
  let active = false;          // embedded: keyboard shortcuts only while you're working in this widget
  // Writes from a widget tell the other widgets showing the same paths to refresh.
  const db = embedded ? new Proxy(api.db, {
    get(t, k) {
      const fn = t[k];
      if (typeof fn !== 'function' || !['insert', 'update', 'remove'].includes(k)) return fn?.bind?.(t) ?? fn;
      return async (...args) => {
        const out = await fn.apply(t, args);
        window.dispatchEvent(new CustomEvent('architect:paths-changed', { detail: { owner, from: instance } }));
        return out;
      };
    },
  }) : api.db;
  const timesArg = () => (readOnly ? (ownerTimes?.pathTimes || {}) : undefined);
  const stOf = (col) => stateOf(col, columns, new Date(), timesArg());
  const winOf = (col) => windowOf(col, timesArg());
  // Every setpoint leads with its goal: the block's name and purpose, checked off once it delivered.
  // A goal belongs to the day it was set on — Tomorrow's tab starts empty and writes its own.
  // Stored as pathGoals[colId].days[YYYY-MM-DD] = { text, done } (an older { text, doneDay } counts as today's).
  const goals = () => (readOnly ? (ownerTimes?.pathGoals || {}) : (getPref('pathGoals', {}) || {}));
  const goalDay = () => viewDay || todayKey();
  function goalOf(col, day = goalDay()) {
    const g = goals()[col.id];
    if (!g) return { text: '', done: false };
    if (g.days) { const d = g.days[day] || {}; return { text: d.text || '', done: !!d.text && !!d.done }; }
    if (day !== todayKey() || !g.text) return { text: '', done: false }; // the old single goal: today only
    return { text: g.text, done: g.doneDay === todayKey() };
  }
  async function saveGoal(col, patch) {
    const day = goalDay();
    const today = todayKey();
    const all = { ...goals() };
    const raw = all[col.id] || {};
    const days = { ...(raw.days || (raw.text ? { [today]: { text: raw.text, done: raw.doneDay === today } } : {})) };
    const cur = { ...goalOf(col, day) };
    if ('text' in patch) cur.text = patch.text;
    if ('done' in patch) cur.done = !!patch.done;
    if (cur.text) days[day] = { text: cur.text, done: !!cur.done }; else delete days[day];
    for (const k of Object.keys(days)) if (k < addDays(today, -7)) delete days[k]; // keep a week of history, not forever
    if (Object.keys(days).length) all[col.id] = { days }; else delete all[col.id];
    render();
    try {
      await setPref('pathGoals', all);
      window.dispatchEvent(new CustomEvent('architect:paths-changed', { detail: { owner, from: instance } }));
    } catch (e) { fail(e); }
    render();
  }
  let columns = [];
  let tasks = [];
  let loading = true;
  let loadError = null;
  let composerFor = null;      // column id with the add-task composer open
  let editing = null;          // { id, field: 'title' | 'note' }
  let renamingCol = null;      // column id being renamed inline
  let renamingTitle = false;   // the page title
  let suppressClick = false;
  let drag = null;             // task drag
  let colDrag = null;          // path (column) drag
  let marquee = null;          // lasso selection
  let picked = new Set();      // selected task ids
  let anchorId = null;         // last task clicked, for shift-click ranges
  let hoverCol = null;
  let openCol = initialOpen;   // mobile: the path being viewed (null = tile grid)
  let openedFromGrid = false;
  let title = DEFAULT_TITLE;
  const mq = window.matchMedia('(max-width: 720px)');
  const isMobile = () => !embedded && mq.matches;
  const onMq = () => render();
  mq.addEventListener?.('change', onMq);

  const el = h('div', { class: ['view paths', embedded && 'is-embedded', readOnly && 'is-readonly', opts.only && 'is-single'] });
  root.append(el);

  const fail = (e) => toast(`Not saved — ${friendlyError(e)}`, { tone: 'error', ms: 5000 });
  /* ---- Days: today's path plus tabs to plan the next days ("prelude") ---- */
  // A task with no day (or a day that has come) is on today's path; one with a later day waits in its tab.
  let viewDay = null;          // null = today, else 'YYYY-MM-DD'
  const todayKey = () => spDayKey(new Date(), dayStart(columns, timesArg()));
  const dayOfTask = (t) => (!t.day || t.day <= todayKey() ? null : t.day);
  const onView = (t) => dayOfTask(t) === viewDay;
  const dayTasks = () => tasks.filter(onView);
  const todayTasks = () => tasks.filter((t) => dayOfTask(t) === null);
  const tasksOf = (colId) => tasks.filter((t) => t.column_id === colId && onView(t)).sort((a, b) => a.position - b.position);
  const sortCols = () => columns.sort((a, b) => a.position - b.position);
  // Tasks in on-screen order: path by path, top to bottom.
  const shown = () => columns.filter((c) => (opts.only ? c.id === opts.only : !exclude.has(c.id)));
  const ordered = () => shown().flatMap((c) => tasksOf(c.id));
  const pickedTasks = () => ordered().filter((t) => picked.has(t.id));
  // Synced (Anytype) items in the selection — they take part in every batch action (Nov 25).
  const axPicked = () => [...picked].filter((id) => String(id).startsWith('ax:')).map((id) => {
    const key = id.slice(3);
    for (const c of columns) { const it = axItem(c, key); if (it && !it.placeholder) return it; }
    return null;
  }).filter(Boolean);

  // A new day: plans for today join the path, and yesterday's setpoint tasks are cleared
  // (the clean-up you'd otherwise do by hand). Timeless paths (no setpoint) are never cleared.
  async function rollover() {
    const today = todayKey();
    const last = getPref('pathsDay', null);
    const key = `${owner}|${today}`;
    if (rolling.has(key)) { await rolling.get(key); return true; } // another widget did it: reload what it left
    if (last === today) { if (tasks.some((t) => t.day && t.day <= today)) await promote(today); return false; }
    const job = (async () => {
      const setpointCols = new Set(columns.filter((c) => windowOf(c)).map((c) => c.id));
      const stale = last ? tasks.filter((t) => !t.repeat && setpointCols.has(t.column_id) && (!t.day || t.day < today)) : [];
      try { await setPref('pathsDay', today); } catch {}
      if (stale.length) {
        const ids = new Set(stale.map((t) => t.id));
        tasks = tasks.filter((t) => !ids.has(t.id));
        try { await db.remove('path_tasks', [...ids]); } catch (e) { fail(e); }
        const copies = stale.map((t) => { const c = { ...t }; delete c.created_at; delete c.updated_at; delete c.user_id; return c; });
        setTimeout(() => toast(`New day — yesterday’s path was cleared (${plural(stale.length, 'task')}).`, {
          ms: 9000,
          action: { label: 'Undo', onClick: async () => {
            tasks.push(...copies);
            render();
            try { await db.insert('path_tasks', copies); } catch (e) { fail(e); }
          } },
        }), 400);
      }
      await promote(today);
    })();
    rolling.set(key, job);
    try { await job; } finally { setTimeout(() => rolling.delete(key), 5000); }
    return false;
  }
  async function promote(today) {
    const due = tasks.filter((t) => t.day && t.day <= today);
    if (!due.length) return;
    due.forEach((t) => { t.day = null; });
    try { await Promise.all(due.map((t) => db.update('path_tasks', t.id, { day: null }))); } catch (e) { dayFail(e) || console.warn(e); }
  }

  /* ---- Dec 8: recurring tasks — never cleared, uncheck themselves on their days ---- */
  // repeat = weekday bitmask (bit 0 = Sunday … bit 6 = Saturday; 127 = every day). done_on = the day it was ticked.
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const wdOf = (k) => new Date(`${k}T12:00:00`).getDay();
  const repeatLabel = (m) => (m === 127 ? 'Daily' : m === 62 ? 'Weekdays' : m === 65 ? 'Weekends' : WD.filter((_, i) => m & (1 << i)).join(' '));
  // The patch for ticking / unticking a task (recurring ones remember which day they were ticked).
  const doneP = (t, done) => (t.repeat && done ? { done, done_on: todayKey() } : { done });
  function repeatFail(e) {
    if (!/repeat|done_on/i.test(String(e?.message || e))) return false;
    toast('Recurring tasks need one database update — run supabase/paths-repeat-dec08.sql in Supabase.', { tone: 'error', ms: 7000 });
    return true;
  }
  async function resetRepeats(today) {
    const due = tasks.filter((t) => {
      if (!t.repeat || !t.done || (t.done_on && t.done_on >= today)) return false;
      if (!t.done_on) return !!(t.repeat & (1 << wdOf(today)));
      for (let k = addDays(t.done_on, 1), i = 0; k <= today && i < 7; k = addDays(k, 1), i++) if (t.repeat & (1 << wdOf(k))) return true;
      return false;
    });
    if (!due.length) return;
    due.forEach((t) => { t.done = false; });
    try { await Promise.all(due.map((t) => db.update('path_tasks', t.id, { done: false }))); } catch (e) { console.warn(e); }
  }
  async function setRepeat(t, mask) {
    const patch = mask ? { repeat: mask, ...(t.done ? { done_on: t.done_on || todayKey() } : {}) } : { repeat: null };
    Object.assign(t, patch);
    render();
    try { await db.update('path_tasks', t.id, patch); } catch (e) { repeatFail(e) || fail(e); }
  }
  function repeatMenu(anchor, t) {
    const m = t.repeat || 0;
    const reopen = (mask) => { setRepeat(t, mask); setTimeout(() => repeatMenu(anchor, t), 0); };
    menu(anchor, [
      { header: 'Repeat — stays on the path, unchecks itself' },
      { label: 'Every day', icon: 'repeat', checked: m === 127, onSelect: () => setRepeat(t, 127) },
      { label: 'Weekdays', icon: 'repeat', checked: m === 62, onSelect: () => setRepeat(t, 62) },
      { label: 'Weekends', icon: 'repeat', checked: m === 65, onSelect: () => setRepeat(t, 65) },
      '-',
      { header: 'Or pick days' },
      ...[1, 2, 3, 4, 5, 6, 0].map((i) => ({ label: WD[i], icon: 'calendar', checked: !!(m & (1 << i)), onSelect: () => reopen(m ^ (1 << i) || null) })),
      m ? '-' : null,
      m ? { label: 'Stop repeating', icon: 'close', onSelect: () => setRepeat(t, null) } : null,
    ].filter(Boolean), { align: 'end' });
  }

  async function load() {
    try {
      const [cols, ts] = await Promise.all([
        api.db.select('path_columns', { order: 'position.asc', filters: owner ? { user_id: owner } : {} }),
        api.db.select('path_tasks', { order: 'position.asc', filters: owner ? { user_id: owner } : {} }),
        loadPrefs(),
        readOnly ? prefsOf(owner).then((p) => { ownerTimes = p; }) : null,
      ]);
      columns = cols;
      tasks = ts;
      if (!readOnly && await rollover()) tasks = await api.db.select('path_tasks', { order: 'position.asc', filters: owner ? { user_id: owner } : {} });
      if (!readOnly) await resetRepeats(todayKey());
      title = getPref('pathsTitle', DEFAULT_TITLE) || DEFAULT_TITLE;
      if (!columns.length && !readOnly) {
        seeding = seeding || db.insert('path_columns', DEFAULT_PATHS.map((t, i) => ({ id: uid(), title: t, position: (i + 1) * 1024 })));
        columns = await seeding;
        seeding = null;
      }
      sortCols();
    } catch (e) {
      loadError = friendlyError(e);
    }
    loading = false;
    render();
    if (!readOnly && anytypeOn()) loadImports().then(() => render()).catch(() => {});
  }

  /* ---------------- Rendering ---------------- */

  // While a pointer is pressed, defer re-rendering until after the click lands —
  // otherwise a blur-triggered render would swap the button out from under the click.
  let pointerDown = false;
  let pendingRender = false;
  let rendering = false; // focusout fired by our own DOM swap must be ignored
  const onDocDown = () => { pointerDown = true; };
  const onDocUp = () => {
    pointerDown = false;
    if (pendingRender) setTimeout(() => { if (pendingRender) render(); }, 0);
  };
  document.addEventListener('pointerdown', onDocDown, true);
  document.addEventListener('pointerup', onDocUp, true);
  document.addEventListener('pointercancel', onDocUp, true); // Dec 11: a cancelled press (native drag, touch) ends too

  function render() {
    if (pointerDown && !drag && !colDrag && !marquee) { pendingRender = true; return; }
    pendingRender = false;
    const scroller = el.querySelector('.pboard');
    const scrollLeft = scroller ? scroller.scrollLeft : 0;
    const detail = mobileDetailCol();
    el.classList.toggle('is-mobile-detail', !!detail);
    el.classList.toggle('is-picking', picked.size > 0);
    rendering = true;
    try { el.replaceChildren(...(detail ? [detailHeader(detail), detailBody(detail)] : embedded ? [axStatus(), body()] : [header(), axStatus(), body()]).filter(Boolean)); } finally { rendering = false; }
    const next = el.querySelector('.pboard');
    if (next) next.scrollLeft = scrollLeft;
    renderSelBar();
    paintSlot();
    el.classList.toggle('is-future-day', !!viewDay);
    focusActive();
    if (!loading && !loadError) { lastPhases = phases(); if (!readOnly) queueLog(); }
  }

  function header() {
    const total = dayTasks().length;
    const done = dayTasks().filter((t) => t.done).length;
    const segs = 24;
    const filled = total ? Math.round((done / total) * segs) : 0;
    return h('header', { class: 'view-head paths-head' },
      renamingTitle
        ? h('input', { class: 'paths-title-input', value: title, maxlength: 32, 'data-rename-title': '1', 'aria-label': 'Page title' })
        : h('h1', { class: 'paths-title', 'data-act': 'rename-title', title: 'Click to rename', tabindex: '0' }, title),
      loading || loadError ? null : dayTabs(),
      h('div', { class: 'paths-meta' },
        h('button', { class: 'icon-btn sm', type: 'button', 'data-act': 'export-pdf', 'aria-label': 'Export as PDF', 'data-tip': 'Export PDF' }, icon('download', 16))));
  }

  const addDays = (k, n) => { const [y, m, d] = k.split('-').map(Number); return keyOf(new Date(y, m - 1, d + n)); };
  // Nov 19: the tabs say the day — Today, Friday, Saturday… — and wrap into next week the same way.
  const dayLabel = (k, i) => {
    if (i === 0 || !k) return 'Today';
    const [y, m, d] = k.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long' });
  };
  const dayFull = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }); };
  // Nov 27: Today, then exactly five upcoming days, then a calendar button. The strip rolls forward as Today
  // changes. Any later date is opened from the calendar (it doesn't add tabs); while one is open, the calendar
  // button is highlighted and names the date.
  const STRIP = 5;
  function dayTabs() {
    const today = todayKey();
    const planned = new Map();
    for (const t of tasks) { const k = dayOfTask(t); if (k) planned.set(k, (planned.get(k) || 0) + 1); }
    const keys = Array.from({ length: STRIP + 1 }, (_, i) => (i ? addDays(today, i) : null));
    const beyond = viewDay && !keys.includes(viewDay);
    const pick = (k) => { if (viewDay === k) return; viewDay = k; picked = new Set(); composerFor = null; editing = null; render(); };
    const calB = h('button', {
      type: 'button', class: ['pday pday-cal', beyond && 'is-on'], 'aria-haspopup': 'dialog',
      'aria-label': beyond ? `Calendar — showing ${dayFull(viewDay)}` : 'Open the calendar', title: beyond ? dayFull(viewDay) : 'Calendar — plan any date',
      onclick: (e) => pathCalendar(e.currentTarget, { selected: viewDay || today, planned, onPick: (k) => pick(k === today ? null : k) }),
    }, icon('calendar', 15), beyond ? h('span', { class: 'pday-cal-date' }, (() => { const [y, m, d] = viewDay.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }).toUpperCase(); })()) : null);
    return h('div', { class: 'pdays', role: 'tablist', 'aria-label': 'Day' }, ...keys.map((k, i) => {
      const n = k ? planned.get(k) || 0 : 0;
      return h('button', {
        type: 'button', role: 'tab', class: ['pday', viewDay === k && 'is-on', n && 'has-plan'], 'aria-selected': String(viewDay === k),
        title: k ? `${n ? `${n} planned` : 'Plan'} for ${dayFull(k)} — it becomes your path when that day starts` : 'Today’s path',
        onclick: () => pick(k),
      }, h('span', { class: 'pday-long' }, dayLabel(k, i)), h('span', { class: 'pday-short' }, k ? new Date(`${k}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase() : dayLabel(k, i)), n ? h('b', {}, String(n)) : null);
    }), calB);
  }
  // The full calendar, in Fleeting Moments' design: Doto month and year, month arrows, weekday row, round day
  // buttons, today and the selected date highlighted. Picking a date opens that day's Path and Set-Points.
  // Same availability as the tabs: today and any later day.
  function pathCalendar(anchor, { selected, planned = new Map(), onPick }) {
    const today = todayKey();
    const [sy, sm] = selected.split('-').map(Number);
    let month = new Date(sy, sm - 1, 1);
    const box = h('div', { class: 'pcal' });
    let pop = null;
    const paintCal = () => {
      const first = new Date(month.getFullYear(), month.getMonth(), 1);
      const lead = (first.getDay() + 6) % 7; // Monday first
      const cells = [];
      for (let i = 0; i < lead; i++) cells.push(h('span', { class: 'fi-cal-gap' }));
      const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
      for (let d = 1; d <= last; d++) {
        const k = keyOf(new Date(month.getFullYear(), month.getMonth(), d));
        const past = k < today;
        const n = planned.get(k) || 0;
        cells.push(h('button', {
          type: 'button', disabled: past,
          class: ['fi-cal-day', k === today && 'is-today', k === selected && 'is-sel', past && 'is-future', n && 'has-plan'],
          'aria-label': `${dayFull(k)}${n ? `, ${n} planned` : ''}`, 'aria-pressed': String(k === selected),
          onclick: () => { closeFloating(); onPick(k); },
        }, String(d)));
      }
      box.replaceChildren(h('div', { class: 'fi-cal' },
        h('div', { class: 'fi-cal-head' },
          h('button', { class: 'fi-nav', type: 'button', 'aria-label': 'Previous month', onclick: () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); paintCal(); } }, icon('chevronLeft', 18)),
          h('span', { class: 'fi-cal-month' }, month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }).toUpperCase()),
          h('button', { class: 'fi-nav', type: 'button', 'aria-label': 'Next month', onclick: () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); paintCal(); } }, icon('chevronRight', 18))),
        h('div', { class: 'fi-cal-dow', 'aria-hidden': 'true' }, ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => h('span', {}, x))),
        h('div', { class: 'fi-cal-grid' }, cells)));
    };
    paintCal();
    popover(anchor, box, { class: 'pcal-pop', align: 'end' });
  }
  // Embedded (on the Space): the tabs live in the widget's header, next to its title.
  function paintSlot() {
    if (!opts.daySlot) return;
    opts.daySlot.replaceChildren(...(loading || loadError || opts.only ? [] : [dayTabs()]));
  }

  // Setpoint countdown. Live: time left (HH:MM:SS). Later today: its full length, dimmed. Ended: 00:00:00.
  function timerView(col, cls = 'pcol-timer') {
    const st = stOf(col);
    if (!st) return null;
    return h('span', {
      class: [cls, `is-${st.phase}`], 'data-timer': col.id, role: 'timer',
      title: st.phase === 'live' ? 'Time left in this setpoint' : st.phase === 'next' ? `Starts in ${clock(st.until)}` : 'Ended for today',
    }, clock(st.left));
  }

  function mobileDetailCol() {
    if (!isMobile() || !openCol || loading || loadError) return null;
    return columns.find((c) => c.id === openCol) || null;
  }

  function openPath(id) { openedFromGrid = true; go(`paths/${id}`); }
  function closePath() {
    if (openedFromGrid) { openedFromGrid = false; history.back(); }
    else go('paths');
  }

  // Mobile: a grid of path tiles, like app icons. Long-press a tile to drag it into a new order.
  function tiles() {
    return h('div', { class: 'ptiles' },
      columns.map((col) => {
        const list = tasksOf(col.id);
        const done = list.filter((t) => t.done).length;
        const left = list.length - done;
        const live = stOf(col)?.phase === 'live';
        return h('button', { class: ['ptile', live && 'is-now'], type: 'button', 'data-act': 'open-col', 'data-col': col.id, 'aria-label': `${col.title}, ${left} to do` },
          h('div', { class: 'ptile-top' },
            h('span', { class: 'ptile-count' }, String(left)),
            timerView(col, 'ptile-timer')),
          h('div', { class: 'ptile-bottom' },
            list.length ? h('div', { class: 'ptile-dots', 'aria-hidden': 'true' }, list.slice(0, 18).map((t) => h('i', { class: t.done ? 'on' : null }))) : null,
            h('span', { class: 'ptile-name' }, col.title)));
      }),
      h('button', { class: 'ptile is-new', type: 'button', 'data-act': 'new-col' }, icon('plus', 22), h('span', { class: 'ptile-name' }, 'New path')));
  }

  function detailHeader(col) {
    const list = tasksOf(col.id);
    const done = list.filter((t) => t.done).length;
    const renaming = renamingCol === col.id;
    return h('header', { class: 'pdetail-head', 'data-col': col.id },
      h('div', { class: 'pdetail-bar' },
        h('button', { class: 'pback', type: 'button', 'data-act': 'close-col' }, icon('back', 16), title),
        h('div', { class: 'pdetail-tools' },
          list.length ? h('button', { class: 'icon-btn', type: 'button', 'data-act': 'select-col', 'aria-label': `Select all in ${col.title}` }, icon('selectAll', 18)) : null,
          h('button', { class: 'icon-btn', type: 'button', 'data-act': 'col-menu', 'aria-label': `${col.title} options` }, icon('more', 18)))),
      renaming
        ? h('input', { class: 'pcol-rename pdetail-rename', value: col.title, maxlength: 40, 'data-rename': col.id, 'aria-label': 'Path name' })
        : h('h1', { class: 'dot-title pdetail-title' }, col.title),
      h('div', { class: 'paths-meta' },
        h('span', { class: 'label' }, list.length ? `${list.length - done} to do` : 'Empty'),
        timerView(col, 'pdetail-timer')));
  }

  function detailBody(col) {
    return h('section', { class: 'pcol is-full', 'data-col': col.id, 'aria-label': col.title },
      h('div', { class: 'pcol-list', 'data-list': col.id },
        goalView(col),
        tasksOf(col.id).map(taskView),
        composerFor === col.id ? composerView(col) : null),
      composerFor !== col.id
        ? h('button', { class: 'pcol-add', 'data-act': 'add-task' }, icon('plus', 16), h('span', {}, 'Add task'))
        : null);
  }

  function body() {
    if (!loading && !loadError && isMobile()) return tiles();
    if (loading) return h('div', { class: 'empty' }, h('span', { class: 'dots-loader' }, h('i'), h('i'), h('i')));
    if (loadError) return h('div', { class: 'empty' }, h('p', { class: 'empty-text' }, loadError), h('button', { class: 'btn', onclick: () => { loading = true; loadError = null; render(); load(); } }, 'Try again'));
    const cols = shown();
    renderedNarrow = embedded && narrow();
    if (embedded && cols.length > 1 && renderedNarrow) return tabbed(cols);
    if (embedded && !cols.length) {
      return h('div', { class: 'pboard is-empty' }, h('p', { class: 'empty-text' }, readOnly ? 'No paths to show.' : opts.only ? 'This path was deleted.' : 'Every path is out on the canvas.'),
        null);
    }
    return h('div', { class: 'pboard' },
      cols.map(columnView),
      // New paths come from a path's ··· menu — no button at the end of the board.
      null);
  }

  // Path on a phone (Nov 19): one thing at a time. The setpoints become tabs; the one you tap fills the
  // widget — countdown, gold goal, add task — and the next one peeks in below.
  let phoneCol = null;
  const narrow = () => el.clientWidth > 0 && el.clientWidth < 620;
  // Nov 25 — one Set-Point bar: Morning · Afternoon · Nighttime · Secondwind as one continuous bar with thin
  // dividers (no separate pills, times or numbers). The selected segment is highlighted, the red dot stays on
  // the live Set-Point even while you look at another, and only the selected Set-Point's list shows below —
  // no faded preview of the next one. Tapping a segment swaps the list in place.
  function tabbed(cols) {
    const live = cols.find((c) => stOf(c)?.phase === 'live');
    if (!cols.some((c) => c.id === phoneCol)) phoneCol = (live || cols[0]).id;
    const i = cols.findIndex((c) => c.id === phoneCol);
    const bar = h('div', { class: 'pspbar', role: 'tablist', 'aria-label': 'Set-Points', style: { '--n': cols.length } }, cols.map((c) => h('button', {
      type: 'button', role: 'tab', class: ['pspbar-seg', c.id === phoneCol && 'is-on', stOf(c)?.phase === 'live' && 'is-live'], 'aria-selected': String(c.id === phoneCol),
      title: stOf(c)?.phase === 'live' ? `${c.title} · now` : c.title,
      onclick: () => { if (phoneCol === c.id) return; phoneCol = c.id; render(); el.querySelector('.pboard')?.scrollTo({ top: 0 }); },
    }, h('span', { class: 'pspbar-label' }, c.title), stOf(c)?.phase === 'live' ? h('i', { class: 'pspbar-dot', 'aria-label': 'Live now' }) : null)));
    const board = h('div', { class: 'pboard is-tabbed is-one' }, columnView(cols[i]));
    return h('div', { class: 'pphone has-spbar' }, bar, board);
  }
  let renderedNarrow = null;
  const onNarrow = new ResizeObserver(() => { if (renderedNarrow !== null && narrow() !== renderedNarrow) render(); });
  if (embedded) onNarrow.observe(el);

  function columnView(col) {
    const list = tasksOf(col.id);
    const live = stOf(col)?.phase === 'live';
    const renaming = renamingCol === col.id;
    const allPicked = list.length && list.every((t) => picked.has(t.id));
    return h('section', { class: ['pcol', live && 'is-now', list.length > 10 && 'is-capped'], 'data-col': col.id, 'aria-label': col.title },
      h('header', { class: 'pcol-head', title: renaming || readOnly ? null : embedded ? (opts.only ? 'Drag onto your Path to snap back' : 'Drag to reorder · drag out of the widget to detach') : 'Drag to reorder' },
        renaming
          ? h('input', { class: 'pcol-rename', value: col.title, maxlength: 40, 'data-rename': col.id, 'aria-label': 'Path name' })
          : h('h2', { class: 'pcol-title', 'data-act': 'rename-col', title: 'Double-click to rename · drag to reorder' }, col.title),
        timerView(col),
        list.length && !readOnly ? h('button', { class: ['icon-btn', 'sm', allPicked && 'is-on'], 'data-act': 'select-col', 'aria-label': `Select all in ${col.title}`, 'aria-pressed': String(!!allPicked), 'data-tip': 'Select all' }, icon('selectAll', 16)) : null,
        readOnly ? null : h('button', { class: 'icon-btn sm', 'data-act': 'col-menu', 'aria-label': `${col.title} options` }, icon('more', 16))),
      h('div', { class: 'pcol-list', 'data-list': col.id },
        goalView(col),
        axViews(col),
        list.map(taskView),
        composerFor === col.id ? composerView(col) : null),
      composerFor !== col.id && !readOnly
        ? h('button', { class: 'pcol-add', 'data-act': 'add-task' }, icon('plus', 16), h('span', {}, 'Add task'))
        : null);
  }

  /* ---- Anytype items (Nov 23b; two-way Nov 24) ----
     Items from the Anytype page section / collection mapped to this Set-Point. Checking, unchecking,
     renaming, adding or deleting one here is sent to Anytype by the connector on the PC, and changes made
     in Anytype come back with the next import (the newer side wins, without duplicates). The checkmark is
     still kept per Architect day. "Remove from Path" only hides an item here. */
  const axDayOf = (ms) => spDayKey(new Date(ms), dayStart(columns, timesArg()));
  const axItem = (col, key) => importsFor(col?.id, goalDay(), { today: todayKey() }).find((x) => x.key === key) || null;
  function axViews(col) {
    if (readOnly || !anytypeOn()) return null;
    const day = goalDay();
    return importsFor(col.id, day, { today: todayKey() }).map((it) => {
      if (it.placeholder) {
        return h('article', { class: ['ptask', 'is-imported', 'is-pending', it.failed && 'is-failed'], 'data-ax': it.key, title: it.failed ? `Couldn’t add it in Anytype: ${it.message || 'error'}` : 'Adding in Anytype…' },
          h('span', { class: 'pcheck is-ghost', 'aria-hidden': 'true' }),
          h('div', { class: 'ptask-body' }, h('div', { class: 'ptask-title' }, it.fields.title, it.failed ? h('span', { class: 'pax-tag is-bad' }, 'NOT ADDED') : null)),
          h('button', { class: 'icon-btn xs ptask-more', 'data-act': 'ax-menu', 'aria-label': 'Item options' }, icon('more', 16)));
      }
      const c = checkOf(it.key, day, { item: it, dayOf: axDayOf });
      const two = twoWayReady() && !!it.mapping_id;
      const isEditing = editing && editing.id === `ax:${it.key}`;
      // Nov 25: a synced item looks and works like any Path item — no tag; the sync link stays underneath.
      const sel = picked.has(`ax:${it.key}`);
      return h('article', { class: ['ptask', 'is-imported', c.done && 'is-done', (c.pending || it.pendingEdit) && 'is-pending', sel && 'is-picked'], 'data-ax': it.key, 'aria-selected': picked.size ? String(sel) : null, title: c.pending || it.pendingEdit ? 'Saved on this device — syncing' : null },
        h('button', { class: 'pcheck', 'data-act': 'ax-toggle', role: 'checkbox', 'aria-checked': String(c.done), 'aria-label': `${c.done ? 'Mark not done' : 'Mark done'}: ${it.fields?.title || ''}` }, icon('check', 12, { weight: 2.4 })),
        h('div', { class: 'ptask-body' },
          isEditing
            ? h('textarea', { class: 'ptask-input', rows: 1, 'data-ax-rename': it.key, 'aria-label': 'Rename in Architect and Anytype', value: it.fields?.title || '' })
            : h('div', { class: 'ptask-title', 'data-act': 'ax-rename' }, it.fields?.title || 'Untitled'),
          it.fields?.body ? h('div', { class: 'ptask-note' }, it.fields.body) : null),
        h('button', { class: 'icon-btn xs ptask-more', 'data-act': 'ax-menu', 'aria-label': 'Task options' }, icon('more', 16)));
    });
  }
  function axStatus() {
    if (readOnly || !anytypeOn() || loading || loadError) return null;
    const st = importStatus();
    return st ? h('div', { class: ['pax-status', `is-${st.tone}`], role: 'status' }, h('i'), h('span', {}, st.text)) : null;
  }

  // "#12" in a task title links to ticket #012 on the Ticket board.
  function titleView(text) {
    const parts = String(text || 'Untitled').split(/(#\d{1,5}\b)/);
    return parts.map((part) => (/^#\d{1,5}$/.test(part)
      ? h('span', { class: 'ptask-ticket', 'data-act': 'open-ticket', 'data-no': String(Number(part.slice(1))), title: 'Open ticket' }, `#${part.slice(1).padStart(3, '0')}`)
      : part));
  }

  function goalView(col) {
    if (!winOf(col)) return null;
    const g = goalOf(col);
    const ed = editing?.id === `goal:${col.id}`;
    if (readOnly && !g.text) return null;
    return h('article', { class: ['ptask', 'is-goal', g.done && 'is-done', ed && 'is-editing', !g.text && 'is-unset'], 'data-goal': col.id },
      h('button', {
        class: 'pcheck', 'data-act': 'goal-toggle', role: 'checkbox', 'aria-checked': String(g.done), disabled: !g.text,
        'aria-label': g.text ? `${g.done ? 'Goal not met yet' : 'Goal met'}: ${g.text}` : 'Set a goal first',
      }, icon('check', 12, { weight: 2.4 })),
      h('div', { class: 'ptask-body' },
        ed
          ? h('textarea', { class: 'ptask-input', rows: 1, 'data-editor': 'goal', maxlength: 140, placeholder: 'Setpoint Goal', 'aria-label': `${col.title} goal`, value: g.text })
          : h('div', { class: 'ptask-title', 'data-act': 'edit-goal', title: readOnly ? null : 'Click to set this setpoint’s goal' }, g.text || 'Setpoint Goal')));
  }

  function taskView(t) {
    const editTitle = editing?.id === t.id && editing.field === 'title';
    const editNote = editing?.id === t.id && editing.field === 'note';
    const sel = picked.has(t.id);
    return h('article', { class: ['ptask', t.done && 'is-done', (editTitle || editNote) && 'is-editing', sel && 'is-picked', t.private && 'is-private'], 'data-task': t.id, 'aria-selected': picked.size ? String(sel) : null },
      h('button', {
        class: 'pcheck', 'data-act': 'toggle', role: 'checkbox', 'aria-checked': String(!!t.done),
        'aria-label': `${t.done ? 'Mark not done' : 'Mark done'}: ${t.title}`,
      }, icon('check', 12, { weight: 2.4 })),
      h('div', { class: 'ptask-body' },
        editTitle
          ? textEditor(t.title, 'title')
          : h('div', { class: 'ptask-title', 'data-act': 'edit-title' }, t.private ? h('span', { class: 'ptask-lock', title: 'Only you can see this' }, icon('lock', 11)) : null, titleView(t.title),
            t.repeat ? h('span', { class: 'ptask-rep', title: `Repeats: ${repeatLabel(t.repeat)} — never cleared, unchecks itself` }, icon('repeat', 10), repeatLabel(t.repeat)) : null),
        editNote
          ? textEditor(t.note, 'note')
          : t.note ? h('div', { class: 'ptask-note', 'data-act': 'edit-note' }, t.note) : null),
      readOnly ? null : h('button', { class: 'icon-btn xs ptask-more', 'data-act': 'task-menu', 'aria-label': 'Task options' }, icon('more', 16)));
  }

  function textEditor(value, field) {
    return h('textarea', {
      class: ['ptask-input', field === 'note' && 'is-note'],
      rows: 1,
      'data-editor': field,
      placeholder: field === 'note' ? 'Add a note' : 'Task',
      'aria-label': field === 'note' ? 'Note' : 'Task title',
      value: value || '',
    });
  }

  function composerView(col) {
    return h('div', { class: 'ptask is-composer' },
      h('span', { class: 'pcheck is-ghost', 'aria-hidden': 'true' }),
      h('textarea', { class: 'ptask-input', rows: 1, 'data-composer': col.id, placeholder: 'What needs doing?', 'aria-label': `New task in ${col.title}` }));
  }

  function autosize(ta) {
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
  }

  function focusActive() {
    const ta = el.querySelector('[data-editor], [data-composer], [data-rename], [data-rename-title], [data-ax-rename]');
    if (!ta) return;
    if (ta.tagName === 'TEXTAREA') autosize(ta);
    ta.focus();
    const len = ta.value.length;
    if (ta.dataset.rename || ta.dataset.renameTitle || ta.dataset.axRename) ta.select();
    else ta.setSelectionRange(len, len);
  }

  /* ---------------- Selection ---------------- */

  const renderSelBar = () => {};

  function clearPick() {
    if (!picked.size) return;
    picked = new Set();
    anchorId = null;
    render();
  }

  function togglePick(task, { range = false } = {}) {
    if (range && anchorId) {
      const list = ordered();
      const a = list.findIndex((t) => t.id === anchorId);
      const b = list.findIndex((t) => t.id === task.id);
      if (a >= 0 && b >= 0) {
        const [i, j] = a < b ? [a, b] : [b, a];
        for (const t of list.slice(i, j + 1)) picked.add(t.id);
        render();
        return;
      }
    }
    if (picked.has(task.id)) picked.delete(task.id); else picked.add(task.id);
    anchorId = task.id;
    editing = null; composerFor = null;
    render();
  }

  function selectColumn(col) {
    const ids = tasksOf(col.id).map((t) => t.id);
    const all = ids.length && ids.every((id) => picked.has(id));
    if (all) ids.forEach((id) => picked.delete(id));
    else ids.forEach((id) => picked.add(id));
    editing = null; composerFor = null;
    render();
  }

  async function bulkDone(done) {
    const day = goalDay();
    for (const it of axPicked()) if (checkOf(it.key, day, { item: it, dayOf: axDayOf }).done !== done) setCheck(it.key, day, done, it);
    const list = pickedTasks().filter((t) => !!t.done !== done);
    const patches = list.map((t) => { const p = doneP(t, done); Object.assign(t, p); return p; });
    render();
    try { await Promise.all(list.map((t, i) => db.update('path_tasks', t.id, patches[i]))); } catch (e) { fail(e); }
  }

  function bulkMoveMenu(anchor) {
    menu(anchor, [
      { header: 'Move to' },
      ...columns.map((c) => ({ label: c.title, icon: 'toPaths', onSelect: () => bulkMove(c.id) })),
    ], { side: 'top' });
  }

  async function bulkMove(colId, prevPos = undefined, nextPos = undefined) {
    const list = pickedTasks();
    if (!list.length) return;
    const ids = new Set(list.map((t) => t.id));
    if (prevPos === undefined) { prevPos = tasksOf(colId).filter((t) => !ids.has(t.id)).at(-1)?.position ?? null; nextPos = null; }
    // Spread the moved tasks evenly between their new neighbours, keeping their order.
    let lo = prevPos;
    const patches = list.map((t, i) => {
      const hi = nextPos;
      let pos;
      if (lo == null && hi == null) pos = (i + 1) * 1024;
      else if (hi == null) pos = lo + 1024;
      else if (lo == null) pos = hi - 1024 * (list.length - i);
      else pos = lo + (hi - lo) / (list.length - i + 1);
      lo = pos;
      t.column_id = colId;
      t.position = pos;
      return { id: t.id, column_id: colId, position: pos };
    });
    render();
    try { await Promise.all(patches.map((p) => db.update('path_tasks', p.id, { column_id: p.column_id, position: p.position }))); } catch (e) { fail(e); }
  }

  // Tasks go back to Fleeting Ideas as ideas (dropped at x/y, or anywhere when sent from a menu).
  async function toIdeas(list, at = null) {
    if (!list.length) return false;
    const detail = { texts: list.map((t) => t.title).filter(Boolean), handled: false, ...(at || {}) };
    window.dispatchEvent(new CustomEvent('architect:drop-idea', { detail }));
    if (!detail.handled) { if (!at) toast('No Fleeting Moments or ideas canvas open here — open Side Chat’s lightbulb.', { ms: 2600 }); return false; }
    const ids = new Set(list.map((t) => t.id));
    tasks = tasks.filter((t) => !ids.has(t.id));
    picked = new Set();
    render();
    toast(`Back in your ideas${list.length > 1 ? ` (${list.length})` : ''}.`, { ms: 2000 });
    try { await db.remove('path_tasks', [...ids]); } catch (e) { fail(e); }
    return true;
  }

  async function bulkDelete() {
    const list = pickedTasks();
    const ax = axPicked();
    if (ax.length) {
      // Synced items: deleted in Anytype too when the link is two-way (it asks first); otherwise removed
      // from Path only. Either way, nothing comes back with the next sync.
      const both = ax.filter((it) => twoWayReady() && it.mapping_id);
      if (both.length && !(await confirmDialog(`Delete ${plural(list.length + ax.length, 'task')}?`, `${plural(both.length, 'synced item')} ${both.length === 1 ? 'is' : 'are'} deleted in Anytype too (moved to its bin).`, { ok: 'Delete' }))) return;
      for (const it of ax) { if (both.includes(it)) deleteItem(it); else hideItem(it); picked.delete(`ax:${it.key}`); }
    }
    if (!list.length) { picked = new Set(); render(); return; }
    const ids = new Set(list.map((t) => t.id));
    tasks = tasks.filter((t) => !ids.has(t.id));
    picked = new Set();
    render();
    try { await db.remove('path_tasks', [...ids]); } catch (e) { fail(e); }
  }

  async function restore(copies) {
    const live = new Set(columns.map((c) => c.id));
    const back = copies.filter((t) => live.has(t.column_id) && !tasks.some((x) => x.id === t.id));
    if (!back.length) return;
    tasks.push(...back);
    render();
    const rows = back.map(({ created_at, updated_at, user_id, ...r }) => r);
    try { await db.insert('path_tasks', rows); } catch (e) { fail(e); }
  }

  /* ---------------- Mutations ---------------- */

  async function addTask(colId, text) {
    // A Set-Point fed by Anytype (two-way): a new task is created in Anytype and comes back linked.
    const ax = !readOnly && anytypeOn() && twoWayReady() && getPref('anytypeAddTo', true) !== false ? mappingsFor(colId)[0] : null;
    if (ax && !viewDay) { addItem(ax.id, text); render(); return; }
    const list = tasksOf(colId);
    const t = { id: uid(), column_id: colId, title: text, note: '', done: false, position: posBetween(list.at(-1)?.position ?? null, null) };
    if (viewDay) t.day = viewDay;
    tasks.push(t);
    render();
    try { await db.insert('path_tasks', t); } catch (e) { dayFail(e) || fail(e); }
  }

  async function patchTask(t, patch) {
    Object.assign(t, patch);
    render();
    try { await db.update('path_tasks', t.id, patch); } catch (e) { repeatFail(e) || dayFail(e) || fail(e); }
  }
  // Planning ahead needs the `day` column (supabase/nov12.sql).
  function dayFail(e) {
    if (!/\bday\b/i.test(String(e?.message || e))) return false;
    toast('Planning days ahead needs one database update — run supabase/nov12.sql in Supabase.', { tone: 'error', ms: 7000 });
    return true;
  }

  async function deleteTask(t) {
    tasks = tasks.filter((x) => x.id !== t.id);
    picked.delete(t.id);
    render();
    try { await db.remove('path_tasks', t.id); } catch (e) { fail(e); }
  }

  async function duplicateTask(t) {
    const list = tasksOf(t.column_id);
    const i = list.findIndex((x) => x.id === t.id);
    const copy = { ...t, id: uid(), done: false, position: posBetween(t.position, list[i + 1]?.position ?? null) };
    delete copy.created_at; delete copy.updated_at; delete copy.user_id;
    tasks.push(copy);
    render();
    try { await db.insert('path_tasks', copy); } catch (e) { fail(e); }
  }

  async function moveTask(t, colId, position) {
    t.column_id = colId;
    t.position = position;
    render();
    try { await db.update('path_tasks', t.id, { column_id: colId, position }); } catch (e) { fail(e); }
  }

  async function addColumn() {
    const name = await promptDialog('New path', { placeholder: 'e.g. Evening', ok: 'Create path', label: 'Name' });
    if (!name) return;
    const col = { id: uid(), title: name, position: posBetween(columns.at(-1)?.position ?? null, null) };
    columns.push(col);
    render();
    el.querySelector('.pboard')?.scrollTo({ left: 1e6, behavior: 'smooth' });
    try { await db.insert('path_columns', col); } catch (e) { fail(e); }
  }

  async function renameColumn(col, name) {
    renamingCol = null;
    name = name.trim();
    if (!name || name === col.title) { render(); return; }
    col.title = name;
    render();
    try { await db.update('path_columns', col.id, { title: name }); } catch (e) { fail(e); }
  }

  async function renameTitle(name) {
    renamingTitle = false;
    name = name.replace(/\s+/g, ' ').trim() || DEFAULT_TITLE;
    if (name === title) { render(); return; }
    title = name;
    render();
    try { await setPref('pathsTitle', name); } catch (e) { fail(e); }
  }

  async function placeColumn(col, position) {
    col.position = position;
    sortCols();
    render();
    try { await db.update('path_columns', col.id, { position }); } catch (e) { fail(e); }
  }

  function shiftColumn(col, dir) {
    const i = columns.indexOf(col);
    const j = i + dir;
    if (j < 0 || j >= columns.length) return;
    const after = dir > 0 ? columns[j] : columns[j - 1];
    const before = dir > 0 ? columns[j + 1] : columns[j];
    placeColumn(col, posBetween(after?.position ?? null, before?.position ?? null));
  }

  async function clearDone(col) {
    const gone = tasksOf(col.id).filter((t) => t.done && !t.repeat); // recurring tasks are never cleared
    if (!gone.length) return;
    const ids = gone.map((t) => t.id);
    tasks = tasks.filter((t) => !ids.includes(t.id));
    ids.forEach((id) => picked.delete(id));
    render();
    try { await db.remove('path_tasks', ids); } catch (e) { fail(e); }
  }

  async function deleteColumn(col) {
    const n = tasksOf(col.id).length;
    const ok = await confirmDialog(`Delete “${col.title}”?`, n ? `Its ${n} ${n === 1 ? 'task' : 'tasks'} will be deleted too.` : 'This path is empty.', { ok: 'Delete path' });
    if (!ok) return;
    const ids = tasksOf(col.id).map((t) => t.id);
    columns = columns.filter((c) => c.id !== col.id);
    if (openCol === col.id) { openCol = null; if (isMobile()) go('paths'); }
    tasks = tasks.filter((t) => t.column_id !== col.id);
    ids.forEach((id) => picked.delete(id));
    render();
    try {
      if (ids.length) await db.remove('path_tasks', ids);
      await db.remove('path_columns', col.id);
    } catch (e) { fail(e); }
  }

  /* ---------------- Time windows ---------------- */

  async function editTime(col) {
    const cur = windowOf(col);
    let mode = cur ? 'window' : 'none';
    const start = h('input', { class: 'input', type: 'time', value: cur?.[0] || '07:00', 'aria-label': 'Starts' });
    const end = h('input', { class: 'input', type: 'time', value: cur?.[1] || '13:00', 'aria-label': 'Ends' });
    const fields = h('div', { class: 'ptime-fields' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Starts'), start),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Ends'), end));
    const seg = h('div', { class: 'ptime-seg', role: 'radiogroup', 'aria-label': 'Time window' });
    const paint = () => {
      seg.replaceChildren(...[['window', 'Setpoint'], ['none', 'None']].map(([id, label]) =>
        h('button', { type: 'button', role: 'radio', 'aria-checked': String(mode === id), class: ['ptime-opt', mode === id && 'is-on'], onclick: () => { mode = id; paint(); } }, label)));
      fields.hidden = mode !== 'window';
    };
    paint();
    const ok = await dialog({
      title: `${col.title} — setpoint`,
      body: h('div', { class: 'stack' },
        seg, fields,
        h('p', { class: 'dlg-text ptime-hint' }, 'A setpoint shows a countdown while its window runs. Finish every task in it before the timer ends to dominate it — the Tracker counts it for you. The times stay hidden; a window can run past midnight.')),
      actions: [{ label: 'Cancel', value: false }, { label: 'Save', primary: true, value: true }],
    });
    if (!ok) return;
    const all = { ...(getPref('pathTimes', {}) || {}) };
    all[col.id] = mode === 'none' ? { none: true } : { start: start.value || '00:00', end: end.value || '00:00' };
    try {
      await setPref('pathTimes', all);
      await setPref('spDayStart', dayStart(columns)); // partners' trackers use it to line days up
    } catch (e) { fail(e); }
    render();
  }

  /* ---------------- PDF export ---------------- */

  async function exportPdf() {
    const total = tasks.length;
    const done = tasks.filter((t) => t.done).length;
    const sheet = h('div', { class: 'ppr' },
      h('header', { class: 'ppr-head' },
        h('h1', { class: 'ppr-title' }, title),
        h('div', { class: 'ppr-meta' }, h('span', {}, fmtDate()), h('span', {}, `${done}/${total} done`))),
      h('div', { class: 'ppr-cols' },
        columns.map((col) => {
          const list = tasksOf(col.id);
          return h('section', { class: 'ppr-col' },
            h('header', { class: 'ppr-col-head' },
              h('h2', {}, col.title),
              h('span', {}, list.length ? `${list.filter((t) => t.done).length}/${list.length}` : '0')),
            list.length
              ? h('ol', { class: 'ppr-list' }, list.map((t) => h('li', { class: t.done ? 'is-done' : null },
                h('i', { class: 'ppr-check' }, t.done ? icon('check', 10, { weight: 2.6 }) : null),
                h('div', {}, h('div', { class: 'ppr-task' }, t.title || 'Untitled'), t.note ? h('div', { class: 'ppr-note' }, t.note) : null))))
              : h('p', { class: 'ppr-empty' }, 'Empty'));
        })));
    // Measure off-screen at natural size, then print on a page that fits it exactly.
    const probe = h('div', { class: 'print-probe' }, sheet);
    document.body.append(probe);
    await document.fonts?.ready;
    const width = Math.ceil(sheet.scrollWidth);
    const height = Math.ceil(sheet.scrollHeight);
    probe.remove();
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    pdfHint();
    printToPdf({ content: sheet, width, height, title: `${title} ${fmtDate()}`, background: bg });
  }

  /* ---------------- Events ---------------- */

  const taskOf = (node) => tasks.find((t) => t.id === node.closest('[data-task]')?.dataset.task);
  const colOf = (node) => columns.find((c) => c.id === node.closest('[data-col]')?.dataset.col);
  const offs = [];

  offs.push(delegate(el, 'click', '[data-act]', (e, t) => {
    if (suppressClick) return;
    const act = t.dataset.act;
    const task = taskOf(t);
    const col = colOf(t);
    if (act === 'open-ticket' && !(e.metaKey || e.ctrlKey || e.shiftKey || picked.size)) {
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('architect:open-ticket', { detail: { no: Number(t.dataset.no) } }));
      return;
    }
    if (readOnly) return;
    if (act === 'ax-toggle' || act === 'ax-menu' || act === 'ax-rename') {
      const key = t.closest('[data-ax]')?.dataset.ax;
      if (!key) return;
      const day = goalDay();
      const it = axItem(col, key);
      // Selecting works exactly like Path tasks: ⌘/Ctrl-click toggles, Shift-click too; once anything is
      // selected, a click toggles.
      if (act !== 'ax-menu' && act !== 'ax-toggle' && !it?.placeholder && (e.metaKey || e.ctrlKey || e.shiftKey || picked.size)) {
        const id = `ax:${key}`;
        if (picked.has(id)) picked.delete(id); else picked.add(id);
        editing = null; composerFor = null; render(); return;
      }
      if (act === 'ax-menu' && picked.has(`ax:${key}`) && picked.size > 1) { selectionMenu(t); return; }
      if (act === 'ax-toggle') { if (it) setCheck(key, day, !checkOf(key, day, { item: it, dayOf: axDayOf }).done, it); render(); return; }
      if (act === 'ax-rename') { if (!(twoWayReady() && !!it?.mapping_id)) return; editing = { id: `ax:${key}`, field: 'ax' }; composerFor = null; render(); return; }
      if (it?.placeholder) {
        menu(t, [{ label: it.failed ? 'Dismiss' : 'Cancel adding', icon: 'close', onSelect: () => dropOp(key) }], { align: 'end' });
        return;
      }
      const two = twoWayReady() && !!it?.mapping_id;
      const sync = () => { requestSync(); loadImports({ force: true }).then(render); toast('Syncing with Anytype…', { ms: 1600 }); };
      const done = it ? checkOf(key, day, { item: it, dayOf: axDayOf }).done : false;
      menu(t, [
        two ? { label: 'Edit task', icon: 'edit', onSelect: () => { editing = { id: `ax:${key}`, field: 'ax' }; composerFor = null; render(); } } : null,
        it ? { label: done ? 'Mark not done' : 'Mark done', icon: 'check', onSelect: () => { setCheck(key, day, !done, it); render(); } } : null,
        { label: picked.has(`ax:${key}`) ? 'Deselect' : 'Select', icon: 'selectAll', kbd: '⌘Click', onSelect: () => { const id = `ax:${key}`; if (picked.has(id)) picked.delete(id); else picked.add(id); render(); } },
        '-',
        it ? { label: 'Remove from Path', icon: 'eyeOff', onSelect: () => { hideItem(it).then(render); toast('Removed from Path — it stays in Anytype. Restore it in Settings → Integrations.', { ms: 3600 }); } } : null,
        '-',
        it ? { label: 'Open in Anytype', icon: 'external', onSelect: () => { location.href = anytypeLink(it); } } : null,
        { label: 'Sync now', icon: 'history', onSelect: sync },
        { label: 'Anytype settings…', icon: 'settings', onSelect: () => import('./settings.js').then((m) => m.openSettings({ tab: 'integrations' })) },
        two ? '-' : null,
        two ? { label: 'Delete from both', icon: 'trash', danger: true, onSelect: async () => {
          if (!(await confirmDialog(`Delete “${it.fields?.title || 'this item'}” from both?`, 'It’s deleted in Anytype (moved to its bin) and removed from your Path.', { ok: 'Delete from both' }))) return;
          deleteItem(it); render();
        } } : null,
      ].filter(Boolean), { align: 'end' });
      return;
    }
    // Selecting: ⌘/Ctrl-click toggles, Shift-click selects a range; once anything is selected, a click toggles.
    if (task && (act === 'edit-title' || act === 'edit-note' || act === 'open-ticket') && (e.metaKey || e.ctrlKey || e.shiftKey || picked.size)) {
      togglePick(task, { range: e.shiftKey });
      return;
    }
    if (act === 'goal-toggle' && col) { const g = goalOf(col); if (g.text) saveGoal(col, { done: !g.done }); return; }
    if (act === 'edit-goal' && col) { editing = { id: `goal:${col.id}`, field: 'goal' }; composerFor = null; render(); return; }
    if (act === 'toggle' && task) patchTask(task, doneP(task, !task.done));
    else if ((act === 'edit-title' || act === 'open-ticket') && task) { editing = { id: task.id, field: 'title' }; composerFor = null; render(); }
    else if (act === 'edit-note' && task) { editing = { id: task.id, field: 'note' }; composerFor = null; render(); }
    else if (act === 'add-task' && col) { composerFor = col.id; editing = null; render(); }
    else if (act === 'new-col') addColumn();
    else if (act === 'task-menu' && task) taskMenu(t, task);
    else if (act === 'col-menu' && col) colMenu(t, col);
    else if (act === 'select-col' && col) selectColumn(col);
    else if (act === 'open-col' && col) openPath(col.id);
    else if (act === 'close-col') closePath();
    else if (act === 'rename-title') { renamingTitle = true; render(); }
    else if (act === 'export-pdf') exportPdf();
  }));

  // Clicking empty space clears the selection.
  el.addEventListener('click', (e) => {
    if (suppressClick || !picked.size) return;
    if (e.target.closest('.ptask, button, input, textarea, .menu')) return;
    clearPick();
  });

  offs.push(delegate(el, 'dblclick', '[data-act="rename-col"]', (e, t) => {
    const col = colOf(t);
    if (!col || readOnly) return;
    renamingCol = col.id;
    render();
  }));

  el.addEventListener('pointerover', (e) => { hoverCol = e.target.closest?.('[data-col]')?.dataset.col || null; });

  const onActive = (e) => { active = el.contains(e.target); };
  if (embedded) document.addEventListener('pointerdown', onActive, true);
  function onKey(e) {
    if (isTypingTarget(e.target) || document.querySelector('.dlg')) return;
    if (embedded && (!active || readOnly || !el.isConnected)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'a' && !loading) {
      e.preventDefault();
      const col = shown().find((c) => c.id === (openCol && isMobile() ? openCol : hoverCol));
      const scope = col ? tasksOf(col.id) : ordered();
      // A second ⌘A inside a fully selected path widens to everything.
      const ids = scope.every((t) => picked.has(t.id)) ? ordered().map((t) => t.id) : scope.map((t) => t.id);
      ids.forEach((id) => picked.add(id));
      editing = null; composerFor = null;
      render();
    } else if (e.key === 'Escape' && picked.size) {
      clearPick();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && picked.size) {
      e.preventDefault();
      bulkDelete();
    } else if (e.key.toLowerCase() === 'd' && !mod && picked.size) {
      const day = goalDay();
      bulkDone(!(pickedTasks().every((t) => t.done) && axPicked().every((it) => checkOf(it.key, day, { item: it, dayOf: axDayOf }).done)));
    }
  }
  window.addEventListener('keydown', onKey);

  function taskMenu(anchor, task) {
    if (picked.has(task.id) && picked.size > 1) { selectionMenu(anchor); return; }
    const others = columns.filter((c) => c.id !== task.column_id);
    menu(anchor, [
      { label: task.private ? 'Show to others' : 'Hide from others', icon: task.private ? 'eye' : 'lock', onSelect: () => patchTask(task, { private: !task.private }) },
      { label: 'Edit task', icon: 'edit', onSelect: () => { editing = { id: task.id, field: 'title' }; render(); } },
      { label: task.note ? 'Edit note' : 'Add note', icon: 'note', onSelect: () => { editing = { id: task.id, field: 'note' }; render(); } },
      { label: task.done ? 'Mark not done' : 'Mark done', icon: 'check', onSelect: () => patchTask(task, doneP(task, !task.done)) },
      readOnly ? null : { label: task.repeat ? `Repeat: ${repeatLabel(task.repeat)}…` : 'Repeat…', icon: 'repeat', onSelect: () => setTimeout(() => repeatMenu(anchor, task), 0) },
      { label: picked.has(task.id) ? 'Deselect' : 'Select', icon: 'selectAll', kbd: '⌘Click', onSelect: () => togglePick(task) },
      { label: 'Duplicate', icon: 'copy', onSelect: () => duplicateTask(task) },
      readOnly ? null : { label: 'Plan for another day…', icon: 'calendar', onSelect: () => dayMenu(anchor, [task]) },
      readOnly || !embedded ? null : { label: 'Put on the board', icon: 'board', onSelect: () => window.dispatchEvent(new CustomEvent('architect:task-to-board', { detail: { id: task.id } })) },
      '-',
      { header: 'Move to' },
      ...others.map((c) => ({
        label: c.title, icon: 'toPaths',
        onSelect: () => moveTask(task, c.id, posBetween(tasksOf(c.id).at(-1)?.position ?? null, null)),
      })),
      '-',
      { label: 'Delete task', icon: 'trash', danger: true, onSelect: () => deleteTask(task) },
    ], { align: 'end' });
  }

  function dayMenu(anchor, list) {
    const today = todayKey();
    const cur = list.length === 1 ? dayOfTask(list[0]) : undefined;
    menu(anchor, [
      { header: 'Plan for' },
      ...Array.from({ length: 8 }, (_, i) => (i ? addDays(today, i) : null)).map((k, i) => ({
        label: dayLabel(k, i), icon: 'calendar', checked: cur === undefined ? null : cur === k,
        onSelect: async () => {
          list.forEach((t) => { t.day = k; });
          picked = new Set();
          render();
          try { await Promise.all(list.map((t) => db.update('path_tasks', t.id, { day: k }))); } catch (e) { dayFail(e) || fail(e); }
          toast(k ? `Planned for ${dayLabel(k, Math.round((new Date(k) - new Date(today)) / 86_400_000))}.` : 'Back on today’s path.', { ms: 1800 });
        },
      })),
      '-',
      { label: 'Pick a date…', icon: 'calendar', onSelect: () => setTimeout(() => pathCalendar(anchor, { selected: cur || todayKey(), onPick: async (k) => {
        const day = k === todayKey() ? null : k;
        list.forEach((t) => { t.day = day; });
        picked = new Set();
        render();
        try { await Promise.all(list.map((t) => db.update('path_tasks', t.id, { day }))); } catch (e) { dayFail(e) || fail(e); }
        toast(day ? `Planned for ${dayFull(day)}.` : 'Back on today’s path.', { ms: 1800 });
      } }), 0) },
    ], { align: 'end' });
  }

  // ··· on any selected task: act on every selected task.
  function selectionMenu(anchor) {
    const list = pickedTasks();
    const ax = axPicked();
    const day = goalDay();
    const allDone = list.every((t) => t.done) && ax.every((it) => checkOf(it.key, day, { item: it, dayOf: axDayOf }).done);
    menu(anchor, [
      { header: `${list.length + ax.length} selected` },
      { label: allDone ? 'Mark not done' : 'Mark done', icon: 'check', kbd: 'D', onSelect: () => bulkDone(!allDone) },
      '-',
      { header: 'Move to' },
      ...columns.map((c) => ({ label: c.title, icon: 'toPaths', onSelect: () => bulkMove(c.id) })),
      '-',
      { label: 'Clear selection', icon: 'close', kbd: 'Esc', onSelect: clearPick },
      { label: `Delete ${plural(list.length + ax.length, 'task')}`, icon: 'trash', kbd: 'Del', danger: true, onSelect: bulkDelete },
    ], { align: 'end' });
  }

  function colMenu(anchor, col) {
    const i = columns.indexOf(col);
    const doneCount = tasksOf(col.id).filter((t) => t.done && !t.repeat).length;
    const n = tasksOf(col.id).length;
    menu(anchor, [
      { label: 'Rename', icon: 'edit', onSelect: () => { renamingCol = col.id; render(); } },
      { label: 'New path…', icon: 'plus', onSelect: addColumn },
      { label: winOf(col) ? 'Setpoint timer…' : 'Make setpoint…', icon: 'clock', onSelect: () => editTime(col) },
      { label: 'Select all', icon: 'selectAll', kbd: '⌘A', disabled: !n, onSelect: () => selectColumn(col) },
      { label: 'Move left', icon: 'chevronLeft', disabled: i === 0, onSelect: () => shiftColumn(col, -1) },
      { label: 'Move right', icon: 'chevronRight', disabled: i === columns.length - 1, onSelect: () => shiftColumn(col, 1) },
      { label: doneCount ? `Clear ${doneCount} done` : 'Clear done', icon: 'check', disabled: !doneCount, onSelect: () => clearDone(col) },
      anytypeOn() && twoWayReady() && mappingsFor(col.id).length ? { label: 'New tasks go to Anytype', icon: 'anytype', checked: getPref('anytypeAddTo', true) !== false, onSelect: () => setPref('anytypeAddTo', getPref('anytypeAddTo', true) === false).then(render).catch(() => {}) } : null,
      '-',
      embedded && opts.onDetach && !opts.only ? '-' : null,
      embedded && opts.onDetach && !opts.only ? { label: 'Detach to canvas', icon: 'external', onSelect: () => opts.onDetach(col.id, null) } : null,
      embedded && opts.onSnap && opts.only ? { label: 'Snap back into Path', icon: 'collapse', onSelect: () => opts.onSnap() } : null,
      '-',
      { label: 'Delete path', icon: 'trash', danger: true, onSelect: () => deleteColumn(col) },
    ].filter(Boolean), { align: 'end' });
  }

  // Inline editors: commit on Enter / blur, cancel on Escape.
  el.addEventListener('input', (e) => {
    if (e.target.tagName === 'TEXTAREA') autosize(e.target);
  });

  el.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t.dataset.composer) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const v = t.value.trim();
        t.value = '';
        if (v) addTask(t.dataset.composer, v);   // keeps composer open for rapid entry
        else { composerFor = null; render(); }
      } else if (e.key === 'Escape') { composerFor = null; render(); }
    } else if (t.dataset.editor) {
      const note = t.dataset.editor === 'note';
      if (e.key === 'Escape') { editing = null; render(); }
      else if (e.key === 'Enter' && (!note || e.metaKey || e.ctrlKey) && !e.shiftKey) { e.preventDefault(); t.blur(); }
    } else if (t.dataset.axRename) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); t.blur(); }
      else if (e.key === 'Escape') { editing = null; render(); }
    } else if (t.dataset.rename || t.dataset.renameTitle) {
      if (e.key === 'Enter') { e.preventDefault(); t.blur(); }
      else if (e.key === 'Escape') { renamingCol = null; renamingTitle = false; render(); }
    } else if (t.dataset.act === 'rename-title' && e.key === 'Enter') {
      renamingTitle = true; render();
    }
  });

  el.addEventListener('focusout', (e) => {
    if (rendering) return;
    const t = e.target;
    if (t.dataset.axRename) {
      const key = t.dataset.axRename;
      const it = axItem(columns.find((c) => c.id === t.closest('[data-col]')?.dataset.col) || null, key) || columns.map((c) => axItem(c, key)).find(Boolean);
      editing = null;
      const v = t.value.replace(/\s+/g, ' ').trim();
      if (it && v && v !== it.fields?.title) renameItem(it, v);
      render();
      return;
    }
    if (t.dataset.composer) {
      const v = t.value.trim();
      const colId = t.dataset.composer;
      composerFor = null;
      if (v) addTask(colId, v); else render();
    } else if (t.dataset.editor === 'goal' && editing?.field === 'goal') {
      const col = columns.find((c) => `goal:${c.id}` === editing.id);
      editing = null;
      const v = t.value.replace(/\s+/g, ' ').trim();
      if (col && v !== goalOf(col).text) saveGoal(col, { text: v, ...(v ? {} : { done: false }) }); else render();
    } else if (t.dataset.editor && editing) {
      const task = tasks.find((x) => x.id === editing.id);
      const field = editing.field;
      editing = null;
      if (!task) { render(); return; }
      const v = field === 'title' ? t.value.replace(/\s+/g, ' ').trim() : t.value.trim();
      if (field === 'title' && !v) { render(); return; }
      if (v !== (task[field] || '')) patchTask(task, { [field]: v }); else render();
    } else if (t.dataset.rename) {
      const col = columns.find((c) => c.id === t.dataset.rename);
      if (col) renameColumn(col, t.value); else { renamingCol = null; render(); }
    } else if (t.dataset.renameTitle) {
      renameTitle(t.value);
    }
  });

  const swallowClick = () => { suppressClick = true; setTimeout(() => { suppressClick = false; }, 0); };

  /* ---------------- Pointer: drag tasks, drag paths, lasso (mouse / pen) ---------------- */

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.pointerType === 'touch' || readOnly) return;
    if (e.target.closest('button, textarea, input')) return;
    const card = e.target.closest('.ptask:not(.is-composer):not(.is-editing):not(.is-goal):not(.is-imported)');
    if (card) {
      drag = { card, id: card.dataset.task, x0: e.clientX, y0: e.clientY, started: false };
      listen(onDragMove, onDragEnd);
      return;
    }
    const head = e.target.closest('.pcol-head');
    if (head && !isMobile()) {
      const colEl = head.closest('.pcol');
      colDrag = { colEl, id: colEl.dataset.col, x0: e.clientX, y0: e.clientY, started: false };
      listen(onColMove, onColEnd);
      return;
    }
    if (e.target.closest('.pboard, .paths') && !e.target.closest('.paths-head, .pcol-add, a')) {
      marquee = { x0: e.clientX, y0: e.clientY, started: false, base: e.shiftKey || e.metaKey || e.ctrlKey ? new Set(picked) : new Set() };
      listen(onLassoMove, onLassoEnd);
    }
  });

  let activeMove = null, activeEnd = null;
  function listen(move, end) {
    activeMove = move; activeEnd = end;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end, { once: true });
    window.addEventListener('pointercancel', end, { once: true });
  }
  function unlisten() {
    if (activeMove) window.removeEventListener('pointermove', activeMove);
    if (activeEnd) { window.removeEventListener('pointerup', activeEnd); window.removeEventListener('pointercancel', activeEnd); }
    activeMove = activeEnd = null;
  }

  function autoScroll(e) {
    const board = el.querySelector('.pboard');
    if (board) {
      const br = board.getBoundingClientRect();
      if (e.clientX < br.left + 60) board.scrollLeft -= 14;
      else if (e.clientX > br.right - 60) board.scrollLeft += 14;
    }
    if (e.clientY < 80) window.scrollBy(0, -12);
    else if (e.clientY > window.innerHeight - 60) window.scrollBy(0, 12);
  }

  /* Tasks — dragging a selected task carries the whole selection along. */
  function beginDrag(e) {
    const r = drag.card.getBoundingClientRect();
    drag.started = true;
    drag.dx = e.clientX - r.left;
    drag.dy = e.clientY - r.top;
    if (!picked.has(drag.id) && picked.size) { picked = new Set(); renderSelBar(); el.querySelectorAll('.is-picked').forEach((n) => n.classList.remove('is-picked')); }
    const group = picked.has(drag.id) && picked.size > 1 ? [...picked] : [drag.id];
    drag.group = new Set(group);
    drag.ghost = drag.card.cloneNode(true);
    drag.ghost.classList.add('ptask-ghost');
    if (group.length > 1) drag.ghost.append(h('span', { class: 'ptask-ghost-count' }, String(group.length)));
    Object.assign(drag.ghost.style, { width: `${r.width}px`, left: '0px', top: '0px' });
    drag.ph = h('div', { class: 'ptask-ph', style: { height: `${drag.card.offsetHeight}px` } });
    drag.card.after(drag.ph);
    drag.hidden = [...el.querySelectorAll('.ptask[data-task]')].filter((n) => drag.group.has(n.dataset.task));
    drag.hidden.forEach((n) => { n.style.display = 'none'; });
    document.body.append(drag.ghost);
    document.body.classList.add('is-dragging');
  }

  function onDragMove(e) {
    if (!drag) return;
    if (!drag.started) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 5) return;
      beginDrag(e);
    }
    drag.ghost.style.transform = `translate(${e.clientX - drag.dx}px, ${e.clientY - drag.dy}px)`;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    // Over a Fleeting Ideas object: drop it there to turn it back into an idea.
    const fi = null; // Dec 4: Fleeting Ideas is retired from the UI — tasks no longer drop back into ideas
    if (fi !== drag.fi) { drag.fi?.classList.remove('fi-drop-on'); drag.fi = fi; fi?.classList.add('fi-drop-on'); drag.ghost.classList.toggle('is-to-ideas', !!fi); }
    const colEl = under?.closest('.pcol');
    if (colEl) {
      const list = colEl.querySelector('.pcol-list');
      const cards = [...list.querySelectorAll('.ptask:not(.is-composer):not(.is-goal)')].filter((c) => !drag.group.has(c.dataset.task));
      const before = cards.find((c) => {
        const r = c.getBoundingClientRect();
        return e.clientY < r.top + r.height / 2;
      });
      if (before) { if (drag.ph.nextSibling !== before) list.insertBefore(drag.ph, before); }
      else {
        const composer = list.querySelector('.is-composer');
        if (composer) list.insertBefore(drag.ph, composer);
        else if (list.lastElementChild !== drag.ph) list.append(drag.ph);
      }
    }
    autoScroll(e);
  }

  function onDragEnd(e) {
    unlisten();
    const d = drag;
    drag = null;
    if (!d?.started) return;
    swallowClick();
    document.body.classList.remove('is-dragging');
    d.ghost.remove();
    d.fi?.classList.remove('fi-drop-on');
    if (d.fi && e?.type === 'pointerup') {
      d.hidden.forEach((n) => { n.style.display = ''; });
      d.ph.remove();
      toIdeas(tasks.filter((t) => d.group.has(t.id)), { x: e.clientX, y: e.clientY }).then((ok) => { if (!ok) render(); });
      return;
    }
    const colEl = d.ph.closest('.pcol');
    const task = tasks.find((t) => t.id === d.id);
    const sib = (node, dir) => {
      let n = dir < 0 ? node.previousElementSibling : node.nextElementSibling;
      while (n && (d.group.has(n.dataset.task) || !n.dataset.task)) n = dir < 0 ? n.previousElementSibling : n.nextElementSibling;
      return n ? tasks.find((t) => t.id === n.dataset.task) : null;
    };
    const prev = sib(d.ph, -1);
    const next = sib(d.ph, 1);
    d.hidden.forEach((n) => { n.style.display = ''; });
    d.ph.remove();
    if (!task || !colEl) { render(); return; }
    const colId = colEl.dataset.col;
    if (d.group.size > 1) { bulkMove(colId, prev?.position ?? null, next?.position ?? null); return; }
    const orig = tasksOf(task.column_id);
    const idx = orig.indexOf(task);
    if (task.column_id === colId && prev?.id === orig[idx - 1]?.id && next?.id === orig[idx + 1]?.id) {
      render();
      return; // dropped where it started
    }
    moveTask(task, colId, posBetween(prev?.position ?? null, next?.position ?? null));
  }

  /* Paths — grab a path by its header and drop it somewhere else. */
  function onColMove(e) {
    const d = colDrag;
    if (!d) return;
    if (!d.started) {
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
      const r = d.colEl.getBoundingClientRect();
      d.started = true;
      d.dx = e.clientX - r.left; d.dy = e.clientY - r.top;
      d.ghost = d.colEl.cloneNode(true);
      d.ghost.classList.add('pcol-ghost');
      Object.assign(d.ghost.style, { width: `${r.width}px`, height: `${Math.min(r.height, 420)}px`, left: '0px', top: '0px' });
      d.ph = h('div', { class: 'pcol-ph', style: { height: `${d.colEl.offsetHeight}px` } });
      d.colEl.after(d.ph);
      d.colEl.style.display = 'none';
      document.body.append(d.ghost);
      document.body.classList.add('is-dragging');
    }
    d.ghost.style.transform = `translate(${e.clientX - d.dx}px, ${e.clientY - d.dy}px) rotate(-1deg)`;
    d.lx = e.clientX; d.ly = e.clientY;
    if (embedded) {
      const r = el.getBoundingClientRect();
      d.outside = e.clientX < r.left - 20 || e.clientX > r.right + 20 || e.clientY < r.top - 20 || e.clientY > r.bottom + 20;
      d.ghost.classList.toggle('is-detaching', !!d.outside && !opts.only);
    }
    const board = el.querySelector('.pboard');
    const cols = [...board.querySelectorAll('.pcol')].filter((c) => c !== d.colEl);
    const before = cols.find((c) => { const r = c.getBoundingClientRect(); return e.clientX < r.left + r.width / 2; });
    const target = before || board.querySelector('.pcol-new');
    if (target && d.ph.nextElementSibling !== target) board.insertBefore(d.ph, target);
    else if (!target && board.lastElementChild !== d.ph) board.append(d.ph);
    autoScroll(e);
  }

  function onColEnd() {
    unlisten();
    const d = colDrag;
    colDrag = null;
    if (!d?.started) return;
    swallowClick();
    document.body.classList.remove('is-dragging');
    d.ghost.remove();
    const neighbour = (node, dir) => {
      let n = dir < 0 ? node.previousElementSibling : node.nextElementSibling;
      while (n && (n === d.colEl || !n.classList.contains('pcol'))) n = dir < 0 ? n.previousElementSibling : n.nextElementSibling;
      return n ? columns.find((c) => c.id === n.dataset.col) : null;
    };
    const prev = neighbour(d.ph, -1);
    const next = neighbour(d.ph, 1);
    d.colEl.style.display = '';
    d.ph.remove();
    const col = columns.find((c) => c.id === d.id);
    if (!col) { render(); return; }
    // Dragged out of the widget: it becomes its own object on the canvas (or snaps back home).
    if (embedded && d.outside) {
      if (opts.only) {
        const under = document.elementsFromPoint(d.lx, d.ly).find((n) => n.matches?.(`.el-widget[data-wkind="path"][data-owner="${owner}"]`));
        if (under && opts.onSnap) { opts.onSnap(); return; }
      } else if (opts.onDetach) { opts.onDetach(col.id, { clientX: d.lx, clientY: d.ly }); return; }
      render();
      return;
    }
    if (opts.only) { render(); return; }
    const i = columns.indexOf(col);
    if (columns[i - 1] === prev && columns[i + 1] === next) { render(); return; }
    placeColumn(col, posBetween(prev?.position ?? null, next?.position ?? null));
  }

  /* Lasso — drag across empty space to select tasks. */
  function onLassoMove(e) {
    const m = marquee;
    if (!m) return;
    if (!m.started) {
      if (Math.hypot(e.clientX - m.x0, e.clientY - m.y0) < 6) return;
      m.started = true;
      m.box = h('div', { class: 'plasso' });
      document.body.append(m.box);
      document.body.classList.add('is-lassoing');
      editing = null; composerFor = null;
    }
    const x = Math.min(m.x0, e.clientX), y = Math.min(m.y0, e.clientY);
    const w = Math.abs(e.clientX - m.x0), hh = Math.abs(e.clientY - m.y0);
    Object.assign(m.box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` });
    const next = new Set(m.base);
    el.querySelectorAll('.ptask[data-task], .ptask[data-ax]:not(.is-pending)').forEach((n) => {
      const id = n.dataset.task || `ax:${n.dataset.ax}`;
      const r = n.getBoundingClientRect();
      const hit = r.left < x + w && r.right > x && r.top < y + hh && r.bottom > y;
      if (hit) next.add(id);
      n.classList.toggle('is-picked', next.has(id));
    });
    picked = next;
    renderSelBar();
    autoScroll(e);
  }

  function onLassoEnd() {
    unlisten();
    const m = marquee;
    marquee = null;
    if (!m?.started) return;
    swallowClick();
    m.box.remove();
    document.body.classList.remove('is-lassoing');
    render();
  }

  /* ---------------- Touch: long-press to select tasks, long-press + drag to reorder tiles ---------------- */

  let press = null;
  const PRESS_MS = 420;

  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { cancelPress(); return; }
    const tch = e.touches[0];
    const card = e.target.closest('.ptask:not(.is-composer):not(.is-editing):not(.is-goal):not(.is-imported)');
    const tile = e.target.closest('.ptile:not(.is-new)');
    if (!card && !tile) return;
    if (card && e.target.closest('button')) return;
    press = { card, tile, x0: tch.clientX, y0: tch.clientY, x: tch.clientX, y: tch.clientY, active: false };
    press.timer = setTimeout(() => {
      if (!press) return;
      press.active = true;
      navigator.vibrate?.(12);
      if (press.card) {
        const task = taskOf(press.card);
        if (task) togglePick(task);
        swallowLater();
      } else if (press.tile) {
        startTileDrag();
      }
    }, PRESS_MS);
  }, { passive: true });

  function swallowLater() { suppressClick = true; setTimeout(() => { suppressClick = false; }, 450); }

  function cancelPress() {
    if (!press) return;
    clearTimeout(press.timer);
    press = null;
  }

  const onTouchMove = (e) => {
    if (!press) return;
    const tch = e.touches[0];
    press.x = tch.clientX; press.y = tch.clientY;
    if (!press.active) {
      if (Math.hypot(press.x - press.x0, press.y - press.y0) > 8) cancelPress();
      return;
    }
    if (press.drag) { e.preventDefault(); moveTileDrag(); }
  };
  document.addEventListener('touchmove', onTouchMove, { passive: false });

  const onTouchEnd = () => {
    if (!press) return;
    const p = press;
    clearTimeout(p.timer);
    press = null;
    if (p.drag) endTileDrag(p);
  };
  document.addEventListener('touchend', onTouchEnd);
  document.addEventListener('touchcancel', onTouchEnd);

  function startTileDrag() {
    const tile = press.tile;
    const r = tile.getBoundingClientRect();
    const ghost = tile.cloneNode(true);
    ghost.classList.add('ptile-ghost');
    Object.assign(ghost.style, { width: `${r.width}px`, height: `${r.height}px`, left: '0px', top: '0px' });
    const ph = h('div', { class: 'ptile-ph' });
    tile.after(ph);
    tile.style.display = 'none';
    document.body.append(ghost);
    press.drag = { ghost, ph, dx: press.x - r.left, dy: press.y - r.top };
    moveTileDrag();
  }

  function moveTileDrag() {
    const d = press.drag;
    d.ghost.style.transform = `translate(${press.x - d.dx}px, ${press.y - d.dy}px) scale(1.04)`;
    const grid = el.querySelector('.ptiles');
    const items = [...grid.querySelectorAll('.ptile:not(.is-new)')].filter((t) => t !== press.tile);
    const before = items.find((t) => {
      const r = t.getBoundingClientRect();
      return press.y < r.top || (press.y <= r.bottom && press.x < r.left + r.width / 2);
    });
    const target = before || grid.querySelector('.ptile.is-new');
    if (target && d.ph.nextElementSibling !== target) grid.insertBefore(d.ph, target);
    if (press.y < 70) window.scrollBy(0, -10);
    else if (press.y > window.innerHeight - 70) window.scrollBy(0, 10);
  }

  function endTileDrag(p) {
    swallowLater();
    const d = p.drag;
    d.ghost.remove();
    const neighbour = (dir) => {
      let n = dir < 0 ? d.ph.previousElementSibling : d.ph.nextElementSibling;
      while (n && (n === p.tile || !n.dataset.col)) n = dir < 0 ? n.previousElementSibling : n.nextElementSibling;
      return n ? columns.find((c) => c.id === n.dataset.col) : null;
    };
    const prev = neighbour(-1), next = neighbour(1);
    p.tile.style.display = '';
    d.ph.remove();
    const col = columns.find((c) => c.id === p.tile.dataset.col);
    if (!col) return;
    const i = columns.indexOf(col);
    if (columns[i - 1] === prev && columns[i + 1] === next) { render(); return; }
    placeColumn(col, posBetween(prev?.position ?? null, next?.position ?? null));
  }

  // Stop the long-press callout / text selection menu on tiles and tasks.
  el.addEventListener('contextmenu', (e) => {
    if (press || e.target.closest('.ptile')) { e.preventDefault(); return; }
    // Right-click a task or a synced item: its menu (the selection's menu when it's part of a selection).
    if (readOnly || e.target.closest('textarea, input')) return;
    const row = e.target.closest('.ptask[data-task], .ptask[data-ax]');
    if (!row || !el.contains(row)) return;
    e.preventDefault(); e.stopPropagation();
    const at = { x: e.clientX, y: e.clientY };
    if (row.dataset.task) { const t = tasks.find((x) => x.id === row.dataset.task); if (t) taskMenu(at, t); return; }
    row.querySelector('[data-act="ax-menu"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: e.clientX, clientY: e.clientY }));
  });

  // Tick the setpoint timers every second without re-rendering; re-render only when a setpoint starts or ends.
  const phases = () => columns.map((c) => stOf(c)?.phase || '').join('|');
  let lastPhases = '';
  const idle = () => !editing && !composerFor && !renamingCol && !renamingTitle && !drag && !colDrag && !marquee;
  let seenDay = null;
  const nowTimer = setInterval(() => {
    if (loading || loadError) return;
    // The day turned over while open: roll the path over (and refresh the tabs).
    const tk = todayKey();
    if (seenDay && tk !== seenDay && idle()) { seenDay = tk; if (viewDay && viewDay <= tk) viewDay = null; load(); return; }
    seenDay = tk;
    const ph = phases();
    if (ph !== lastPhases && idle()) { lastPhases = ph; render(); if (!readOnly) logSetpoints(columns, todayTasks()); return; }
    el.querySelectorAll('[data-timer]').forEach((n) => {
      const col = columns.find((c) => c.id === n.dataset.timer);
      const st = col && stOf(col);
      if (st) n.textContent = clock(st.left);
    });
  }, 1000);
  // Keep the setpoint log current while a timer runs (also after every change, via render()).
  const logTimer = setInterval(() => { if (!loading && !loadError && !readOnly) logSetpoints(columns, todayTasks()); }, 30_000);
  let logT = 0;
  const queueLog = () => { clearTimeout(logT); logT = setTimeout(() => logSetpoints(columns, todayTasks()), 800); };

  // Other widgets (and other people, and the API) change these paths too.
  const idleNow = () => idle() && !picked.size && !document.querySelector('.dlg') && !pointerDown;
  let reloadT = 0;
  const reloadSoon = () => { clearTimeout(reloadT); reloadT = setTimeout(() => { if (idleNow()) load(); else reloadSoon(); }, 250); };
  const onChanged = (e) => { if (e.detail?.owner === owner && e.detail.from !== instance) reloadSoon(); };
  if (embedded) window.addEventListener('architect:paths-changed', onChanged);
  // Egress (Nov 22): the live poll first asks for the newest change time (a few bytes) and only reloads
  // the whole Path when it moved. A full reload still happens every 5 minutes to catch deletions.
  let lastStamp = '', lastFull = Date.now();
  async function changedSince() {
    if (Date.now() - lastFull > 30 * 60_000) return true; // Dec 1l (egress): a full reload every 30 min, not 5
    try {
      const f = owner ? { user_id: owner } : {};
      const [a, b] = await Promise.all([
        api.db.select('path_columns', { columns: 'updated_at', filters: f, order: 'updated_at.desc', limit: 1 }),
        api.db.select('path_tasks', { columns: 'updated_at', filters: f, order: 'updated_at.desc', limit: 1 }),
      ]);
      const st = `${a[0]?.updated_at || ''}|${b[0]?.updated_at || ''}`;
      if (!lastStamp) { lastStamp = st; return false; }
      if (st === lastStamp) return false;
      lastStamp = st;
      return true;
    } catch { return false; }
  }
  const livePoll = embedded ? setInterval(async () => {
    if (document.hidden || loading) return;
    if (await changedSince()) { lastFull = Date.now(); reloadSoon(); }
  }, readOnly ? 20_000 : 30_000) : 0;

  // An idea dragged out of Fleeting Ideas and dropped on one of your columns becomes a task there.
  const onDropTask = (e) => {
    const d = e.detail;
    if (readOnly || !d || d.handled || !d.text) return;
    const target = document.elementFromPoint(d.x, d.y)?.closest?.('[data-col]');
    if (!target || !el.contains(target)) return;
    const col = columns.find((c) => c.id === target.dataset.col);
    if (!col) return;
    d.handled = true;
    d.column = col.title;
    addTask(col.id, d.text);
  };
  window.addEventListener('architect:drop-task', onDropTask);

  // Anytype imports refresh on their own clock (cheap: three small reads), and repaint when a checkmark syncs.
  const offAx = onAnytype(() => { if (!readOnly && idleNow()) render(); });
  // Nov 25: a cheap "anything newer?" check every few seconds instead of a full reload every minute.
  const axPoll = !readOnly ? setInterval(() => { if (!document.hidden && anytypeOn()) loadImports(); }, 6_000) : 0;

  render();
  load();

  return {
    addColumn,
    setExclude(ids) {
      const next = new Set(ids || []);
      if ([...next].join() === [...exclude].join()) return;
      exclude = next;
      render();
    },
    update(r) {
      openCol = r.id || null;
      composerFor = null; editing = null; renamingCol = null; renamingTitle = false;
      picked = new Set();
      render();
      window.scrollTo(0, 0);
    },
    destroy() {
      offAx(); clearInterval(axPoll);
      onNarrow.disconnect();
      clearInterval(livePoll); clearTimeout(reloadT);
      window.removeEventListener('architect:paths-changed', onChanged);
      window.removeEventListener('architect:drop-task', onDropTask);
      document.removeEventListener('pointerdown', onActive, true);
      mq.removeEventListener?.('change', onMq);
      clearInterval(nowTimer);
      clearInterval(logTimer);
      clearTimeout(logT);
      offs.forEach((f) => f());
      document.removeEventListener('pointerdown', onDocDown, true);
      document.removeEventListener('pointerup', onDocUp, true);
      document.removeEventListener('pointercancel', onDocUp, true);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('keydown', onKey);
      unlisten();
      document.body.classList.remove('is-dragging', 'is-lassoing');
      drag?.ghost?.remove();
      colDrag?.ghost?.remove();
      marquee?.box?.remove();
      el.remove();
    },
  };
}
