# Dec 2 — Architect SYSTEM Updates (sheet 3)

Built on top of build 2026-12-01p (dec01p-libfix). No SQL to run.
Push: drag `css`, `js`, `index.html` and `sw.js` into GitHub → Upload files → commit (12 files).
Then everyone reloads (Ctrl+Shift+R). Kami settings footer shows **build 2026-12-02a**.

## Variables
- **Free View is the canvas.** It's always on. The View menu (Column / Free View), the FREE VIEW pill and the
  Show/Hide Chat toggle are gone, and so is "Open Library" in the canvas's right-click menu. Search, Private/Shared
  and the ··· options stay.
- **Maximize** sits in the chat's header. It gives a writing-only layout: the chat fills the workspace, the canvas
  and its toolbar go away, and the left Variables navigation stays. **Restore split** is in the same spot.
  The open Variable, the conversation, the unsent draft and the canvas position and zoom are all kept.
- **Select mode** is the new button beside Search.
  - Click an object to pick it. It doesn't open, edit or drag.
  - Shift+click picks a range. Ctrl/⌘+A picks every object that matches the current search, and also works
    straight from the search box.
  - Objects the search filters out can't be picked, and they drop out of the selection.
  - The bar shows the count and only offers actions every picked object supports: Copy text, Back to chat
    (placed messages only) and Delete.
  - Esc clears the selection and leaves Select mode without changing anything.
  - Outside Select mode a click works as before.
- **Free View behaves like a Blueprint.**
  - Paste a YouTube, Vimeo, Loom, Spotify… link on the canvas (Ctrl+V, right-click → Paste here, or + → Video
    or embed) and you get a player. Double-click it to play.
  - Other links become link cards with an Open button. Every player also keeps an Open link to the original.
  - Pasted text becomes a note and pasted images become image objects.
  - Zones no longer lock what's inside them: you can still select, move, edit and delete those objects.
    Moving a zone carries its contents with it. Zones save in the current Variable.
  - Canvas keys and Ctrl+V work wherever the pointer is, even right after a save.
  - Fixed: a new chat whose layout had never been saved could have its canvas replaced by the message column
    while you typed.

## Canvas
- **Radio:** Architect now draws its own controls over the video: play/pause, previous, next, seek, volume, mute
  and full screen. The YouTube frame no longer catches the pointer, so a right-drag that starts anywhere on the
  Radio pans the board, even on a control you just used. A right-drag never operates the Radio.
- **Variables objects:** once you've clicked into one, a right-drag anywhere inside it pans only its own canvas,
  even if the pointer leaves the object mid-drag. Before you click in, a right-drag pans the board.
- **YouTube embeds:** the DOUBLE-CLICK TO PLAY pill is gone. Double-click still plays. The YouTube badge, the
  handles and the connection points are unchanged.

## Voice Chat
- **Enter prompt:** the chip on the left is a picker for the Architect Space, your Personal Space and every
  Variables chat (yours and shared ones), with search. Picking a destination updates the chip and the
  placeholder, keeps your draft and doesn't navigate. The message goes where the chip says.
- **The sidebar** is still one global thread with no Route-to row and no chip. The Enter prompt never reroutes it.

## Fleeting Moments
- The Set-Point line stays one continuous trunk. Each moment off the trunk now hangs on a curved, tapered branch
  that leaves the trunk at the moment's own time, in its Set-Point colour (GM is pale yellow #FFF1A6).
- The glow is on the trunk and branches only.
- Cards that would overlap are spaced apart on screen (their times don't change), so every branch can be traced.
- Branches pan, zoom and follow drags together with the cards.

## Files
css/dec02.css (new) · index.html · sw.js · js/ai/kami.js · js/board/render.js · js/data/catalogue.js ·
js/space/fleeting.js · js/space/freeview.js · js/space/radio.js · js/space/saycomposer.js ·
js/space/variables.js · js/views/space.js
