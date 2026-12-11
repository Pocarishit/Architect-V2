# Dec 11 — Architect SYSTEM Updates

## 1. Fleeting Moments — no gray timeline labels
- The gray "No moments on this day yet." above the timeline and the gray label after the bar's right end are gone. An empty day shows just the timeline.
- Colored bar, Set-Point labels and markers, moment cards and connectors are unchanged.

## 2. Sidebar — new icons, one red bubble
- Below the unchanged dotted logo: **Variables** (white document outline, folded corner, two short lines), then **Path** (filled white diagonal quill). Positions, click targets and actions are the same as before.
- The compass (Blueprints) and camera (Call) buttons are off the rail. Both are still in **More** (Blueprints, Call / Leave call).
- One red rounded-square bubble sits only behind the selected control and slides to the new one when you switch. The other icon sits bare on the rail. (On Overview the logo stays unframed.)

## 3. Variables — full-box map, one global chat
- The left navigation is gone (space selector, ZONES heading, list, gutter, divider). The canvas runs to the left edge. The toolbar and Undo/Redo still hide and come back.
- The top-right row (Search, Select, ···, Private badge) is replaced by the **Variables map**, which fills the whole box above the chat. Privacy is unchanged: Share / Make private stays in the space's right-click menu.
- The map has no frame, title, Back or Free View. Subsection tiles stay square with their own gradients and dotted lettering, and they are never stretched.
- Click anywhere on the map and the picker opens in the centre of the screen. Subsection tiles come first, and a subsection shows its chats. Picking a chat closes the picker and loads that thread below the map.
- There is one chat pane and one composer, with no CHAT label, chat title or intro line. The four-corner (Maximize) icon is gone; + and the message field stay. Switching chats changes only the thread and where the composer sends.
- New chat / New sub-section: right-click a space's name (top bar).

## 4. Voice Chat — Enter opens it, minimal controls
- On the canvas, **Enter** opens the Voice Chat overlay with the composer focused. Recent messages scroll right above the input.
- In the composer, Enter sends, Shift+Enter adds a line break, and Esc closes without sending.
- There is no title and no chat selector. Two icon-only controls sit above the thread:
  - **Speaker:** turns read-aloud on or off. It never mutes the call or the mic, and it shows red when read-aloud is off.
  - **Sliders:** opens Voice Chat settings (voice, speed and **Wipe history…**).
- Wipe history asks first, then clears Voice Chat's messages only. Other chats, Radio and an active call are untouched.

## 5. Clicks register on the first try
Root causes found and fixed (js/core/clicks.js, loaded first):
- **Lost release.** Path, Tracker, Free View canvases and drags wait for the mouse button to come up. When it came up over an embedded player (Radio/YouTube), outside the window, or a native drag cancelled it, that "still pressed" state stuck. Repaints stopped, or the next click was eaten.
  - Architect now detects the missing release: the pointer comes back with no button held, a new press starts, or the window loses focus. It then ends that press where it was.
  - Path and Tracker also end on `pointercancel`.
  - Free View and Variables stop treating a removed text field as "typing".
- **Button swapped mid-click.** A sync repaint between press and release replaced the button, so the click was lost. Now the same button at the same spot gets the click. Drags and deliberately swallowed clicks are left alone.
- Verified in one session: Space, Variables (map, picker, chats), Path, Voice Chat, menus and dialogs. A repaint during a press reproduced the lost click on the old build and is fixed on this one.

## 6. Radio — the same YouTube player, easier to use
- Same embedded player, YouTube's own controls, and Radio's prev/next and queue.
- The frame now lays out at its on-screen size and is scaled back into the stage. YouTube's play/pause, seek bar and volume are normal size at any board zoom and any panel size, never below YouTube's 240 × 200 minimum.
- The click-to-play layer leaves the whole control strip and seek bar uncovered at that same on-screen size.

## 7. Canvas toolbar — horizontal dock at the bottom
- A compact horizontal dock is centred along the bottom of the canvas (Space, Blueprints, Variables). Tools keep their order, upright icons and actions.
- Undo/Redo sit together on the right after a subtle divider. Tool menus open upward.
- To hide it, right-click the dock → **Hide toolbar** (or use the existing Show Toolbar switch). A small restore button stays at the bottom centre.
- The left navigation rail is unchanged. Phones keep their own toolbar.

**Ship order:** push files → hard-refresh. No SQL.

Files: css/dec11.css (new), js/core/clicks.js (new), index.html, sw.js (VERSION architect-shell-2026-12-11), js/main.js, js/board/board.js, js/space/chat.js, js/space/dock.js, js/space/fleeting.js, js/space/freeview.js, js/space/radio.js, js/space/sidebar.js, js/space/variables.js, js/space/voicechat.js, js/views/paths.js, js/views/space.js, js/views/tracker.js
