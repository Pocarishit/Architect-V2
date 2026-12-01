// ARCHITECT — Nov 29e: canvas toolbars dock beside the sidebar's bottom ⋮ button (Dec 1: one slot above it).
// The rail's bottom row (Undo / Redo) lines up with the ⋮ button and the stack grows upward from there, right
// next to it. Used on the Architect Space, a Blueprint opened in the Blueprints view, and every Variables canvas
// in the sidebar. Where the canvas starts further right (Variables, beside its chat list), the rail sits at the
// canvas's left edge, still bottom-aligned with the ⋮. Pan and zoom don't move it; window resizes, the sidebar
// pinning and the list scrolling are followed. Phones, floating Blueprint windows and the mini map keep their
// own layout.
const GAP = 8, EDGE = 10, MIN_BOTTOM = 8;
const rails = new Set();
let raf = 0, wired = false;

function clear(rail) {
  if (!rail.dataset.docked) return;
  delete rail.dataset.docked;
  for (const k of ['top', 'bottom', 'left', 'transform', 'maxHeight']) rail.style[k] = '';
}

function place(rail) {
  if (!rail.isConnected) { rails.delete(rail); return; }
  const ok = innerWidth > 720
    && rail.closest('.space-host')
    && rail.closest('.bp-page.is-world, .bp-page.is-inline-bp, .sbv, .bpc-layer.is-inline')
    && !rail.closest('.bp-window, .sbv-mapmini');
  const sb = ok ? document.querySelector('.space-host .sb-rail') : null;
  const more = sb?.querySelector('.sb-more');
  const parent = rail.offsetParent;
  if (!ok || !sb || !more || !parent || getComputedStyle(rail).display === 'none') { clear(rail); return; }
  const pr = parent.getBoundingClientRect();
  if (!pr.width || !pr.height) return;
  const hostR = (sb.offsetParent || document.body).getBoundingClientRect();
  // where the ⋮ sits when the sidebar is showing (its slide-in transform doesn't count)
  const dotsRight = hostR.left + sb.offsetLeft + sb.offsetWidth;
  // Dec 1: the whole stack sits one toolbar slot higher — the centre of its bottom button (Redo) lines up one
  // slot above the centre of the ⋮. The slot is the toolbar's own button pitch, so it holds at any size.
  const mr = more.getBoundingClientRect();
  const dotsMid = mr.top + mr.height / 2;
  const btns = [...rail.querySelectorAll('.bp-tool')].filter((b) => b.offsetParent && b.getBoundingClientRect().height);
  const rr = rail.getBoundingClientRect();
  const last = btns[btns.length - 1], prev = btns[btns.length - 2];
  const lr = last?.getBoundingClientRect(), pv = prev?.getBoundingClientRect();
  const slot = lr ? (pv && Math.abs(pv.left - lr.left) < 2 ? (lr.top + lr.height / 2) - (pv.top + pv.height / 2) : lr.height + 4) : 0;
  const belowMid = lr ? rr.bottom - (lr.top + lr.height / 2) : 0; // rail bottom edge → bottom button's centre
  const dotsBottom = lr && slot > 0 ? dotsMid - slot + belowMid : mr.bottom;
  // Nov 30: when the sidebar auto-hides (sb-auto, not peeking) the canvas reaches the window's edge, so the
  // rail slides left to that edge instead of waiting at the old offset. Tools and Undo / Redo move together.
  const host = sb.closest('.space-host');
  const sideHidden = !!host && host.classList.contains('sb-auto') && !host.classList.contains('sb-peek');
  const left = (sideHidden ? pr.left + EDGE : Math.max(dotsRight + GAP, pr.left + EDGE)) - pr.left;
  const bottom = Math.max(MIN_BOTTOM, pr.bottom - dotsBottom);
  rail.dataset.docked = '1';
  rail.style.top = 'auto';
  rail.style.transform = 'none';
  rail.style.left = `${Math.round(left)}px`;
  rail.style.bottom = `${Math.round(bottom)}px`;
  rail.style.maxHeight = `${Math.max(120, Math.round(pr.height - bottom - 12))}px`;
}

function all() { raf = 0; for (const r of [...rails]) place(r); }
export function redock() { if (!raf) raf = requestAnimationFrame(all); }

function wire() {
  if (wired) return;
  wired = true;
  window.addEventListener('resize', redock);
  window.addEventListener('architect:view', redock);
  // the sidebar pinning / peeking, views opening and closing
  const mo = new MutationObserver(redock);
  const watchHost = () => { const host = document.querySelector('.space-host'); if (host && !host._dock29e) { host._dock29e = true; mo.observe(host, { attributes: true, attributeFilter: ['class'] }); } };
  setInterval(() => { watchHost(); if (rails.size) all(); }, 1500); // cheap safety net for layout changes nothing announces
  watchHost();
}

/** Keep this rail docked beside the sidebar's ⋮. Returns a function that stops it. */
export function dockRail(rail) {
  wire();
  rails.add(rail);
  let ro = null;
  if (window.ResizeObserver) {
    ro = new ResizeObserver(redock);
    ro.observe(rail);
    requestAnimationFrame(() => { if (rail.offsetParent) ro.observe(rail.offsetParent); });
  }
  redock();
  return () => { rails.delete(rail); ro?.disconnect(); clear(rail); };
}
