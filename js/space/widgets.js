// Live modules that sit on the Space canvas as movable objects ("widgets").
// Each widget element: { type: 'widget', kind, x, y, w, h, ... }. The header is the drag handle;
// the body is a normal page area (scroll, type, click) that the canvas leaves alone.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { toast, dialog } from '../core/ui.js';
import { uid, store } from '../core/util.js';
import { go } from '../core/router.js';
import { api, friendlyError } from '../data/api.js';
import { mountPaths } from '../views/paths.js';
import { mountParasites } from '../views/parasites.js';
import { previewSvg } from '../board/preview.js';
import { mountTrackerWidget } from './tracker.js';
import { mountChat } from './chat.js';
import { mountRadio } from './radio.js';
import { mountFleeting } from './fleeting.js';
import { mountVariables } from './variables.js';
import { mountTimer } from './timer.js';

export const WIDGETS = {
  path: { label: 'Path', icon: 'toPaths', w: 1490, h: 520 },
  column: { label: 'Path column', icon: 'toPaths', w: 330, h: 520 },
  fleeting: { label: 'Fleeting Moments', icon: 'spark', w: 760, h: 620, hint: 'Story, Tracker and Weekly in one object' },
  timer: { label: 'Timer', icon: 'hourglass', w: 560, h: 640, hint: 'Timer, stopwatch and setpoint countdown — shared live' },
  variables: { label: 'Variables', icon: 'users', w: 460, h: 540, hint: 'The people and commitments that shape your life' },
  tracker: { label: 'Tracker & Weekly', icon: 'calendar', w: 460, h: 690 },
  tickets: { label: 'Ticket board', icon: 'ticket', w: 980, h: 640 },
  ticketcol: { label: 'Ticket column', icon: 'ticket', w: 300, h: 520 },
  ticket: { label: 'Ticket', icon: 'ticket', w: 270, h: 168 },
  blueprints: { label: 'Blueprints', icon: 'frame', w: 380, h: 460 },
  portal: { label: 'Blueprint', icon: 'frame', w: 340, h: 260 },
  custom: { label: 'Custom widget', icon: 'code', w: 420, h: 320 },
  chat: { label: 'Chat', icon: 'chat', w: 380, h: 480, hint: 'A thread — connect it to any object, export it' },
  tts: { label: 'Voice chat', icon: 'speaker', w: 380, h: 460, hint: 'Messages are read out loud for everyone' },
  radio: { label: 'Radio', icon: 'radio', w: 400, h: 500, hint: 'Your YouTube playlist, streamed live to the Space' },
};

// Fullscreen (Nov 22): the object's header and body move into a layer that covers the whole screen, and
// back again on exit (button, Esc, or the same button in the header). The object itself stays on the board.
export function fullscreenToggle(body, el, w, label) {
  let layer = null, node = null, onKey = null;
  const button = h('button', {
    class: 'wg-btn wg-full-btn', type: 'button', 'data-noptr': '', title: `Fill the screen with ${label}`, 'aria-label': `Fill the screen with ${label}`, 'aria-pressed': 'false',
    onclick: () => (layer ? exit() : enter()),
  }, icon('fullscreen', 14));
  function enter() {
    node = body.parentNode;
    if (!node || layer) return;
    const head = node.querySelector(':scope > .wg-head');
    layer = h('div', { class: 'el-widget wg-fullscreen', 'data-wkind': el.kind, 'data-surface': `full-${el.id}`, role: 'dialog', 'aria-label': `${label}, full screen` });
    layer.append(head, body);
    document.body.append(layer);
    node.classList.add('is-fullscreen-src');
    button.replaceChildren(icon('exitFullscreen', 14));
    button.setAttribute('aria-pressed', 'true');
    button.title = 'Exit full screen';
    onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target.closest?.('input, textarea, [contenteditable="true"]') || document.querySelector('.dlg, .menu, .popover')) return;
      e.preventDefault(); e.stopPropagation(); exit();
    };
    window.addEventListener('keydown', onKey);
    requestAnimationFrame(() => { layer?.classList.add('in'); window.dispatchEvent(new Event('resize')); });
  }
  function exit() {
    if (!layer) return;
    const head = layer.querySelector(':scope > .wg-head');
    if (node) node.append(...[head, body].filter(Boolean));
    node?.classList.remove('is-fullscreen-src');
    layer.remove(); layer = null;
    window.removeEventListener('keydown', onKey);
    button.replaceChildren(icon('fullscreen', 14));
    button.setAttribute('aria-pressed', 'false');
    button.title = `Fill the screen with ${label}`;
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
  return { button, enter, exit, get on() { return !!layer; } };
}

