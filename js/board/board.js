// Blueprint board page: loads a board, wires the editor to toolbars, panels, media and autosave.
import { playSequence, itemsInFrame, order as orderSeq, recordOnto } from './playback.js';
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { menu, popover, toast, dialog, confirmDialog, promptDialog, closeFloating } from '../core/ui.js';
import { uid, store, debounce, posBetween, clamp, kbd } from '../core/util.js';
import { go } from '../core/router.js';
import { printToPdf, pdfHint } from '../core/print.js';
import { api, friendlyError } from '../data/api.js';
import { Editor, CLIP_MARK } from './editor.js';
import { createContextBar } from './contextbar.js';
import { makePreview } from './preview.js';
import { parseUrl, looksLikeUrl, extractUrl, unfurl, faviconFor } from './embed.js';
import { TEMPLATES } from './templates.js';
import { SWATCHES, STICKY_FILLS, swatchStyle } from './palette.js';
import { SHAPES, rectOf } from './geometry.js';
import { pdfInfo, openPdfViewer, PDF_HEAD } from './pdf.js';
import { startCollab, colorFor, initials } from './collab.js';
import { myAvatar } from '../data/profile.js';
import { mountLive } from './live27.js';
import { dockRail } from '../space/dock.js';
import { getPref, setPref, loadPrefs } from '../data/prefs.js';
import { mergeElements } from '../data/offline.js';
import { benchOnReady } from './bench.js';
import { pickTask } from './taskcard.js';
import { myTasks } from '../data/tasks.js';
import { toolKeys } from '../core/keys.js';
import { setActive } from '../ai/kami-context.js';

const SHAPE_NAMES = { rect: 'Rectangle', round: 'Rounded', ellipse: 'Ellipse', triangle: 'Triangle', diamond: 'Diamond', hexagon: 'Hexagon', parallelogram: 'Parallelogram', star: 'Star', arrowblock: 'Arrow', pill: 'Pill' };

