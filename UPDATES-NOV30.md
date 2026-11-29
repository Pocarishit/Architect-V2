# Architect — Nov 30 update ("Architect SYSTEM Updates")

Copy these files over the repo (same paths) and push. There's no SQL and no new JS files. The service worker version is now `architect-shell-2026-11-30`.

## Files
`css/nov27.css`, `js/board/board.js`, `js/board/live27.js`, `js/data/local.js`, `js/data/myvars.js`, `js/data/offline.js`, `js/data/prefs.js`, `js/data/supabase.js`, `js/main.js`, `js/space/dock.js`, `js/space/sidebar.js`, `js/space/variables.js`, `js/space/voicechat.js`, `js/space/zones.js`, `js/views/shell.js`, `js/views/space.js`, `sw.js`

## Done
- **Canvas toolbar follows the sidebar:** the rail sits at the lower-left of the canvas.
  - When the sidebar shows, it docks to the sidebar's right, level with the ⋮.
  - When the sidebar hides, it slides back to the canvas edge. Tools and Undo/Redo move together.
  - **Show Toolbar** (checked) is now at the bottom of the canvas right-click menu. Unticking it hides the rail and Undo/Redo, and the same menu brings them back.
  - The setting is saved on your account, and the sidebar showing or hiding never changes it. The top-right controls are unchanged.
- **Variables Library opens in Compact Mode:** it's a card over the Variables view, and your space and open chat stay as they were underneath.
  - The new expand button (arrows) makes it full screen.
  - Closing it leaves the same chat selected.
- **Variables header:**
  - Drag a space's title (Position, Network…) left or right to reorder. A line shows where it lands, a plain click still opens it, and only the order is saved.
  - Free View and ··· are now one **VIEW** menu. The green dot stays on the button, Normal / Free View is shown checked, and every ··· option is still listed below. Search, Private/Shared and the chat toggle are unchanged.
- **Calls stay connected across tabs:** cameras and their hover controls now float over the whole workspace, so they stay visible over Variables, Path and Blueprints, and when you switch spaces.
  - Feeds attached to a canvas stay on that canvas.
  - During a call, a Blueprint opened full screen opens in the Blueprints view instead, because leaving the Space would hang up.
- **Voice Chat destination picker:** the chip beside the message box shows where the message goes (e.g. RADICAL USEFULNESS).
  - Click it, or ROUTE TO, to pick any Variables chat in any of your spaces, or the Space / Path. The list is grouped by space and has a search box.
  - The two stay in sync, and your draft is kept.
  - A message goes where the chip points when you press Send, and messages already sent keep their destination.
- **Sync and saving (app-wide):**
  - **Three states, not just Offline:**
    - **Reconnecting…** means a request failed and Architect is checking on its own.
    - **Offline** means there's no network, or Supabase stayed unreachable for about 12 seconds. It shows Retry, and you never need to reload.
    - **Slow connection** means a request timed out but Supabase still answers.
    - Architect rechecks by itself (every 2 s up to every 30 s) and sends anything waiting as soon as it's back.
  - **Blueprints and the Space:**
    - If the server is slow and this device has a copy, the last copy opens after 3.5 s instead of a spinner. Your edits are merged into the server's copy when it arrives, so nothing is overwritten.
    - With no copy, after 8 s you see "Taking longer than usual…" with Retry.
    - **Saved** now means the server confirmed it. "Saved on this device" means it's waiting in the offline queue. After 3 failures you see "Couldn't save · Retry".
    - Unconfirmed edits are kept on the device and merged back in after a reload or tab switch.
  - **Variables:**
    - **Root cause of the missing edits:** each device wrote its whole Variables copy, so a save from a device holding an older copy wiped newer edits, and the other devices then took that older copy. Polls also compared by device clocks, so a phone with a slow clock lost.
    - **Now:** a save only lands if your account still has the copy this device last saw. If another device saved in between, the two are merged per space, chat and message, then saved.
    - Unsaved edits are flagged on the device, so a reload merges them in instead of losing them.
    - The header shows Saving… / Retrying… / Couldn't save · Retry, then a short Saved once the server confirms.
    - A rename you're in the middle of is committed when you switch tabs.
  - **Settings:** one slow request at startup no longer makes your preferences local-only for the whole session.

## Checks I ran (headless Chrome, Local mode)
- The rail sat at the lower-left (10 px). With the sidebar out it moved to 80 px, level with the ⋮, and went back to 10 px when the sidebar hid. Show Toolbar hid it and brought it back.
- Dragging Position to the end gave Network · Traits · AI Automation · Position, and a click still opened a tab.
- From AI Automation with The Blueprint To Wealth Creation open, the Library opened as a 900×640 card. Expand made it full screen, and closing it left the same space and chat.
- With two chats both called Radical Usefulness (Network and Traits), I picked the Network one while in AI Automation. The message landed only in Network's chat, the screen didn't change, and the draft was kept.
- Offline flow: Offline → Retry → online. A failing stand-in server went Reconnecting → Offline (15 s) → online after Retry. A slow server showed the last copy at 300 ms and the server's copy when it arrived.
- An edit made with the server down showed Retrying… then Couldn't save · Retry. Retry saved it.
- Another "device" wrote a new chat and a note, with an older clock, while this one added a note. All three survived on the server and on screen. The old code would have dropped the other device's edits.
- An unsaved Blueprint edit was recovered after a reload, with no duplicates.
- During a call, opening a Blueprint full screen stayed in the Space (Blueprints view). Without a call it opens full screen as before.
- No console errors on desktop or phone.

## Not tested / limits
- **Not run against your live Supabase or the live Maveri account** (this workspace can't reach them). Please do the PDF's checks on the live site:
  - edit a Variable, switch tabs before it saves, then come back and reload;
  - the two-person call across tabs;
  - DevTools → Network → Slow 3G / Offline for timeouts and disconnects.
- **Calls:** a live two-person call couldn't run here (it needs the live connection). The moved cameras and the route change were checked.
- **Draft recovery** is for Blueprints up to about 1,500 objects. Bigger boards rely on the offline queue as before.
- **Destination picker:** lists your own Variables chats and the Space. Spaces someone else shared with you aren't in it yet.