// Put Fleeting Moments to the left of everything else on the board, tall enough for the whole day, at the back.
function placeFmBg(ed, id) {
  const me = ed.byId.get(id);
  if (!me || me.fmBg) return;
  const others = ed.els.filter((e) => e.id !== id && e.type !== 'line' && Number.isFinite(e.x));
  const W = 640, H = 1760;
  let x = me.x, y = me.y;
  if (others.length) {
    const minX = Math.min(...others.map((e) => e.x)), minY = Math.min(...others.map((e) => e.y));
    x = minX - W - 120; y = minY - 40;
  }
  ed.updateEls([id], { x, y, w: W, h: H, fmBg: 1, locked: true }, { commit: false });
  ed.setEls([ed.byId.get(id), ...ed.els.filter((e) => e.id !== id)].filter(Boolean), { commit: false });
}

const possessive = (name) => `${name || 'Someone'}’${/s$/i.test(name || '') ? '' : 's'}`;

/**
 * host: { editor(), spaceId, me, snapBack(colWidgetId), detach(pathWidgetId, colId, at), openMenuFor(id, anchor), reveal(id) }
 */
export function createWidgetHost(host) {
  return function mountWidget(el, node) {
    const kind = el.kind in KINDS ? el.kind : 'missing';
    node.dataset.wkind = el.kind || '';
    if (el.owner) node.dataset.owner = el.owner;
    const title = h('span', { class: 'wg-title' });
    const badge = h('span', { class: 'wg-badge', hidden: true });
    const tools = h('span', { class: 'wg-tools', 'data-noptr': '' });
    const more = h('button', {
      class: 'wg-btn', type: 'button', 'data-noptr': '', 'aria-label': 'Widget options',
      onclick: (e) => host.openMenuFor(el.id, e.currentTarget),
    }, icon('more', 15));
    const lock = h('span', { class: 'wg-lock', title: 'Only you can see this', hidden: true }, icon('lock', 12));
    const slot = h('span', { class: 'wg-slot', 'data-noptr': '' }); // extra controls next to the title (Path day tabs)
    const head = h('div', { class: 'wg-head' }, h('span', { class: 'wg-grip', 'aria-hidden': 'true' }), title, lock, badge, slot, h('span', { class: 'wg-space' }), tools, more);
    const body = h('div', { class: 'wg-body', 'data-noptr': '' });
    node.append(head, body);
    const w = {
      el,
      spaceId: host.spaceId,
      me: host.me,
      tools,
      slot,
      setTitle(t) { title.textContent = t; },
      setBadge(n) { badge.hidden = !n; badge.textContent = n > 99 ? '99+' : String(n || ''); },
      current: () => host.editor()?.byId.get(el.id) || w.el,
      patch(p) { host.editor()?.updateEls([el.id], p); },
      live(p) { host.editor()?.updateEls([el.id], p, { commit: false }); }, // syncs + saves, but isn't an undo step
      host,
    };
    lock.hidden = !el.privateTo;
    let inner = null;
    try { inner = KINDS[kind](body, el, w) || {}; } catch (e) { console.error(e); body.replaceChildren(h('p', { class: 'wg-empty' }, 'This widget failed to load.')); inner = {}; }
    return {
      update(next) { w.el = next; lock.hidden = !next.privateTo; inner.update?.(next); },
      destroy() { try { inner.destroy?.(); } catch (e) { console.error(e); } },
    };
  };
}

// Mount one kind's body outside the board (the phone's Blueprint list).
export function mountKind(kind, body, el, w) { return (KINDS[kind] || KINDS.missing)(body, el, w); }

