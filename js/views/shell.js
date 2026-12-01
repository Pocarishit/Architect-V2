import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { menu, dialog, toast, confirmDialog } from '../core/ui.js';
import { fmtClock, store } from '../core/util.js';
import { api, configured, friendlyError } from '../data/api.js';
import { loadPrefs, getPref, setPref } from '../data/prefs.js';
import { mountSideChat } from '../space/sidechat.js';
import { mountKami } from '../ai/kami.js';
import { myVarsSync, onMyVarsSync, flushMyVars } from '../data/myvars.js';
import { comboOf, typingIn, bpForCombo } from '../core/keys.js';

export const THEMES = [
  { id: 'dark', name: 'Dark', meta: '#000000', dots: ['#000000', '#454545', '#ffffff'] },
  { id: 'light', name: 'Light', meta: '#f3f3f3', dots: ['#ffffff', '#b8b8b8', '#000000'] },
  { id: 'blueprint', name: 'Blueprint', meta: '#0A2550', dots: ['#0A2550', '#2060D0', '#DDEEFA'] },
  { id: 'clyde', name: 'Clyde', meta: '#171717', dots: ['#171717', '#8fb4ff', '#dfdfdf'] },
  { id: 'graphite', name: 'Graphite', meta: '#171717', dots: ['#171717', '#1a1a1a', '#dfdfdf'] },
];
export function setTheme(t, { sync = true } = {}) {
  const th = THEMES.find((x) => x.id === t) || THEMES[0];
  document.documentElement.dataset.theme = th.id;
  store.set('architect.theme', th.id);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', th.meta);
  if (sync) setPref('theme', th.id).catch(() => {}); // follows your account to other devices
}
export const currentTheme = () => document.documentElement.dataset.theme || 'dark';
export function toggleTheme() {
  const i = THEMES.findIndex((x) => x.id === currentTheme());
  setTheme(THEMES[(i + 1) % THEMES.length].id);
}
export function themeItems() {
  return THEMES.map((t) => ({
    label: t.name, checked: currentTheme() === t.id, onSelect: () => setTheme(t.id),
    iconEl: h('span', { class: 'theme-dots', 'aria-hidden': 'true' }, t.dots.map((c) => h('i', { style: { background: c } }))),
  }));
}