// opts (used by the Space):
//   space        true for the shared canvas: no chrome, no dot grid, right-click / "/" menus instead
//   mountWidget  builds live modules inside 'widget' objects
//   extendMenu(items, info)  adds to the right-click menu · onReady(api)  hands the page's tools over
//   windowed     { surface, onClose(), onExpand() } — a Blueprint opened as a window over the Space
export function mountBoard(root, boardId, opts = {}) {
  const space = !!opts.space;
  const win = opts.windowed || null;
  const page = h('div', { class: ['bp-page', space && 'is-world', win && 'is-window', win?.inline && 'is-inline-bp'] });
  root.append(page);
  page.append(h('div', { class: 'bp-loading' }, h('span', { class: 'dots-loader' }, h('i'), h('i'), h('i'))));

  let editor = null;
  let destroyed = false;
  const cleanups = [];
  const media = new Map(); // storage path → signed URL

  // Nov 30 — loading never blocks behind a spinner for long:
  //   · if the server is slow and this device has the board, the last copy opens after a moment (saves wait
  //     until the server's copy arrives, then your edits are merged into it — nothing is overwritten);
  //   · with no copy here, after a while it says so and offers Retry (no reload);
  //   · edits that never reached the server (a reload or tab switch mid-save) are recovered on the next open.
  let fresh = null;        // set by setup(): takes the server's copy when it lands after the last copy
  let early = undefined;   // the server's copy, if it lands before setup() has run
  let started = false, attempt = 0;
  const draftKey = `architect.bp.draft.${boardId}`;
  async function load() {
    const n = ++attempt;
    let board, stale = false, failedLive = false;
    try {
      if (api.db.getFast) {
        const res = await api.db.getFast('blueprints', boardId, {
          staleAfter: 3500,
          onFresh: (row) => { if (fresh) fresh(row); else early = row; },
          onFail: () => { if (fresh) fresh(null); else early = null; },
        });
        board = res.row; stale = !!res.stale; failedLive = !!res.failed;
      } else board = await api.db.get('blueprints', boardId);
    } catch (e) {
      if (!destroyed && !started && n === attempt) showProblem(friendlyError(e), true);
      return;
    }
    if (destroyed || started) return;
    if (!board) { showProblem('This board doesn’t exist anymore.'); return; }
    started = true;
    try { await loadPrefs(); } catch {}
    if (destroyed) return;
    page.replaceChildren();
    setup(board, { stale: stale && !failedLive, offline: failedLive });
    const paths = (board.data?.elements || []).map((e) => e.path).filter(Boolean);
    if (paths.length) {
      try {
        const urls = await api.media.sign(paths);
        Object.entries(urls).forEach(([p, u]) => media.set(p, u));
        editor?.refreshMedia();
      } catch (e) {
        toast(`Media didn’t load — ${friendlyError(e)}`, { tone: 'error', ms: 5000 });
      }
    }
  }
  load();
  // still nothing after a while (and no copy on this device): say so, with Retry
  const stallT = setTimeout(() => {
    const ld = page.querySelector(':scope > .bp-loading');
    if (!ld || started || destroyed) return;
    ld.append(h('p', { class: 'bp-stall' }, 'Taking longer than usual…'),
      h('button', { type: 'button', class: 'btn sm', onclick: (e) => { e.currentTarget.disabled = true; api.offline?.retry?.(); load(); setTimeout(() => { e.target.disabled = false; }, 3000); } }, icon('repeat', 14), 'Retry'));
  }, 8000);
  cleanups.push(() => clearTimeout(stallT));
  const onRetry = () => { if (!started && !destroyed) load(); };
  window.addEventListener('architect:retry', onRetry);
  cleanups.push(() => window.removeEventListener('architect:retry', onRetry));

  function showProblem(msg, canRetry = false) {
    page.replaceChildren(h('div', { class: 'bp-problem' },
      h('p', { class: 'empty-text' }, msg),
      canRetry ? h('button', { type: 'button', class: 'btn', onclick: () => {
        page.replaceChildren(h('div', { class: 'bp-loading' }, h('span', { class: 'dots-loader' }, h('i'), h('i'), h('i'))));
        api.offline?.retry?.(); load();
      } }, icon('repeat', 16), 'Retry') : null,
      win ? null : h('a', { class: 'btn', href: '#/' }, icon('back', 16), 'Back to the Space')));
  }

  function setup(board, { stale = false, offline = false } = {}) {
    if (!win) document.title = `${board.name} — Architect`;
    win?.onName?.(board.name);
    const canvas = h('div', { class: 'bp-canvas' });
    page.append(canvas);
    const me = api.auth.current()?.user ? { ...api.auth.current().user } : null;
    editor = new Editor(canvas, {
      elements: board.data?.elements || [],
      camera: store.get(`architect.cam.${boardId}`),
      mediaUrl: (el) => el.src || (el.path ? media.get(el.path) : null) || null,
      me: me?.id || null,
      mountWidget: opts.mountWidget || null,
      surface: win?.surface || null,
    });
    if (/[?&]debug\b/.test(location.search)) window.__editor = editor;
    // Dec 3 — tell Kami what you're working on here: the selected objects (or the object you clicked into)
    {
      const WK = { radio: 'Radio', variables: 'Variables', fleeting: 'Fleeting Moments', timer: 'Timer', path: 'Path', blueprints: 'Blueprints', chat: 'Chat', tickets: 'Tickets' };
      const typeOf = (e) => e.type === 'sticky' ? 'Note' : e.type === 'text' ? 'Text' : e.type === 'embed' ? (e.provider === 'YouTube' ? 'YouTube embed' : 'Embed')
        : e.type === 'image' ? 'Image' : e.type === 'video' ? 'Video' : e.type === 'link' ? 'Link' : e.type === 'frame' ? 'Frame' : e.type === 'border' ? 'Zone'
          : e.type === 'widget' ? (WK[e.kind] || 'Object') : e.type === 'line' ? 'Connector' : e.type === 'shape' ? 'Shape' : e.type === 'pen' ? 'Drawing' : 'Object';
      const place = space ? (space === 'personal' ? 'Personal Space' : 'Architect Space') : (board?.name || 'Blueprint');
      const report = () => {
        const aw = editor.activeWidget;
        if (aw?.isConnected && !editor.sel.size) {
          const e = editor.byId.get(aw.dataset.eid || aw.dataset.id);
          if (e) { setActive(space ? 'space' : 'blueprint', place, [{ type: typeOf(e), id: e.id, name: e.title || e.name || WK[e.kind] || '' }]); return; }
        }
        setActive(space ? 'space' : 'blueprint', place, [...editor.sel].map((id) => editor.byId.get(id)).filter(Boolean).map((e) => ({
          type: typeOf(e), id: e.id, name: e.title || e.name || '', text: String(e.text || '').slice(0, 2000), url: e.url || null,
        })));
      };
      editor.on('selection', report);
      editor.on('activewidget', report);
    }

    /* ---------- autosave ---------- */
    // Nov 30: Saved only once the server has confirmed the write. Saved on this device = queued offline (it syncs
    // by itself). While the board shows its last copy, saves wait for the server's copy and then merge into it.
    let dirty = false, saving = false, again = false, failTimer = null, fails = 0;
    let waitFresh = stale;          // showing the last copy; the server's copy is on its way
    let confirmed = board.data?.elements || []; // what the server has, as far as we know (the merge base)
    /* Dec 1k — fast saves. Each save used to upload EVERY object on the board, so big boards took seconds, could
       hit Supabase's time limit (→ "not saved"), and two people editing at once overwrote each other's objects.
       Now only what changed goes up (objects added/changed, ids deleted, the order when it changed) through
       blueprint_patch (supabase/dec01-fastsave.sql), and the server folds it into its current copy.
       `known` = each object as the server has it (JSON), by id. Until the SQL is run, saves fall back to the
       old full upload automatically. Offline, saves still queue on this device as before. */
    let known = new Map(), knownOrder = '', fastOff = false;
    const learn = (list) => { known = new Map((list || []).map((e) => [e.id, JSON.stringify(e)])); knownOrder = (list || []).map((e) => e.id).join('\n'); };
    learn(confirmed);
    let prevEls = editor.els;
    async function sendDelta(els) {
      if (fastOff || api.mode === 'local' || !api.rpc) return null;
      if (api.offline?.pendingFor?.('blueprints', boardId)) return null; // an older save is queued: keep the order
      if (api.offline?.state && api.offline.state().online === false) return null;
      const sigs = new Map(), up = [], del = [];
      for (const e of els) { const j = JSON.stringify(e); sigs.set(e.id, j); if (known.get(e.id) !== j) up.push(e); }
      for (const id of known.keys()) if (!sigs.has(id)) del.push(id);
      const order = els.map((e) => e.id).join('\n');
      const ids = order !== knownOrder ? els.map((e) => e.id) : null;
      if (up.length || del.length || ids) {
        try {
          await api.rpc('blueprint_patch', { b: boardId, up, del, ids, prev: makePreview(els, editor.byId) });
        } catch (e) {
          const why = `${e?.code || ''} ${e?.status || ''} ${e?.message || ''}`;
          if (/PGRST202|Could not find the function|blueprint_patch/i.test(why) && !/42501/.test(why)) { fastOff = true; return null; } // SQL not run yet
          if (e?.code === 'network') return null; // let the old path queue it on this device
          throw e;
        }
      }
      known = sigs; knownOrder = order;
      return true;
    }
    const status = h('button', { type: 'button', class: 'bp-status', role: 'status', 'aria-live': 'polite', onclick: () => {
      if (status.dataset.state === 'error') { fails = 0; dirty = true; save(); }
      else if (status.dataset.state === 'queued' || status.dataset.state === 'stale') (api.offline?.retry || api.offline?.flush)?.();
    } }, h('i'), h('span', {}, 'Saved'));
    const LABEL = { saved: 'Saved', saving: 'Saving…', dirty: 'Unsaved', error: 'Couldn’t save · Retry', retrying: 'Retrying…', queued: 'Waiting to sync', stale: 'Last copy · reconnecting', waiting: 'Unsaved · reconnecting' };
    const TIP = { error: 'Your changes are kept here. Click to try again.', queued: 'Saved on this device — it syncs when the connection is back. Click to try now.', stale: 'Showing the copy on this device while the server answers. Click to retry.', waiting: 'Kept on this device — saved as soon as the server answers.' };
    const setStatus = (state) => {
      status.dataset.state = state;
      status.lastChild.textContent = LABEL[state];
      status.title = TIP[state] || '';
      status.disabled = !['error', 'queued', 'stale'].includes(state);
    };
    setStatus(stale ? 'stale' : 'saved');
    void offline;
    // a draft of unconfirmed edits, so a reload never loses them (small boards; big ones rely on the offline queue)
    const putDraft = () => { if (editor.els.length > 1500) return; try { const j = JSON.stringify({ base: confirmed, mine: editor.els, at: Date.now() }); if (j.length < 1_500_000) localStorage.setItem(draftKey, j); } catch {} };
    const dropDraft = () => { try { localStorage.removeItem(draftKey); } catch {} };
    async function save() {
      if (saving) { again = true; return; }
      if (!dirty) return;
      if (waitFresh) { setStatus('waiting'); putDraft(); return; } // fresh() saves once the server's copy is merged
      saving = true;
      dirty = false;
      const slow = setTimeout(() => setStatus(fails ? 'retrying' : 'saving'), 700);
      const els = editor.els;
      try {
        const fast = await sendDelta(els);
        const res = fast ? true : await api.db.update('blueprints', boardId, { data: { v: 1, elements: els }, preview: makePreview(els, editor.byId) });
        fails = 0;
        if (res === false) { setStatus(dirty ? 'dirty' : 'queued'); known = new Map(); knownOrder = ''; } // Dec 1: kept on this device until the server confirms
        else { confirmed = els; if (!fast) learn(els); setStatus(dirty ? 'dirty' : 'saved'); }
        if (!dirty) dropDraft();
      } catch (e) {
        dirty = true; fails += 1;
        putDraft();
        setStatus(fails >= 3 ? 'error' : 'retrying');
        clearTimeout(failTimer);
        failTimer = setTimeout(save, Math.min(30_000, 4000 * 2 ** Math.min(fails - 1, 3)));
        if (fails === 3) toast(`Board not saved yet — ${friendlyError(e)} Your changes are kept on this device.`, { tone: 'error', ms: 6000 });
      } finally {
        clearTimeout(slow);
        saving = false;
        if (again) { again = false; save(); }
      }
    }
    const scheduleSave = debounce(save, 800);
    const draftSoon = debounce(putDraft, 300);
    editor.on('change', (d) => {
      if (d?.remote) {
        // someone else's change: the server has it from them, so it isn't ours to send again
        const before = new Map(prevEls.map((e) => [e.id, e]));
        for (const e of editor.els) if (before.get(e.id) !== e) known.set(e.id, JSON.stringify(e));
        for (const id of before.keys()) if (!editor.byId.has(id)) known.delete(id);
        prevEls = editor.els;
        ensureMedia(); return;
      } // whoever made a change saves it
      prevEls = editor.els;
      dirty = true; setStatus(waitFresh ? 'waiting' : 'dirty'); draftSoon(); scheduleSave();
    });
    // The queue synced: anything shown as "Saved on this device" is now on the server.
    // Dec 1: also as soon as THIS board's queued edit lands (not only when the whole queue is empty)
    const onSynced = () => { if (status.dataset.state === 'queued' && !dirty && !saving && !api.offline?.pendingFor?.('blueprints', boardId)) { confirmed = editor.els; setStatus('saved'); dropDraft(); } };
    window.addEventListener('architect:offline-synced', onSynced);
    const offQ = api.offline?.on?.(() => onSynced());
    cleanups.push(() => { window.removeEventListener('architect:offline-synced', onSynced); offQ?.(); });
    // The server's copy arrived after the last copy was shown: take it, keeping anything you changed meanwhile.
    const lastCopy = board.data?.elements || [];
    fresh = (row) => {
      if (!waitFresh || destroyed) return;
      waitFresh = false;
      if (!row) { setStatus(dirty ? 'dirty' : 'saved'); if (dirty) save(); return; } // never came: saves queue as offline edits
      const theirs = row.data?.elements || [];
      confirmed = theirs; learn(theirs);
      const touched = JSON.stringify(editor.els) !== JSON.stringify(lastCopy);
      const next = touched ? mergeElements(lastCopy, editor.els, theirs) : theirs;
      if (JSON.stringify(next) !== JSON.stringify(editor.els)) editor.applyRemote({ up: next }, { replaceAll: true });
      if (touched && JSON.stringify(next) !== JSON.stringify(theirs)) { dirty = true; save(); }
      else { setStatus('saved'); dropDraft(); }
    };
    if (early !== undefined) setTimeout(() => fresh(early), 0);
    // if the server never answers, stop waiting: edits then save (or queue) as usual
    if (stale) { const giveUp = setTimeout(() => fresh(null), 30_000); cleanups.push(() => clearTimeout(giveUp)); }
    // Edits from last time that the server never confirmed (a reload mid-save): merge them back in.
    if (!stale) {
      let draft = null;
      try { draft = JSON.parse(localStorage.getItem(draftKey) || 'null'); } catch {}
      if (draft?.mine && Date.now() - (draft.at || 0) < 14 * 864e5) {
        const theirs = board.data?.elements || [];
        const merged = mergeElements(draft.base || theirs, draft.mine, theirs);
        if (JSON.stringify(merged) !== JSON.stringify(theirs)) {
          requestAnimationFrame(() => {
            if (destroyed) return;
            editor.applyRemote({ up: merged }, { replaceAll: true });
            dirty = true; save();
            toast('Recovered changes that hadn’t saved yet.', { ms: 3200 });
          });
        } else dropDraft();
      }
    }

    // Images added by someone else need their own signed links here.
    const signing = new Set();
    async function ensureMedia() {
      const missing = editor.els.map((e) => e.path).filter((p) => p && !media.has(p) && !signing.has(p));
      if (!missing.length) return;
      missing.forEach((p) => signing.add(p));
      try {
        const urls = await api.media.sign(missing);
        Object.entries(urls).forEach(([p, u]) => media.set(p, u));
        if (!destroyed) editor.refreshMedia();
      } catch {} finally { missing.forEach((p) => signing.delete(p)); }
    }
    const saveCam = debounce(() => store.set(`architect.cam.${boardId}`, editor.cam), 400);
    editor.on('camera', saveCam);
    const beforeUnload = (e) => { if (dirty || saving) { putDraft(); e.preventDefault(); e.returnValue = ''; } };
    const onHide = () => { if (dirty || saving) putDraft(); };
    window.addEventListener('pagehide', onHide);
    cleanups.push(() => window.removeEventListener('pagehide', onHide));
    window.addEventListener('beforeunload', beforeUnload);
    cleanups.push(() => {
      window.removeEventListener('beforeunload', beforeUnload);
      clearTimeout(failTimer);
      saveCam.flush();
      scheduleSave.cancel(); draftSoon.cancel?.();
      if (dirty) { putDraft(); save(); } // finish in the background (the draft covers it if it doesn't land)
    });

    /* ---------- top bar ---------- */
    const title = h('input', { class: 'bp-title', value: board.name, maxlength: 80, 'aria-label': 'Board name', spellcheck: false });
    const sizeTitle = () => { title.style.width = `${Math.min(420, Math.max(80, title.value.length * 9.2 + 28))}px`; };
    sizeTitle();
    title.addEventListener('input', sizeTitle);
    // Dec 1n — Compact Mode: the title bar moves the window. A click or drag on the name doesn't start renaming;
    // a double-click on the name does (Enter or clicking away saves it, Esc cancels).
    const compactWin = !!win && !win.inline;
    if (compactWin) {
      title.readOnly = true;
      title.classList.add('is-handle');
      title.title = 'Drag to move · double-click to rename';
      title.addEventListener('dblclick', (e) => { e.stopPropagation(); title.readOnly = false; title.classList.remove('is-handle'); title.focus(); title.select(); });
      title.addEventListener('blur', () => { title.readOnly = true; title.classList.add('is-handle'); try { title.setSelectionRange(0, 0); } catch {} });
    }
    title.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Escape') title.value = board.name; title.blur(); } });
    title.addEventListener('change', async () => {
      const name = title.value.trim() || 'Untitled board';
      title.value = name;
      sizeTitle();
      if (name === board.name) return;
      board.name = name;
      if (!win) document.title = `${name} — Architect`;
      win?.onName?.(name);
      collab?.sendMeta({ name });
      try { await api.db.update('blueprints', boardId, { name }); } catch (e) { toast(friendlyError(e), { tone: 'error' }); }
    });

    const isOwner = !board.user_id || !me || board.user_id === me.id;
    let collab = null;
    let people = 1; // everyone with access, from the share list (owner included)
    const peoplePill = h('div', { class: 'bp-people', hidden: true });
    let hereNow = new Set(); // usernames currently on the board

    const topBtn = (ic, label, fn, opts = {}) => h('button', { class: 'bp-icon', type: 'button', 'aria-label': label, 'data-tip': kbd(label), 'data-tip-pos': 'bottom', onclick: (e) => fn(e.currentTarget), ...opts }, icon(ic, 18));
    // Phones: undo / redo live up here, within thumb reach and never scrolled out of the dock.
    const topUndo = topBtn('undo', 'Undo · two-finger tap', () => editor.undo(), { class: 'bp-icon show-sm' });
    const topRedo = topBtn('redo', 'Redo · three-finger tap', () => editor.redo(), { class: 'bp-icon show-sm' });
    // Nov 27 — the Architect Space's top bar: Reactions + Timer, Record / Call, Present Board, then your profile
    // picture (with a chevron) for the More menu — Invite People included. No Back/Saved pill while the toolbar is
    // open, no Search, Frames or standalone Invite icon. Blueprints keep their own bar.
    const live = space ? mountLive({
      editor, page, me: me || {}, boardId,
      getCollab: () => collab,
      menuItems: () => boardMenuItems(),
      onInvite: opts.onInvite || (() => openShare()),
      addFiles: (files, at) => addFiles(files, at),
    }) : null;
    if (live) cleanups.push(() => live.destroy());
    // Nov 30 — Kami adds things to this board through its own editor while it's open (so nothing is overwritten
    // by the board's next save). target 'space' means whichever Space is on screen.
    const onKamiBoard = (e) => {
      const d = e.detail || {};
      if (d.handled || !editor) return;
      const mine = d.boardId ? String(d.boardId) === String(boardId) : d.target === 'space' && space && page.offsetParent !== null;
      if (!mine) return;
      d.handled = true;
      if (d.removeIds) { editor.removeEls(d.removeIds); d.done?.([]); return; }
      const c = editor.viewCenter();
      const els = (d.build ? d.build(c) : d.els) || [];
      if (els.length) editor.addEls(els, { select: false });
      d.done?.(els.map((x) => x.id));
    };
    window.addEventListener('architect:kami-board', onKamiBoard);
    cleanups.push(() => window.removeEventListener('architect:kami-board', onKamiBoard));
    const top = h('div', { class: ['bp-top', space && 'is-space-top'] },
      h('div', { class: 'bp-pill bp-pill-home' },
        win ? null : h('a', { class: 'bp-icon', href: '#/', 'aria-label': 'Back to the Space', 'data-tip': kbd('Space (Ctrl+Esc)'), 'data-tip-pos': 'bottom' }, icon('back', 18)),
        win?.onAll ? h('button', { class: 'bp-icon bp-allbp', type: 'button', 'aria-label': 'All Blueprints', 'data-tip': 'All Blueprints', 'data-tip-pos': 'bottom', onclick: () => win.onAll() }, icon('back', 18), h('span', {}, 'All Blueprints')) : null,
        // Nov 29f: no generic BLUEPRINT label — the board's own name starts the header.
        title),
      // Dec 1n: no Saved / Unsaved badge in the title bar (autosave is unchanged; a save that keeps failing
      // still says so with a message — see save()). `status` stays as an off-screen state holder.
      // Nov 28: one compact pill — Timer + Reactions, camera, monitor, your avatar ⌄. Collaborators show as small
      // overlapping faces on the avatar (never a wide badge), and only when someone else is here.
      // Nov 29e: just Call, Present Board and your profile, in that order — Reactions, Timer and the presence
      // faces are gone. Each button is the left toolbar's square size.
      // Dec 9: the Space's floating control bar is gone — Call is a camera button in the sidebar, and the rest
      // (Present Board, Invite, status, Talktrack, board options) is in the sidebar's More menu. Voice Chat was
      // already there. In-call controls stay on the camera circles.
      space ? null : h('div', { class: 'bp-pill' },
        topUndo, topRedo,
        h('span', { class: 'bp-psep show-sm', 'aria-hidden': 'true' }),
        peoplePill,
        topBtn('search', 'Find on board (⌘F)', () => openSearch(), { class: 'bp-icon hide-sm' }),
        topBtn('layers', 'Frames', () => toggleFrames(), { class: 'bp-icon hide-sm' }),
        topBtn('present', 'Present frames', () => startPresent(), { class: 'bp-icon hide-sm' }),
        topBtn('share', 'Share board', () => openShare()),
        topBtn('more', 'Board options', (a) => boardMenu(a)),
        // Nov 24: a windowed Blueprint has no bar of its own — full screen and close live here.
        // Nov 29e: a Blueprint opened inside the Blueprints sidebar view has neither (opts.windowed.inline).
        win?.onExpand || win?.onClose ? h('span', { class: 'bp-psep', 'aria-hidden': 'true' }) : null,
        win?.onExpand ? topBtn('expand', 'Full screen', () => win.onExpand(), { class: 'bp-icon bp-win-btn' }) : null,
        win?.onClose ? topBtn('close', 'Close window (Ctrl+Esc)', () => win.onClose(), { class: 'bp-icon bp-win-btn' }) : null));
    page.append(top);

    /* ---------- live collaboration ---------- */
    if (api.live && me) (async () => {
      // Your face rides along with your cursor.
      me.avatar = await Promise.race([myAvatar().catch(() => null), new Promise((r) => setTimeout(() => r(null), 1500))]);
      if (destroyed) return;
      live?.setAvatar(me.avatar);
      let warned = false;
      collab = startCollab({
        editor, boardId, me, live: api.live,
        onPeople: renderPeople,
        onStatus: (st, detail) => {
          peoplePill.dataset.live = st;
          peoplePill.title = st === 'live' ? 'Live: cursors and edits sync instantly' : st === 'error' ? `Live channel refused${detail ? ` (${detail})` : ''} — cursors can’t show` : st === 'offline' ? 'Live channel offline — reconnecting' : 'Connecting…';
          // Nov 26: say it whenever live collaboration can't connect on a board others can open — that's the
          // one thing that makes everyone's cursors invisible — with the server's own reason.
          if (st === 'error' && !warned && (people > 1 || space)) {
            warned = true;
            const setup = /unauthori[sz]ed|policy|denied|permission|not.?found|relation|does not exist/i.test(String(detail || ''));
            toast(`Live collaboration isn’t connected${detail ? ` (${detail})` : ''}, so cursors can’t show. ${setup ? 'Run supabase/collab.sql in Supabase, then reload.' : 'It keeps retrying on its own.'}`, { tone: 'error', ms: 9000 });
          }
        },
        onMeta: (m) => {
          if (!m.name || m.name === board.name || document.activeElement === title) return;
          board.name = m.name; title.value = m.name; sizeTitle();
          document.title = `${m.name} — Architect`;
        },
        saveNow: async () => { dirty = true; await save(); },
        loadFromDb: async () => (await api.db.get('blueprints', boardId))?.data?.elements || [],
      });
      cleanups.push(() => collab.stop());
      // Dec 4: other parts of the Space (Variables' shared player) send on the same live channel
      editor.liveX = (kind, data) => (collab ? collab.x(kind, data) : false);
      cleanups.push(() => { editor.liveX = null; });
      if (api.mode !== 'local') api.rpc('board_people', { b: boardId }).then((rows) => { people = rows?.length || 1; }).catch(() => {});
    })();

    // The Space also changes from outside the page (the Local API): pick that up while you're idle.
    if (space) {
      let lastStamp = board.updated_at || null;
      // Dec 1l (egress): people editing with you already reach you live, so this outside-changes check runs
      // once a minute and stays quiet while live changes are arriving.
      let liveAt = 0;
      editor.on('change', (d) => { if (d?.remote && !polling) liveAt = Date.now(); });
      let polling = false;
      const poll = setInterval(async () => {
        if (document.hidden || dirty || saving || editor.g || editor.editingId) return;
        if (Date.now() - liveAt < 3 * 60_000) return;
        try {
          const row = await api.db.get('blueprints', boardId, 'updated_at');
          if (!row || row.updated_at === lastStamp) return;
          lastStamp = row.updated_at;
          const full = await api.db.get('blueprints', boardId);
          if (!full || dirty || saving || editor.g || editor.editingId) return;
          const next = full.data?.elements || [];
          if (JSON.stringify(next) === JSON.stringify(editor.els)) return;
          polling = true;
          try { editor.applyRemote({ up: next, order: next.map((e) => e.id) }, { replaceAll: true }); } finally { polling = false; }
        } catch {}
      }, 60_000);
      cleanups.push(() => clearInterval(poll));
    }

    // Avatars of everyone else on the board right now. Tap one to jump to where they are.
    function renderPeople(list) {
      if (space) window.dispatchEvent(new CustomEvent('architect:space-people', { detail: { boardId, list } })); // Dec 11b: Voice Chat's "connected"
      const others = list.filter((p) => !p.self);
      hereNow = new Set(others.map((p) => p.name));
      peoplePill.hidden = !others.length;
      const shown = others.slice(0, 4);
      peoplePill.replaceChildren(
        ...shown.map((p) => h('button', {
          type: 'button', class: 'bp-av', style: { '--c': p.color }, 'aria-label': `${p.name} — go to`, 'data-tip': `${p.name} · jump to`, 'data-tip-pos': 'bottom',
          onclick: () => { if (!collab?.follow(p.key)) toast(`${p.name} hasn’t moved yet.`); },
        }, initials(p.name))),
        ...(others.length > shown.length ? [h('span', { class: 'bp-av is-more' }, `+${others.length - shown.length}`)] : []));
    }

    async function openShare() {
      const body = h('div', { class: 'share' });
      if (api.mode === 'local') {
        body.append(h('p', { class: 'dlg-text' }, 'Sharing with other people needs Supabase. In local mode you can still try live editing: open this board in a second tab.'));
        dialog({ title: 'Share board', body, width: 460, actions: [{ label: 'Done', value: true }] });
        return;
      }
      const input = h('input', { class: 'input', placeholder: 'Their username', autocapitalize: 'none', spellcheck: false, maxlength: 32, 'aria-label': 'Username to invite' });
      const invite = h('button', { class: 'btn btn-primary', type: 'button' }, 'Invite');
      const list = h('div', { class: 'share-list', 'aria-live': 'polite' }, h('span', { class: 'dots-loader' }, h('i'), h('i'), h('i')));
      const err = h('p', { class: 'share-err', hidden: true });
      body.append(
        h('p', { class: 'dlg-text' }, isOwner ? 'People you invite can open this board from their Archives and edit it with you, live.' : 'You’re editing this board with the people below.'),
        isOwner ? h('div', { class: 'share-row' }, input, invite) : null,
        err,
        h('div', { class: 'pop-label' }, 'People with access'),
        list);

      let rows = [];
      const paint = () => {
        const here = hereNow;
        list.replaceChildren(...rows.map((r) => {
          const self = r.user_id === me.id;
          const canRemove = isOwner && !self && r.role !== 'owner';
          return h('div', { class: 'share-person' },
            h('span', { class: 'bp-av', style: { '--c': colorFor(r.user_id) } }, initials(r.username)),
            h('span', { class: 'share-name' }, r.username || 'Unknown', self ? h('span', { class: 'share-you' }, ' (you)') : null),
            here.has(r.username) ? h('span', { class: 'share-live' }, h('i'), 'Here') : null,
            h('span', { class: 'share-role' }, r.role === 'owner' ? 'Owner' : 'Can edit'),
            canRemove ? h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': `Remove ${r.username}`, title: 'Remove', onclick: () => removePerson(r) }, icon('close', 15)) : null,
            !isOwner && self ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => leaveBoard() }, icon('leave', 14), 'Leave') : null);
        }));
      };
      const load = async () => {
        try { rows = (await api.rpc('board_people', { b: boardId })) || []; people = rows.length || 1; paint(); }
        catch (e) { list.replaceChildren(h('p', { class: 'dlg-text' }, friendlyError(e))); }
      };
      const doInvite = async () => {
        const name = input.value.trim().replace(/^@/, '');
        if (!name) { input.focus(); return; }
        err.hidden = true;
        invite.disabled = true;
        try {
          await api.rpc('share_board', { b: boardId, uname: name });
          input.value = '';
          toast(`${name} can now edit this board`);
          await load();
        } catch (e) { err.textContent = friendlyError(e); err.hidden = false; }
        finally { invite.disabled = false; input.focus(); }
      };
      async function removePerson(r) {
        try { await api.db.removeWhere('blueprint_members', { board_id: boardId, user_id: r.user_id }); await load(); }
        catch (e) { err.textContent = friendlyError(e); err.hidden = false; }
      }
      async function leaveBoard() {
        const ok = await confirmDialog('Leave this board?', 'It will disappear from your Archives. The owner can invite you again.', { ok: 'Leave board' });
        if (!ok) return;
        try { await api.db.removeWhere('blueprint_members', { board_id: boardId, user_id: me.id }); go('blueprint'); }
        catch (e) { toast(friendlyError(e), { tone: 'error' }); }
      }
      invite.addEventListener('click', doInvite);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doInvite(); } });
      load();
      dialog({ title: 'Share board', body, width: 480, actions: [{ label: 'Done', value: true }] });
    }

    /* ---------- left toolbar ---------- */
    const toolBtns = new Map();
    const toolbar = h('div', { class: 'bp-tools', role: 'toolbar', 'aria-label': 'Tools', 'aria-orientation': 'vertical' });
    // Dec 1: tooltips show the tool's current key (Settings → Shortcuts → Toolbar) and update when it changes
    const tipBtns = [];
    const DEF_TOOL = { V: 'select', N: 'sticky', T: 'text', S: 'shape', L: 'line', P: 'pen', B: 'border' };
    // Dec 3 — one toolbar: while an object with its own canvas (a Variables chat, a Blueprint window) is the active
    // one — you clicked into it — the docked toolbar's tools act on that inner canvas, not the outer board, and
    // pressing a tool never hands focus back to the board. Objects register `_innerCanvas` on their widget.
    const inner = () => { const w = editor.activeWidget; return w?.isConnected && w._innerCanvas ? w._innerCanvas : null; };
    const toolTo = (t) => { const ic = inner(); if (ic && ic.setTool(t)) return; editor.setTool(t); };
    const tbtn = (key, ic, label, fn, extra = {}) => {
      const b = h('button', { class: ['bp-tool', extra.flyout && 'has-fly'], type: 'button', 'aria-label': label, 'data-tip': kbd(label), onclick: (e) => fn(e.currentTarget) }, typeof ic === 'function' ? ic() : icon(ic, 20));
      if (key) toolBtns.set(key, b);
      const m = /^(.*) \(([A-Z])\)$/.exec(label);
      if (m && DEF_TOOL[m[2]]) tipBtns.push([b, m[1], label === 'Arrow (L)' ? 'arrow' : DEF_TOOL[m[2]]]);
      return b;
    };
    const paintTips = () => {
      const tk = toolKeys();
      for (const [b, base, id] of tipBtns) { const k = tk[id]; const l = k ? `${base} (${k})` : base; b.setAttribute('aria-label', l); b.dataset.tip = kbd(l); }
    };
    window.addEventListener('architect:toolkeys', paintTips);
    cleanups.push(() => window.removeEventListener('architect:toolkeys', paintTips));
    requestAnimationFrame(paintTips);
    const sep = () => h('span', { class: 'bp-tsep' });
    const undoBtn = tbtn(null, 'undo', 'Undo (⌘Z)', () => { const ic = inner(); if (ic?.undo) ic.undo(); else editor.undo(); });
    const redoBtn = tbtn(null, 'redo', 'Redo (⇧⌘Z)', () => { const ic = inner(); if (ic?.redo) ic.redo(); else editor.redo(); });
    undoBtn.classList.add('hide-sm'); redoBtn.classList.add('hide-sm');
    const shapeBtn = tbtn('shape', () => icon(editor.opts.shape || 'rect', 20), 'Shapes (S)', (a) => { toolTo('shape'); shapeFly(a); }, { flyout: true });
    const lineBtn = tbtn('line', () => icon(editor.opts.line === 'line' ? 'line' : 'arrow', 20), 'Connector (L)', (a) => { toolTo('line'); lineFly(a); }, { flyout: true });
    const penBtn = tbtn('pen', () => icon(editor.tool === 'eraser' ? 'eraser' : editor.opts.pen === 'highlighter' ? 'highlighter' : 'pen', 20), 'Draw (P)', (a) => { if (editor.tool !== 'eraser') toolTo('pen'); penFly(a); }, { flyout: true });
    const stickyBtn = tbtn('sticky', 'sticky', 'Sticky note (N)', (a) => { toolTo('sticky'); stickyFly(a); }, { flyout: true });
    // Nov 27 — the Architect Space toolbar (Architect's own dark colors; Miro for the layout only): Select,
    // Sticky Note, Text, Arrow, Pen, dashed Area, Shapes, + Insert (Image, Video, Objects). Undo / Redo sit in
    // their own pill below. Every canvas uses this layout; each keeps its own tools.
    const insertBtn = tbtn(null, 'plus', 'Insert', (a) => insertFly(a), { flyout: true });
    // Nov 29: every board — Architect Space and Blueprints — uses the same compact rail: Select, Sticky Note,
    // Text, Arrow, Pen, dashed Area (Border), grouped Shapes, + Insert. Hand stays on H / hold Space; Frame,
    // Templates and uploads live in + Insert. Undo / Redo sit in their own pill below.
    const arrowBtn = tbtn('line', 'arrow', 'Arrow (L)', (a) => { toolTo('line'); lineFly(a); }, { flyout: true });
    const areaBtn = tbtn('border', 'borderBox', 'Border (B)', (a) => {
      // with borders selected, the menu restyles them; otherwise it sets up the next one you draw
      if (![...editor.sel].some((id) => editor.byId.get(id)?.type === 'border')) toolTo('border');
      borderFly(a);
    }, { flyout: true });
    const history = h('div', { class: 'bp-tools bp-history', role: 'toolbar', 'aria-label': 'Undo and redo' }, undoBtn, redoBtn);
    // Nov 29 — Architect Space: the Moment Zone tool sets where Fleeting Moments live on the board.
    const mzBtn = space ? tbtn(null, 'momentZone', 'Moment Zone — where Fleeting Moments are saved', () => setMZ(!mz)) : null;
    // Nov 29e: Border (the dashed square) and Moment Zone (the dashed square in a frame) live in + Insert now,
    // so the rail is shorter. Their icons and behavior are unchanged; the buttons stay as the menus' anchors
    // for state (is-on) but aren't on the rail.
    toolbar.append(
      tbtn('select', 'pointerFill', 'Select (V)', () => toolTo('select')),
      stickyBtn,
      tbtn('text', 'text', 'Text (T)', () => toolTo('text')),
      arrowBtn,
      penBtn,
      ...[shapeBtn, insertBtn].filter(Boolean));
    void areaBtn;
    /* ---------- Moment Zone: a transparent outline with handles, only while the tool is on ---------- */
    let mz = null;
    function fmEl() { return editor.els.find((e) => e.type === 'widget' && e.kind === 'fleeting' && e.fmBg) || editor.els.find((e) => e.type === 'widget' && e.kind === 'fleeting'); }
    function setMZ(on) {
      if (!on) {
        if (!mz) return;
        cancelAnimationFrame(mz.raf); mz.box.remove(); mz.offs.forEach((f) => f()); mz = null;
        mzBtn?.classList.remove('is-on'); mzBtn?.setAttribute('aria-pressed', 'false'); toolbar.classList.remove('mz-on');
        return;
      }
      const el = fmEl();
      if (!el) { toast('Add Fleeting Moments to this space first — then set its zone here.', { ms: 2600 }); return; }
      if (editor.tool !== 'select') toolTo('select');
      const box = h('div', { class: 'mz-box', role: 'group', 'aria-label': 'Moment Zone — drag to move, corners to resize. Esc when done.' },
        h('span', { class: 'mz-chip' }, 'Moment Zone'),
        ...['nw', 'ne', 'sw', 'se'].map((d) => h('i', { class: `mz-h is-${d}`, 'data-d': d })));
      editor.vp.append(box);
      const place = () => {
        const e2 = editor.byId.get(el.id); if (!e2) { setMZ(false); return; }
        const r = live || e2, z = editor.cam.z;
        Object.assign(box.style, { left: `${r.x * z + editor.cam.x}px`, top: `${r.y * z + editor.cam.y}px`, width: `${r.w * z}px`, height: `${r.h * z}px` });
      };
      let live = null;
      const loop = () => { place(); mz.raf = requestAnimationFrame(loop); };
      box.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const d = e.target.dataset?.d || null;
        const e0 = editor.byId.get(el.id), z = editor.cam.z, sx = e.clientX, sy = e.clientY;
        const r0 = { x: e0.x, y: e0.y, w: e0.w, h: e0.h };
        box.setPointerCapture(e.pointerId);
        const mv = (ev) => {
          const dx = (ev.clientX - sx) / z, dy = (ev.clientY - sy) / z;
          const r = { ...r0 };
          if (!d) { r.x += dx; r.y += dy; }
          else {
            if (d.includes('e')) r.w = Math.max(280, r0.w + dx);
            if (d.includes('s')) r.h = Math.max(600, r0.h + dy);
            if (d.includes('w')) { r.w = Math.max(280, r0.w - dx); r.x = r0.x + r0.w - r.w; }
            if (d.includes('n')) { r.h = Math.max(600, r0.h - dy); r.y = r0.y + r0.h - r.h; }
          }
          live = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
        };
        const up = () => {
          box.removeEventListener('pointermove', mv); box.removeEventListener('pointerup', up);
          // Dec 9: resizing changes only how far the zone reaches. The moments, their connectors and the
          // timeline are pinned to fmAnchor (the content's own frame on the board), so they never move or
          // recentre. Dec 10: dragging the zone works the same way — only the zone moves; the moments,
          // connectors and timeline stay where they are during the drag and after release.
          if (live) {
            const a0 = e0.fmAnchor || r0;
            const fmAnchor = { x: a0.x, y: a0.y, w: a0.w, h: a0.h };
            editor.updateEls([el.id], { ...live, fmAnchor });
          }
          live = null;
        };
        box.addEventListener('pointermove', mv); box.addEventListener('pointerup', up);
      });
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); setMZ(false); } };
      window.addEventListener('keydown', onKey, true);
      mz = { box, raf: 0, offs: [() => window.removeEventListener('keydown', onKey, true), editor.on('tool', () => setMZ(false))] };
      mzBtn?.classList.add('is-on'); mzBtn?.setAttribute('aria-pressed', 'true'); toolbar.classList.add('mz-on');
      loop();
    }
    cleanups.push(() => setMZ(false));
    void lineBtn; void sep;
    const rail = h('div', { class: 'bp-rail', role: 'toolbar', 'aria-label': 'Canvas toolbar' }, toolbar, history);
    page.append(rail);
    // Dec 11 — hidden, the dock leaves a small restore button at the bottom centre; right-click the dock to hide it.
    // On the Architect Space it's the Space's own Show Toolbar switch; on other canvases, the canvas one.
    const setDock = (on) => {
      if (page.classList.contains('is-world') && !(on && rail.classList.contains('is-user-hidden'))) window.dispatchEvent(new CustomEvent('architect:space-rail', { detail: { on } }));
      else {
        if (on && page.classList.contains('rail-off')) window.dispatchEvent(new CustomEvent('architect:space-rail', { detail: { on } })); window.dispatchEvent(new CustomEvent('architect:canvas-toolbar', { detail: { on } })); setPref('canvasToolbar', on).catch(() => {}); }
    };
    const restore = h('button', { type: 'button', class: 'bp-dock-restore', 'aria-label': 'Show the toolbar', 'data-tip': 'Show toolbar', 'data-tip-pos': 'top', onclick: () => setDock(true) }, icon('chevronUp', 15));
    page.append(restore);
    rail.addEventListener('contextmenu', (e) => {
      if (e.target.closest('input, textarea')) return;
      e.preventDefault(); e.stopPropagation();
      menu({ x: e.clientX, y: e.clientY }, [{ label: 'Hide toolbar', icon: 'chevronDown', onSelect: () => setDock(false) }]);
    });
    // Nov 30: right-click the canvas → Show Toolbar hides or brings back the whole rail (tools + Undo / Redo).
    // Saved on your account; the sidebar showing or hiding never changes it.
    let railOn = getPref('canvasToolbar', true) !== false;
    const applyRail = (on) => {
      railOn = on;
      rail.classList.toggle('is-user-hidden', !on);
      if (on) requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); // re-dock it
    };
    applyRail(railOn);
    loadPrefs().then(() => applyRail(getPref('canvasToolbar', true) !== false)).catch(() => {});
    const onRailPref = (e) => applyRail(!!e.detail?.on);
    window.addEventListener('architect:canvas-toolbar', onRailPref);
    cleanups.push(() => window.removeEventListener('architect:canvas-toolbar', onRailPref));
    const toolbarItem = () => ({ label: 'Show Toolbar', icon: 'pointerFill', checked: railOn, onSelect: () => {
      const on = !railOn;
      window.dispatchEvent(new CustomEvent('architect:canvas-toolbar', { detail: { on } })); // every open canvas
      setPref('canvasToolbar', on).catch(() => {});
    } });
    // Nov 29e: on the Architect Space and in the Blueprints view the rail docks beside the sidebar's ⋮ button.
    if (space || win?.inline) cleanups.push(dockRail(rail));
    // Dec 3: a Blueprint shown inside an object on another board lends its canvas to that board's docked toolbar
    requestAnimationFrame(() => {
      const wgt = page.closest('.el-widget');
      if (!wgt || space) return;
      wgt._innerCanvas = { name: 'Blueprint', setTool: (t) => { editor.setTool(t); return true; }, undo: () => editor.undo(), redo: () => editor.redo() };
      cleanups.push(() => { if (wgt._innerCanvas?.name === 'Blueprint') delete wgt._innerCanvas; });
    });
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(() => toolbar.classList.toggle('is-clipped', toolbar.scrollHeight > toolbar.clientHeight + 2 && toolbar.scrollTop + toolbar.clientHeight < toolbar.scrollHeight - 2));
      ro.observe(toolbar);
      toolbar.addEventListener('scroll', () => toolbar.classList.toggle('is-clipped', toolbar.scrollTop + toolbar.clientHeight < toolbar.scrollHeight - 2), { passive: true });
      cleanups.push(() => ro.disconnect());
    }
    function insertFly(anchor) {
      const row = (ic, label, fn) => h('button', { type: 'button', class: 'tool-opt wide', onclick: () => { closeFloating(); fn(); } }, icon(ic, 18), h('span', {}, label));
      popover(anchor, h('div', { class: 'pop' }, h('div', { class: 'opt-col' },
        row('image', space ? 'Image' : 'Image, video or PDF', () => pickFiles()),
        row('video', space ? 'Video' : 'Video or embed', () => openEmbed()),
        space ? null : row('frame', 'Frame', () => editor.setTool('frame')),
        space ? null : h('button', { type: 'button', class: 'tool-opt wide', onclick: (e) => { const a = e.currentTarget; templateFly(anchor || a); } }, icon('templates', 18), h('span', {}, 'Templates')),
        opts.objects ? row('widget', 'Objects', () => opts.objects(editor.viewCenter())) : null,
        h('button', { type: 'button', class: ['tool-opt wide', editor.tool === 'border' && 'is-on'], onclick: () => {
          closeFloating();
          if (![...editor.sel].some((id) => editor.byId.get(id)?.type === 'border')) editor.setTool('border');
          requestAnimationFrame(() => borderFly(insertBtn));
        } }, icon('borderBox', 18), h('span', {}, 'Border')),
        mzBtn ? h('button', { type: 'button', class: ['tool-opt wide', mz && 'is-on'], onclick: () => { closeFloating(); setMZ(!mz); } }, icon('momentZone', 18), h('span', {}, 'Moment Zone')) : null)), flyOpts);
    }
    // Nov 29 — Border: a Line (divide two areas) or a Box (outline one), Standard or Glass, any colour. The
    // choice previews here before you draw and is saved on each border; with borders selected it restyles them.
    function borderFly(anchor) {
      const body = h('div', { class: 'pop bd-pop' });
      const selBorders = () => [...editor.sel].map((id) => editor.byId.get(id)).filter((e) => e?.type === 'border');
      const cur = () => { const b = selBorders()[0]; return b ? { shape: b.shape === 'line' ? 'line' : 'box', glass: !!b.glass, color: b.stroke && b.stroke !== 'auto' ? b.stroke : editor.opts.borderColor || '#f8f8ff' } : { shape: editor.opts.border === 'line' ? 'line' : 'box', glass: !!editor.opts.borderGlass, color: editor.opts.borderColor || '#f8f8ff' }; };
      const apply = (p) => {
        const bs = selBorders();
        if (p.shape) editor.setOpt('border', p.shape);
        if (p.glass != null) editor.setOpt('borderGlass', p.glass);
        if (p.color) editor.setOpt('borderColor', p.color);
        if (bs.length && (p.glass != null || p.color)) {
          const patch = {}; if (p.glass != null) patch.glass = p.glass; if (p.color) patch.stroke = p.color;
          editor.updateEls(bs.map((b) => b.id), patch);
        }
        paint();
      };
      const PRESETS = ['#f8f8ff', '#d98a7a', '#e2b46a', '#7fc8a9', '#8fa8e0', '#b79be0', '#e07a9a'];
      const paint = () => {
        const c = cur();
        const seg = (on, ic, label, fn) => h('button', { type: 'button', class: ['bd-seg', on && 'is-on'], 'aria-pressed': String(on), onclick: fn }, icon(ic, 14), h('span', {}, label));
        const hex = h('input', { class: 'bd-hex', value: c.color.toUpperCase(), maxlength: 7, 'aria-label': 'Hex colour', spellcheck: 'false',
          onkeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') { const v = e.target.value.trim(); if (/^#?[0-9a-f]{6}$/i.test(v)) apply({ color: v.startsWith('#') ? v : `#${v}` }); } } });
        const picker = h('input', { type: 'color', class: 'bd-picker', value: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#f8f8ff', 'aria-label': 'Custom colour', oninput: (e) => apply({ color: e.target.value }) });
        body.replaceChildren(
          h('div', { class: 'pop-label' }, 'Border'),
          h('div', { class: 'bd-row' }, seg(c.shape === 'line', 'line', 'Line', () => { apply({ shape: 'line' }); editor.setTool('border'); }), seg(c.shape === 'box', 'borderBox', 'Box', () => { apply({ shape: 'box' }); editor.setTool('border'); })),
          h('div', { class: 'pop-label' }, 'Style'),
          h('div', { class: 'bd-row' }, seg(!c.glass, 'rect', 'Standard', () => apply({ glass: false })), seg(c.glass, 'layers', 'Glass', () => apply({ glass: true }))),
          h('div', { class: 'bd-colorhead' }, h('span', { class: 'pop-label' }, 'Color'), hex),
          h('div', { class: 'bd-sw' }, ...PRESETS.map((x) => h('button', { type: 'button', class: ['bd-swb', x.toLowerCase() === c.color.toLowerCase() && 'is-on'], style: { background: x }, 'aria-label': x, title: x, onclick: () => apply({ color: x }) }))),
          h('label', { class: 'bd-custom' }, picker, h('span', {}, 'Custom color')),
          h('div', { class: ['bd-preview', c.glass && 'is-glass', `is-${c.shape}`], style: { '--bd': c.color }, 'aria-hidden': 'true' }, h('i')));
      };
      paint();
      popover(anchor, body, flyOpts);
    }

    function syncTools() {
      const active = editor.tool === 'eraser' ? 'pen' : editor.tool;
      arrowBtn.replaceChildren(icon(editor.opts.line === 'line' ? 'line' : 'arrow', 20));
      for (const [k, b] of toolBtns) {
        b.classList.toggle('is-on', k === active);
        b.setAttribute('aria-pressed', String(k === active));
      }
      shapeBtn.replaceChildren(icon('shapesGroup', 20));
      insertBtn.classList.toggle('is-on', editor.tool === 'border'); // Border is drawn from + Insert (Nov 29e)
      penBtn.replaceChildren(icon(editor.tool === 'eraser' ? 'eraser' : editor.opts.pen === 'highlighter' ? 'highlighter' : 'pen', 20));
      stickyBtn.querySelector('.ic')?.style.setProperty('color', editor.tool === 'sticky' ? '' : '');
    }
    const syncHistory = () => {
      undoBtn.disabled = topUndo.disabled = !editor.undoStack.length;
      redoBtn.disabled = topRedo.disabled = !editor.redoStack.length;
    };
    editor.on('tool', syncTools);
    editor.on('history', syncHistory);
    editor.on('change', syncHistory);
    syncTools();
    syncHistory();

    // Dec 11: the toolbar is a dock along the bottom, so its menus open upward
    const flyOpts = window.matchMedia('(max-width: 720px)').matches
      ? { side: 'top', align: 'start', gap: 10 }
      : { side: 'top', align: 'center', gap: 10 };
    function shapeFly(anchor) {
      const grid = h('div', { class: 'shape-grid' });
      const paint = () => grid.replaceChildren(...SHAPES.map((k) => h('button', {
        type: 'button', class: ['tool-opt', editor.opts.shape === k && 'is-on'], 'aria-label': SHAPE_NAMES[k], title: SHAPE_NAMES[k],
        onclick: () => { editor.setOpt('shape', k); toolTo('shape'); closeFloating(); },
      }, icon(k, 20))));
      paint();
      popover(anchor, h('div', { class: 'pop' }, h('div', { class: 'pop-label' }, 'Shapes — click or drag on the board'), grid), flyOpts);
    }
    function lineFly(anchor) {
      const opt = (v, ic, label) => h('button', { type: 'button', class: ['tool-opt wide', editor.opts.line === v && 'is-on'], onclick: () => { editor.setOpt('line', v); toolTo('line'); closeFloating(); } }, icon(ic, 18), h('span', {}, label));
      popover(anchor, h('div', { class: 'pop' },
        h('div', { class: 'pop-label' }, 'Drag from one item to another to connect'),
        h('div', { class: 'opt-col' }, opt('arrow', 'arrow', 'Arrow'), opt('line', 'line', 'Line'))), flyOpts);
    }
    function penFly(anchor) {
      const body = h('div', { class: 'pop' });
      const paint = () => {
        const mode = editor.tool === 'eraser' ? 'eraser' : editor.opts.pen;
        const isHl = mode === 'highlighter';
        const colorKey = isHl ? 'hlColor' : 'penColor';
        // Nov 29e: replaceChildren() doesn't flatten arrays — passing the colour/thickness group as one array
        // printed "[object HTMLDivElement]" under the rail. Build the list flat and drop the empty slots.
        body.replaceChildren(...[
          h('div', { class: 'seg seg-sm' },
            ...[['pen', 'pen', 'Pen'], ['highlighter', 'highlighter', 'Highlighter'], ['eraser', 'eraser', 'Eraser']].map(([v, ic, label]) => h('button', {
              type: 'button', class: mode === v ? 'is-on' : null, 'aria-label': label, title: label,
              onclick: () => { if (v === 'eraser') toolTo('eraser'); else { editor.setOpt('pen', v); toolTo('pen'); } paint(); },
            }, icon(ic, 16), h('span', {}, label)))),
          mode === 'eraser' ? h('p', { class: 'pop-note' }, 'Drag over drawings to erase them.') : [
            h('div', { class: 'pop-label' }, 'Colour'),
            h('div', { class: 'pal-grid' }, SWATCHES.map((c) => h('button', {
              type: 'button', class: ['pal-sw', editor.opts[colorKey] === c.id && 'is-on', c.id === 'auto' && 'is-auto'], 'aria-label': c.name, title: c.name, style: swatchStyle(c.id),
              onclick: () => { editor.setOpt(colorKey, c.id); paint(); },
            }))),
            !isHl ? h('div', { class: 'pop-label' }, 'Thickness') : null,
            !isHl ? h('div', { class: 'seg seg-sm' }, [1.5, 3, 5, 8, 12].map((w) => h('button', {
              type: 'button', class: editor.opts.penWidth === w ? 'is-on' : null, 'aria-label': `${w} px`,
              onclick: () => { editor.setOpt('penWidth', w); paint(); },
            }, h('span', { class: 'thick', style: { height: `${Math.min(w, 10)}px` } })))) : null,
          ]].flat().filter(Boolean));
      };
      paint();
      popover(anchor, body, flyOpts);
    }
    function stickyFly(anchor) {
      const grid = h('div', { class: 'pal-grid' });
      const paint = () => grid.replaceChildren(...STICKY_FILLS.map((c) => h('button', {
        type: 'button', class: ['pal-sw', editor.opts.sticky === c.id && 'is-on'], 'aria-label': c.name, title: c.name, style: swatchStyle(c.id),
        onclick: () => { editor.setOpt('sticky', c.id); toolTo('sticky'); paint(); },
      })));
      paint();
      popover(anchor, h('div', { class: 'pop' }, h('div', { class: 'pop-label' }, 'Note colour — then click the board'), grid), flyOpts);
    }
    function templateFly(anchor) {
      popover(anchor, h('div', { class: 'pop' },
        h('div', { class: 'pop-label' }, 'Templates'),
        h('div', { class: 'opt-col' }, TEMPLATES.map((t) => h('button', {
          type: 'button', class: 'tpl-row',
          onclick: () => {
            closeFloating();
            const els = t.build(editor.viewCenter());
            editor.addEls(els);
            editor.fitRect(rectOfList(els), { maxZ: 1 });
          },
        }, h('span', { class: 'tpl-name' }, t.name), h('span', { class: 'tpl-hint' }, t.hint))))), flyOpts);
    }
    const rectOfList = (els) => {
      const byId = new Map(els.map((e) => [e.id, e]));
      const rs = els.map((e) => rectOf(e, byId));
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (const r of rs) { x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y); x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h); }
      return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    };

    /* ---------- zoom bar ---------- */
    const zoomLabel = h('button', { class: 'bp-zoom-val', type: 'button', 'aria-label': 'Zoom options' }, '100%');
    const zoomBar = h('div', { class: 'bp-zoom bp-pill' },
      h('button', { class: 'bp-icon', type: 'button', 'aria-label': 'Zoom out', 'data-tip': kbd('Zoom out (⌘−)'), 'data-tip-pos': 'top', onclick: () => editor.zoomBy(1 / 1.25) }, icon('minus', 18)),
      zoomLabel,
      h('button', { class: 'bp-icon', type: 'button', 'aria-label': 'Zoom in', 'data-tip': kbd('Zoom in (⌘+)'), 'data-tip-pos': 'top', onclick: () => editor.zoomBy(1.25) }, icon('plus', 18)),
      h('button', { class: 'bp-icon', type: 'button', 'aria-label': 'Fit everything', 'data-tip': 'Fit all (⇧1)', 'data-tip-pos': 'top', onclick: () => editor.zoomToFit() }, icon('fit', 18)));
    // Nov 29f: the Architect Space has no floating zoom bar (gestures and ⌘+ / ⌘− / ⌘0 / ⇧1 still zoom).
    if (!space) page.append(zoomBar);
    const syncZoom = () => { const t = `${Math.round(editor.cam.z * 100)}%`; if (zoomLabel.textContent !== t) zoomLabel.textContent = t; };
    editor.on('camera', syncZoom);
    syncZoom();
    zoomLabel.addEventListener('click', () => {
      menu(zoomLabel, [
        { label: 'Zoom to fit', icon: 'fit', kbd: '⇧1', onSelect: () => editor.zoomToFit() },
        { label: 'Zoom to 50%', onSelect: () => editor.zoomTo(0.5) },
        { label: 'Zoom to 100%', kbd: '⌘0', onSelect: () => editor.zoomTo(1) },
        { label: 'Zoom to 200%', onSelect: () => editor.zoomTo(2) },
        '-',
        { label: 'Dot grid', icon: 'grid', kbd: 'G', checked: editor.prefs.grid, onSelect: () => editor.setPref('grid', !editor.prefs.grid) },
        { label: 'Snap to grid', icon: 'magnet', checked: editor.prefs.snap, onSelect: () => editor.setPref('snap', !editor.prefs.snap) },
        { label: 'Snap to objects', icon: 'magnet', checked: editor.prefs.guides !== false, onSelect: () => editor.setPref('guides', editor.prefs.guides === false) },
      ], { side: 'top', align: 'end' });
    });

    /* ---------- context bar ---------- */
    createContextBar(page, editor, {
      sendToPaths,
      askLink,
      present: (id) => startPresent(id),
      openLink: (url) => window.open(url, '_blank', 'noopener'),
      openPdf: (el) => openPdf(el),
    });

    /* ---------- files, links, embeds ---------- */
    const fileInput = h('input', { type: 'file', accept: 'image/*,video/*,application/pdf,.pdf', multiple: true, hidden: true });
    fileInput.addEventListener('change', () => {
      const files = [...fileInput.files];
      fileInput.value = '';
      if (files.length) addFiles(files, editor.viewCenter());
    });
    const jsonInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    jsonInput.addEventListener('change', () => { const f = jsonInput.files[0]; jsonInput.value = ''; if (f) importJson(f); });
    page.append(fileInput, jsonInput);
    const pickFiles = () => fileInput.click();

    editor.on('files', ({ files, at }) => addFiles(files, at));
    editor.on('url', ({ url, at }) => addUrl(url, at));
    editor.on('command', (cmd) => {
      if (cmd === 'upload') pickFiles();
      else if (cmd === 'embed') openEmbed();
      else if (cmd === 'search') openSearch();
      else if (cmd === 'shortcuts') showShortcuts();
      else if (cmd === 'export') exportJson();
      else if (cmd === 'export-pdf') exportPdf();
      else if (cmd === 'link') askLink();
    });
    editor.on('notice', (msg) => toast(msg, { ms: 900 }));
    const openPdf = (el) => {
      const url = el.src || media.get(el.path);
      if (!url) { toast('The PDF is still loading.', { ms: 1400 }); return; }
      openPdfViewer({ url, name: el.name, page: el.page || 1, onClose: (page) => {
        if (editor.byId.has(el.id) && page !== (editor.byId.get(el.id).page || 1)) editor.updateEls([el.id], { page }, { commit: false });
      } });
    };
    editor.on('open-pdf', openPdf);
    editor.on('contextmenu', ({ x, y, onElement, at }) => contextMenu({ x, y }, onElement, at));

    async function addFiles(files, at) {
      const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
      const list = files.filter((f) => /^(image|video)\//.test(f.type) || isPdf(f));
      if (!list.length) { toast('Only images, videos and PDFs can go on a board.', { tone: 'error' }); return; }
      let offset = 0;
      for (const f of list) {
        const limit = api.media.maxBytes || 50 * 1024 * 1024;
        if (f.size > limit) { toast(`${f.name} is larger than ${Math.round(limit / 1048576)} MB.`, { tone: 'error', ms: 5000 }); continue; }
        const t = toast(`Uploading ${f.name}`, { ms: 0 });
        try {
          const p = { x: at.x + offset, y: at.y + offset };
          if (isPdf(f)) {
            const file = f.type === 'application/pdf' ? f : new File([f], f.name, { type: 'application/pdf' });
            const info = await pdfInfo(file).catch(() => null);
            if (!info) throw new Error('That PDF couldn’t be read.');
            const { path, url } = await api.media.upload(file);
            if (url) media.set(path, url);
            const w = 420, hh = Math.round(w * (info.h / info.w)) + PDF_HEAD;
            editor.addEls([{ id: uid(), type: 'pdf', path, name: f.name, page: 1, pages: info.pages, x: p.x - w / 2, y: p.y - hh / 2, w, h: hh }]);
          } else {
          const kind = f.type.startsWith('video/') ? 'video' : 'image';
          const dims = await mediaSize(f, kind);
          const { path, url } = await api.media.upload(f);
          if (url) media.set(path, url);
          const fit = fitSize(dims, kind === 'video' ? 560 : 480);
          editor.addEls([{ id: uid(), type: kind, path, name: f.name, x: p.x - fit.w / 2, y: p.y - fit.h / 2, w: fit.w, h: fit.h }]);
          }
          offset += 32;
          t.close();
        } catch (e) {
          t.close();
          toast(`${f.name} didn’t upload — ${friendlyError(e)}`, { tone: 'error', ms: 6000 });
        }
      }
    }

    async function addUrl(url, at, { asPage = false } = {}) {
      const info = parseUrl(url);
      if (!info) { toast('That isn’t a web address.', { tone: 'error' }); return; }
      let el;
      if (info.type === 'image') {
        const dims = await imageSizeFromUrl(info.src);
        const fit = fitSize(dims, 480);
        el = { type: 'image', src: info.src, w: fit.w, h: fit.h };
      } else if (info.type === 'video') {
        el = { type: 'video', src: info.src, w: info.w, h: info.h };
      } else if (info.type === 'embed') {
        el = { type: 'embed', url: info.url, embed: info.embed, provider: info.provider, w: info.w, h: info.h };
      } else if (asPage) {
        el = { type: 'embed', url: info.url, embed: info.url, provider: 'Web page', w: 720, h: 480 };
      } else {
        const u = new URL(info.url);
        let tail = '';
        try { tail = decodeURIComponent(u.pathname.replace(/\/$/, '').split('/').pop() || '').replace(/[-_]+/g, ' '); } catch {}
        el = { type: 'link', url: info.url, host: info.host, title: tail || info.host, icon: faviconFor(info.host), w: 340, h: 140 };
      }
      const placed = editor.place(el, at);
      editor.addEls([placed]);
      if (el.type === 'embed') toast(`${info.label || info.provider || 'Embed'} added`, { ms: 1600 });
      if (el.type !== 'link') return;
      // Fill the card in: real title, a line of description and the page's picture.
      const meta = await unfurl(info.url);
      if (destroyed || !editor.byId.has(placed.id)) return;
      const patch = {};
      if (meta?.title) patch.title = meta.title;
      if (meta?.desc) patch.desc = meta.desc;
      if (meta?.logo) patch.icon = meta.logo;
      if (meta?.site) patch.site = meta.site;
      if (meta?.image) { patch.image = meta.image; patch.h = Math.max(placed.h, 300); }
      else if (meta?.desc) patch.h = Math.max(placed.h, 168);
      if (Object.keys(patch).length) editor.updateEls([placed.id], patch, { commit: false });
      toast('Link card added', { ms: 2600, action: { label: 'Show the page instead', onClick: () => {
        const cur = editor.byId.get(placed.id);
        if (!cur) return;
        const page = { id: uid(), type: 'embed', url: info.url, embed: info.url, provider: 'Web page', x: cur.x, y: cur.y, w: 720, h: 480 };
        editor.setEls([...editor.els.filter((x) => x.id !== cur.id), page]);
        editor.select([page.id]);
      } } });
    }

    function askLink() {
      editor.addLink(() => promptDialog('Add link', { placeholder: 'https://…', ok: 'Add link', label: 'Address' }));
    }

    function openEmbed() {
      const input = h('input', { class: 'input', placeholder: 'Paste a YouTube, Vimeo, Loom, Spotify… link', autofocus: true, 'aria-label': 'Link' });
      const hint = h('p', { class: 'embed-hint' }, 'Videos play right on the board. Other links become cards.');
      let asPage = false;
      const pageToggle = h('label', { class: 'check-row', hidden: true },
        h('input', { type: 'checkbox', onchange: (e) => { asPage = e.target.checked; } }),
        h('span', {}, 'Show the page itself (some sites block this)'));
      input.addEventListener('input', () => {
        const info = extractUrl(input.value) ? parseUrl(input.value) : null;
        pageToggle.hidden = !(info && info.type === 'link');
        hint.textContent = !input.value.trim() ? 'Videos play right on the board. Other links become cards.'
          : !info ? 'That doesn’t look like a link yet'
            : info.type === 'link' ? `Link card for ${info.host}` : `${info.label} — ready to add`;
      });
      dialog({
        title: 'Add video or link',
        width: 480,
        body: h('div', { class: 'stack' }, input, hint, pageToggle),
        actions: [{ label: 'Cancel', value: null }, { label: 'Add to board', primary: true, value: () => (looksLikeUrl(input.value) ? input.value.trim() : (hint.textContent = 'That doesn’t look like a link yet', undefined)) }],
      }).then((url) => { if (url) addUrl(url, editor.viewCenter(), { asPage }); });
    }

    /* ---------- send sticky to Paths ---------- */
    async function sendToPaths(anchor, sticky) {
      let cols = [];
      try { cols = await api.db.select('path_columns', { order: 'position.asc' }); } catch (e) { toast(friendlyError(e), { tone: 'error' }); return; }
      if (!cols.length) { toast('Open Paths once to set up your columns.'); return; }
      const [first, ...rest] = String(sticky.text || '').trim().split('\n');
      menu(anchor, [
        { header: 'Send note to' },
        ...cols.map((c) => ({
          label: c.title, icon: 'toPaths',
          onSelect: async () => {
            try {
              const tasks = await api.db.select('path_tasks', { columns: 'id,position', filters: { column_id: c.id }, order: 'position.desc' });
              await api.db.insert('path_tasks', { id: uid(), column_id: c.id, title: (first || 'Untitled').slice(0, 300), note: rest.join('\n').trim(), done: false, position: posBetween(tasks[0]?.position ?? null, null) });
              toast(`Sent to ${c.title}`);
            } catch (e) { toast(friendlyError(e), { tone: 'error' }); }
          },
        })),
      ], { align: 'start' });
    }

    /* ---------- search ---------- */
    let panel = null;
    function closePanel() { panel?._off?.(); panel?.remove(); panel = null; page.classList.remove('has-panel'); }
    function openPanel(kind, build) {
      if (panel?.dataset.kind === kind) { closePanel(); return null; }
      closePanel();
      panel = h('aside', { class: 'bp-panel', 'data-kind': kind });
      page.append(panel);
      page.classList.add('has-panel');
      build(panel);
      return panel;
    }

    function openSearch() {
      openPanel('search', (p) => {
        const input = h('input', { class: 'input', type: 'search', placeholder: 'Find text on this board', 'aria-label': 'Find on board' });
        const results = h('div', { class: 'panel-list' });
        const run = () => {
          const q = input.value.trim().toLowerCase();
          const hits = !q ? [] : editor.els.filter((e) => [e.text, e.title, e.url, e.provider, e.name].some((v) => v && String(v).toLowerCase().includes(q))).slice(0, 80);
          results.replaceChildren(...(q && !hits.length ? [h('p', { class: 'panel-empty' }, 'No matches.')] : hits.map((e) => h('button', {
            type: 'button', class: 'panel-row',
            onclick: () => { editor.select([e.id]); editor.fitRect(rectOf(e, editor.byId), { maxZ: 1.5, pad: 120 }); },
          }, h('span', { class: 'panel-type' }, e.type), h('span', { class: 'panel-text' }, String(e.text || e.title || e.name || e.url || e.provider).slice(0, 90))))));
        };
        input.addEventListener('input', run);
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') { closePanel(); editor.vp.focus(); }
          if (e.key === 'Enter') results.querySelector('.panel-row')?.click();
        });
        p.append(panelHead('Find', closePanel), input, results);
        requestAnimationFrame(() => input.focus());
      });
    }

    function panelHead(label, onClose) {
      return h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title' }, label), h('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Close panel', onclick: onClose }, icon('close', 16)));
    }

    /* ---------- frames ---------- */
    function toggleFrames() {
      openPanel('frames', (p) => {
        const list = h('div', { class: 'panel-list' });
        const paint = () => {
          const frames = editor.frames();
          list.replaceChildren(...(frames.length ? frames.map((f, i) => h('button', {
            type: 'button', class: 'panel-row',
            onclick: () => { editor.select([f.id]); editor.fitRect(f, { maxZ: 2, pad: 60 }); },
          }, h('span', { class: 'panel-num' }, String(i + 1).padStart(2, '0')), h('span', { class: 'panel-text' }, f.title || 'Frame'))) : [h('p', { class: 'panel-empty' }, 'No frames yet. Press F and drag on the board to make one — frames group content and become slides when you present.')]));
        };
        paint();
        const off = editor.on('change', paint);
        p._off = off;
        p.append(panelHead('Frames', closePanel),
          list,
          h('button', { class: 'btn btn-primary panel-cta', type: 'button', onclick: () => startPresent() }, icon('present', 16), 'Present'));
      });
    }

    /* ---------- presentation ---------- */
    let presentState = null;
    function startPresent(fromId) {
      const frames = editor.frames();
      if (!frames.length) { toast('Add a frame first — press F and drag on the board.'); return; }
      closePanel();
      closeFloating();
      editor.finishEditing();
      editor.setTool('select');
      editor.clearSel();
      editor.presenting = true;
      page.classList.add('is-presenting');
      const counter = h('span', { class: 'hud-count' });
      const label = h('span', { class: 'hud-title' });
      const hud = h('div', { class: 'bp-hud bp-pill' },
        h('button', { class: 'bp-icon', type: 'button', 'aria-label': 'Previous frame', onclick: () => step(-1) }, icon('chevronLeft', 18)),
        counter, label,
        h('button', { class: 'bp-icon', type: 'button', 'aria-label': 'Next frame', onclick: () => step(1) }, icon('chevronRight', 18)),
        h('span', { class: 'hud-sep' }),
        h('button', { class: 'bp-icon', type: 'button', 'aria-label': 'Stop presenting', 'data-tip': 'Exit (Esc)', 'data-tip-pos': 'top', onclick: stopPresent }, icon('close', 18)));
      page.append(hud);
      presentState = { i: Math.max(0, frames.findIndex((f) => f.id === fromId)), hud, counter, label, cam: { ...editor.cam } };
      show();
      editor.vp.focus();
      function show() {
        const fr = editor.frames();
        if (!fr.length) { stopPresent(); return; }
        presentState.i = clamp(presentState.i, 0, fr.length - 1);
        const f = fr[presentState.i];
        counter.textContent = `${String(presentState.i + 1).padStart(2, '0')} / ${String(fr.length).padStart(2, '0')}`;
        label.textContent = f.title || 'Frame';
        editor.fitRect(f, { pad: 32, maxZ: 6 });
      }
      function step(d) { presentState.i += d; show(); }
      presentState.step = step;
    }
    function stopPresent() {
      if (!presentState) return;
      presentState.hud.remove();
      editor.presenting = false;
      page.classList.remove('is-presenting');
      editor.setCamera(presentState.cam, { animate: true });
      presentState = null;
      editor.renderOverlay();
    }
    editor.on('present', (cmd) => {
      if (!presentState) return;
      if (cmd === 'exit') stopPresent();
      else presentState.step(cmd === 'next' ? 1 : -1);
    });

    /* ---------- menus ---------- */
    function boardMenu(anchor) { menu(anchor, boardMenuItems(), { align: 'end' }); }
    function boardMenuItems() {
      return [
        { label: 'Share board', icon: 'share', onSelect: openShare },
        { label: 'Present frames', icon: 'present', onSelect: () => startPresent() },
        '-',
        { label: 'Find on board', icon: 'search', kbd: '⌘F', onSelect: openSearch },
        { label: 'Frames', icon: 'layers', onSelect: toggleFrames },
        { label: 'Zoom to fit', icon: 'fit', kbd: '⇧1', onSelect: () => editor.zoomToFit() },
        { label: 'Keyboard shortcuts', icon: 'keyboard', kbd: '?', onSelect: showShortcuts },
        '-',
        { label: 'Export as PDF', icon: 'download', kbd: '⌘P', onSelect: exportPdf },
        { label: 'Export board (.json)', icon: 'json', kbd: '⌘E', onSelect: exportJson },
        { label: 'Import into board', icon: 'upload', onSelect: () => jsonInput.click() },
        '-',
        { label: 'Clear board', icon: 'trash', danger: true, disabled: !editor.els.length, onSelect: clearBoard },
        '-',
        win?.inline ? { label: 'All Blueprints', icon: 'back', onSelect: () => win.onAll() } : win
          ? { label: 'Full screen', icon: 'expand', onSelect: () => win.onExpand() }
          : { label: 'Open as a window', icon: 'collapse', onSelect: () => { setPref('bpCompact', true).catch(() => {}); try { sessionStorage.setItem('architect.openWin', boardId); } catch {} go(''); } },
        win?.onClose ? { label: 'Close window', icon: 'close', kbd: 'Ctrl+Esc', onSelect: () => win.onClose() } : null,
        win?.inline ? null : { label: 'Blueprints open as a window', icon: 'layers', checked: getPref('bpCompact', true) !== false, onSelect: () => setPref('bpCompact', getPref('bpCompact', true) === false).catch(() => {}) },
      ].filter(Boolean);
    }

    // Play in sequence + voice notes on notes (Nov 22).
    page.addEventListener('bp-play-frame', (e) => playFrame(e.detail?.id));
    function playFrame(id, o = {}) {
      const f = editor.byId.get(id);
      if (!f) return;
      playSequence(editor, page, itemsInFrame(editor, f).map((x) => x.id), { title: f.title || 'Frame', frameId: f.id, ...o });
    }
    function playItems(sel) {
      const frame = sel.length === 1 && sel[0].type === 'frame' ? sel[0] : null;
      if (frame) { playFrame(frame.id); return; }
      const list = sel.flatMap((x) => (x.type === 'frame' ? itemsInFrame(editor, x) : [x])).filter((x) => !['line', 'pen', 'border', 'frame'].includes(x.type));
      playSequence(editor, page, orderSeq(editor, [...new Map(list.map((x) => [x.id, x])).values()]).map((x) => x.id));
    }
    function voiceItems(sel) {
      const one = sel.length === 1 && ['sticky', 'text', 'shape'].includes(sel[0].type) && !sel[0].locked ? sel[0] : null;
      if (!one) return [];
      return [
        { label: one.audio ? 'Re-record voice note' : 'Record voice note', icon: 'mic', onSelect: () => recordOnto(editor, page, one) },
        one.audio ? { label: 'Remove voice note', icon: 'close', onSelect: () => editor.updateEls([one.id], { audio: undefined }) } : null,
      ];
    }

    function contextMenu(at, onElement, world) {
      const sel = editor.selected();
      const playable = sel.length > 1 || sel.some((x) => x.type === 'frame');
      const items = onElement ? [
        playable ? { label: sel.length === 1 ? 'Play frame' : 'Play in sequence', icon: 'play', onSelect: () => playItems(sel) } : null,
        sel.length === 1 && sel[0].type === 'frame' ? { label: 'Reorder…', icon: 'list', onSelect: () => playFrame(sel[0].id, { paused: true }) } : null,
        ...voiceItems(sel),
        playable || voiceItems(sel).length ? '-' : null,
        { label: 'Copy', icon: 'copy', kbd: '⌘C', onSelect: () => editor.copy() },
        { label: 'Duplicate', icon: 'copy', kbd: '⌘D', onSelect: () => editor.duplicate() },
        { label: 'Bring to front', icon: 'front', kbd: ']', onSelect: () => editor.bringToFront() },
        { label: 'Send to back', icon: 'backward', kbd: '[', onSelect: () => editor.sendToBack() },
        sel.length > 1 ? { label: 'Group', icon: 'group', kbd: '⌘G', onSelect: () => editor.group() } : null,
        sel.some((e) => e.group) ? { label: 'Ungroup', icon: 'ungroup', kbd: '⇧⌘G', onSelect: () => editor.ungroup() } : null,
        { label: sel.every((e) => e.locked) ? 'Unlock' : 'Lock', icon: sel.every((e) => e.locked) ? 'unlock' : 'lock', kbd: '⇧⌘L', onSelect: () => editor.toggleLock() },
        '-',
        { label: 'Delete', icon: 'trash', kbd: 'Del', danger: true, onSelect: () => editor.deleteSelection() },
      ] : [
        { label: 'Paste here', icon: 'copy', kbd: '⌘V', onSelect: () => pasteAt(world) },
        { label: 'Add sticky note', icon: 'sticky', onSelect: () => { editor.addEls([editor.makeEl('sticky', null, world)], { edit: true }); } },
        { label: 'Add text', icon: 'text', onSelect: () => { editor.addEls([editor.makeEl('text', null, world)], { edit: true }); } },
        { label: 'Add a Path task…', icon: 'toPaths', onSelect: () => pickTask(editor, world, { dialog, toast, myTasks }) },
        '-',
        { label: 'Select all', kbd: '⌘A', onSelect: () => editor.selectAll() },
        { label: 'Zoom to fit', icon: 'fit', kbd: '⇧1', onSelect: () => editor.zoomToFit() },
      ];
      const list = opts.extendMenu ? opts.extendMenu(items, { onElement, world, sel }) : items;
      menu(at, onElement ? list : [...list, '-', toolbarItem()]);
    }

    async function pasteAt(world) {
      let text = editor.clipboard || '';
      try { text = (await navigator.clipboard.readText()) || text; } catch {}
      if (!text) { toast('Clipboard is empty.'); return; }
      if (text.startsWith(CLIP_MARK)) editor.pasteSerialized(text, world);
      else if (looksLikeUrl(text)) addUrl(extractUrl(text), world);
      else { const el = editor.makeEl('text', null, world); el.text = text.slice(0, 5000); editor.addEls([el]); }
    }

    async function exportPdf() {
      editor.finishEditing?.();
      const p = editor.printable();
      if (!p) { toast('Nothing on this board to export yet.'); return; }
      const bg = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim();
      pdfHint();
      await printToPdf({ ...p, title: board.name || 'Blueprint', background: bg });
    }

    function exportJson() {
      const data = { architect: 'blueprint', v: 1, name: board.name, exported_at: new Date().toISOString(), elements: editor.els };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = h('a', { href: URL.createObjectURL(blob), download: `${board.name.replace(/[^\w\- ]+/g, '').trim() || 'board'}.blueprint.json` });
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }

    async function importJson(file) {
      let data;
      try { data = JSON.parse(await file.text()); } catch { toast('That file isn’t valid JSON.', { tone: 'error' }); return; }
      const els = Array.isArray(data?.elements) ? data.elements.filter((e) => e && e.id && e.type) : null;
      if (!els?.length) { toast('No board elements found in that file.', { tone: 'error' }); return; }
      editor.pasteSerialized(CLIP_MARK + JSON.stringify({ els }), editor.viewCenter());
      editor.zoomToSelection();
      toast(`Imported ${els.length} items`);
    }

    async function clearBoard() {
      const ok = await confirmDialog('Clear this board?', 'Everything on it will be removed. You can undo right after with ⌘Z.', { ok: 'Clear board' });
      if (ok) editor.setEls([]);
    }

    opts.onReady?.({
      editor, page, board,
      collab: () => collab,
      addFiles, addUrl, pickFiles, openEmbed, askLink, openShare, openSearch, toggleFrames, startPresent,
      exportPdf, exportJson, importJson: () => jsonInput.click(), showShortcuts, pasteAt, clearBoard,
      saveNow: async () => { dirty = true; await save(); },
    });
    if (!space && !win) benchOnReady({ editor, boardId, api, go, dialog, h });

    function showShortcuts() {
      const groups = [
        ['Tools', [['V', 'Select'], ['H / Space', 'Hand (pan)'], ['N', 'Sticky note'], ['T', 'Text'], ['S · O', 'Shape · Ellipse'], ['L · A', 'Line · Arrow'], ['P', 'Pen (eraser in its menu)'], ['F', 'Frame'], ['B · ⇧B', 'Border box · curve'], ['U', 'Upload media'], ['K', 'Video or link']]],
        ...(space ? [['Space', [['Right-click · /', 'Space menu'], ['E + R', 'Emergency Room'], ['Your keys', 'Camera points & object shortcuts']]]] : []),
        ['Edit', [['⌘Z / ⇧⌘Z', 'Undo / redo'], ['2 / 3-finger tap', 'Undo / redo (touch)'], ['⌘C · ⌘X · ⌘V', 'Copy · cut · paste'], ['⌥⌘C / ⌥⌘V', 'Copy / paste style'], ['⌘D', 'Duplicate'], ['Alt + drag', 'Duplicate while moving'], ['⌘G / ⇧⌘G', 'Group / ungroup'], ['⇧⌘L', 'Lock'], [']  [', 'Front / back'], ['Arrows', 'Nudge (⇧ = 10px)'], ['Tab / ⇧Tab', 'Next / previous item'], ['Click again · Double-click · Enter · F2', 'Edit text'], ['Del', 'Delete']]],
        ['Text', [['⌘B · ⌘I · ⌘U', 'Bold · italic · underline'], ['⇧⌘X', 'Strikethrough'], ['⌘K', 'Link'], ['⇧⌘. / ⇧⌘,', 'Bigger / smaller'], ['⇧⌘L · E · R', 'Align text (while typing)'], ['⇧⌘7 / ⇧⌘8', 'Numbered / bullet list'], ['⌘\\', 'Clear formatting'], ['⌘Enter · Esc', 'Finish typing']]],
        ['Arrange', [['⌥A · ⌥D', 'Align left · right'], ['⌥W · ⌥S', 'Align top · bottom'], ['⌥H · ⌥V', 'Align centre · middle'], ['⇧⌥H · ⇧⌥V', 'Distribute across · down']]],
        ['View', [['Scroll · ⇧Scroll', 'Move up/down · sideways'], ['Ctrl + scroll / pinch', 'Zoom'], ['Right-drag · middle-drag · Space+drag', 'Move the screen (works over objects too)'], ['⇧1', 'Fit all'], ['⇧2', 'Fit selection'], ['⌘+ / ⌘−', 'Zoom'], ['⌘0', '100%'], ['G', 'Toggle dot grid'], ['⌘F', 'Find'], ['⌘E', 'Export JSON'], ['⌘P', 'Export PDF'], ['?', 'This list']]],
      ];
      dialog({
        title: 'Keyboard shortcuts',
        width: 1000,
        body: h('div', { class: 'keys' }, groups.map(([g, rows]) => h('section', {},
          h('h3', { class: 'pop-label' }, g),
          h('dl', {}, rows.map(([k, v]) => [h('dt', {}, kbd(k)), h('dd', {}, v)]))))),
        actions: [{ label: 'Done', primary: true, value: true }],
      });
    }
  }

  return {
    destroy() {
      destroyed = true;
      cleanups.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
      closeFloating();
      editor?.destroy();
      page.remove();
      if (!win) document.title = 'Architect';
    },
  };
}