const KINDS = {
  path(body, el, w) {
    w.setTitle(`${possessive(el.owner === w.me?.id ? w.me.username : el.ownerName)} Path`.toUpperCase());
    const ctl = mountPaths(body, null, {
      embedded: true, owner: el.owner, exclude: el.detached || [], daySlot: w.slot,
      onDetach: (colId, at) => w.host.detach(el.id, colId, at),
    });
    if (el.owner !== w.me?.id) w.tools.replaceChildren();
    else w.host.register?.(el.id, { addColumn: ctl.addColumn });
    return { update: (n) => ctl.setExclude(n.detached || []), destroy: () => { w.host.register?.(el.id, null); ctl.destroy(); } };
  },

  column(body, el, w) {
    w.setTitle(`${possessive(el.owner === w.me?.id ? w.me.username : el.ownerName)} path`.toUpperCase());
    const mine = el.owner === w.me?.id;
    const ctl = mountPaths(body, null, { embedded: true, owner: el.owner, only: el.colId, onSnap: mine ? () => w.host.snapBack(el.id) : null });
    if (mine) w.tools.append(h('button', { class: 'wg-btn', type: 'button', title: 'Snap back into Path', 'aria-label': 'Snap back into Path', onclick: () => w.host.snapBack(el.id) }, icon('collapse', 14)));
    return { destroy: () => ctl.destroy() };
  },

  fleeting(body, el, w) {
    w.setTitle('FLEETING MOMENTS');
    // Nov 27: the four-corner expand control (Story full screen) replaces the pop-out icon; ··· stays last.
    let ctl = null;
    w.tools.append(h('button', {
      class: 'wg-btn fi-expand', type: 'button', title: 'Expand — full screen', 'aria-label': 'Expand to full screen',
      onclick: () => { if (ctl?.toggleFull) ctl.toggleFull(); else { const ed = w.host.editor(); if (ed) { ed.select([el.id]); ed.fitRect(w.current(), { maxZ: 2.5, pad: innerWidth < 720 ? 6 : 24 }); } } },
    }, icon('fullscreen', 14)));
    // Nov 28: on the board, Story is drawn straight onto the background at the left — no panel, frame or header;
    // the board's other objects stay to its right. The object itself is kept (not deleted), just placed once
    // and sent to the back so it reads as part of the background.
    const node = body.parentElement;
    // (Only on the board itself — the Path sidebar's panel keeps the normal Fleeting Moments panel.)
    if (node?.classList.contains('el-widget') && !node.classList.contains('sb-obj') && typeof w.host?.editor === 'function') {
      node.classList.add('is-fm-bg');
      if (!el.fmBg) { let n = 0; const go = () => { const ed = w.host.editor(); if (ed) placeFmBg(ed, el.id); else if (n++ < 120) setTimeout(go, 100); }; setTimeout(go, 0); }
      ctl = mountFleeting(body, el, w, { bg: true });
      // Dec 9: the content keeps its own frame (fmAnchor) on the board. The Moment Zone's box can grow or
      // shrink over it without moving a moment, a connector or the timeline bar.
      const anchor = (e) => {
        const a = e.fmAnchor || { x: e.x, y: e.y, w: e.w, h: e.h };
        node.classList.toggle('is-fm-anchored', !!e.fmAnchor);
        Object.assign(body.style, { flex: 'none', width: `${a.w}px`, height: `${a.h}px`, transform: `translate(${a.x - e.x}px, ${a.y - e.y}px)` });
      };
      anchor(el);
      const inner = ctl;
      ctl = { ...inner, update: (n) => { anchor(n); inner.update?.(n); } };
      // Nov 29: anchored — it isn't dragged around like an object. Its place and size are set with the Moment Zone
      // tool on the toolbar; the rest of the time it's just part of the background (its controls still work).
      if (el.fmBg && !el.locked) setTimeout(() => w.host.editor()?.updateEls([el.id], { locked: true }, { commit: false }), 0);
      return ctl;
    }
    ctl = mountFleeting(body, el, w);
    return ctl;
  },

  timer(body, el, w) {
    w.setTitle('TIMER');
    return mountTimer(body, el, w);
  },

  variables(body, el, w) {
    w.setTitle('VARIABLES');
    const full = fullscreenToggle(body, el, w, 'Variables');
    w.tools.append(full.button);
    const ctl = mountVariables(body, el, w) || {};
    return { ...ctl, destroy: () => { full.exit(); ctl.destroy?.(); } };
  },

  tracker(body, el, w) {
    w.setTitle('TRACKER & WEEKLY');
    return mountTrackerWidget(body, el, w);
  },

  tickets(body, el, w) {
    w.setTitle('TICKET BOARD');
    const ctl = mountParasites(body, null, {
      embedded: true,
      exclude: el.detached || [],
      onDetach: (status, at) => w.host.detachTicketCol(el.id, status, at),
      onPop: (id, at) => w.host.popTicket(id, at),
      isPopped: (id) => w.host.poppedTickets().has(id),
      onUnread: (n) => w.setBadge(n),
      onReveal: () => w.host.reveal(el.id),
      isPrimary: () => {
        const ed = w.host.editor();
        return !ed || ed.visibleEls().find((e) => e.type === 'widget' && e.kind === 'tickets')?.id === el.id;
      },
    });
    return { update: (n) => ctl.setExclude(n.detached || []), destroy: () => ctl.destroy() };
  },

  ticketcol(body, el, w) {
    const names = { open: 'OPEN', working: 'WORKING ON IT', testing: 'TESTING', solved: 'SOLVED' };
    w.setTitle(names[el.status] || 'TICKETS');
    const ctl = mountParasites(body, null, {
      embedded: true, only: el.status, isPrimary: () => false, onSnap: () => w.host.snapTicketCol(el.id),
      onPop: (id, at) => w.host.popTicket(id, at), isPopped: (id) => w.host.poppedTickets().has(id),
    });
    w.tools.append(h('button', { class: 'wg-btn', type: 'button', title: 'Snap back into Ticket board', 'aria-label': 'Snap back into Ticket board', onclick: () => w.host.snapTicketCol(el.id) }, icon('collapse', 14)));
    return { destroy: () => ctl.destroy() };
  },

  // One ticket on the canvas: a card; click it to open the full ticket right there.
  ticket(body, el, w) {
    w.setTitle('TICKET');
    const ctl = mountParasites(body, null, {
      embedded: true, ticketOnly: el.ticketId, expanded: !!el.open, isPrimary: () => false,
      onExpand: () => w.host.expandTicket(el.id, true),
      onCollapse: () => w.host.expandTicket(el.id, false),
      onSnap: () => w.host.snapTicket(el.id),
      onUnread: (n) => w.setBadge(n),
    });
    const toggle = h('button', { class: 'wg-btn', type: 'button', onclick: () => w.host.expandTicket(el.id, !w.current().open) });
    const paintToggle = (open) => { toggle.replaceChildren(icon(open ? 'collapse' : 'external', 14)); toggle.title = open ? 'Collapse to card' : 'Open ticket'; toggle.setAttribute('aria-label', toggle.title); };
    paintToggle(el.open);
    w.tools.append(toggle);
    return {
      update: (n) => { ctl.setExpanded(!!n.open); paintToggle(n.open); },
      destroy: () => ctl.destroy(),
    };
  },

  blueprints(body, el, w) {
    w.setTitle('BLUEPRINTS');
    let boards = [];
    let q = '';
    let state = 'loading';
    // Nov 19 — two faces: the compact list, or a grid of big canvas previews. One switch in the header.
    const viewKey = `architect.bs.view.${el.id}`;
    let view = store.get(viewKey, 'list') === 'grid' ? 'grid' : 'list';
    const list = h('div', { class: 'bs-list' });
    const search = h('input', { class: 'input sm', type: 'search', placeholder: 'Find a blueprint', 'aria-label': 'Find a blueprint', oninput: (e) => { q = e.target.value.trim().toLowerCase(); paint(); } });
    const viewBtn = (id, ic, label) => h('button', { type: 'button', role: 'radio', class: 'bs-view', 'data-v': id, 'aria-label': label, title: label, onclick: () => setView(id) }, icon(ic, 15));
    const views = h('div', { class: 'bs-views', role: 'radiogroup', 'aria-label': 'View' }, viewBtn('list', 'list', 'List view'), viewBtn('grid', 'grid', 'Grid view'));
    const root = h('div', { class: 'bs' },
      h('div', { class: 'bs-top' }, search, views,
        h('button', { class: 'btn btn-primary sm', type: 'button', onclick: create }, icon('plus', 14), h('span', {}, 'New'))),
      list,
      h('a', { class: 'bs-archive', href: '#/blueprint' }, icon('folder', 14), 'All in Archives'));
    body.append(root);
    function setView(v) {
      view = v; store.set(viewKey, v);
      paint();
    }
    const paintViews = () => {
      root.dataset.view = view;
      views.querySelectorAll('.bs-view').forEach((b) => { const on = b.dataset.v === view; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on)); });
    };
    async function load() {
      try {
        const rows = await api.db.select('blueprints', { columns: 'id,name,kind,preview,updated_at', order: 'updated_at.desc' })
          .catch(() => api.db.select('blueprints', { columns: 'id,name,preview,updated_at', order: 'updated_at.desc' }));
        boards = rows.filter((b) => !['space', 'personal', 'er', 'er-chat'].includes(b.kind));
        state = 'ok';
      } catch (e) { state = friendlyError(e); }
      paint();
    }
    function paint() {
      if (state === 'loading') { list.replaceChildren(h('span', { class: 'dots-loader' }, h('i'), h('i'), h('i'))); return; }
      if (state !== 'ok') { list.replaceChildren(h('p', { class: 'wg-empty' }, state)); return; }
      paintViews();
      const shown = boards.filter((b) => !q || String(b.name).toLowerCase().includes(q)).slice(0, 60);
      const pin = (b) => h('button', { class: 'icon-btn xs bs-pin', type: 'button', title: 'Put a portal on the canvas', 'aria-label': `Put ${b.name} on the canvas`, onclick: (e) => { e.stopPropagation(); w.host.addPortal(b, el.id); } }, icon('pin', 14));
      if (view === 'grid') {
        list.replaceChildren(...(shown.length ? shown.map((b) => h('div', { class: 'bs-card' },
          h('button', { class: 'bs-card-open', type: 'button', onclick: () => w.host.openBoard(b.id), 'aria-label': `Open ${b.name || 'Untitled'}` },
            h('span', { class: 'bs-card-pv' }, previewSvg(b.preview) || icon('frame', 26)),
            h('span', { class: 'bs-card-name' }, b.name || 'Untitled')),
          pin(b)))
          : [h('p', { class: 'wg-empty' }, q ? 'No matches.' : 'No blueprints yet.')]));
        return;
      }
      list.replaceChildren(...(shown.length ? shown.map((b) => h('div', { class: 'bs-row' },
        h('button', { class: 'bs-open', type: 'button', onclick: () => w.host.openBoard(b.id) },
          h('span', { class: 'bs-thumb' }, previewSvg(b.preview) || icon('frame', 16)),
          h('span', { class: 'bs-name' }, b.name || 'Untitled')),
        h('button', { class: 'icon-btn xs', type: 'button', title: 'Put a portal on the canvas', 'aria-label': `Put ${b.name} on the canvas`, onclick: () => w.host.addPortal(b, el.id) }, icon('pin', 14))))
        : [h('p', { class: 'wg-empty' }, q ? 'No matches.' : 'No blueprints yet.')]));
    }
    async function create() {
      try {
        const row = { id: uid(), name: 'Untitled blueprint', kind: 'board', folder_id: null, pinned: false, data: { v: 1, elements: [] }, preview: [] };
        await api.db.insert('blueprints', row).catch(async (e) => {
          if (/kind/.test(String(e?.message))) { delete row.kind; return api.db.insert('blueprints', row); }
          throw e;
        });
        w.host.openBoard(row.id);
      } catch (e) { toast(friendlyError(e), { tone: 'error' }); }
    }
    load();
    // Egress (Nov 22): list (with thumbnails) only re-downloads when a blueprint actually changed.
    let stampBp = '';
    const poll = setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await api.db.select('blueprints', { columns: 'updated_at', order: 'updated_at.desc', filters: { kind: 'board' }, limit: 1 });
        const st = r[0]?.updated_at || '';
        if (stampBp && st === stampBp) return;
        stampBp = st;
      } catch {}
      load();
    }, 90_000);
    window.addEventListener('architect:blueprints-changed', load);
    return { destroy: () => { clearInterval(poll); window.removeEventListener('architect:blueprints-changed', load); } };
  },

  portal(body, el, w) {
    const paint = (e) => {
      w.setTitle((e.name || 'Blueprint').toUpperCase());
      body.replaceChildren(h('button', { class: 'portal', type: 'button', onclick: () => w.host.openBoard(e.boardId), 'aria-label': `Open ${e.name || 'blueprint'}` },
        h('span', { class: 'portal-pv' }, previewSvg(e.preview) || icon('frame', 28)),
        h('span', { class: 'portal-go' }, icon('external', 14), 'Open blueprint')));
    };
    paint(el);
    // Refresh name + thumbnail now and then.
    let alive = true;
    (async () => {
      try {
        const b = await api.db.get('blueprints', el.boardId, 'id,name,preview');
        if (!alive) return;
        if (!b) { body.replaceChildren(h('p', { class: 'wg-empty' }, 'This blueprint was deleted or isn’t shared with you.')); return; }
        if (b.name !== el.name || JSON.stringify(b.preview) !== JSON.stringify(el.preview)) w.patch({ name: b.name, preview: b.preview });
      } catch {}
    })();
    return { update: paint, destroy() { alive = false; } };
  },

  custom(body, el, w) {
    const frame = h('iframe', { class: 'wg-frame', sandbox: 'allow-scripts allow-forms allow-popups', referrerpolicy: 'no-referrer', title: el.title || 'Custom widget' });
    body.append(frame);
    const paint = (e) => {
      w.setTitle((e.title || 'Widget').toUpperCase());
      const key = `${e.html}`;
      if (frame._key === key) return;
      frame._key = key;
      frame.srcdoc = customDoc(e.html || '');
    };
    paint(el);
    w.tools.append(h('button', { class: 'wg-btn', type: 'button', title: 'Edit widget', 'aria-label': 'Edit widget', onclick: () => editCustom(w) }, icon('edit', 14)));
    return { update: paint };
  },

  chat(body, el, w) {
    w.setTitle('CHAT');
    return mountChat(body, el, w);
  },

  tts(body, el, w) {
    w.setTitle('VOICE CHAT');
    const ctl = mountChat(body, el, w, { tts: true });
    w.host.registerTts?.(el.id, ctl);
    return { update: ctl.update, destroy: () => { w.host.registerTts?.(el.id, null); ctl.destroy(); } };
  },

  radio(body, el, w) {
    w.setTitle('RADIO');
    return mountRadio(body, el, w);
  },

  missing(body, el, w) {
    w.setTitle('WIDGET');
    body.append(h('p', { class: 'wg-empty' }, `Unknown widget “${el.kind}”. Update the app to see it.`));
  },
};

