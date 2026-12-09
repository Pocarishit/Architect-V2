// ARCHITECT SPACE — live tools in the top bar (Nov 27, "Architect SYSTEM Updates").
//   · Reactions + Timer: one popover. A reaction pops up next to your cursor for everyone on the board, then
//     fades (nothing is left behind). The countdown is shared: set, start, pause, reset — everyone sees the same
//     time, popover open or not.
//   · Camera menu: Record Talktrack (a recorded, replayable walkthrough) and Start a Call (live video) are two
//     separate actions. Recording never starts a call; a call never records.
//   · Present Board: present the board itself — one continuous canvas, no slides. Viewers follow your pan and
//     zoom. It doesn't start or end a call or a recording.
// Everything travels on the board's live channel (collab.x); nothing here is saved on the board except a
// finished Talktrack, which is added to the board as a video.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { menu, popover, toast, dialog, closeFloating } from '../core/ui.js';
import { uid, store } from '../core/util.js';
import { serverNow, syncClock } from '../data/clock.js';

const svgIcon = (inner, size = 18) => {
  const sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  sv.setAttribute('viewBox', '0 0 24 24'); sv.setAttribute('width', size); sv.setAttribute('height', size);
  sv.setAttribute('fill', 'none'); sv.setAttribute('stroke', 'currentColor'); sv.setAttribute('stroke-width', '1.6');
  sv.setAttribute('stroke-linecap', 'round'); sv.setAttribute('stroke-linejoin', 'round'); sv.setAttribute('aria-hidden', 'true');
  sv.classList.add('ic');
  sv.innerHTML = inner;
  return sv;
};
// A stopwatch with a raised hand beside it (no confetti); a rounded video camera; a monitor outline, no stand.
const IC = {
  stopwatch: '<circle cx="9.5" cy="13.5" r="6.2"/><path d="M9.5 13.5V10.4M8 3.8h3M9.5 3.8v3.5M14.2 8.6l1.1-1.1"/><path d="M17.2 20.5v-6.2a1 1 0 0 1 2 0v-2.6a1 1 0 0 1 2 0v6.9a3.6 3.6 0 0 1-3.6 3.6h-.6a3 3 0 0 1-2.4-1.2l-1.8-2.4a1 1 0 0 1 1.6-1.2l1.8 2.1"/>',
  camera: '<rect x="3" y="6.5" width="12.5" height="11" rx="3.2"/><path d="M15.5 10.4 20.2 8v8l-4.7-2.4"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="13" rx="2.2"/>',
};
const REACTIONS = ['👍', '❤️', '😂', '🎉', '👏', '🔥', '😮', '✅'];
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];

