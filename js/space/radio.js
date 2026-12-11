// Radio: plays your YouTube playlist on the Space, as a live stream — whoever presses a control "has the
//   aux"; everyone else follows in real time (same song, same second). Nov 19: stream only, YouTube's own
//   controls inside the frame, the queue behind the title-bar burger. The state rides on the widget object,
//   so it syncs with the rest of the Space. Browsers block sound until you click once, hence "Tune in".
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { toast, promptDialog, menu, popover, closeFloating } from '../core/ui.js';
import { store, uid } from '../core/util.js';

let ytLoading = null;
function loadYT() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytLoading) return ytLoading;
  ytLoading = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { try { prev?.(); } catch {} resolve(window.YT); };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    tag.onerror = () => { ytLoading = null; reject(new Error('YouTube didn’t load. Check your connection.')); };
    document.head.append(tag);
  });
  return ytLoading;
}

// Accepts a playlist link, a video link inside a playlist, or a single video / live stream.
export function parseSource(raw) {
  let u;
  try { u = new URL(String(raw || '').trim().replace(/^(?!https?:)/, 'https://')); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  if (!/(^|\.)youtube\.com$|^youtu\.be$|youtube-nocookie\.com$/.test(host)) return null;
  const list = u.searchParams.get('list');
  let vid = null, m;
  if (host === 'youtu.be') vid = u.pathname.slice(1).split('/')[0];
  else if (u.pathname === '/watch') vid = u.searchParams.get('v');
  else if ((m = u.pathname.match(/^\/(shorts|embed|live|v)\/([\w-]{6,})/))) vid = m[2];
  if (!list && !vid) return null;
  const v = vid && /^[\w-]{6,}$/.test(vid) ? vid : null;
  // Auto "Mix" lists (RD…) and your private Watch later / Liked lists can't play outside YouTube.
  if (list && /^(RD|WL$|LL$|LM$)/.test(list)) return v ? { list: null, vid: v, url: u.href, note: 'YouTube Mixes and private lists can’t play here — playing just this video. Use a public or unlisted playlist for the full radio.' } : { error: 'That’s a YouTube Mix or a private list — those can’t play outside YouTube. Make a public or unlisted playlist and paste that.' };
  return { list: list || null, vid: v, url: u.href };
}

const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); const m = Math.floor(s / 60); return `${m}:${String(s % 60).padStart(2, '0')}`; };

/* ---- the queue: the Radio's own playlist (video ids + titles), editable from the PLAYLIST menu ---- */
// Every video id in a YouTube playlist, read through a hidden player (no API key needed).
export async function readYouTubeList(list, { timeout = 12000 } = {}) {
  const YT = await loadYT();
  const host = h('div', { class: 'rd-probe', 'aria-hidden': 'true' }, h('div'));
  document.body.append(host);
  try {
    return await new Promise((resolve) => {
      let done = false, p = null;
      const finish = (ids) => { if (done) return; done = true; try { p?.destroy?.(); } catch {} resolve(ids || []); };
      setTimeout(() => finish(p?.getPlaylist?.() || []), timeout);
      p = new YT.Player(host.firstChild, {
        host: 'https://www.youtube-nocookie.com', width: 200, height: 120,
        playerVars: { listType: 'playlist', list, controls: 0, origin: location.origin },
        events: {
          onReady: () => {
            let tries = 0;
            const look = () => { const ids = p.getPlaylist?.() || []; if (ids.length || ++tries > 40) finish(ids); else setTimeout(look, 150); };
            look();
          },
          onError: () => finish(p?.getPlaylist?.() || []),
        },
      });
    });
  } finally { host.remove(); }
}

