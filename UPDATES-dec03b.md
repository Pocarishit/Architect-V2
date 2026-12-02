# Dec 3 (b) — Architect SYSTEM Updates (sheet 4)

Includes dec03a (Radio: YouTube's own player and captions), which never reached your repo, plus everything below.
Push `css`, `js`, `index.html` and `sw.js` (17 files). There's no SQL to run. Reload with Ctrl+Shift+R; Kami's
settings show build **2026-12-03b**.

## Variables
- **No chat header row.** Maximize / Restore is a small icon beside the message field (left of it, so the Kami
  button can't cover it). Neither layout shows a header, and switching keeps the draft.
- **Title row = Variable name + selector.** The space's chats (sections, rename, drag to reorder) are in the
  selector's dropdown, which also has + New chat. Under it is the open Variable's **Zones list**: click a Zone to
  fly to it. The Toggle Sidebar and Library buttons are gone.
- **Collapse panes by dragging.** Drag the Zones divider left, or the chat divider right, past the minimum and
  that pane snaps closed. A slim handle stays at the edge; drag it (or click it) to bring the pane back. The
  panes work independently, and the draft and the current Zone are kept.
- **Zones lock their contents again**, outside Edit mode: nothing inside can be selected, moved, resized, edited,
  played or opened. The pencil on the zone's label is **Edit mode**. Leaving it locks everything back where it
  was saved. Moving a zone still carries its contents.
- **Embeds stop flashing.** Saves and syncs now update the canvas in place instead of rebuilding it, and a
  YouTube player stays mounted through selecting, connecting, panning and zooming, so playback isn't
  interrupted. While loading, the video's thumbnail shows (no black flash). If it doesn't load, you get
  **Retry** and **Open original**.
- **Canvas:** the zoom range now matches a Blueprint (5%–800%), and objects, Zones, embeds and connections scale
  together.

## Canvas — one toolbar
- While the Space's docked toolbar is visible, an object's own canvas toolbar (in Variables, or in a Blueprint
  window on the board) is hidden.
- The docked tools act on the outer board by default. After you click into an object, they act on that object's
  canvas: Sticky note from the docked toolbar lands inside Variables. Pressing a tool doesn't hand focus back to
  the board.
- Hide the docked toolbar (right-click → Show Toolbar) and the object's own toolbar comes back.
- Object controls such as Radio playback are untouched.

## Fleeting Moments — horizontal layout
- A layout switch (⟳) sits beside the day navigation.
- The trunk runs left to right: GM → Afternoon → Nighttime → Second Wind, in the Set-Point colours (GM pale
  yellow), with the glass and glow on the lines only.
- Cards stay upright, alternate above and below the trunk and move out to another lane rather than overlap. Each
  curved, tapered branch drops from the moment's exact time.
- Everything pans and zooms as one layer.
- Double-click a card to jump to it in the vertical view.
- Only the layout changes, never the moments or their times.

## Kami — multi-step operations and context
- **Runs:** one request can take several steps, even on a single-turn model. Kami proposes one step at a time;
  Architect checks it, runs it, and feeds the real result into the next call. The run state lives in Architect.
  Available steps: read the target, read Fleeting Moments, search Architect, add a moment, any of Kami's hands
  actions, ask, finish.
- **Fixed target:** what you had selected when you asked is frozen as the target, so clicking elsewhere while it
  runs changes nothing.
- **Safe retries:** a retried write is never repeated. Deleting still needs your confirmation.
- **Honest reports:** a new moment is read back before it counts as saved. The report is checked against what
  actually happened (Done / Not done), so Kami can't claim a save that failed. It also links back to what it used
  (Fleeting Moments, the chat).
- **Context:** every answer knows the current space, board or Variable and the selected or active object's type
  (Note, Zone, YouTube embed, Radio, Message, Link…), plus what each type allows. If "this" could mean several
  objects, Kami asks which.
- A request runs as steps when it's about "this" (with something selected), mentions moments / Fleeting /
  Worldwright / a reflection, or chains actions ("compare… and add…").

## Radio (from dec03a)
- YouTube's own controls are back: play, seek, volume, CC and caption language, Settings (speed, quality) and
  full screen.
- Previous / Next sit in Radio's title row.
- Right-drag over the video pans the canvas. The exception is YouTube's bottom control strip, which is left free
  for its buttons; the browser never tells Architect about presses inside the YouTube frame.
