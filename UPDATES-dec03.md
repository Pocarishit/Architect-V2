# Dec 3 (a) — Radio: YouTube's own player and captions are back

Push on top of dec02-system3: `css`, `js` and `sw.js` (4 files). Reload with Ctrl+Shift+R. The build is 2026-12-03a.

- YouTube's native controls are visible and usable again. You can play, seek and change the volume, turn captions
  on or off from CC (Settings → Subtitles/CC for the language), and use Settings → speed and quality. Full screen
  stays inside Architect. CC only appears when the video actually has caption tracks.
- Radio's own Previous / Next now sit in the title row under the video, apart from the player. The queue still
  lives behind the burger.
- Right-drag over the video pans the canvas without touching playback, and a left click on the video plays or
  pauses it. The exception is YouTube's bottom control strip: the browser doesn't let Architect see presses
  there, so that strip is left free for its buttons. Once you click into YouTube's controls, its menus (CC
  language, Settings) stay usable until the pointer leaves the player.