// A video's title (no API key): YouTube's oEmbed, then noembed as a fallback.
const titleCache = new Map();
export async function videoTitle(vid) {
  if (titleCache.has(vid)) return titleCache.get(vid);
  const url = `https://www.youtube.com/watch?v=${vid}`;
  let t = null;
  for (const api of [`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, `https://noembed.com/embed?url=${encodeURIComponent(url)}`]) {
    try { const r = await fetch(api); if (r.ok) { const j = await r.json(); if (j?.title) { t = { title: j.title, author: j.author_name || '' }; break; } } } catch {}
  }
  titleCache.set(vid, t);
  return t;
}

export async function askSource(current = '') {
  const v = await promptDialog('YouTube playlist', { value: current, placeholder: 'https://www.youtube.com/playlist?list=…', ok: 'Play', label: 'Playlist or video link' });
  if (v == null) return null;
  const src = parseSource(v);
  if (!src) { toast('That isn’t a YouTube playlist or video link.', { tone: 'error', ms: 3500 }); return null; }
  if (src.error) { toast(src.error, { tone: 'error', ms: 7000 }); return null; }
  if (src.note) toast(src.note, { ms: 6000 });
  return src;
}

// w: widget helper (w.current(), w.live(patch), w.me, w.tools, w.setTitle)
export function mountRadio(body, el, w, opts = {}) { // Dec 4: opts.kami === false → Kami's radio commands skip it
  const me = w.me || {};
  let player = null, ready = false, tunedIn = false, destroyed = false;
  let gen = 0;                  // each (re)build of the YouTube player; stale ones bail out
  let wantPlay = false;         // Play pressed before the player was ready
  let errors = 0;               // unplayable tracks skipped in a row
  let applying = false;         // true while we're moving the player to match the shared state
  let lastVid = null;
  let failed = null;            // Nov 29e: { vid, reason } — the song that wouldn't load (shown until the next one plays)
  let pickAt = 0;               // when you last picked a song yourself (a failed pick isn't skipped silently)
  let watchT = 0;               // checks that a requested song really started
  const volKey = 'architect.radio.vol';

  // Nov 19 — stream first, queue on demand. The video fills the widget edge to edge with YouTube's own
  // small overlay controls (pause, volume, time, settings, captions, fullscreen) inside the frame; no tabs,
  // no modes. The queue lives behind the burger in the widget's title bar.
  const stage = h('div', { class: 'rd-stage' });
  const holder = h('div', { class: 'rd-yt' });
  const tune = h('button', { class: 'rd-tune', type: 'button', onclick: () => tuneIn() }, icon('broadcast', 16), h('span', {}, 'Tune in'));
  // Dec 3 — YouTube's own player is back: its controls (play, seek, volume, CC + caption language, Settings →
  // speed / quality, full screen) are visible and usable. A browser never tells the page about presses inside a
  // YouTube frame, so a transparent layer covers the video *above* YouTube's control strip: a right-drag there
  // pans the canvas (never touching playback) and a left click plays / pauses. The control strip itself is left
  // open. Once you click into YouTube's controls, the layer steps aside so its menus (CC languages, Settings)
  // can be used, and it comes back as soon as the pointer leaves the player.
  const shield = h('div', { class: 'rd-shield', 'aria-hidden': 'true' });
  // Dec 8 fix: the layer used to keep every hover and tap away from YouTube, so its controls never woke up
  // (they show only while the pointer moves inside the frame, or after a tap on touch screens). Now a left
  // click plays / pauses AND hands the player to YouTube until the pointer leaves it; a right-drag still pans.
  const native = (on) => stage.classList.toggle('is-native', !!on);
  shield.addEventListener('click', (e) => { if (e.button !== 0) return; if (w.current().src) togglePlay(); native(true); });
  const onBlur = () => setTimeout(() => { const a = document.activeElement; if (a?.tagName === 'IFRAME' && stage.contains(a)) native(true); }, 0);
  const onOver = (e) => { if (stage.classList.contains('is-native') && !(e.target instanceof Element && e.target.closest('.rd-yt'))) native(false); };
  window.addEventListener('blur', onBlur);
  document.addEventListener('pointerover', onOver, true);
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) native(false); });
  const offNative = () => { window.removeEventListener('blur', onBlur); document.removeEventListener('pointerover', onOver, true); };
  // Radio's own previous / next live in the caption row, apart from the video player.
  const prevB = h('button', { type: 'button', class: 'rd-cbtn', 'aria-label': 'Previous song', title: 'Previous' }, icon('skipPrev', 14));
  const nextB = h('button', { type: 'button', class: 'rd-cbtn', 'aria-label': 'Next song', title: 'Next' }, icon('skipNext', 14));
  prevB.addEventListener('click', () => { const q = queue(); const i = Math.max(0, qVids().indexOf(currentPos().vid || st().vid) - 1); if (q[i]) playItem(i); });
  nextB.addEventListener('click', () => advanceFrom(currentPos().vid || st().vid));
  const ctl = h('span', { class: 'rd-qctl' }, prevB, nextB);
  function paintCtl() {}
  stage.append(holder, shield, tune);
  // Dec 11 — the same YouTube player, sitting right in Radio. YouTube sizes its own controls (play / pause, the
  // seek bar, volume) for the frame's pixel size, but on the board the frame is scaled with the canvas — zoomed
  // out, those controls came out tiny and hard to hit; zoomed in, oversized. The frame is now laid out at its
  // on-screen size and scaled back into the stage, so YouTube's controls are always their normal size and
  // reach, at any zoom and any panel size. (Never under 240 × 200 px: YouTube needs that much to play.) The
  // click-to-play layer leaves the whole control strip and seek bar uncovered at that same on-screen size.
  let fitK = 0, fitW = 0, fitH = 0, fitT = 0;
  function fitFrame() {
    const w0 = stage.offsetWidth, h0 = stage.offsetHeight;
    if (!w0 || !h0 || !stage.isConnected) return;
    const r = stage.getBoundingClientRect();
    let k = r.width / w0;
    if (!isFinite(k) || k <= 0) k = 1;
    k = Math.max(k, 240 / w0, 200 / h0);
    k = Math.round(k * 100) / 100;
    if (k === fitK && w0 === fitW && h0 === fitH) return;
    fitK = k; fitW = w0; fitH = h0;
    if (Math.abs(k - 1) < 0.02) { holder.style.width = holder.style.height = holder.style.transform = holder.style.transformOrigin = ''; stage.style.removeProperty('--rd-strip'); return; }
    Object.assign(holder.style, { width: `${Math.round(w0 * k)}px`, height: `${Math.round(h0 * k)}px`, transform: `scale(${(1 / k).toFixed(4)})`, transformOrigin: '0 0' });
    stage.style.setProperty('--rd-strip', `${Math.ceil(72 / k)}px`);
  }
  const fitSoon = () => { clearTimeout(fitT); fitT = setTimeout(fitFrame, 140); }; // after a zoom settles
  const fitRO = window.ResizeObserver ? new ResizeObserver(fitSoon) : null;
  fitRO?.observe(stage);
  let offCam = null;
  try { offCam = w.host?.editor?.()?.on?.('camera', fitSoon) || null; } catch {}
  const fitTick = setInterval(() => { if (stage.isConnected) fitFrame(); }, 1500); // borrowed into a view, moved boards
  requestAnimationFrame(fitFrame);
  const title = h('span', { class: 'rd-title' }, 'Radio');
  const artist = h('span', { class: 'rd-artist' }, '');
  const live = h('span', { class: 'rd-live' });
  const caption = h('div', { class: 'rd-cap' }, h('span', { class: 'rd-cap-text' }, title, artist), ctl, live);
  // Nov 29e: a thin progress line for the song that's actually playing (read from the player, not the shared state).
  const progFill = h('i');
  const prog = h('div', { class: 'rd-prog', 'aria-hidden': 'true' }, progFill);
  caption.append(prog);
  const empty = h('button', { class: 'rd-empty', type: 'button', onclick: () => setSource() }, icon('music', 22), h('b', {}, 'Add your YouTube playlist'), h('span', {}, 'Paste a playlist (or video) link'));
  const card = h('div', { class: 'rd is-stream' }, stage, caption);
  body.append(h('div', { class: 'rd-wrap' }, card, empty));

  // Title bar: the burger drops the queue.
  const burger = h('button', { class: 'wg-btn rd-burger', type: 'button', title: 'Queue', 'aria-label': 'Queue', 'aria-haspopup': 'dialog', onclick: (e) => openQueue(e.currentTarget) }, icon('burger', 15));
  w.tools.append(burger);

  const st = () => w.current().st || {};
  const mode = () => 'stream'; // Nov 19: the Radio is always a live stream (Playlist mode retired)
  const streaming = () => mode() === 'stream';
  const iControl = () => st().by === me.id;
  const queue = () => (Array.isArray(w.current().queue) ? w.current().queue : []);
  const qVids = () => queue().map((q) => q.vid);
  const qSig = () => qVids().join(',');
  const expected = (s = st()) => (s.playing ? (s.t || 0) + Math.max(0, Date.now() - (s.at || Date.now())) / 1000 : (s.t || 0));

  /* ---- state changes ---- */
  // Every control press: in Stream mode it becomes the shared state (you take the aux); in Playlist mode it's just you.
  function act(patch) {
    const base = { ...st(), ...currentPos() };
    const next = { ...base, ...patch, by: me.id, name: me.username || 'Someone', at: Date.now() };
    if (streaming()) w.live({ st: next });
    else { local = next; w.live({ st: { ...st(), shuffle: next.shuffle, loop: next.loop } }); }
    apply(next, true);
  }
  let local = null; // Playlist mode: your own state
  function currentPos() {
    if (!ready) return {};
    try { return { index: player.getPlaylistIndex?.() ?? st().index ?? 0, vid: player.getVideoData?.()?.video_id || st().vid || null, t: player.getCurrentTime?.() || 0, playing: player.getPlayerState?.() === 1 }; } catch { return {}; }
  }
  function togglePlay() {
    if (!w.current().src) { setSource(); return; }
    tunedIn = true;
    if (!ready) { wantPlay = true; title.textContent = 'Loading…'; return; }
    const playing = player.getPlayerState?.() === 1;
    act({ playing: !playing, t: player.getCurrentTime?.() || 0 });
  }
  const pickRandom = (n, not) => { if (n < 2) return 0; let r; do r = Math.floor(Math.random() * n); while (r === not); return r; };

  // Move the player to match a state (the shared one in Stream mode, yours in Playlist mode).
  // Nov 29e: the target song comes from the queue (not the player's own list, which can lag behind a reload),
  // and a different song is always loaded outright — so a pick or a playlist switch can't leave the old song on.
  function apply(s, fromMe = false) {
    if (!ready || !s) return;
    applying = true;
    try {
      const vids = queue().length ? qVids() : (player.getPlaylist?.() || []);
      let idx = Number.isInteger(s.index) && vids[s.index] === s.vid ? s.index : (s.vid && vids.includes(s.vid) ? vids.indexOf(s.vid) : (Number.isInteger(s.index) ? s.index : null));
      if (idx != null && (idx < 0 || idx >= vids.length)) idx = vids.length ? 0 : null;
      // a song that's no longer in the queue falls back to the queue's song at that spot (never a reload loop)
      const wantVid = (idx != null && vids[idx]) || s.vid || null;
      const curVid = player.getVideoData?.()?.video_id || null;
      const pos = expected(s);
      const play = !!(s.playing && tunedIn);
      if (wantVid && wantVid !== curVid) {
        if (queue().length) {
          loadedSig = qSig();
          if (play) player.loadPlaylist(vids, idx ?? 0, pos > 2 ? pos : 0);
          else player.cuePlaylist(vids, idx ?? 0, pos);
        } else if (vids.length && idx != null) {
          if (play) { player.playVideoAt(idx); if (pos > 2) setTimeout(() => { try { player.seekTo(expected(s), true); } catch {} }, 700); }
          else player.cuePlaylist?.({ listType: 'playlist', list: w.current().list, index: idx, startSeconds: pos });
        } else if (play) player.loadVideoById(wantVid, pos);
        else player.cueVideoById?.(wantVid, pos);
        if (play) watchStart(wantVid);
      } else {
        if (Math.abs((player.getCurrentTime?.() || 0) - pos) > (fromMe ? 0.4 : 2.5)) player.seekTo(pos, true);
        if (play) player.playVideo(); else player.pauseVideo();
      }
    } catch (e) { console.warn(e); }
    setTimeout(() => { applying = false; }, 900);
    paint();
  }
  // A requested song that hasn't started after a few seconds didn't load: say so (and stop the old one).
  function watchStart(vid) {
    clearTimeout(watchT);
    watchT = setTimeout(() => {
      if (destroyed || !ready) return;
      try {
        const now = player.getVideoData?.()?.video_id;
        const state = player.getPlayerState?.();
        if (now === vid && state !== -1) return;
        showFail(vid, 'It didn’t load.');
      } catch {}
    }, 9000);
  }
  const songName = (vid) => queue().find((q) => q.vid === vid)?.title || 'this song';
  function showFail(vid, reason) {
    clearTimeout(watchT);
    failed = { vid, reason };
    try { player.pauseVideo?.(); } catch {}
    toast(`Couldn’t play “${songName(vid)}” — ${reason}`, { tone: 'error', ms: 5000 });
    paint();
  }
  // What plays after this one in the active mode: shuffle → a random other song; otherwise the next song, and
  // after the last one the first again when Loop is on (or nothing).
  function nextAfter(vid) {
    const vids = queue().length ? qVids() : (player.getPlaylist?.() || []);
    const n = vids.length;
    if (!n) return null;
    let i = vids.indexOf(vid);
    if (i < 0) i = player.getPlaylistIndex?.() ?? 0;
    let j;
    if (st().shuffle && n > 1) j = pickRandom(n, i);
    else if (i < n - 1) j = i + 1;
    else if (st().loop) j = 0;
    else return null;
    return { index: j, vid: vids[j] };
  }
  function advanceFrom(vid) {
    const nx = nextAfter(vid);
    if (!nx) { act({ playing: false }); return; }
    tunedIn = true;
    act({ index: nx.index, vid: nx.vid, t: 0, playing: true });
  }

  // "Tune in": join what's playing live.
  function tuneIn() {
    tunedIn = true;
    if (!ready) { wantPlay = !streaming(); paint(); return; }
    if (streaming() && st().at) apply(st());
    else act({ playing: true });
    paint();
  }

  async function setSource() {
    const src = await askSource(w.current().src || '');
    if (!src) return;
    tunedIn = true;
    pickAt = Date.now(); failed = null;
    wantPlay = true; // you just picked it: start playing as soon as it's loaded
    const items = await itemsFor(src);
    if (!items.length) { toast('That playlist came back empty. Is it public or unlisted?', { tone: 'error', ms: 5000 }); return; }
    const wasQueue = builtFor === 'queue' && ready;
    if (wasQueue) loadedSig = items.map((q) => q.vid).join(','); // loaded right below, not by update()
    w.live({ src: src.url, list: src.list, vid0: items[0].vid, queue: items, st: { by: me.id, name: me.username, index: 0, vid: items[0].vid, t: 0, playing: false, at: Date.now() } });
    if (wasQueue) {
      wantPlay = false;
      try { applying = true; player.loadPlaylist(qVids(), 0, 0); } catch {}
      setTimeout(() => { applying = false; act({ playing: true, index: 0, vid: items[0].vid, t: 0 }); }, 700);
    } else if (builtFor !== keyOf(w.current())) build(true); // (the update above normally rebuilds it already)
    fillTitles();
  }

  // A link → queue items. Playlists come in whole; a single video is one item.
  async function itemsFor(src) {
    let vids = [];
    if (src.list) {
      const wait = toast('Pulling in the playlist…', { ms: 0 });
      try { vids = await readYouTubeList(src.list); } catch (e) { toast(e.message, { tone: 'error' }); }
      wait.close();
      if (src.vid && !vids.length) vids = [src.vid];
    } else if (src.vid) vids = [src.vid];
    return vids.map((vid) => ({ id: uid(), vid, title: null }));
  }

  // Titles fill in after the fact, a few at a time, and ride on the widget so everyone sees them.
  let filling = false;
  async function fillTitles() {
    if (filling) return;
    filling = true;
    try {
      for (let round = 0; round < 50; round++) {
        const missing = queue().filter((q) => !q.title && !q.noTitle).slice(0, 6);
        if (!missing.length || destroyed) break;
        const got = await Promise.all(missing.map(async (q) => [q.id, await videoTitle(q.vid)]));
        const by = new Map(got);
        w.live({ queue: queue().map((q) => (by.has(q.id) ? (by.get(q.id) ? { ...q, title: by.get(q.id).title, author: by.get(q.id).author } : { ...q, noTitle: true }) : q)) });
        paintQueue();
      }
    } finally { filling = false; }
  }

  // The queue as it is now. A Radio from before the queue existed takes its list from the player once.
  function ensureQueue() {
    if (queue().length) return queue();
    let vids = [];
    try { vids = ready ? player.getPlaylist?.() || [] : []; } catch {}
    if (!vids.length && w.current().vid0) vids = [w.current().vid0];
    const items = vids.map((vid) => ({ id: uid(), vid, title: null }));
    if (items.length) {
      // The player already holds these songs: switch to the queue without rebuilding it.
      if (ready) { builtFor = 'queue'; loadedSig = vids.join(','); }
      w.live({ queue: items });
      fillTitles();
    }
    return items;
  }
  function setQueue(items, { keepPlaying = true } = {}) {
    const cur = keepPlaying ? currentPos() : {};
    const vid = cur.vid || st().vid;
    const idx = Math.max(0, items.findIndex((q) => q.vid === vid));
    w.live({ queue: items, vid0: items[0]?.vid || null, ...(items.length ? { st: { ...st(), index: idx, vid: items[idx]?.vid || null } } : {}) });
    syncQueue();
    paintQueue();
  }
  async function addLink(raw) {
    const src = parseSource(raw);
    if (!src) { toast('That isn’t a YouTube video or playlist link.', { tone: 'error', ms: 3500 }); return false; }
    if (src.error) { toast(src.error, { tone: 'error', ms: 6000 }); return false; }
    const base = ensureQueue();
    const items = await itemsFor(src);
    if (!items.length) { toast('Nothing to add from that link.', { tone: 'error' }); return false; }
    const fresh = !w.current().src;
    if (fresh) {
      tunedIn = true; wantPlay = true;
      w.live({ src: src.url, list: null, vid0: items[0].vid, queue: items, st: { by: me.id, name: me.username, index: 0, vid: items[0].vid, t: 0, playing: false, at: Date.now() } });
    } else setQueue([...queue().length ? queue() : base, ...items]);
    toast(items.length > 1 ? `Added ${items.length} videos.` : 'Added to the queue.', { ms: 1800 });
    fillTitles();
    return true;
  }
  function playItem(i) {
    const q = queue()[i];
    if (!q) return;
    tunedIn = true;
    pickAt = Date.now();
    failed = null;
    if (!ready) { // the player is still loading: start this song as soon as it's ready
      wantPlay = true;
      w.live({ st: { ...st(), index: i, vid: q.vid, t: 0, playing: true, by: me.id, name: me.username || 'Someone', at: Date.now() } });
      paint();
      return;
    }
    act({ index: i, vid: q.vid, t: 0, playing: true });
  }

  // Load the queue into the player in place (no rebuild), keeping the song that's on.
  let loadedSig = null;
  function syncQueue() {
    if (!ready || !queue().length) return;
    const sig = qSig();
    if (sig === loadedSig) return;
    loadedSig = sig;
    try {
      const pos = currentPos();
      const vids = qVids();
      const i = Math.max(0, vids.indexOf(pos.vid || st().vid));
      applying = true;
      if (pos.playing) player.loadPlaylist(vids, i, vids[i] === pos.vid ? pos.t || 0 : 0);
      else player.cuePlaylist(vids, i, vids[i] === pos.vid ? pos.t || 0 : 0);
      setTimeout(() => { applying = false; }, 900);
    } catch (e) { console.warn(e); }
  }

  /* ---- the queue panel (title-bar burger) ---- */
  let qPanel = null, qList = null;
  const thumb = (vid) => `https://i.ytimg.com/vi/${encodeURIComponent(vid)}/mqdefault.jpg`;
  function openQueue(anchor) {
    if (qPanel?.isConnected) { closeFloating(); return; }
    ensureQueue();
    const input = h('input', { class: 'input rq-input', placeholder: 'Paste a video or playlist link', spellcheck: false, 'aria-label': 'Video or playlist link' });
    const addRow = h('div', { class: 'rq-row-add', hidden: true }, input);
    const add = async () => {
      const v = input.value.trim();
      if (!v) { input.focus(); return; }
      input.disabled = true;
      const ok = await addLink(v);
      input.disabled = false;
      if (ok) { input.value = ''; addRow.hidden = true; } else input.focus();
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); add(); } if (e.key === 'Escape') { e.preventDefault(); addRow.hidden = true; } });
    input.addEventListener('paste', () => setTimeout(() => { if (parseSource(input.value)) add(); }, 0));
    const addBtn = h('button', { class: 'rq-addbtn', type: 'button', onclick: () => { addRow.hidden = !addRow.hidden; if (!addRow.hidden) input.focus(); } }, icon('plus', 13), h('span', {}, 'Add video'));
    const shuf = h('button', {
      class: ['rq-switch', st().shuffle && 'is-on'], type: 'button', role: 'switch', 'aria-checked': String(!!st().shuffle), 'aria-label': 'Shuffle',
      onclick: () => { act({ shuffle: !st().shuffle }); shuf.classList.toggle('is-on', !!st().shuffle); shuf.setAttribute('aria-checked', String(!!st().shuffle)); },
    }, h('i'));
    qList = h('ol', { class: 'rq-list', role: 'list' });
    const content = h('div', { class: 'rq is-v2' },
      h('div', { class: 'rq-head' }, h('b', {}, 'QUEUE'), h('span', { class: 'rq-count' })),
      qList,
      addBtn, addRow,
      h('div', { class: 'rq-foot' }, h('span', {}, 'SHUFFLE'), shuf),
      w.current().src ? h('button', { class: 'rq-yt', type: 'button', onclick: () => window.open(w.current().src, '_blank', 'noopener') }, icon('external', 12), h('span', {}, 'Open on YouTube')) : null);
    content.addEventListener('pointerdown', (e) => e.stopPropagation());
    content.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
    qPanel = content;
    popover(anchor, content, { class: 'rq-pop', side: 'bottom', align: 'end' });
    paintQueue();
  }

  function paintNowTime() {
    const t = qPanel?.querySelector('.rq-item.is-on .rq-dur');
    if (!t || !ready) return;
    try { const d = player.getDuration?.() || 0; if (d) t.textContent = fmt(d); } catch {}
  }

  function paintQueue() {
    if (!qPanel?.isConnected || !qList) return;
    const items = queue();
    const on = currentPos().vid || st().vid;
    qPanel.querySelector('.rq-count').textContent = items.length ? `${items.length}` : '';
    if (qList.dataset.dragging) return;
    qList.replaceChildren(...(items.length ? items.map((q, i) => {
      const isOn = q.vid === on;
      const li = h('li', { class: ['rq-item', isOn && 'is-on'], 'data-id': q.id, title: 'Click to play · drag to reorder' },
        h('i', { class: 'rq-now-dot', 'aria-hidden': 'true' }),
        h('button', { class: 'rq-play', type: 'button', onclick: () => { if (!li.dataset.moved) playItem(i); } },
          h('span', { class: 'rq-thumb' }, h('img', { src: thumb(q.vid), alt: '', loading: 'lazy', draggable: false, onerror: (e) => e.currentTarget.remove() })),
          h('span', { class: 'rq-text' },
            h('span', { class: 'rq-title' }, q.title || (q.noTitle ? q.vid : 'Loading…')),
            h('small', { class: 'rq-dur' }, q.author || ''))),
        isOn ? h('span', { class: 'rq-now' }, 'NOW') : null,
        h('button', { class: 'rq-x', type: 'button', 'aria-label': 'Remove from queue', title: 'Remove', onclick: () => setQueue(queue().filter((x) => x.id !== q.id)) }, icon('close', 13)));
      li.addEventListener('pointerdown', (e) => { if (!e.target.closest('.rq-x')) dragItem(e, li); });
      return li;
    }) : [h('li', { class: 'rq-empty' }, 'The queue is empty — add a video or a whole playlist.')]));
    paintNowTime();
  }

  function dragItem(e, li) {
    if (e.button !== 0) return;
    e.stopPropagation();
    // Window listeners, not pointer capture: moving the row in the list would drop the capture.
    // The drag only starts once the pointer travels, so a plain click still plays the song.
    let started = false;
    delete li.dataset.moved;
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!started) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 5) return;
        started = true; li.dataset.moved = '1'; qList.dataset.dragging = '1'; li.classList.add('is-drag');
      }
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.rq-item');
      if (!over || over === li || over.parentNode !== qList) return;
      const r = over.getBoundingClientRect();
      qList.insertBefore(li, ev.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true);
      li.classList.remove('is-drag');
      delete qList.dataset.dragging;
      if (!started) return;
      setTimeout(() => { delete li.dataset.moved; }, 0);
      const order = [...qList.querySelectorAll('.rq-item')].map((n) => n.dataset.id);
      const by = new Map(queue().map((q) => [q.id, q]));
      const next = order.map((x) => by.get(x)).filter(Boolean);
      if (next.length === queue().length && next.map((q) => q.id).join() !== queue().map((q) => q.id).join()) setQueue(next);
      else paintQueue();
    };
    window.addEventListener('pointermove', move, true); window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
  }

  /* ---- the YouTube player ---- */
  let builtFor = null;
  // With a queue the player is built once and the queue is swapped in place; without one, by list/video.
  const keyOf = (c) => (Array.isArray(c.queue) && c.queue.length ? 'queue' : `${c.list}|${c.vid0}`);
  async function build(force = false) {
    const cur = w.current();
    const key = keyOf(cur);
    if (!cur.src || (!force && builtFor === key)) { paint(); return; }
    builtFor = key;
    const my = ++gen;
    ready = false;
    errors = 0;
    paint();
    try { player?.destroy?.(); } catch {}
    player = null;
    holder.replaceChildren(h('div'));
    let YT;
    try { YT = await loadYT(); } catch (e) { if (my === gen) { title.textContent = 'Couldn’t reach YouTube'; artist.textContent = e.message; } return; }
    if (destroyed || my !== gen) return; // a newer link was set meanwhile
    const vars = { playsinline: 1, rel: 0, modestbranding: 1, controls: 1, fs: 1, iv_load_policy: 3, origin: location.origin };
    const q = Array.isArray(cur.queue) ? cur.queue : [];
    const startAt = q.length ? Math.max(0, Math.min(q.length - 1, q.findIndex((x) => x.vid === cur.st?.vid))) : 0;
    if (q.length) vars.playlist = q.map((x) => x.vid).filter((_, i) => i !== startAt).join(',');
    else if (cur.list) { vars.listType = 'playlist'; vars.list = cur.list; }
    loadedSig = null;
    player = new YT.Player(holder.firstChild, {
      host: 'https://www.youtube-nocookie.com',
      width: '100%', height: '100%',
      videoId: q.length ? q[startAt].vid : cur.vid0 || undefined,
      playerVars: vars,
      events: {
        onReady: () => {
          if (destroyed || my !== gen) return;
          ready = true;
          try { player.setVolume?.(Number(store.get(volKey, 70))); } catch {}
          if (queue().length) {
            // Load the queue in its own order (the constructor can only start from one video).
            const vids = qVids();
            const i = Math.max(0, vids.indexOf(st().vid));
            loadedSig = qSig();
            applying = true;
            try { if (wantPlay) player.loadPlaylist(vids, i, 0); else player.cuePlaylist(vids, i, streaming() ? expected() : 0); } catch {}
            const play = wantPlay; wantPlay = false;
            setTimeout(() => {
              applying = false;
              if (destroyed || my !== gen) return;
              if (play) act({ playing: true, index: i, vid: vids[i], t: 0 });
              else if (streaming() && st().at) apply(st());
            }, 700);
          } else if (wantPlay) { wantPlay = false; act({ playing: true, t: 0 }); }
          else if (streaming() && st().at) apply(st());
          paint();
        },
        onStateChange: (e) => {
          if (destroyed || my !== gen) return;
          const vid = player.getVideoData?.()?.video_id || null;
          // The song changed on its own (end of track): whoever has the aux tells everyone.
          if (e.data === 1) { errors = 0; if (failed && vid !== failed.vid) failed = null; if (failed?.vid === vid) failed = null; clearTimeout(watchT); }
          // A press on YouTube's own controls (pointer over the frame, or the frame focused) takes the aux.
          const framed = document.activeElement?.tagName === 'IFRAME' && stage.contains(document.activeElement);
          if (!applying && (stage.matches(':hover') || framed) && (e.data === 1 || e.data === 2)) {
            tunedIn = true;
            w.live({ st: { ...st(), ...currentPos(), playing: e.data === 1, by: me.id, name: me.username || 'Someone', at: Date.now() } });
          }
          if (vid && vid !== lastVid) {
            const fromAuto = lastVid && !applying;
            lastVid = vid;
            if (fromAuto && streaming() && iControl()) w.live({ st: { ...st(), index: player.getPlaylistIndex?.() ?? 0, vid, t: 0, playing: true, at: Date.now() } });
          }
          if (e.data === 0) { // ended → the next song in the active mode
            // Nov 29e: whoever has the aux moves everyone on. If the aux holder has gone quiet (the shared song
            // hasn't changed a moment later), the first listener whose song ended takes over, so the Radio never
            // sits on a finished track.
            const ended = vid;
            if (!streaming() || iControl()) advanceFrom(ended);
            else if (tunedIn) setTimeout(() => { if (!destroyed && (st().vid === ended || !st().vid)) advanceFrom(ended); }, 900 + Math.random() * 700);
          }
          paint();
        },
        // Unplayable track (deleted, private, or embedding turned off): skip it — but not forever.
        onError: (e) => {
          if (destroyed || my !== gen) return;
          errors++;
          const bad = player.getVideoData?.()?.video_id || st().vid;
          const reason = { 2: 'The link looks broken.', 5: 'This video can’t play in a browser player.', 100: 'Video not found, or it’s private.', 101: 'The owner turned off playing on other sites.', 150: 'The owner turned off playing on other sites.' }[e?.data] || 'YouTube refused to play it.';
          // Nov 29e: always say which song failed. A song you just picked stays on the error (nothing else starts
          // behind your back); a song reached on its own is skipped after the message — but not forever.
          showFail(bad, reason);
          const n = (queue().length ? qVids() : (player.getPlaylist?.() || [])).length;
          const picked = Date.now() - pickAt < 6000;
          if (!picked && n > 1 && errors < Math.min(n, 8) && (!streaming() || iControl())) setTimeout(() => { if (!destroyed) advanceFrom(bad); }, 1600);
        },
      },
    });
  }

  /* ---- drawing ---- */
  function paint() {
    const cur = w.current();
    const has = !!cur.src;
    card.hidden = !has;
    empty.hidden = has;
    burger.hidden = !has;
    w.setTitle('RADIO');
    const s = st();
    const data = ready ? (player.getVideoData?.() || {}) : {};
    const n = queue().length;
    if (failed) { title.textContent = `Can’t play “${songName(failed.vid)}”`; artist.textContent = ` · ${failed.reason}`; }
    else {
      title.textContent = data.title || (has ? 'Loading…' : 'Radio');
      artist.textContent = n > 1 ? ` · Playlist · ${n} songs` : data.author ? ` · ${data.author}` : '';
    }
    card.classList.toggle('is-failed', !!failed);
    paintProg();
    paintQueue();
    live.replaceChildren(...(s.by ? [h('i', { class: ['rd-dot', s.playing && 'is-on'] }), h('span', {}, s.by === me.id ? 'You' : (s.name || 'Live'))] : []));
    live.title = s.by ? (s.by === me.id ? 'You control the stream' : `${s.name || 'Someone'} controls the stream`) : '';
    tune.hidden = tunedIn || !has || !s.playing;
    paintCtl();
  }

  function paintProg() {
    let k = 0;
    try { if (ready && !failed) { const d = player.getDuration?.() || 0; const c = player.getCurrentTime?.() || 0; k = d ? Math.min(1, c / d) : 0; } } catch {}
    progFill.style.width = `${(k * 100).toFixed(2)}%`;
  }
  // Drift correction: listeners follow whoever has the aux. Your volume is remembered.
  let seenVid = null;
  const tick = setInterval(() => {
    if (!ready || destroyed) return;
    try {
      const v = player.getVolume?.();
      if (Number.isFinite(v) && v !== store.get(volKey, 70)) store.set(volKey, v);
      const c = player.getCurrentTime?.() || 0;
      if (streaming() && tunedIn && !iControl() && !applying && st().at) {
        const s = st();
        const curVid = player.getVideoData?.()?.video_id;
        const d = player.getDuration?.() || 0;
        // Nov 29e: the aux holder's song should have ended by now but nobody moved on — take over.
        if (s.playing && s.vid && s.vid === curVid && d && expected(s) > d + 4) advanceFrom(curVid);
        else if (!failed && ((s.vid && curVid && s.vid !== curVid) || Math.abs(c - expected(s)) > 3 || (s.playing !== (player.getPlayerState?.() === 1) && player.getPlayerState?.() !== 3))) apply(s);
      }
      // the title, the NOW row and the progress line follow the song that's really playing
      const nowVid = player.getVideoData?.()?.video_id || null;
      if (nowVid && nowVid !== seenVid) { seenVid = nowVid; paint(); } else paintProg();
      paintCtl();
      if (qPanel?.isConnected) paintNowTime();
    } catch {}
  }, 1000);

  build();
  paint();

  // Nov 30 — Kami's hands on the Radio: play, pause, next, previous, a song by name, volume, shuffle, loop
  const onKami = (e) => {
    const d = e.detail || {};
    if (d.handled || destroyed || !body.isConnected) return;
    if (d.visibleOnly && body.offsetParent === null) return; // the Space on screen answers first
    d.handled = true;
    const q = queue();
    const say = (t) => { d.result = t; };
    const op = String(d.op || 'toggle').toLowerCase();
    if (!w.current().src) { say('The Radio has no playlist yet — add one on the Radio first.'); return; }
    const playingNow = ready && player.getPlayerState?.() === 1;
    if (op === 'play' || op === 'resume' || op === 'tune') { if (!playingNow) { if (!tunedIn && st().playing) tuneIn(); else togglePlay(); } say(`Playing “${songName(st().vid || currentPos().vid)}”`); }
    else if (op === 'pause' || op === 'stop') { if (playingNow) togglePlay(); say('Radio paused'); }
    else if (op === 'toggle') { togglePlay(); say(playingNow ? 'Radio paused' : 'Radio playing'); }
    else if (op === 'next' || op === 'skip') { const vid = currentPos().vid || st().vid; advanceFrom(vid); say(`Next: “${songName(nextAfter(vid)?.vid || st().vid)}”`); }
    else if (op === 'prev' || op === 'previous' || op === 'back') { const i = Math.max(0, (qVids().indexOf(currentPos().vid || st().vid)) - 1); if (q[i]) { playItem(i); say(`Back to “${q[i].title || 'the last song'}”`); } }
    else if (op === 'song' || op === 'play_song') {
      const want = String(d.song || '').toLowerCase().trim();
      const i = q.findIndex((x) => String(x.title || '').toLowerCase() === want) >= 0 ? q.findIndex((x) => String(x.title || '').toLowerCase() === want)
        : q.findIndex((x) => want && String(x.title || '').toLowerCase().includes(want));
      if (i < 0) say(`No song like “${d.song}” in the Radio’s queue.`); else { playItem(i); say(`Playing “${q[i].title}”`); }
    } else if (op === 'volume') {
      const v = Math.max(0, Math.min(100, Math.round(Number(d.volume))));
      store.set(volKey, v); try { player?.setVolume?.(v); if (v > 0) player?.unMute?.(); } catch {}
      say(`Radio volume ${v}%`);
    } else if (op === 'shuffle') { act({ shuffle: d.on !== false }); say(`Shuffle ${d.on !== false ? 'on' : 'off'}`); }
    else if (op === 'loop') { act({ loop: d.on !== false }); say(`Loop ${d.on !== false ? 'on' : 'off'}`); }
    else if (op === 'now' || op === 'status') say(`${playingNow ? 'Playing' : 'Paused on'} “${songName(st().vid || currentPos().vid)}”`);
    else { d.handled = false; }
  };
  if (opts.kami !== false) window.addEventListener('architect:kami-radio', onKami);

  return {
    // Dec 4 (Variables' player): a press from outside the frame — you take the aux, as with Radio's own controls.
    take(patch) { tunedIn = true; if (!ready) { wantPlay = true; return; } act(patch); },
    update(next) {
      const key = keyOf(next);
      if (next.src && key !== builtFor) {
        // You just set this link (from the Add menu): play it as soon as it loads.
        if (next.st?.by === me.id && Date.now() - (next.st.at || 0) < 30_000) { tunedIn = true; wantPlay = true; }
        build();
        return;
      }
      if (key === 'queue') syncQueue();
      if (streaming() && tunedIn && !iControl() && next.st?.at) apply(next.st);
      else paint();
    },
    destroy() { offNative(); fitRO?.disconnect(); offCam?.(); clearInterval(fitTick); clearTimeout(fitT); destroyed = true; window.removeEventListener('architect:kami-radio', onKami); clearInterval(tick); clearTimeout(watchT); try { player?.destroy?.(); } catch {} },
  };
}
