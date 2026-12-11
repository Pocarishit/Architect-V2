// ARCHITECT — Dec 11: clicks register on the first try, all session long.
//
// Why clicks used to stop registering until a refresh:
//   1) A lost release. Several parts of Architect hold their repaint (or a drag) while a button is pressed and
//      wait for `pointerup` to let go: Path, Tracker, every Free View canvas (Variables chats, the map) and the
//      board's gestures. When the release never reaches the page — the mouse comes up over an embedded player
//      (Radio, a YouTube/video object), outside the window, or a native drag ends it with `pointercancel` — that
//      "still pressed" flag stayed on. From then on those views quietly stopped repainting, so buttons looked
//      dead (the click happened, nothing showed) until a refresh reset the flag.
//   2) A button swapped out mid-click. A sync or repaint that lands between press and release replaces the
//      button under the pointer, so the browser has no button left to click.
//
// What this does (installed once, before everything else, so it runs first):
//   · it tracks the one real press; if the release is lost it sends the page a release at the last known
//     point (when the pointer comes back with no button held, when a new press starts, or when the window loses
//     focus / is hidden), so every waiting flag and drag ends exactly as if the button had come up there;
//   · if the button you pressed was replaced while it was held, the same button (same place, same label) gets
//     the click. A press that moved (a drag) or that something deliberately swallowed is left alone.
const SEL = 'button, [role="button"], [role="menuitem"], [role="tab"], [role="option"], a[href], summary, label, input[type="checkbox"], input[type="radio"]';
const MOVE_TOL = 4;      // px — more than this is a drag, not a click
const CLICK_MS = 1200;   // a press held longer than this isn't rescued as a click

let press = null;        // { id, type, x, y, lx, ly, t, el, sig, clicked }
let synth = false;

const sigOf = (el) => !el ? '' : [el.tagName, el.getAttribute('aria-label') || '', el.getAttribute('title') || '', el.dataset?.v || '', el.dataset?.id || '', el.dataset?.eid || '', (el.textContent || '').trim().slice(0, 40)].join('|');

function release(why) {
  const p = press;
  press = null;
  if (!p) return;
  synth = true;
  try {
    const init = { bubbles: true, cancelable: true, composed: true, pointerId: p.id, pointerType: p.type, isPrimary: true, clientX: p.lx, clientY: p.ly, button: 0, buttons: 0 };
    const ev = new PointerEvent('pointerup', init);
    Object.defineProperty(ev, '__architectRelease', { value: why });
    (document.documentElement || document).dispatchEvent(ev);
    try { document.documentElement.dispatchEvent(new MouseEvent('mouseup', init)); } catch {}
  } catch {}
  synth = false;
}

function install() {
  if (window.__architectClicks) return;
  window.__architectClicks = true;

  window.addEventListener('pointerdown', (e) => {
    if (synth || !e.isTrusted) return;
    // a new press while the last one never came up: close that one first, where it was
    if (press && (press.id === e.pointerId || e.pointerType === 'mouse')) release('stale');
    if (e.pointerType === 'mouse' && e.button !== 0) { press = null; return; }
    const el = e.target instanceof Element ? e.target.closest(SEL) : null;
    press = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), el, sig: sigOf(el), clicked: false };
  }, true);

  window.addEventListener('pointermove', (e) => {
    if (!press || synth || !e.isTrusted || e.pointerId !== press.id) return;
    // back on the page with nothing held: the release happened somewhere we couldn't see
    if (e.pointerType === 'mouse' && e.buttons === 0) { release('lost'); return; }
    press.lx = e.clientX; press.ly = e.clientY;
  }, true);

  // Any real click right after the release means the browser delivered it (to the button, or to whatever now
  // holds that spot) — then nothing is re-sent, so nothing can happen twice.
  let ended = null;
  window.addEventListener('click', (e) => { if (ended && e.isTrusted) ended.clicked = true; }, true);

  const onUp = (e) => {
    if (synth || !e.isTrusted || !press || e.pointerId !== press.id) return;
    const p = press;
    press = null;
    if (e.type !== 'pointerup' || !p.el) return;
    ended = p;
    const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_TOL;
    if (moved || performance.now() - p.t > CLICK_MS) return;
    // the browser's own click comes right after pointerup; look once it has had its turn
    setTimeout(() => {
      if (ended === p) ended = null;
      if (p.clicked || p.el.isConnected) return; // it was clicked, or it's still there (a handler chose to ignore it)
      const at = document.elementFromPoint(e.clientX, e.clientY);
      const twin = at instanceof Element ? at.closest(SEL) : null;
      if (!twin || twin.disabled || twin.getAttribute('aria-disabled') === 'true' || sigOf(twin) !== p.sig) return;
      twin.click();
    }, 0);
  };
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', (e) => { if (!synth && press && e.pointerId === press.id) press = null; }, true);
  window.addEventListener('dragend', () => { press = null; }, true);
  window.addEventListener('blur', () => { if (press) release('blur'); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && press) release('hidden'); });
}

install();
