# Architect — Nov 29e update (Architect SYSTEM Updates)

Copy these files over the repo (same paths) and push. There's one new file, `js/space/dock.js`, and no SQL. The service worker version is now `architect-shell-2026-11-29e`.

I built this on the latest files from your VibeCoding update zips, through nov29d. Your repo also has files that none of those zips contain (`backgrounds.js`, `saycomposer.js`, `integrations.js`, `nov23b.css`, `nov24.css`), so other changes may have reached the repo some other way. Before copying, run `git apply --check architect-nov29e.patch` in the repo. If it passes cleanly, every file here matches what's in the repo. If it fails, tell me which file it names and I'll rebase that file.

## Done
- **Zone Cube Present:** during playback the header and the Edit Order list are gone, and no empty space is kept for them. The message and anything Show alongside links to it get the full stage. A compact dock at the bottom holds Previous, Play/Pause, Replay, Next, a progress bar with the step count, TTS speed, Volume and Exit. Edit Order is only in the setup step before Play, and playback follows the order saved there.
- **Compact Mode:** while a Blueprint window is open, the Architect Space toolbar (Undo and Redo included) is hidden and only the Blueprint's own toolbar shows. The sidebar stays. Closing the window brings the Space toolbar back, still docked.
- **Blueprints sidebar:**
  - Opening a card shows that Blueprint in the same view, with All Blueprints at the top left to go back.
  - There's no floating window, no full screen, and no Close (X) or Full screen button.
  - The open Blueprint is remembered when you switch sections and opens straight back when you return. If you went back to All Blueprints before leaving, the picker is remembered instead.
- **Radio:**
  - Picking a song or switching playlists always loads the new song; the old one can't keep playing.
  - When a song ends, the next one plays according to shuffle or loop. If whoever has the aux has gone quiet, a listener takes over.
  - The Now Playing title, the NOW row and a new thin progress line follow the audio that's actually playing.
  - A song that can't load shows an error naming it, and the old song pauses.
- **Pen:** the controls no longer show `[object HTMLDivElement]`. Pen, Highlighter and Eraser each show their own controls.
- **Voice Chat:**
  - The camera button starts a call right away, with no Start a call menu. In a call, the same button leaves it.
  - Cameras are circles floating over the workspace. Drag each one anywhere, and Ctrl+wheel over a circle resizes it.
  - Show the other person alone or both of you from the control pill or the right-click menu.
  - Right-click a circle → Attach to Space puts it on the canvas as a live object. Click to select it, drag it, or resize it from its corner handles; it stays round. Float on Screen sends it back.
  - Mute now switches the audio that's actually sent, and the other person sees a muted badge on your circle.
  - Record Talktrack moved to the profile menu.
- **Canvas toolbar:**
  - Border (the dashed square) and Moment Zone (the dashed square in a frame) moved into the + menu, so the rail is shorter.
  - The whole toolbar, Undo and Redo included, docks right of the sidebar's bottom ⋮ button. Its bottom row lines up with the ⋮ and it grows upward.
  - It stays there when you resize, pan or zoom. The same layout applies in the Blueprints view and in Variables.
- **Upper-right menu:** only Call, Present Board and Profile, in that order. Reactions, Timer and the presence faces are gone. Each button is the left toolbar's square size, and the camera icon now matches the monitor icon in size and stroke weight.
- **Fleeting Moments on the board:**
  - The title is centred above the line, and the title and all four Set-Point labels use Doto.
  - Only the line has a glass finish, in four segments: GM gold, Afternoon light blue, Nighttime purple and Second Wind magenta. Each segment's marker and label match it.
  - The Now marker, the inline + Add Moment button, the hour labels, the times on cards, NEW MORNING, Today and the day arrows are gone from the board.
  - Click the title for a calendar right under it. The selected day is highlighted and month navigation is inside the calendar. Picking a date loads that day and closes it; clicking outside or Esc closes it without changing the day.
  - Dragging a Moment shows its exact time until you let go.
  - Right-drag over Fleeting Moments now pans the board. A right-click without dragging still opens the board menu.
- **Variables:**
  - The map preview at the bottom of the sidebar is gone, and the list uses the full height. Open map is still in the space's right-click menu.
  - The canvas toolbar sits at the bottom, level with the ⋮.
  - The active Select highlight is a 44 × 44 rounded square with the cursor centred.
  - A new **Sidebar icon size…** item in the space's menu has a slider from the current 20 px up to 48 px with a live preview. Rows grow with the icons, and the size is saved.
  - The floating chevron on the side chat is gone. A chat button right of Shared/Private shows or hides it, with an active state and a Show chat / Hide chat tooltip.
  - Drag the open chat's left edge to resize it. Its width is remembered and fitted to the window when it reopens.

## Checks I ran (local copy, local mode, Chrome)
- Every module loads, and nothing reports errors in the Space, Variables, the Blueprints view or a Blueprint window.
- Toolbar position: its bottom edge equals the ⋮ bottom edge (888 px at 1440 × 900), on the Space, in the Blueprints view and in Variables.
- Pen, Highlighter and Eraser: no raw object text.
- Two-tab call:
  - Both sides see each other.
  - While muted, the other side received no audio data (0 bytes added); after unmuting, audio flowed again.
  - The muted badge shows, and the other-person-only view works.
- Attach to Space: the circle is placed on the canvas and can be selected.
- Blueprints view: open in place, switch to Variables and back (the board comes back), All Blueprints, leave and return (the picker comes back).
- Fleeting Moments: the calendar opens, Esc closes it, right-drag pans the board with no menu, and a plain right-click opens the menu.
- Present: in playback the header and list are hidden, the dock shows and the stage is full width.
- Radio, with a stand-in YouTube player: picks switch songs, a song ending moves to the next one, it stops after the last song without Loop, and a song that won't load shows an error with the old song paused.

## Not done / limits
- Radio wasn't checked against real YouTube, which this environment can't reach. Please try a few picks and a playlist switch on the live site.
- Calls weren't checked between two accounts or two devices. An attached camera circle is placed for you only, and it goes back to floating when the call ends.
- The Fleeting Moments changes apply to the board. The Path sidebar copy keeps its day arrows, hour labels and Add Moment.