export function mountLive({ editor, page, getCollab, me, boardId, menuItems, onInvite, addFiles }) {
  const offs = [];
  const col = () => getCollab?.() || null;
  const send = (kind, data) => col()?.x(kind, data);
  const myId = () => col()?.clientId || null;
  syncClock();

  /* ---------------- world layer (reactions, attached call tiles) ---------------- */
  const layer = h('div', { class: 'lv-layer', 'aria-hidden': 'true' });
  editor.world.append(layer);
  offs.push(() => layer.remove());
  let lastWorld = null;
  const onMove = (e) => { const r = editor.vp.getBoundingClientRect(); if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) lastWorld = editor.toWorld(e.clientX, e.clientY); };
  window.addEventListener('pointermove', onMove, { passive: true });
  offs.push(() => window.removeEventListener('pointermove', onMove));

  /* ---------------- reactions ---------------- */
  function popReaction(emoji, at, name) {
    if (!at) return;
    const n = h('div', { class: 'lv-react', style: { left: `${at.x + 18}px`, top: `${at.y - 6}px` } }, h('span', { class: 'lv-react-e' }, emoji), name ? h('small', {}, name) : null);
    layer.append(n);
    setTimeout(() => n.remove(), 2600);
  }
  function react(emoji) {
    const at = lastWorld || editor.viewCenter();
    popReaction(emoji, at, null);
    send('react', { emoji, x: Math.round(at.x), y: Math.round(at.y) });
  }

  /* ---------------- the shared timer ---------------- */
  // state: { id, dur, endsAt (server ms) | null, left (ms, while paused), by }
  let timer = store.get(`architect.lv.timer.${boardId || 'b'}`, null);
  const chip = h('button', { type: 'button', class: 'lv-timer-chip', hidden: true, 'aria-live': 'polite', onclick: (e) => openReactTimer(e.currentTarget) });
  page.append(chip);
  offs.push(() => chip.remove());
  const leftNow = () => (!timer ? 0 : timer.endsAt ? Math.max(0, timer.endsAt - serverNow()) : timer.left ?? timer.dur);
  const fmt = (ms) => { const t = Math.ceil(ms / 1000); const m = Math.floor(t / 60), s2 = t % 60; return `${m}:${String(s2).padStart(2, '0')}`; };
  let doneAt = 0;
  function paintChip() {
    if (!timer) { chip.hidden = true; return; }
    const ms = leftNow();
    const running = !!timer.endsAt;
    if (running && ms <= 0 && !doneAt) { doneAt = Date.now(); navigator.vibrate?.(30); }
    if (doneAt && Date.now() - doneAt > 8000 && running && ms <= 0) { timer = null; doneAt = 0; saveTimer(); chip.hidden = true; return; }
    chip.hidden = false;
    chip.classList.toggle('is-paused', !running);
    chip.classList.toggle('is-done', running && ms <= 0);
    chip.replaceChildren(svgIcon(IC.stopwatch, 14), h('b', {}, running && ms <= 0 ? 'Time’s up' : fmt(ms)));
    chip.setAttribute('aria-label', `Shared timer: ${running && ms <= 0 ? 'time is up' : fmt(ms)}${running ? '' : ', paused'}`);
    timerUi?.paint();
  }
  const tick = setInterval(paintChip, 250);
  offs.push(() => clearInterval(tick));
  const saveTimer = () => store.set(`architect.lv.timer.${boardId || 'b'}`, timer);
  function setTimer(next, broadcast = true) {
    timer = next; doneAt = 0; saveTimer(); paintChip();
    if (broadcast) send('timer', { t: timer });
  }
  const timerStart = (dur) => setTimer({ id: uid(), dur, endsAt: serverNow() + (timer && !timer.endsAt && timer.left != null && timer.dur === dur ? timer.left : dur), left: null, by: me.username });
  const timerPause = () => { if (timer?.endsAt) setTimer({ ...timer, left: leftNow(), endsAt: null }); };
  const timerReset = () => setTimer(timer ? { ...timer, endsAt: null, left: timer.dur } : null);
  const timerClear = () => setTimer(null);

  let timerUi = null;
  function openReactTimer(anchor) {
    const dur0 = timer?.dur || store.get('architect.lv.dur', 5 * 60_000);
    const mm = h('input', { class: 'input sm lv-num', type: 'number', min: 0, max: 600, value: Math.floor(dur0 / 60_000), 'aria-label': 'Minutes' });
    const ss = h('input', { class: 'input sm lv-num', type: 'number', min: 0, max: 59, value: Math.floor((dur0 % 60_000) / 1000), 'aria-label': 'Seconds' });
    const readDur = () => Math.max(1000, ((Number(mm.value) || 0) * 60 + (Number(ss.value) || 0)) * 1000);
    const big = h('div', { class: 'lv-big' });
    const ctl = h('div', { class: 'lv-ctl' });
    timerUi = {
      shown: false,
      paint() {
        if (big.isConnected) this.shown = true;
        else if (this.shown) { timerUi = null; return; }
        const running = !!timer?.endsAt;
        big.textContent = timer ? fmt(leftNow()) : fmt(readDur());
        ctl.replaceChildren(
          running
            ? h('button', { type: 'button', class: 'btn sm', onclick: timerPause }, icon('pause', 13), 'Pause')
            : h('button', { type: 'button', class: 'btn btn-primary sm', onclick: () => { const d = readDur(); store.set('architect.lv.dur', d); if (timer && !timer.endsAt && timer.dur !== d) timer = null; timerStart(d); } }, icon('play', 13), timer && !timer.endsAt && timer.left != null && timer.left < timer.dur ? 'Resume' : 'Start'),
          h('button', { type: 'button', class: 'btn sm', disabled: !timer, onclick: timerReset }, icon('undo', 13), 'Reset'),
          timer ? h('button', { type: 'button', class: 'btn sm', onclick: timerClear }, icon('close', 13), 'Clear') : null);
        mm.disabled = ss.disabled = running;
      },
    };
    const onIn = () => timerUi?.paint();
    mm.addEventListener('input', onIn); ss.addEventListener('input', onIn);
    const body = h('div', { class: 'lv-pop' },
      h('div', { class: 'lv-pop-label' }, 'React'),
      h('div', { class: 'lv-reacts' }, REACTIONS.map((e) => h('button', { type: 'button', class: 'lv-r', 'aria-label': `React ${e}`, onclick: () => react(e) }, e))),
      h('div', { class: 'lv-sep' }),
      h('div', { class: 'lv-pop-label' }, 'Shared timer — everyone sees it'),
      big,
      h('div', { class: 'lv-set' }, mm, h('span', {}, 'min'), ss, h('span', {}, 'sec')),
      ctl);
    timerUi.paint();
    popover(anchor, body, { align: 'end', class: 'lv-popover' });
  }

  /* ---------------- Present Board ---------------- */
  let presenting = false, presenter = null, following = true, camT = 0, beat = 0;
  const presBar = h('div', { class: 'lv-presbar', hidden: true });
  page.append(presBar);
  offs.push(() => presBar.remove());
  const camNow = () => { const c = editor.viewCenter(); return { cx: Math.round(c.x), cy: Math.round(c.y), z: +editor.cam.z.toFixed(4) }; };
  function goCam(p) {
    const r = editor.rect();
    editor.setCamera({ x: r.width / 2 - p.cx * p.z, y: r.height / 2 - p.cy * p.z, z: p.z }, { animate: false });
  }
  function paintPres() {
    if (presenting) {
      presBar.hidden = false;
      presBar.replaceChildren(h('span', { class: 'lv-dot' }), h('span', {}, 'Presenting the board — everyone follows your view'), h('button', { type: 'button', class: 'btn sm', onclick: () => stopPresenting() }, 'Stop presenting'));
    } else if (presenter) {
      presBar.hidden = false;
      presBar.replaceChildren(h('span', { class: 'lv-dot' }), h('span', {}, `${presenter.name} is presenting`),
        h('button', { type: 'button', class: 'btn sm', onclick: () => { following = !following; paintPres(); if (following && presenter.cam) goCam(presenter.cam); } }, following ? 'Stop following' : 'Follow'));
    } else { presBar.hidden = true; presBar.replaceChildren(); }
    page.classList.toggle('is-presenting-board', presenting || !!presenter);
  }
  function startPresenting() {
    if (presenting) return;
    presenting = true; presenter = null;
    send('present', { on: true, name: me.username, cam: camNow() });
    beat = setInterval(() => send('present-cam', { cam: camNow(), name: me.username }), 2000);
    paintPres();
    toast('Presenting the board — pan and zoom, everyone follows.', { ms: 2400 });
  }
  function stopPresenting() {
    if (!presenting) return;
    presenting = false; clearInterval(beat);
    send('present', { on: false });
    paintPres();
  }
  offs.push(editor.on('camera', () => {
    if (!presenting || camT) return;
    camT = setTimeout(() => { camT = 0; send('present-cam', { cam: camNow(), name: me.username }); }, 90);
  }));
  offs.push(() => { if (presenting) stopPresenting(); clearInterval(beat); });

  /* ---------------- Talktrack: a recorded walkthrough ---------------- */
  let rec = null; // { streams, recorder, chunks, startedAt, pausedMs, pauseAt, bubble, strip }
  async function devices() {
    try {
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }).catch(() => navigator.mediaDevices.getUserMedia({ audio: true }));
      tmp.getTracks().forEach((t) => t.stop());
    } catch {}
    const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    return { mics: list.filter((d) => d.kind === 'audioinput'), cams: list.filter((d) => d.kind === 'videoinput') };
  }
  let ttPanel = null;
  async function openTalktrack() {
    if (rec) { toast('A Talktrack is already recording.', { ms: 1800 }); return; }
    if (ttPanel) { ttPanel.close(); return; }
    if (!navigator.mediaDevices?.getUserMedia) { toast('This browser can’t record.', { tone: 'error' }); return; }
    // Nov 28: a small dark panel at the top right (not a modal) — the board stays usable, and the camera bubble
    // previews right away so you can place and size it before recording.
    const what = h('div', { class: 'lv-what', role: 'radiogroup', 'aria-label': 'What to record' });
    let pick = store.get('architect.tt.what', 'tab');
    const opts = [['tab', 'Current tab'], ['window', 'Window'], ['screen', 'Full screen'], ['camera', 'Camera only']];
    const paintWhat = () => what.replaceChildren(...opts.map(([k, l]) => h('button', { type: 'button', role: 'radio', class: ['lv-what-opt', pick === k && 'is-on'], 'aria-checked': String(pick === k), onclick: () => { pick = k; paintWhat(); } }, l)));
    paintWhat();
    const mic = h('select', { class: 'input sm', 'aria-label': 'Microphone' }, h('option', { value: '' }, 'Loading…'));
    const cam = h('select', { class: 'input sm', 'aria-label': 'Camera' }, h('option', { value: '' }, 'Loading…'));
    let preview = null, bubble = null;
    const stopPreview = () => { preview?.getTracks().forEach((t) => t.stop()); preview = null; };
    const showPreview = async () => {
      stopPreview();
      const id = cam.value;
      if (!id || id === 'off') { bubble?.remove(); bubble = null; return; }
      preview = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: id }, width: 640, height: 640 } }).catch(() => null);
      if (!ttPanel) { stopPreview(); return; }
      bubble?.remove(); bubble = preview ? makeBubble(preview) : null;
    };
    devices().then(({ mics, cams }) => {
      mic.replaceChildren(h('option', { value: 'off' }, 'No microphone'), ...mics.map((d, i) => h('option', { value: d.deviceId }, d.label || `Microphone ${i + 1}`)));
      cam.replaceChildren(h('option', { value: 'off' }, 'No camera'), ...cams.map((d, i) => h('option', { value: d.deviceId }, d.label || `Camera ${i + 1}`)));
      mic.value = store.get('architect.tt.mic', mics[0]?.deviceId || 'off'); if (!mic.value) mic.value = mics[0]?.deviceId || 'off';
      cam.value = store.get('architect.tt.cam', cams[0]?.deviceId || 'off'); if (!cam.value) cam.value = cams[0]?.deviceId || 'off';
      showPreview();
    });
    cam.addEventListener('change', showPreview);
    const close = (keepBubble) => {
      if (!ttPanel) return;
      ttPanel.node.remove(); ttPanel = null; document.removeEventListener('keydown', onKey, true);
      if (!keepBubble) { stopPreview(); bubble?.remove(); bubble = null; }
    };
    const onKey = (e) => { if (e.key === 'Escape' && !e.target.closest?.('select')) { e.stopPropagation(); close(false); } };
    const node = h('div', { class: 'lv-ttpanel', role: 'dialog', 'aria-label': 'Record Talktrack' },
      h('div', { class: 'lv-ttpanel-head' }, h('b', {}, 'Record Talktrack'),
        h('button', { type: 'button', class: 'lv-sbtn', 'aria-label': 'Close', title: 'Close', onclick: () => close(false) }, icon('close', 14))),
      h('div', { class: 'lv-pop-label' }, 'What to record'), what,
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Microphone'), mic),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Camera'), cam),
      h('p', { class: 'lv-ttpanel-hint' }, 'Drag the camera bubble where you want it. Hover it to resize or hide it.'),
      h('div', { class: 'lv-ttpanel-actions' },
        h('button', { type: 'button', class: 'btn sm', onclick: () => close(false) }, 'Cancel'),
        h('button', { type: 'button', class: 'btn btn-primary sm', onclick: () => {
          store.set('architect.tt.what', pick); store.set('architect.tt.mic', mic.value); store.set('architect.tt.cam', cam.value);
          const camS = preview, b0 = bubble;
          close(true);
          startRecording({ what: pick, micId: mic.value, camId: cam.value, camS, bubble: b0 }).catch((e) => {
            camS?.getTracks().forEach((t) => t.stop()); b0?.remove();
            toast(`Recording didn’t start — ${e?.message || e}`, { tone: 'error', ms: 5000 });
          });
        } }, 'Start recording')));
    document.body.append(node);
    document.addEventListener('keydown', onKey, true);
    ttPanel = { node, close: () => close(false) };
  }
  async function startRecording({ what, micId, camId, camS: preCam = null, bubble: preBubble = null }) {
    const streams = [];
    const micS = micId !== 'off' ? await navigator.mediaDevices.getUserMedia({ audio: micId ? { deviceId: { exact: micId } } : true }).catch(() => null) : null;
    if (micS) streams.push(micS);
    const camS = preCam || (camId !== 'off' ? await navigator.mediaDevices.getUserMedia({ video: camId ? { deviceId: { exact: camId }, width: 640, height: 640 } : true }).catch(() => null) : null);
    if (camS) streams.push(camS);
    let video = null;
    if (what === 'camera') {
      if (!camS) throw new Error('no camera');
      video = camS.getVideoTracks();
    } else {
      const surface = { tab: 'browser', window: 'window', screen: 'monitor' }[what];
      const disp = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: surface, frameRate: 30 }, audio: false, preferCurrentTab: what === 'tab', selfBrowserSurface: 'include', surfaceSwitching: 'exclude' });
      streams.push(disp);
      video = disp.getVideoTracks();
      video[0].addEventListener('ended', () => { if (rec) stopRecording(true); });
    }
    const mixed = new MediaStream([...video, ...(micS ? micS.getAudioTracks() : [])]);
    rec = { streams, mixed, chunks: [], recorder: null, startedAt: 0, pausedMs: 0, pauseAt: 0, cam: camS, what };
    if (preBubble) rec.bubble = preBubble; else if (camS) rec.bubble = makeBubble(camS);
    mountStrip();
    begin();
  }
  function begin() {
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || '';
    rec.chunks = [];
    rec.recorder = new MediaRecorder(rec.mixed, mime ? { mimeType: mime } : undefined);
    rec.mime = rec.recorder.mimeType || mime || 'video/webm';
    rec.recorder.ondataavailable = (e) => { if (e.data?.size) rec?.chunks.push(e.data); };
    rec.recorder.start(1000);
    rec.startedAt = Date.now(); rec.pausedMs = 0; rec.pauseAt = 0;
    paintStrip();
  }
  const elapsed = () => (!rec ? 0 : (rec.pauseAt || Date.now()) - rec.startedAt - rec.pausedMs);
  function makeBubble(camS) {
    // Nov 28: just the circle — no card or border; its controls appear when you hover it.
    const v = h('video', { autoplay: true, muted: true, playsinline: true });
    v.srcObject = camS;
    const ctl = h('div', { class: 'lv-bubble-ctl' },
      h('button', { type: 'button', class: 'lv-bbtn', 'aria-label': 'Smaller', title: 'Smaller', onclick: () => size(-1) }, icon('minus', 13)),
      h('button', { type: 'button', class: 'lv-bbtn', 'aria-label': 'Larger', title: 'Larger', onclick: () => size(1) }, icon('plus', 13)),
      h('button', { type: 'button', class: 'lv-bbtn', 'aria-label': 'Hide camera', title: 'Hide camera', onclick: () => { b.hidden = true; toast('Camera hidden — the recording carries on.', { ms: 1800 }); } }, icon('eyeOff', 13)));
    const b = h('div', { class: 'lv-bubble is-bare', style: { '--s': `${store.get('architect.tt.size', 168)}px` } }, h('div', { class: 'lv-bubble-face' }, v), ctl);
    const pos = store.get('architect.tt.pos', null);
    if (pos) { b.style.left = `${Math.min(innerWidth - 100, pos.x)}px`; b.style.top = `${Math.min(innerHeight - 100, pos.y)}px`; b.style.right = 'auto'; b.style.bottom = 'auto'; }
    const size = (d) => { const s0 = Math.min(320, Math.max(96, (parseInt(b.style.getPropertyValue('--s'), 10) || 168) + d * 28)); b.style.setProperty('--s', `${s0}px`); store.set('architect.tt.size', s0); };
    b.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const r = b.getBoundingClientRect(); const dx = e.clientX - r.left, dy = e.clientY - r.top;
      b.setPointerCapture(e.pointerId);
      const mv = (ev) => { b.style.left = `${Math.max(0, Math.min(innerWidth - r.width, ev.clientX - dx))}px`; b.style.top = `${Math.max(0, Math.min(innerHeight - r.height, ev.clientY - dy))}px`; b.style.right = 'auto'; b.style.bottom = 'auto'; };
      const up = () => { b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); store.set('architect.tt.pos', { x: parseFloat(b.style.left) || 0, y: parseFloat(b.style.top) || 0 }); };
      b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up);
    });
    document.body.append(b);
    return b;
  }
  let stripT = 0;
  function mountStrip() {
    rec.strip = h('div', { class: 'lv-strip', role: 'toolbar', 'aria-label': 'Talktrack recording' });
    document.body.append(rec.strip);
    stripT = setInterval(paintStrip, 500);
  }
  function paintStrip() {
    if (!rec?.strip) return;
    const paused = rec.recorder?.state === 'paused';
    const t = Math.floor(elapsed() / 1000);
    rec.strip.replaceChildren(
      h('span', { class: ['lv-recdot', paused && 'is-paused'] }),
      h('b', { class: 'lv-elapsed' }, `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`),
      h('button', { type: 'button', class: 'lv-sbtn', 'aria-label': paused ? 'Resume' : 'Pause', title: paused ? 'Resume' : 'Pause', onclick: () => { if (paused) { rec.recorder.resume(); rec.pausedMs += Date.now() - rec.pauseAt; rec.pauseAt = 0; } else { rec.recorder.pause(); rec.pauseAt = Date.now(); } paintStrip(); } }, icon(paused ? 'play' : 'pause', 14)),
      h('button', { type: 'button', class: 'lv-sbtn', 'aria-label': 'Stop and save', title: 'Stop and save', onclick: () => stopRecording(true) }, h('i', { class: 'lv-stopsq' })),
      h('button', { type: 'button', class: 'lv-sbtn', 'aria-label': 'Restart', title: 'Restart', onclick: () => { try { rec.recorder.onstop = null; rec.recorder.stop(); } catch {} begin(); } }, icon('undo', 14)),
      h('button', { type: 'button', class: 'lv-sbtn is-danger', 'aria-label': 'Discard', title: 'Discard', onclick: () => stopRecording(false) }, icon('trash', 14)));
  }
  function stopRecording(keep) {
    if (!rec) return;
    const r = rec; rec = null;
    clearInterval(stripT);
    const finish = () => {
      r.streams.forEach((s0) => s0.getTracks().forEach((t) => t.stop()));
      r.bubble?.remove(); r.strip?.remove();
      if (!keep) { toast('Talktrack discarded.', { ms: 1600 }); return; }
      const blob = new Blob(r.chunks, { type: r.mime });
      if (!blob.size) { toast('Nothing was recorded.', { tone: 'error' }); return; }
      const ext = /mp4/.test(r.mime) ? 'mp4' : 'webm';
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
      const file = new File([blob], `Talktrack ${stamp}.${ext}`, { type: r.mime.split(';')[0] });
      Promise.resolve(addFiles?.([file], editor.viewCenter())).then(() => toast('Talktrack added to the board — play it any time.', { ms: 2600 })).catch(() => {});
    };
    try {
      if (r.recorder && r.recorder.state !== 'inactive') { r.recorder.onstop = finish; r.recorder.stop(); } else finish();
    } catch { finish(); }
  }
  offs.push(() => { if (rec) stopRecording(false); ttPanel?.close(); });

  /* ---------------- calls: live video (mesh, on the board's channel) ---------------- */
  // Nov 29e — the camera button starts a call straight away (no "Start a call" menu). Instead of the black call
  // panel, each camera is a circle floating over the workspace: drag either one anywhere in the viewport, show
  // the other person alone or both of you, and right-click a circle → Attach to Space to place it on the canvas
  // as a live object (select it, drag it, resize it from its handles — it stays round). Mute / unmute changes
  // what the other person actually hears: the audio sender itself is switched, not just the button.
  let call = null;      // a call I'm in: { id, local, pcs: Map(clientId → { pc, stream, name, audio, muted }), view }
  const known = new Map(); // calls on this board: id → { id, at, host, members:Set }
  /* Dec 1 — the "1 in it · Join call" banner showed for calls nobody was in. A call stayed known after its last
     person left (only End for all removed it), "0 in it" was shown as 1, and closing the tab or losing the
     connection never told anyone. Now everyone in a call sends a small heartbeat; a person not heard from for the
     reconnect window (40 s) is dropped, and a call with nobody connected is closed — the banner goes for
     everyone and doesn't come back on reload. */
  const seen = new Map(); // `${callId}:${clientId}` → last heard (ms)
  const RECONNECT_MS = 40_000;
  const heard = (id, from) => { if (id && from) seen.set(`${id}:${from}`, Date.now()); };
  function pruneCalls() {
    const now = Date.now();
    let changed = false;
    for (const [id, c] of [...known]) {
      for (const m of [...(c.members || [])]) {
        if (m === myId() && call?.id === id) continue;
        const t = seen.get(`${id}:${m}`);
        if (!t || now - t > RECONNECT_MS) { c.members.delete(m); seen.delete(`${id}:${m}`); changed = true; }
      }
      if (!c.members?.size && call?.id !== id) { known.delete(id); changed = true; }
    }
    if (changed) paintCalls();
  }
  const pruneT = setInterval(pruneCalls, 5000);
  const beatT = setInterval(() => { if (call) send('call', { op: 'ping', id: call.id }); }, 12_000);
  offs.push(() => { clearInterval(pruneT); clearInterval(beatT); });
  const FEEDS = 'architect.call.feeds29e';
  const float = h('div', { class: 'lv-float', 'aria-label': 'Call cameras' });
  // Nov 29f: no fixed call bar and no badge on the video. Hovering a camera shows a compact call menu right under
  // it (mute state lives only there); it stays while the pointer moves onto it and follows the camera — floating
  // or attached to the canvas — until the pointer has left both.
  const ctlBar = h('div', { class: 'lv-hov', role: 'toolbar', 'aria-label': 'Call controls', hidden: true });
  // Nov 30 — the floating cameras and their hover menu live on the Space's host, above every Architect tab
  // (Variables, Path, Blueprints, your other Space), so the call stays visible and in reach wherever you go.
  // Cameras attached to the canvas stay on that canvas (the world layer) and never show on other tabs.
  const hostEl = () => page.closest('.space-host') || page;
  const hostRect = () => hostEl().getBoundingClientRect();
  const adopt = () => { const H = hostEl(); if (float.parentNode !== H) H.append(float); if (ctlBar.parentNode !== H) H.append(ctlBar); };
  page.append(float, ctlBar);
  const inCall = (window.__lvCalls ||= new Set());
  offs.push(() => { inCall.delete(float); document.body.classList.toggle('lv-in-call', inCall.size > 0); });
  offs.push(() => { float.remove(); ctlBar.remove(); hovStop(); });
  let hovFeed = null, hovT = 0, hovRaf = 0;
  function hovPlace() {
    if (!hovFeed?.isConnected || !call) { hovHide(true); return; }
    const pr = hostRect(), fr = hovFeed.getBoundingClientRect();
    const w = ctlBar.offsetWidth || 200, hgt = ctlBar.offsetHeight || 44;
    let x = fr.left - pr.left + fr.width / 2 - w / 2, y = fr.bottom - pr.top + 6;
    if (y + hgt > pr.height - 6) y = fr.top - pr.top - hgt - 6; // no room below: just above it
    x = Math.max(6, Math.min(pr.width - w - 6, x));
    ctlBar.style.left = `${Math.round(x)}px`; ctlBar.style.top = `${Math.round(y)}px`;
    hovRaf = requestAnimationFrame(hovPlace);
  }
  function hovStop() { cancelAnimationFrame(hovRaf); hovRaf = 0; clearTimeout(hovT); }
  function hovShow(n) {
    clearTimeout(hovT);
    if (!call) return;
    hovFeed = n;
    paintCtl();
    ctlBar.hidden = false;
    if (!hovRaf) hovPlace();
  }
  function hovHide(now = false) {
    clearTimeout(hovT);
    const go = () => { if (ctlBar.matches(':hover') || hovFeed?.matches(':hover') || hovFeed?.classList.contains('is-dragging')) return; ctlBar.hidden = true; hovFeed = null; hovStop(); };
    if (now) { ctlBar.hidden = true; hovFeed = null; hovStop(); } else hovT = setTimeout(go, 220);
  }
  ctlBar.addEventListener('pointerenter', () => clearTimeout(hovT));
  ctlBar.addEventListener('pointerleave', () => hovHide());
  ctlBar.addEventListener('pointerdown', (e) => e.stopPropagation());
  const wireHover = (n) => {
    n.addEventListener('pointerenter', () => hovShow(n));
    n.addEventListener('pointerleave', () => hovHide());
  };
  const vids = new Map();   // feed key → its <video>, kept so repainting never restarts a stream
  let attached = {};        // feed key → { x, y, d } in board coordinates (this call only)
  let selFeed = null;
  const feedPos = () => store.get(FEEDS, {}) || {};
  const peerKey = (id) => `p:${id}`;
  function videoFor(key, stream, mine) {
    let v = vids.get(key);
    if (!v) {
      v = document.createElement('video');
      v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', '');
      vids.set(key, v);
    }
    v.muted = !!mine; // the property, not the attribute — your own preview must never play your voice back
    if (v.srcObject !== stream) { v.srcObject = stream; v.play?.().catch(() => {}); }
    return v;
  }
  function feedsNow() {
    if (!call) return [];
    const out = [];
    const others = [...call.pcs.entries()].filter(([, x]) => x.stream);
    for (const [id, x] of others) out.push({ key: peerKey(id), stream: x.stream, name: x.name || 'Guest', mine: false, muted: !!x.muted });
    if (call.view === 'both' || !others.length) out.push({ key: 'me', stream: call.local, name: 'You', mine: true, muted: !micOn() });
    return out;
  }
  function defaultSpot(i) {
    const r = hostRect();
    const d = 148;
    return { x: Math.max(12, r.width - d - 24 - i * (d + 14)), y: Math.max(64, r.height - d - 96), d };
  }
  function paintCalls() {
    adopt();
    if (call) inCall.add(float); else inCall.delete(float);
    document.body.classList.toggle('lv-in-call', inCall.size > 0);
    // floating circles
    const want = new Set();
    if (call) {
      const pos = feedPos();
      feedsNow().forEach((f, i) => {
        want.add(f.key);
        if (attached[f.key]) return paintAttached(f);
        let n = float.querySelector(`.lv-feed[data-k="${CSS.escape(f.key)}"]`);
        if (!n) { n = h('div', { class: 'lv-feed', 'data-k': f.key, tabindex: 0 }); float.append(n); wireFloat(n, f.key); }
        const sp = pos[f.key] || defaultSpot(i);
        const r = hostRect();
        const d = Math.max(84, Math.min(320, sp.d || 148));
        n.style.width = n.style.height = `${d}px`;
        n.style.left = `${Math.max(0, Math.min(r.width - d, sp.x))}px`;
        n.style.top = `${Math.max(0, Math.min(r.height - d, sp.y))}px`;
        fillFeed(n, f);
      });
    }
    for (const n of float.querySelectorAll('.lv-feed')) if (!want.has(n.dataset.k) || attached[n.dataset.k]) n.remove();
    for (const n of layer.querySelectorAll('.lv-feed')) if (!want.has(n.dataset.k) || !attached[n.dataset.k]) n.remove();
    for (const k of [...vids.keys()]) if (!want.has(k)) { const v = vids.get(k); try { v.srcObject = null; } catch {} vids.delete(k); }
    for (const n of layer.querySelectorAll('.lv-calltile')) n.remove(); // tiles from the Nov 27 call layout
    paintCtl();
    // joinable calls on this board: a small pill
    const joinable = [...known.values()].filter((c) => call?.id !== c.id && (c.members?.size || 0) > 0);
    let pill = page.querySelector('.lv-joinpill');
    if (joinable.length && !call) {
      if (!pill) { pill = h('div', { class: 'lv-joinpill' }); page.append(pill); }
      const c = joinable[0];
      pill.replaceChildren(h('span', { class: 'lv-livedot' }), h('span', {}, `${c.host || 'Someone'}’s live call · ${c.members.size} in it`), h('button', { type: 'button', class: 'btn btn-primary sm', onclick: () => joinCall(c) }, 'Join call'));
    } else pill?.remove();
    camBtn?.classList.toggle('is-on', !!call);
    camBtn?.setAttribute('data-tip', call ? 'Leave call' : 'Call');
    camBtn?.setAttribute('aria-label', call ? 'Leave call' : 'Call');
    // Dec 9: the sidebar's Call button mirrors the call state
    if (window.__architectCallOn !== !!call) { window.__architectCallOn = !!call; window.dispatchEvent(new CustomEvent('architect:call-state', { detail: { on: !!call } })); }
  }
  function fillFeed(n, f) {
    const v = videoFor(f.key, f.stream, f.mine);
    if (v.parentNode !== n) n.replaceChildren(v);
    n.classList.toggle('is-me', f.mine);
    n.title = f.mine ? 'You' : f.name;
    n.setAttribute('aria-label', `${f.mine ? 'Your camera' : `${f.name}’s camera`} — hover for call controls, drag to move, right-click for options`);
  }
  // Floating: drag anywhere in the workspace viewport; the spot (and size) is remembered per circle.
  function wireFloat(n, key) {
    wireHover(n);
    n.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const r = hostRect();
      const x0 = e.clientX, y0 = e.clientY, l0 = parseFloat(n.style.left) || 0, t0 = parseFloat(n.style.top) || 0;
      n.setPointerCapture(e.pointerId); n.classList.add('is-dragging');
      const mv = (ev) => {
        const d = n.offsetWidth;
        n.style.left = `${Math.max(0, Math.min(r.width - d, l0 + ev.clientX - x0))}px`;
        n.style.top = `${Math.max(0, Math.min(r.height - d, t0 + ev.clientY - y0))}px`;
      };
      const up = () => {
        n.removeEventListener('pointermove', mv); n.removeEventListener('pointerup', up); n.removeEventListener('pointercancel', up);
        n.classList.remove('is-dragging');
        store.set(FEEDS, { ...feedPos(), [key]: { x: parseFloat(n.style.left) || 0, y: parseFloat(n.style.top) || 0, d: n.offsetWidth } });
      };
      n.addEventListener('pointermove', mv); n.addEventListener('pointerup', up); n.addEventListener('pointercancel', up);
    });
    n.addEventListener('wheel', (e) => { // Ctrl/⌘ + wheel over a floating circle resizes it
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault(); e.stopPropagation();
      const d = Math.max(84, Math.min(320, n.offsetWidth * Math.exp(-e.deltaY * 0.002)));
      n.style.width = n.style.height = `${Math.round(d)}px`;
      store.set(FEEDS, { ...feedPos(), [key]: { x: parseFloat(n.style.left) || 0, y: parseFloat(n.style.top) || 0, d: Math.round(d) } });
    }, { passive: false });
    n.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); feedMenu(e, key); });
  }
  function feedMenu(e, key) {
    const on = !!attached[key];
    menu({ x: e.clientX, y: e.clientY }, [
      on ? { label: 'Float on Screen', icon: 'external', onSelect: () => detachFeed(key) } : { label: 'Attach to Space', icon: 'pin', onSelect: () => attachFeed(key, e) },
      '-',
      { label: call?.view === 'both' ? 'Show the other person only' : 'Show both of us', icon: 'users', disabled: !call?.pcs.size, onSelect: () => setView(call.view === 'both' ? 'other' : 'both') },
    ]);
  }
  /* attached circles: live objects on the canvas */
  function attachFeed(key, e) {
    const n = float.querySelector(`.lv-feed[data-k="${CSS.escape(key)}"]`);
    const r = n?.getBoundingClientRect();
    const z = editor.cam.z || 1;
    const c = r ? editor.toWorld(r.left + r.width / 2, r.top + r.height / 2) : editor.toWorld(e.clientX, e.clientY);
    const d = Math.round((r?.width || 148) / z);
    attached[key] = { x: Math.round(c.x - d / 2), y: Math.round(c.y - d / 2), d };
    selFeed = key;
    paintCalls();
  }
  function detachFeed(key) { delete attached[key]; if (selFeed === key) selFeed = null; paintCalls(); }
  function paintAttached(f) {
    const a = attached[f.key];
    let n = layer.querySelector(`.lv-feed[data-k="${CSS.escape(f.key)}"]`);
    if (!n) {
      n = h('div', { class: 'lv-feed is-attached', 'data-k': f.key, tabindex: 0 });
      layer.append(n);
      wireAttached(n, f.key);
    }
    Object.assign(n.style, { left: `${a.x}px`, top: `${a.y}px`, width: `${a.d}px`, height: `${a.d}px` });
    fillFeed(n, f);
    n.classList.toggle('is-sel', selFeed === f.key);
    if (!n.querySelector('.lv-fh')) n.append(...['nw', 'ne', 'sw', 'se'].map((d) => h('i', { class: `lv-fh is-${d}`, 'data-d': d })));
  }
  function wireAttached(n, key) {
    wireHover(n);
    n.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      selFeed = key;
      for (const o of layer.querySelectorAll('.lv-feed.is-attached')) o.classList.toggle('is-sel', o === n);
      const a = attached[key]; if (!a) return;
      const dir = e.target.dataset?.d || null;
      const z = editor.cam.z || 1, x0 = e.clientX, y0 = e.clientY, a0 = { ...a };
      n.setPointerCapture(e.pointerId);
      const mv = (ev) => {
        const dx = (ev.clientX - x0) / z, dy = (ev.clientY - y0) / z;
        if (!dir) { a.x = Math.round(a0.x + dx); a.y = Math.round(a0.y + dy); }
        else {
          // corners resize as one circle: the opposite corner stays put
          const sx = dir.includes('e') ? 1 : -1, sy = dir.includes('s') ? 1 : -1;
          const d = Math.max(60, Math.min(1200, a0.d + Math.max(dx * sx, dy * sy)));
          a.d = Math.round(d);
          a.x = Math.round(dir.includes('w') ? a0.x + a0.d - d : a0.x);
          a.y = Math.round(dir.includes('n') ? a0.y + a0.d - d : a0.y);
        }
        Object.assign(n.style, { left: `${a.x}px`, top: `${a.y}px`, width: `${a.d}px`, height: `${a.d}px` });
      };
      const up = () => { n.removeEventListener('pointermove', mv); n.removeEventListener('pointerup', up); n.removeEventListener('pointercancel', up); };
      n.addEventListener('pointermove', mv); n.addEventListener('pointerup', up); n.addEventListener('pointercancel', up);
    });
    n.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); feedMenu(e, key); });
  }
  // a click anywhere else (or Esc) deselects an attached circle
  const unsel = (e) => { if (selFeed && !(e.target instanceof Element && e.target.closest('.lv-feed'))) { selFeed = null; layer.querySelectorAll('.lv-feed.is-sel').forEach((o) => o.classList.remove('is-sel')); } };
  const unselKey = (e) => { if (e.key === 'Escape' && selFeed) { selFeed = null; layer.querySelectorAll('.lv-feed.is-sel').forEach((o) => o.classList.remove('is-sel')); } };
  window.addEventListener('pointerdown', unsel, true);
  window.addEventListener('keydown', unselKey, true);
  offs.push(() => { window.removeEventListener('pointerdown', unsel, true); window.removeEventListener('keydown', unselKey, true); });

  /* the compact control pill */
  const micTrack = () => call?.local.getAudioTracks()[0] || null;
  const micOn = () => !!(micTrack()?.enabled && !call?.micOff);
  function setMic(on) {
    if (!call) return;
    const a = micTrack();
    call.micOff = !on;
    if (a) a.enabled = on;
    // Switch what's actually sent: with the mic off the audio sender carries no track at all.
    for (const x of call.pcs.values()) {
      const snd = x.audio || x.pc.getSenders().find((t) => t.track?.kind === 'audio');
      if (snd) { x.audio = snd; snd.replaceTrack(on ? a : null).catch(() => {}); }
    }
    send('call', { op: 'mute', id: call.id, muted: !on });
    paintCalls();
  }
  function setCam(on) {
    const v = call?.local.getVideoTracks()[0];
    if (v) v.enabled = on;
    paintCalls();
  }
  function setView(view) { if (!call) return; call.view = view; store.set('architect.call.view', view); paintCalls(); }
  function paintCtl() {
    if (!call) { ctlBar.hidden = true; ctlBar.replaceChildren(); hovStop(); return; }
    if (ctlBar.hidden && !hovFeed) return; // painted when a camera is hovered
    const v = call.local.getVideoTracks()[0];
    const b = (on, ic, label, fn, cls = '') => h('button', { type: 'button', class: ['lv-cb', cls, on === false && 'is-off'], 'aria-label': label, 'data-tip': label, 'data-tip-pos': 'bottom', 'aria-pressed': on == null ? null : String(!!on), onclick: fn }, ic);
    const mic = micOn();
    ctlBar.replaceChildren(
      b(mic, icon(mic ? 'mic' : 'micOff', 15), mic ? 'Mute' : 'Unmute', () => setMic(!mic)),
      b(v ? v.enabled : false, svgIcon(IC.camera, 15), v?.enabled ? 'Turn camera off' : 'Turn camera on', () => setCam(!(v && v.enabled))),
      b(null, icon(call.view === 'both' ? 'user' : 'users', 15), call.view === 'both' ? 'Show the other person only' : 'Show both of us', () => setView(call.view === 'both' ? 'other' : 'both')),
      b(null, icon('close', 15), 'Leave call', () => leaveCall(), 'is-leave'),
      b(null, h('i', { class: 'lv-stopsq' }), 'End for all', () => endCall(), 'is-end'));
  }
  async function localStream() {
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: { width: 480, height: 480 } })
      .catch(() => navigator.mediaDevices.getUserMedia({ audio: true }));
  }
  async function startCall() {
    if (call) { toast('You’re already in a call.', { ms: 1600 }); return; }
    if (!col()?.live) { toast('Calls need the live connection — it isn’t connected right now.', { tone: 'error', ms: 3600 }); return; }
    let local;
    try { local = await localStream(); } catch (e) { toast(`Camera and microphone are blocked — ${e?.message || e}`, { tone: 'error', ms: 4000 }); return; }
    const c = { id: uid(), mode: 'float', at: (() => { const p = editor.viewCenter(); return { x: Math.round(p.x), y: Math.round(p.y) }; })(), host: me.username, members: new Set([myId()]) };
    known.set(c.id, c);
    call = { ...c, local, pcs: new Map(), view: store.get('architect.call.view', 'both'), micOff: false };
    attached = {};
    send('call', { op: 'start', call: { id: c.id, mode: 'float', at: c.at, host: c.host } });
    paintCalls();
  }
  async function joinCall(c) {
    if (call) return;
    pruneCalls();
    if (!known.has(c.id) || !(known.get(c.id).members?.size)) { known.delete(c.id); paintCalls(); toast('This call has ended.', { ms: 2200 }); return; }
    let local;
    try { local = await localStream(); } catch (e) { toast(`Camera and microphone are blocked — ${e?.message || e}`, { tone: 'error', ms: 4000 }); return; }
    call = { ...c, local, pcs: new Map(), view: store.get('architect.call.view', 'both'), micOff: false };
    attached = {};
    c.members?.add(myId());
    send('call', { op: 'join', id: c.id, name: me.username });
    paintCalls();
    // nobody answers (the call ended just as you clicked): leave instead of sitting in an empty call
    const joinedId = c.id;
    setTimeout(() => {
      if (call?.id !== joinedId || call.pcs.size) return;
      leaveCall(true); known.delete(joinedId); paintCalls();
      toast('This call has ended.', { ms: 2200 });
    }, 9000);
  }
  function pcFor(peerId, name) {
    let x = call.pcs.get(peerId);
    if (x) return x;
    const pc = new RTCPeerConnection({ iceServers: STUN });
    x = { pc, stream: null, name, audio: null, muted: false };
    call.pcs.set(peerId, x);
    call.local.getTracks().forEach((t) => {
      const snd = pc.addTrack(t, call.local);
      if (t.kind === 'audio') { x.audio = snd; if (call.micOff) snd.replaceTrack(null).catch(() => {}); }
    });
    pc.onicecandidate = (e) => { if (e.candidate) send('call', { op: 'ice', id: call.id, to: peerId, cand: e.candidate.toJSON() }); };
    pc.ontrack = (e) => { x.stream = e.streams[0]; paintCalls(); };
    pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) { call?.pcs.delete(peerId); paintCalls(); } };
    return x;
  }
  function leaveCall(silent = false) {
    if (!call) return;
    const c = call; call = null;
    for (const x of c.pcs.values()) { try { x.pc.close(); } catch {} }
    c.local.getTracks().forEach((t) => t.stop());
    if (!silent) send('call', { op: 'leave', id: c.id });
    // Leaving never ends the call for the others — only End for all does.
    known.get(c.id)?.members?.delete?.(myId());
    attached = {}; selFeed = null;
    paintCalls();
  }
  function endCall() {
    if (!call) return;
    const id = call.id;
    send('call', { op: 'end', id });
    leaveCall(true);
    known.delete(id);
    paintCalls();
  }
  offs.push(() => { if (call) leaveCall(); page.querySelector('.lv-joinpill')?.remove(); });

  /* ---------------- incoming ---------------- */
  offs.push(editor.on('collab-x', async (p) => {
    if (p.to && p.to !== myId()) return;
    if (p.kind === 'react') { popReaction(p.emoji, { x: p.x, y: p.y }, p.peer?.name || null); return; }
    if (p.kind === 'timer') { timer = p.t || null; doneAt = 0; saveTimer(); paintChip(); return; }
    if (p.kind === 'present') {
      if (p.on) { if (presenting) stopPresenting(); presenter = { from: p.from, name: p.name || 'Someone', cam: p.cam }; following = true; if (p.cam) goCam(p.cam); }
      else if (presenter?.from === p.from) presenter = null;
      paintPres(); return;
    }
    if (p.kind === 'present-cam') {
      if (!presenter || presenter.from !== p.from) { presenter = { from: p.from, name: p.name || 'Someone', cam: p.cam }; following = true; paintPres(); }
      presenter.cam = p.cam;
      if (following && p.cam) goCam(p.cam);
      return;
    }
    if (p.kind === 'call') {
      heard(p.id || p.call?.id, p.from);
      if (p.op === 'ping') { const c = known.get(p.id); if (c) { if (!c.members.has(p.from)) { c.members.add(p.from); paintCalls(); } } return; }
      if (p.op === 'start' && p.call?.members?.length) for (const m of p.call.members) heard(p.call.id, m);
      if (p.op === 'start') { const old = known.get(p.call.id); const { members: ms, ...rest } = p.call; known.set(p.call.id, { ...old, ...rest, members: new Set([...(old?.members || []), ...(ms || []), p.from]) }); paintCalls(); return; }
      if (p.op === 'move') return; // Nov 27 shared call tiles are gone
      if (p.op === 'mute') { const x = call?.id === p.id ? call.pcs.get(p.from) : null; if (x) { x.muted = !!p.muted; paintCalls(); } return; }
      if (p.op === 'leave' && known.has(p.id)) {
        known.get(p.id).members?.delete(p.from); seen.delete(`${p.id}:${p.from}`);
        if (!known.get(p.id).members.size && call?.id !== p.id) known.delete(p.id); // the last one left: the session closes
        if (!call || call.id !== p.id) { paintCalls(); return; }
      }
      if (p.op === 'end') { if (call?.id === p.id) { leaveCall(true); toast('The call ended.', { ms: 1600 }); } known.delete(p.id); paintCalls(); return; }
      if (p.op === 'join' && known.has(p.id)) known.get(p.id).members.add(p.from);
      if (!call || p.id !== call.id) { if (p.op === 'join') paintCalls(); return; }
      if (p.op === 'join') {
        // Everyone already in the call calls the newcomer.
        const x = pcFor(p.from, p.name);
        const offer = await x.pc.createOffer();
        await x.pc.setLocalDescription(offer);
        send('call', { op: 'offer', id: call.id, to: p.from, sdp: x.pc.localDescription.toJSON(), name: me.username });
      } else if (p.op === 'offer') {
        const x = pcFor(p.from, p.name);
        await x.pc.setRemoteDescription(p.sdp);
        const ans = await x.pc.createAnswer();
        await x.pc.setLocalDescription(ans);
        send('call', { op: 'answer', id: call.id, to: p.from, sdp: x.pc.localDescription.toJSON(), name: me.username });
      } else if (p.op === 'answer') {
        const x = call.pcs.get(p.from);
        if (x) { x.name = p.name || x.name; await x.pc.setRemoteDescription(p.sdp); if (call.micOff) send('call', { op: 'mute', id: call.id, muted: true, to: p.from }); }
      } else if (p.op === 'ice') {
        const x = call.pcs.get(p.from);
        if (x) try { await x.pc.addIceCandidate(p.cand); } catch {}
      } else if (p.op === 'leave') {
        const x = call.pcs.get(p.from);
        if (x) { try { x.pc.close(); } catch {} call.pcs.delete(p.from); paintCalls(); }
      }
    }
  }));
  // Someone opened the board: tell them about the timer, a presentation and calls in progress.
  offs.push(editor.on('collab-hello', (p) => {
    const to = p.from;
    if (timer) send('timer', { t: timer, to });
    if (presenting) send('present', { on: true, name: me.username, cam: camNow(), to });
    // Dec 1: only someone actually in the call tells the newcomer about it (with who's in it)
    if (call && known.has(call.id)) { const c = known.get(call.id); send('call', { op: 'start', call: { id: c.id, mode: 'float', at: c.at, host: c.host, members: [...(c.members || [])] }, to }); }
  }));

  /* ---------------- the top-bar controls ---------------- */
  const btn = (ic, label, fn, cls = '') => h('button', { class: `bp-icon ${cls}`, type: 'button', 'aria-label': label, 'data-tip': label, 'data-tip-pos': 'bottom', onclick: (e) => fn(e.currentTarget) }, svgIcon(ic, 18));
  const reactBtn = btn(IC.stopwatch, 'Reactions + Timer', (a) => openReactTimer(a));
  // Nov 29e: Call starts a call at once; in a call the same button leaves it. Record Talktrack moved to the
  // profile menu.
  const camBtn = btn(IC.camera, 'Call', () => (call ? leaveCall() : startCall()), 'lv-callbtn');
  const presentBtn = btn(IC.monitor, 'Present Board', () => (presenting ? stopPresenting() : startPresenting()));
  const face = h('span', { class: 'lv-face' }, (me.username || '?').slice(0, 1).toUpperCase());
  if (me.avatar) face.replaceChildren(h('img', { src: me.avatar, alt: '' }));
  const profileBtn = h('button', { class: 'bp-icon lv-profile', type: 'button', 'aria-label': 'More', 'aria-haspopup': 'menu', 'data-tip': 'More', 'data-tip-pos': 'bottom', onclick: (e) => openMore(e.currentTarget) }, face, icon('chevronDown', 13));
  function openMore(anchor) {
    const st = (() => { try { return localStorage.getItem(`architect.status.${me.id}`) || ''; } catch { return ''; } })();
    menu(anchor, [
      onInvite ? { label: 'Invite People…', icon: 'userPlus', onSelect: () => onInvite() } : null,
      { label: st ? `Status: ${st}` : 'Set a status…', icon: 'edit', onSelect: () => setStatus() },
      { label: 'Record Talktrack', icon: 'record', onSelect: () => openTalktrack() },
      st ? { label: 'Clear status', icon: 'close', onSelect: () => putStatus('') } : null,
      '-',
      ...menuItems(),
    ].filter(Boolean), { align: 'end' });
  }
  async function setStatus() {
    const v = await (await import('../core/ui.js')).promptDialog('Your status', { value: (() => { try { return localStorage.getItem(`architect.status.${me.id}`) || ''; } catch { return ''; } })(), placeholder: 'In a meeting · Focusing · Back at 3', maxLength: 40, ok: 'Set' });
    if (v != null) putStatus(v);
  }
  function putStatus(v) {
    try { if (v) localStorage.setItem(`architect.status.${me.id}`, v); else localStorage.removeItem(`architect.status.${me.id}`); } catch {}
    window.dispatchEvent(new CustomEvent('architect:status'));
    toast(v ? `Status: ${v}` : 'Status cleared.', { ms: 1400 });
  }
  // Dec 9 — the floating control bar is gone. Call lives in the sidebar; Present Board, Invite, status,
  // Talktrack and the board options are in the sidebar's More menu. They arrive here as events, handled by the
  // Space that's on screen.
  const onLiveAction = (e) => {
    // Dec 10: offsetParent is always null for a position:fixed page, so it can't tell if the Space is on screen
    if (!page.isConnected || !page.getClientRects().length) return;
    const { action, anchor } = e.detail || {};
    if (action === 'call') { if (call) leaveCall(); else startCall(); }
    else if (action === 'present') { if (presenting) stopPresenting(); else startPresenting(); }
    else if (action === 'invite') onInvite?.();
    else if (action === 'status') setStatus();
    else if (action === 'talktrack') openTalktrack();
    else if (action === 'board-menu') menu(anchor && anchor.isConnected ? anchor : { x: 90, y: window.innerHeight - 60 }, menuItems(), { side: 'right', align: 'end', gap: 10 });
  };
  window.addEventListener('architect:live', onLiveAction);
  offs.push(() => window.removeEventListener('architect:live', onLiveAction));
  const setAvatar = (url) => { if (url) face.replaceChildren(h('img', { src: url, alt: '' })); };

  return {
    reactBtn, camBtn, presentBtn, profileBtn, setAvatar,
    destroy() { offs.forEach((f) => { try { f(); } catch {} }); closeFloating(); },
  };
}
