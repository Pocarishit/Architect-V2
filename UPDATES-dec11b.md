# Dec 11b — Architect SYSTEM Updates (+ snapping fix)

## 0. Board — snapping and auto-align work again
- Dragging snaps live again: the object jumps onto the red guide (edges, centres, the 24 px gap, or the grid with Snap to grid on) and lands there. Ctrl/⌘ drops freely. (Dec 9 had changed it to a faint ghost preview, which read as "not snapping".)

## 1. Video objects — clean preview
- A YouTube video shows its thumbnail with only a small, subtle play button in the middle — no red YouTube button, title/channel header, "Watch on YouTube" or controls.
- Play loads the real player in the same object (autoplaying), with no change to position, size, rounded corners or connectors. Double-click still plays. Uploaded videos get the same small play button.

## 2. Sidebar — Paths above Variables, new icons
- Order: logo, **Path** (softly curved feather with a cut-out shaft and notches), **Variables** (rounded document, folded corner, two short lines). Actions, tooltips and active states moved with their buttons. Logo, red rail, width and spacing unchanged.

## 3. Variables — map fits its box
- The map box measures its content, fits it with even padding at a readable zoom and centres it (a single variable sits in the middle). No scrollbars.
- Wheel / drag pans, Ctrl+wheel (or pinch) zooms larger maps; double-click the box to re-fit. Resizing the panel keeps your view (or re-fits if you haven't moved it). Saved card positions and styling are untouched.

## 4. Voice Chat — redesigned, everyone's messages, open from anywhere
- Compact panel: header with title, "● N connected", read-aloud (headphones), settings, minimise, close; a row of who's here; the thread; composer at the bottom (attach, message box with mic, send).
- Fixed: the panel now shows **everyone's** messages (it reads the Space's Voice chat, live), not only your own. Others are on the left with name and avatar, yours on the right; chronological, with times; new messages appear without reopening.
- One app-wide panel: opens from the rail's waveform button (above More), More → Voice Chat, Ctrl/⌘+Shift+V, or the floating button on full-page Blueprints. Navigating never closes it or resets the conversation, draft or mic. On a full-page Blueprint the conversation stays visible and anything you send goes out when you're back in the Space.
