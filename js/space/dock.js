// ARCHITECT — Nov 29e: canvas toolbars dock beside the sidebar's bottom ⋮ button (Dec 1: one slot above it).
// The rail's bottom row (Undo / Redo) lines up with the ⋮ button and the stack grows upward from there, right
// next to it. Used on the Architect Space, a Blueprint opened in the Blueprints view, and every Variables canvas
// in the sidebar. Where the canvas starts further right (Variables, beside its chat list), the rail sits at the
// canvas's left edge, still bottom-aligned with the ⋮. Pan and zoom don't move it; window resizes, the sidebar
// pinning and the list scrolling are followed. Phones, floating Blueprint windows and the mini map keep their
// own layout.
const EDGE = 10;
const rails = new Set();
let raf = 0, wired = false;

function clear(rail) {
  if (!rail.dataset.docked) return;
  delete rail.dataset.docked;
  for (const k of ['top', 'bottom', 'left', 'transform', 'maxHeight']) rail.style[k] = '';
}

// Dec 11 — the canvas toolbar is a compact horizontal dock, centred along the bottom edge of the canvas you can
// see (a pinned sidebar doesn't count as canvas; one that only peeks over it does). Tools keep their order; Undo / Redo sit together on
// the right after a subtle divider (css/dec11.css). Pan and zoom don't move it; resizes are followed.
function place(rail) {
  if (!rail.isConnected) { rails.delete(rail); return; }
  const ok = innerWidth > 720
    && rail.closest('.space-host')
    && rail.closest('.bp-page.is-world, .bp-page.is-inline-bp, .sbv, .bpc-layer.is-inline')
    && !rail.closest('.bp-window, .sbv-mapmini');
  const parent = rail.offsetParent;
  if (!ok || !parent || getComputedStyle(rail).display === 'none') { clear(rail); return; }
  const pr = parent.getBoundingClientRect();
  if (!pr.width || !pr.height) return;
  let left = pr.left;
  const sb = document.querySelector('.space-host .sb-rail');
  const host = sb?.closest('.space-host');
  const sideShown = !!host && !host.classList.contains('sb-auto'); // a pinned sidebar takes room; a peek only overlays
  if (sb && sideShown) {
    const hostR = (sb.offsetParent || document.body).getBoundingClientRect();
    left = Math.max(left, hostR.left + sb.offsetLeft + sb.offsetWidth);
  }
  const mid = (left + pr.right) / 2 - pr.left;
  rail.dataset.docked = '1';
  rail.style.top = 'auto';
  rail.style.transform = 'translateX(-50%)';
  rail.style.left = `${Math.round(mid)}px`;
  rail.style.bottom = `${EDGE + 4}px`;
  rail.style.maxHeight = '';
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
