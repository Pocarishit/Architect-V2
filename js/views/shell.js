import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { menu, dialog, toast } from '../core/ui.js';
import { fmtClock, store } from '../core/util.js';
import { api, configured, friendlyError } from '../data/api.js';
import { loadPrefs, getPref, setPref } from '../data/prefs.js';
import { mountSideChat } from '../space/sidechat.js';
import { mountKami } from '../ai/kami.js';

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
  // Nov 30: three different states, so a slow request never looks like a lost connection —
  //   Reconnecting… (a request failed; Architect is checking and retrying on its own, your copy stays on screen)
  //   Offline (no network, or Supabase stayed unreachable) — with Retry, never a full reload
  //   Slow connection (a request timed out but Supabase answers) — shown briefly, nothing is blocked.
  const syncText = h('span');
  const syncRetry = h('button', { type: 'button', class: 'sync-retry', onclick: async () => {
    syncRetry.disabled = true; syncText.textContent = 'Reconnecting…';
    try { await api.offline?.retry(); } finally { syncRetry.disabled = false; }
  } }, 'Retry');
  const syncChip = h('div', { class: 'sync-chip', role: 'status', 'aria-live': 'polite', hidden: true }, h('i'), syncText, syncRetry);
  document.body.append(syncChip);
  let showT = 0;
  const paintSync = (st) => {
    const n = st.pending || 0;
    const conn = st.conn || (st.online ? 'online' : 'offline');
    const waiting = n ? ` · ${n} change${n === 1 ? '' : 's'} saved on this device` : '';
    const view = conn === 'offline' ? 'offline' : conn === 'reconnecting' ? 'reconnecting' : st.slow ? 'slow' : null;
    clearTimeout(showT);
    const apply = () => {
      syncChip.hidden = !view;
      syncChip.dataset.state = view || 'online';
      syncChip.classList.toggle('is-offline', view === 'offline');
      syncChip.classList.toggle('is-syncing', view === 'reconnecting' || view === 'slow');
      syncRetry.hidden = view !== 'offline' && view !== 'reconnecting';
      syncText.textContent = view === 'offline' ? (n ? `Offline${waiting}` : 'Offline · showing your last copy')
        : view === 'reconnecting' ? `Reconnecting…${waiting}`
          : view === 'slow' ? 'Slow connection · still working' : '';
    };
    // a blip under a second never shows; going back online hides it at once
    if (view === 'reconnecting' || view === 'slow') { if (syncChip.hidden) showT = setTimeout(apply, 900); else apply(); } else apply();
  };
  const offSync = api.offline?.on(paintSync);
  if (api.offline) paintSync(api.offline.state());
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
    destroy() { clearInterval(tick); clearTimeout(showT); side.destroy(); kami.destroy(); offSync?.(); syncChip.remove(); el.remove(); },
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