/* ---------- media helpers ---------- */
function fitSize(d, max) {
  const w = d?.w || 16, hh = d?.h || 9;
  const k = Math.min(1, max / Math.max(w, hh));
  return { w: Math.round(w * k) || max, h: Math.round(hh * k) || Math.round(max * 9 / 16) };
}

function mediaSize(file, kind) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const done = (d) => { URL.revokeObjectURL(url); resolve(d); };
    const timer = setTimeout(() => done({ w: 16, h: 9 }), 6000);
    if (kind === 'video') {
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.muted = true;
      v.onloadedmetadata = () => { clearTimeout(timer); done({ w: v.videoWidth || 16, h: v.videoHeight || 9 }); };
      v.onerror = () => { clearTimeout(timer); done({ w: 16, h: 9 }); };
      v.src = url;
    } else {
      const img = new Image();
      img.onload = () => { clearTimeout(timer); done({ w: img.naturalWidth || 4, h: img.naturalHeight || 3 }); };
      img.onerror = () => { clearTimeout(timer); done({ w: 4, h: 3 }); };
      img.src = url;
    }
  });
}

function imageSizeFromUrl(src) {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve({ w: 4, h: 3 }), 5000);
    img.onload = () => { clearTimeout(timer); resolve({ w: img.naturalWidth || 4, h: img.naturalHeight || 3 }); };
    img.onerror = () => { clearTimeout(timer); resolve({ w: 4, h: 3 }); };
    img.src = src;
  });
}
