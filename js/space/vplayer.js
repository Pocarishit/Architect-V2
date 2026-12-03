// Dec 4 — Variables' shared player. Press Play on a YouTube video in the open Variable (a locked Zone embed, a
// link card, or a link inside a message) and one player opens in the upper half of the canvas column; the Free
// View canvas stays usable in the lower half. Nothing is unlocked and no Edit mode is entered.
//
// The player *is* a Radio (space/radio.js), so playback follows Radio's rules exactly: anyone who can see the
// Variable can start or control it ("takes the aux"), everyone else follows in real time once they've tuned in,
// and closing the player only closes it for you — the stream carries on for the others.
// The state travels on the Space's live channel (collab.x, kind 'vplay'); nothing is saved on the Variable.
//
// It lives above the chat's own re-renders (a fixed layer over the column's top-half slot), so saves, syncs and
// repaints never reload the video.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { uid } from '../core/util.js';
import { mountRadio, parseSource } from './radio.js';

const YT_IN_TEXT = /(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube(?:-nocookie)?\.com\/(?:watch\?[^\s<>"']*|shorts\/[\w-]+|embed\/[\w-]+|live\/[\w-]+)|youtu\.be\/[\w-]+)[^\s<>"']*/i;

/** The YouTube video in a string (an embed URL, a link, or a message's text), or null. */
export function ytOf(...parts) {
  for (const p of parts) {
    if (!p || typeof p !== 'string') continue;
    const m = YT_IN_TEXT.exec(p);
    if (!m) continue;
    const src = parseSource(m[0]);
    if (src?.vid) return { vid: src.vid, url: `https://www.youtube.com/watch?v=${src.vid}` };
  }
  return null;
}

/**
 * @param {object} o
 *  me · slotOf(): the current top-half slot element (or null) · entryOf(): the open Variable's id
 *  bus(): { send(kind, data), on(fn) → off } for the Space's live channel, or null (then it's just you)
 *  nextOf(entryId, fromId): { id, vid, url } of the video the current one's outgoing connector leads to, or null
 *  onLayout(open): the column gets / loses its top half
 */
export function createVarPlayer(o) {
  const me = o.me || {};
  let S = null;          // the shared state (Radio's shape) + { entry, from }
  let radio = null, layer = null, frame = null, nextBtn = null;
  let raf = 0, lostAt = 0, closedVid = null;
  let busEd = null, offBus = null;
  let mounting = false; // Radio is built empty, then handed the state (so a press of yours plays at once)

  const fakeW = {
    me,
    current: () => (mounting ? {} : S || {}),
    live: (p) => { S = { ...(S || {}), ...p }; send(); paintNext(); },
    patch: (p) => { S = { ...(S || {}), ...p }; send(); },
    tools: h('span'), // Radio's queue burger has nowhere to go here (one video at a time)
    setTitle() {},
  };
  function send(extra = {}) { if (S?.entry) o.bus?.()?.send('vplay', { k: S.entry, s: S, ...extra }); }

  /* ---- the layer over the slot ---- */
  function ensureLayer() {
    if (layer) return;
    frame = h('div', { class: 'vp-frame' });
    const close = h('button', { type: 'button', class: 'vp-btn vp-close', 'aria-label': 'Close the player', title: 'Close', onclick: () => closeLocal() }, icon('close', 13));
    nextBtn = h('button', { type: 'button', class: 'vp-btn vp-next', 'aria-label': 'Next connected video', title: 'Next (follows the connector)', hidden: true, onclick: () => goNext() }, icon('chevronRight', 15));
    layer = h('div', { class: 'vp-layer', role: 'region', 'aria-label': 'Video player' }, frame, h('div', { class: 'vp-side' }, close, nextBtn));
    // Keep presses on the player from reaching the canvas / board underneath.
    for (const ev of ['pointerdown', 'wheel', 'contextmenu']) layer.addEventListener(ev, (e) => e.stopPropagation());
    document.body.append(layer);
    mounting = true;
    try { radio = mountRadio(frame, { id: `vplay-${uid()}` }, fakeW, { kami: false }); } finally { mounting = false; }
    o.onLayout?.(true);
    follow();
  }
  // Follow the slot every frame (panes are dragged, the window resizes, the chat re-renders).
  function follow() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(function tick() {
      if (!layer) return;
      const slot = o.slotOf?.();
      const r = slot?.isConnected ? slot.getBoundingClientRect() : null;
      const ok = r && r.width > 40 && r.height > 40 && o.entryOf?.() === S?.entry;
      if (ok) {
        lostAt = 0;
        layer.hidden = false;
        const st = layer.style;
        const v = [`${Math.round(r.left)}px`, `${Math.round(r.top)}px`, `${Math.round(r.width)}px`, `${Math.round(r.height)}px`];
        if (st.left !== v[0]) st.left = v[0];
        if (st.top !== v[1]) st.top = v[1];
        if (st.width !== v[2]) st.width = v[2];
        if (st.height !== v[3]) st.height = v[3];
      } else {
        layer.hidden = true;
        // the Variable closed, another one opened, or the view went away: the player closes (for you only)
        if (!lostAt) lostAt = performance.now();
        else if (performance.now() - lostAt > 1200) { closeLocal(); return; }
      }
      raf = requestAnimationFrame(tick);
    });
  }

  /* ---- actions ---- */
  // Play a video from an object in the open Variable. Playing another one switches the same player.
  function play({ entry, from, vid, url }) {
    if (!vid) return;
    const item = { id: uid(), vid, title: null };
    const st = { by: me.id, name: me.username || 'Someone', index: 0, vid, t: 0, playing: true, at: Date.now() };
    const was = !!layer && S?.entry === entry;
    if (!was) teardown(false);
    S = { ...(was ? S : {}), entry, from, src: url, list: null, vid0: vid, queue: [item], st };
    closedVid = null;
    if (!was) ensureLayer();
    radio.update(S);          // a new video → Radio loads it in place (or builds the player the first time)
    if (was) radio.take?.({ index: 0, vid, t: 0, playing: true });
    send();
    paintNext();
  }
  function goNext() {
    const n = S && o.nextOf?.(S.entry, S.from);
    if (n) play({ entry: S.entry, from: n.id, vid: n.vid, url: n.url });
  }
  function paintNext() {
    if (!nextBtn) return;
    const n = S && o.nextOf?.(S.entry, S.from);
    nextBtn.hidden = !n;
    if (n) nextBtn.title = 'Next connected video';
  }
  // Closing is yours alone: Radio's rule — the stream carries on for everyone else.
  function closeLocal() {
    closedVid = S?.st?.vid || null;
    teardown(true);
  }
  function teardown(keepState) {
    cancelAnimationFrame(raf); raf = 0; lostAt = 0;
    try { radio?.destroy(); } catch {}
    radio = null;
    layer?.remove(); layer = null; frame = null; nextBtn = null;
    if (!keepState) S = null;
    o.onLayout?.(false);
  }

  /* ---- the live channel ---- */
  function onX(p) {
    if (!p || (p.kind !== 'vplay' && p.kind !== 'vplay?')) return;
    const here = o.entryOf?.();
    if (!here || p.k !== here) return;
    if (p.kind === 'vplay?') { if (S?.entry === here && S.st) send({ re: true }); return; }
    const s = p.s;
    if (!s?.st?.vid) return;
    if (layer && S?.entry === here) { S = { ...s }; radio.update(S); paintNext(); return; }
    // Not open here: someone started (or is playing) a video in this Variable — open it, ready to Tune in.
    // A video you closed stays closed until something else is played.
    if (!s.st.playing || s.st.vid === closedVid) { S = { ...s }; return; }
    S = { ...s };
    ensureLayer();
    radio.update(S);
    paintNext();
  }
  // (Re)attach to whichever Space is showing, and ask what's playing in the open Variable.
  let askedFor = null;
  function attach() {
    const b = o.bus?.();
    const ed = b?.ed || null;
    let fresh = false;
    if (ed !== busEd) { offBus?.(); offBus = null; busEd = ed; fresh = true; if (b) offBus = b.on(onX); }
    const k = o.entryOf?.();
    if (k && b && (fresh || k !== askedFor)) { askedFor = k; b.send('vplay?', { k }); }
  }

  return {
    play,
    attach,
    refresh: paintNext,
    isOpen: () => !!layer,
    playingFrom: () => (layer ? S?.from || null : null),
    destroy() { offBus?.(); offBus = null; teardown(false); },
  };
}
