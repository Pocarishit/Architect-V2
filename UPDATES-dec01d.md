# Dec 1 (d): Architect SYSTEM Updates

## 1. Edits stuck on "Saving" / "Unsaved", and edits not reaching the other person
**Cause (found in the code):** if anything at all was waiting in the offline queue, every later save to boards
and Path was queued behind it instead of being sent. That could be one slow board save, one Path edit that kept
timing out, or another account's leftover edit on the device. The board still showed "Saved", so your edits
stayed on your device and the other person saw nothing.

Also, part of the Nov 30 update never made it into the repo: the board's "Saved only after the server confirms"
logic, edit recovery and Retry. The CSS for it was uploaded, but board.js wasn't.
- An edit now only waits behind earlier edits to the *same* board or task. Everything else is sent immediately.
- The board says **Saved** only after the server confirms the save. Otherwise it shows **Waiting to sync**
  (the edit is kept on this device and goes up by itself), **Retrying…**, or **Couldn't save · Retry**.
- Unconfirmed board edits are kept as a draft, so they survive tab switches and reloads and are merged back in
  on the next open ("Recovered changes that hadn't saved yet").
- Variables: unsaved edits survive a reload even when your Variables are big. localStorage silently refused
  anything past about 5 MB; those edits now go to IndexedDB. The sync chip's menu lists Variables, and
  "Retry now" retries them too.
- After a dropped connection, queued edits to the same board are merged into one, so they sync once with no
  duplicates.

## 2. Object Shadows (Settings → Appearance)
A new Appearance tab with an **Object shadows** switch. Turned off, canvas objects stop casting shadows onto
each other, including when they overlap. Positions, stacking order and selection outlines stay the same, and
menus and panels keep their shadows. It applies immediately, is saved on your account, and is on by default.

## 3. Blueprint shortcuts (Settings → Shortcuts)
Pick a Blueprint and press a key. That key opens the Blueprint in place in the current tab, from the Space,
Variables, Path or anywhere else, without showing the Blueprints list first. You can change or remove a key,
clashes with other Architect keys are flagged before saving, and keys are kept after reload. They never fire
while you're typing.

## 4. Toolbar shortcuts (Settings → Shortcuts)
Every canvas tool is listed with its key (V H N T S O L A P F B U K G). You can assign, change or clear a key,
restore one tool's default, or restore them all. Changes apply immediately, are kept after reload, and the
toolbar tooltips show the new keys. A key already used elsewhere is flagged before it's replaced. Toolbar keys
are single keys (Shift is allowed); they never fire while you're typing.

## 5. Delete Blueprint
Each card in All Blueprints now has a ⋯ button with **Delete Blueprint**. It only appears on boards you own. A
confirmation names the Blueprint and explains that its board contents are deleted too. The card only leaves
the list once the server has actually deleted the board; if deletion fails, the card stays and an error with
Retry appears. If it was your last open board, that saved selection is cleared, and its keyboard shortcut is
removed.

## 6. Call banner only when someone is in the call
Everyone in a call now sends a small heartbeat. Anyone who isn't heard from for 40 s (the reconnect window) is
dropped. A call with nobody connected is closed, and the banner disappears for everyone and doesn't come back
on reload. The banner shows the real count, not "1" for an empty call. Clicking Join just as the call ends
shows "This call has ended." instead of joining an empty session.

## 7. One global Voice Chat
Every entry point opens the same conversation, with the same history and the same draft. Switching tabs,
Variables sections or rooms no longer resets the panel. Route to / the chip only decide where the next message
goes, and opening Voice Chat from a different room no longer changes the destination. The destination and the
draft are also kept after a reload.

## 8. GM accent → #FFF1A6
Applies to the GM label, start marker, timeline segment and card accent. Afternoon and the other Set-Point
colours are unchanged.

## 9. Canvas toolbar one square above the dots
The whole stack (tools, Undo, Redo) moves up so the centre of its bottom button (Redo) is one toolbar slot
above the centre of the sidebar's ⋮. The offset uses the toolbar's own button spacing, so it stays aligned in
every view and at any window size.

## 10. Variables sidebar spacing
The first subsection sits closer to the space header, and the gaps around dividers and under subsection titles
are smaller, including when subsections are folded. Dividers, chat row heights, indentation and icon sizes are
unchanged.

## Upload (1 commit, 17 files)
Open this folder, select everything inside it (Ctrl+A: css, js, index.html, sw.js, this file), drag it into
GitHub → Upload files, and commit. Then reload with Ctrl+Shift+R.

## Files
- New: js/core/keys.js, css/dec01-system.css
- js/data/offline.js, js/data/myvars.js, js/board/board.js, js/views/shell.js (saving and sync)
- js/views/settings.js (Appearance), js/space/nov27.js (Shortcuts pane, Delete Blueprint), js/board/editor.js
  (tool keys), js/views/space.js (Blueprint shortcut opens in place)
- js/board/live27.js (call banner), js/space/voicechat.js (global Voice Chat)
- js/space/fleeting.js (GM), js/space/dock.js (toolbar position)
- index.html (new stylesheet), sw.js (cache version 2026-12-01d; dec1.css, dec01-system.css and keys.js added)