// A custom widget runs in a sandbox (no access to your account), styled like the app.
function customDoc(html) {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return `<!doctype html><html><head><meta charset="utf-8"><style>
:root{--bg:${v('--s1')};--fg:${v('--fg')};--fg-2:${v('--fg-2')};--line:${v('--line')};--red:#D71921;color-scheme:${v('color-scheme') || 'dark'}}
html,body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 'Space Grotesk',system-ui,sans-serif}
body{padding:12px}button{font:inherit}
</style></head><body>${html}</body></html>`;
}

export async function editCustom(w) {
  const el = w.current();
  const title = h('input', { class: 'input', value: el.title || 'Widget', maxlength: 60, 'aria-label': 'Title' });
  const html = h('textarea', { class: 'input code-input', rows: 12, spellcheck: false, value: el.html || '', 'aria-label': 'HTML, CSS and JS' });
  const ok = await dialog({
    title: 'Custom widget',
    width: 640,
    body: h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Title'), title),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'HTML (inline <style> and <script> work)'), html),
      h('p', { class: 'dlg-text' }, 'Runs in a sandbox: scripts work, but it can’t read your account or the rest of the page.')),
    actions: [{ label: 'Cancel', value: false }, { label: 'Save', primary: true, value: true }],
  });
  if (ok) w.patch({ title: title.value.trim() || 'Widget', html: html.value });
}
