# Architect — Nov 29f update (Architect SYSTEM Updates, part 2)

Copy these files over the repo (same paths) and push. There's one new file, `js/space/voicechat.js`, and no SQL. The service worker version is now `architect-shell-2026-11-29f`.

Built on the files that are live on architect-compass.vercel.app right now (nov29e). I checked every file the app loads against the live copy, and `architect-nov29f.patch` applies cleanly to it. To double-check, run `git apply --check architect-nov29f.patch` in the repo.

## Done
- **Blueprints view**
  - The picker now has the canvas toolbar too, docked beside the ⋮: Select, New blueprint and Fit, plus Undo and Redo greyed out.
  - Opening a Blueprint swaps that toolbar for the board's own, so only one ever shows.
  - Opening in place, remembering the open board, All Blueprints, and no Close or Full screen buttons all still work.
- **Variables toolbar:** the hide arrow under Undo and Redo is gone. Right-click the toolbar → Hide toolbar does what the arrow did, and the tab still brings the toolbar back. This only changes Variables.
- **Blueprint header:** the BLUEPRINT label is gone, so the board name starts the header.
- **Voice chat hover controls**
  - There's no fixed call bar and no mute badge on the video.
  - Hovering a camera shows a compact menu right under it, or just above it if there's no room below. It holds Mute/Unmute, Camera, the view toggle, Leave and End for all.
  - The menu stays open while you move onto it and follows the camera, including one attached to the canvas.
  - Dragging, resizing attached circles and Attach to Space all still work.
- **Fleeting Moments**
  - GM now sits right of its gold marker, like the other labels.
  - With Select, click a Moment to select it and drag its corner handles to resize it. The size is saved and its time doesn't change.
  - With the Connector tool, draw from a Moment to another Moment or any canvas object. The connection stays attached when either one moves or resizes, and is separate from the Moment's own link to the timeline.
  - Fleeting Moments has no toolbar of its own.
- **Global Voice Chat**
  - A waveform button sits between Call and Present. It opens or closes a right-side Voice Chat panel without starting a call or changing the view.
  - From the sidebar, use More → Voice Chat; anywhere, press Ctrl+Shift+V.
  - ROUTE TO starts at the place you opened it from (Architect Space, Variables or Path) and you can pick another. Changing it only affects new messages.
  - The chat box matches the reference: a dark rounded box with a thin outline, a waveform and VOICE CHAT chip, Say something…, and a send button.
- **Performance**
  - **Offline Mode**
    - A single failed request no longer sends the whole app offline. Architect first checks whether Supabase answers at all (≈0.3 s, tested from your browser).
    - If Supabase answers, it stays online, uses this device's copy for that one read, and retries queued edits in the background, waiting 5 s, then up to 60 s between tries.
    - It only goes offline if that check fails too or the browser reports no network.
    - Requests that hang now time out after 20 s for reads and 45 s for writes, instead of waiting forever.
  - **Startup:** the list of Spaces now loads at the same time as your preferences, which saves one round trip before the workspace opens.
  - **Status messages:** the "Syncing…" chip is gone and the chip only appears when you're really offline. Variables messages no longer say "Sending…"; only a failure shows, as Not sent with Retry.
  - **Uploads:** in a Variables chat, a photo or video shows in the thread straight away from your device and uploads in the background. Text messages and edits never wait for it.
    - If an upload fails it says Not sent, with Retry and Remove. Retry doesn't send files that already went up again, and the message is never sent twice.
- **No dimming on shortcuts:** a shortcut brings its target into view with no dark overlay and no Focus Mode, and the target's lock state is unchanged.
- **Profile button and zoom bar**
  - The profile button stays 44 × 44, with a true 24 px circle for the avatar (photo or initial) and a legible chevron.
  - The floating zoom bar is gone from the Architect Space. Pinch, Ctrl+wheel, ⌘+ / ⌘− / ⌘0 and ⇧1 still zoom.
- **Path:** the Fleeting Moments panel and its divider are gone, and Path uses the full width. Your Moments are untouched and still on the Space canvas.
- **Icon size per space:** Sidebar icon size is now saved separately for each Variables space. A space with no saved size uses 20 px.
- **Sidebar icons:** Path is now a pencil and Blueprints a folded map, matching the rail's size and stroke.

## Checks I ran (local copy, local mode, Chrome)
- Every module loads, and no errors appeared in any of the flows below.
- The top bar shows Call, Voice Chat, Present Board and More, each 44 × 44. The avatar is 24 × 24 and there's no zoom bar.
- Voice Chat:
  - The panel opens with Route to set to Architect Space.
  - A message sent from it landed in the Space's Voice chat, which was created because the board had none.
  - The route picker switches to Path, and Ctrl+Shift+V toggles the panel.
- Call:
  - No fixed bar and no badge appear.
  - Hovering the camera shows the menu 6 px under it, and it stays while the pointer is on it.
  - Mute switches to Unmute inside the menu.
  - The menu hides once the pointer leaves, and it also shows under a camera attached to the canvas.
- Blueprints: the picker toolbar's bottom edge is level with the ⋮ (886 px). Opening a card leaves one toolbar and no BLUEPRINT label.
- Path shows a single column with no Fleeting Moments panel and no divider.
- Variables:
  - One space set to 20 px and another to 36 px each kept their size when switching and after a reload.
  - The toolbar's lower pill now holds only Undo and Redo, and right-click → Hide toolbar plus the tab both work.
- Fleeting Moments:
  - GM is 8 px right of its marker and vertically centred on it, the same as Afternoon.
  - Select showed handles, and resizing took a card from 228 × 78 to 305 × 124.
  - A connector drawn between two Moments attached to both, and its path changed when one Moment was dragged.

## Not done / limits
- **Resumable uploads:** a large upload that loses its connection still starts over. Resuming needs chunked uploads in the media upload code (`media.js`), which is a bigger change for a separate pass.
- **Fullscreen media:** I found no specific cause of flashing or restarts in fullscreen without your real data, so nothing changed there.
- **Timings:** I didn't measure before-and-after timings on your live data.
- **Voice Chat routing:** Path has no chat of its own, so messages routed to Path go to the Space's Voice chat and are labelled → Path in the panel. Variables needs an open Variables chat; if none is open, the panel says so and doesn't send.
- **Moment handles:** they only appear on the Space canvas.