export function mountShell(root, { session }) {
  // The Space (#/) is home; these full pages stay reachable from it.
  const SECTIONS = [
    { id: 'space', label: 'Space', icon: 'home', href: '#/' },
    { id: 'blueprint', label: 'Archives', icon: 'frame', also: ['board'] },
  ];
  const links = SECTIONS.map((sec) => h('a', { href: sec.href || `#/${sec.id}` }, sec.label));
  // Phones: one pill with the current section; tap for the rest.
  const navCur = h('span', {}, 'Space');
  const navPick = h('button', { class: 'nav-pick', type: 'button', 'aria-label': 'Sections' }, navCur, icon('chevronDown', 14));
  let current = 'space';
  navPick.addEventListener('click', () => menu(navPick, SECTIONS.map((sec) => ({
    label: sec.label, icon: sec.icon, checked: current === sec.id || sec.also?.includes(current), onSelect: () => { location.hash = sec.href || `#/${sec.id}`; },
  }))));
  const clock = h('time', { class: 'clock', 'aria-label': 'Current time' }, fmtClock());
  const themeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Choose theme', 'data-tip': 'Theme' }, icon('theme', 18));
  themeBtn.addEventListener('click', () => menu(themeBtn, [{ header: 'Theme' }, ...themeItems()], { align: 'end' }));
  const userBtn = h('button', { class: 'user-btn', 'aria-label': 'Account' },
    h('span', { class: 'user-dot' }, (session.user.username || '?').slice(0, 1).toUpperCase()),
    h('span', { class: 'user-name' }, session.user.username));

  userBtn.addEventListener('click', () => {
    menu(userBtn, [
      { header: configured ? 'Synced with Supabase' : 'Local mode' },
      { label: 'Change password', icon: 'key', onSelect: changePassword },
      '-',
      { header: 'Theme' },
      ...themeItems(),
      '-',
      { label: 'Sign out', icon: 'logout', onSelect: () => api.auth.signOut() },
    ], { align: 'end' });
  });

  // Your account's saved theme wins over this browser's (e.g. picked on your phone).
  loadPrefs().then(() => {
    document.documentElement.classList.toggle('no-obj-shadows', getPref('objShadows', true) === false); // Dec 1: Settings → Appearance
    // The old custom-code Graphite switch becomes the built-in Graphite theme, once.
    if (localStorage.getItem('architect.customTheme') === 'graphite') { localStorage.removeItem('architect.customTheme'); setTheme('graphite'); return; }
    const t = getPref('theme', null);
    if (t && t !== currentTheme()) setTheme(t, { sync: false });
  }).catch(() => {});

  const outlet = h('div', { class: 'outlet' });
  const el = h('div', { class: 'shell' },
    h('header', { class: 'shell-head' },
      h('a', { class: 'wordmark', href: '#/', 'aria-label': 'Architect Space' }, 'Architect'),
      h('nav', { class: 'nav', 'aria-label': 'Sections' }, links),
      navPick,
      h('div', { class: 'head-right' },
        !configured ? h('span', { class: 'mode-chip', title: 'Data is stored in this browser. Add your Supabase keys to config.js to sync.' }, h('i'), 'Local') : null,
        clock, themeBtn, userBtn)),
    outlet);
  root.append(el);

  const tick = setInterval(() => { clock.textContent = fmtClock(); }, 10_000);

  // Offline (Nov 23): say so plainly while there's no connection or edits are still waiting to sync.
  // Nov 30 — one honest status for the whole app: Loading, Reconnecting, Offline, changes waiting, and "Saved"
  // only once the server has confirmed them. Routine quick saves stay silent.
  const syncChip = h('button', { type: 'button', class: 'sync-chip', role: 'status', 'aria-live': 'polite', hidden: true, title: 'What’s waiting to sync' }, h('i'), h('span'));
  // Nov 30: click it to see what's waiting, retry now, or let go of a change that can't be saved
  syncChip.addEventListener('click', () => {
    const off = api.offline;
    if (!off) return;
    const waiting = off.pending(), stuck = off.stuck?.() || [];
    const label = (o) => `${{ blueprints: 'Board', path_tasks: 'Path task', path_columns: 'Path column' }[o.table] || o.table} · ${o.kind}${o.at ? ` · ${new Date(o.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : ''}`;
    const varsWaiting = vs.dirty || vs.failed;
    menu(syncChip, [
      { header: waiting.length || varsWaiting ? `${waiting.length + (varsWaiting ? 1 : 0)} waiting to sync` : 'All synced' },
      varsWaiting ? { label: vs.failed ? 'Variables · couldn’t save yet' : 'Variables · saving', icon: 'clock', disabled: true } : null,
      ...waiting.slice(0, 6).map((o) => ({ label: label(o), icon: 'clock', disabled: true })),
      '-',
      { label: 'Retry now', icon: 'repeat', disabled: !waiting.length && !varsWaiting, onSelect: async () => { await Promise.all([off.flush(), flushMyVars()]); paintSync(); } },
      stuck.length ? { label: `Discard ${stuck.length} change${stuck.length === 1 ? '' : 's'} that won’t sync`, icon: 'trash', danger: true, onSelect: async () => {
        const ok = await confirmDialog('Discard unsynced change?', `${stuck.length === 1 ? 'This change' : 'These changes'} kept failing to reach your account (last error: ${stuck[0].lastErr || 'unknown'}). Discarding removes ${stuck.length === 1 ? 'it' : 'them'} from this device for good.`, { ok: 'Discard', danger: true });
        if (ok) { await off.discard(); paintSync(); }
      } } : null,
    ].filter(Boolean), { side: 'bottom', align: 'end' });
  });
  document.body.append(syncChip);
  let net = api.offline?.state() || { online: true, pending: 0 };
  let vs = myVarsSync();
  let busySince = 0, wasShown = false, savedUntil = 0, chipT = 0;
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const paintSync = () => {
    clearTimeout(chipT);
    const now = Date.now();
    const pending = (net.pending || 0) + (vs.dirty ? 1 : 0);
    const off = !net.online;
    const busy = pending > 0 || vs.loading || vs.status === 'error' || vs.failed;
    if (busy && !busySince) busySince = now;
    if (!busy) busySince = 0;
    const waited = busySince ? now - busySince : 0;
    let mode = null, text = '';
    if (off) { mode = 'offline'; text = pending ? `Offline · ${plural(pending, 'change')} saved on this device` : 'Offline · showing your last copy'; }
    else if (net.stuck) { mode = 'reconnecting'; text = `${plural(net.stuck, 'change')} couldn’t sync · click to retry`; }
    else if (vs.status === 'error' || vs.failed || (net.lastError && pending)) { if (waited > 1500) { mode = 'reconnecting'; text = pending ? `Reconnecting · ${plural(pending, 'change')} waiting` : 'Reconnecting…'; } }
    else if (vs.loading && waited > 1500) { mode = 'loading'; text = 'Loading…'; }
    else if (pending && waited > 2500) { mode = 'pending'; text = `Saving ${plural(pending, 'change')}…`; }
    if (mode) wasShown = true;
    else if (wasShown && !busy) { wasShown = false; savedUntil = now + 1600; }
    if (!mode && savedUntil > now) { mode = 'saved'; text = 'Saved'; }
    syncChip.hidden = !mode;
    for (const m of ['offline', 'reconnecting', 'loading', 'pending', 'saved']) syncChip.classList.toggle(`is-${m}`, mode === m);
    syncChip.classList.toggle('is-syncing', mode === 'pending' || mode === 'loading' || mode === 'reconnecting');
    if (mode) syncChip.querySelector('span').textContent = text;
    // look again shortly: thresholds above, and the "Saved" flash going away
    if ((busy && !net.stuck) || savedUntil > now) chipT = setTimeout(paintSync, busy ? 600 : savedUntil - now + 20);
  };
  // Dec 1 — Blueprint shortcuts (Settings → Shortcuts) work from anywhere in Architect. The Space opens the
  // Blueprint in place; on a page without the Space it opens that Blueprint's own page in this tab.
  const onBpKey = (e) => {
    if (e.repeat || e.isComposing || typingIn(e.target) || document.querySelector('.dlg, .dlg-overlay')) return;
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    const id = bpForCombo(comboOf(e));
    if (!id) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const detail = { id, handled: false };
    window.dispatchEvent(new CustomEvent('architect:open-blueprint', { detail }));
    if (!detail.handled) location.hash = `#/board/${id}`;
  };
  window.addEventListener('keydown', onBpKey, true);
  const offSync = api.offline?.on((st) => { net = st; paintSync(); });
  const offVars = onMyVarsSync((st) => { vs = st; paintSync(); });
  paintSync();
  // Nov 24: no floating Side Chat on desktop — the Organ chats live in Variables (an Organs space). Phones
  // keep the panel, opened from the bottom slider's menu, without the smiley launcher.
  const phone = matchMedia('(hover: none) and (pointer: coarse)').matches || innerWidth < 720;
  const side = phone ? mountSideChat({ me: session.user, launcher: false }) : { destroy() {} };
  // Nov 29g: Kami — the AI System. A floating eye in the corner; answers only from your Architect data.
  let kami = { destroy() {} };
  try { kami = mountKami({ me: session.user }); } catch (e) { console.warn('Kami failed to start', e); }

  return {
    outlet,
    setActive(view) {
      current = view;
      SECTIONS.forEach((sec, i) => {
        const on = view === sec.id || !!sec.also?.includes(view);
        links[i].classList.toggle('active', on);
        links[i].toggleAttribute('aria-current', on);
        if (on) navCur.textContent = sec.label;
      });
    },
    destroy() { window.removeEventListener('keydown', onBpKey, true); clearInterval(tick); clearTimeout(chipT); side.destroy(); kami.destroy(); offSync?.(); offVars(); syncChip.remove(); el.remove(); },
  };
}

export async function changePassword() {
  const a = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', autofocus: true, placeholder: 'At least 6 characters' });
  const b = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const err = h('p', { class: 'login-error', hidden: true });
  const pw = await dialog({
    title: 'Change password',
    body: h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'New password'), a),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Confirm'), b),
      err),
    actions: [
      { label: 'Cancel', value: null },
      {
        label: 'Save password', primary: true, value: () => {
          const fail = (m) => { err.hidden = false; err.textContent = m; return undefined; };
          if (a.value.length < 6) return fail('Passwords need at least 6 characters.');
          if (a.value !== b.value) return fail('Passwords don’t match.');
          return a.value;
        },
      },
    ],
  });
  if (!pw) return;
  try {
    await api.auth.changePassword(pw);
    toast('Password saved');
  } catch (e) {
    toast(friendlyError(e), { tone: 'error', ms: 5000 });
  }
}
