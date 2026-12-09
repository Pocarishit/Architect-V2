# Dec 9 — Architect SYSTEM Updates

## 1. Fleeting Moments — moments stay anchored when the Moment Zone is resized
- Resizing the zone (corner handles) now changes only how far it reaches. Moments, their connectors and the horizontal bar keep their own frame on the board (`fmAnchor`), so they never move or recentre — even when the zone's edge passes over a moment.
- Dragging the whole zone is still the one deliberate move: the content travels with it.
- The content shows in full across the zone's edge (no clipping), and the horizontal bar keeps its length and place at any zone width.
- Acceptance check: two moments far apart → expand the zone past the farther one → shrink it. Only the boundary moves.

## 2. Mac-like motion and responsiveness (how it responds, not how it looks)
- Dragging an object: it stays under the pointer at the exact grab point. Snapping (grid, or other objects' edges/centres) now shows a dashed ghost of where it will land, plus the guides; it lands there on release. Ctrl/⌘ still drops freely.
- Any press stops a zoom glide or animated view change straight away, so nothing makes you wait. Animated view changes are shorter (420 → 280 ms).
- Menus and popovers open with a short 120 ms settle and work from the first frame. A closing dialog no longer catches your next click or shortcut.
- Hover/press feedback on all controls. Whatever you're holding (cards, moments, dividers) has no position easing while it's in your hand. The docked toolbar keeps up while you drag a divider.
- Zoom still keeps the point under the cursor fixed (unchanged).

## 3. Softer object shapes + sidebar backplates (visual only)
- Rounded-rectangle corners: tighter on compact cards (stickies, notes, filled text, menu items), slightly softer on larger panels (widgets, menus, windows). Where the browser supports it (Chrome 139+), corners use continuous squircle curves.
- Sidebar buttons below the logo get rounded-square backplates: a subtle fill on hover, a clearer one when active. The Architect logo stays unframed.

## 4. Call moved to the sidebar
- The Space's floating control bar is removed. Call is now a camera button below the other sidebar icons; it opens the existing call flow, and in a call it shows as active and leaves the call. In-call controls stay on the camera circles.
- What else was on that bar is still reachable from sidebar **More**: Present Board, Invite People…, Set a status…, Record Talktrack, Board options… (Voice Chat was already there).

**Ship order:** push files → hard-refresh. No SQL.

Files: css/dec09-motion.css (new), css/dec09-shapes.css (new), css/fleeting.css, index.html, sw.js (VERSION architect-shell-2026-12-09), js/board/board.js, js/board/editor.js, js/board/live27.js, js/space/widgets.js, js/space/sidebar.js, js/core/ui.js, js/core/guard.js, js/views/archive.js, js/space/sidechat.js, js/space/saycomposer.js, js/space/freeview.js, js/space/er.js
