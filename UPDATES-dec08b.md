# Dec 8b — Radio: YouTube controls usable again

**Bug:** a transparent layer (`.rd-shield`) sat over the Radio video so right-drag could pan the canvas.
It covered everything except the bottom 56px, so YouTube never saw the pointer move → its controls stayed
hidden, the seek bar sat under the layer, and on touch screens every tap was swallowed.

**Fix**
- Left click on the video: plays/pauses *and* hands the player to YouTube until the pointer leaves it.
- Layer now stops at `max(72px, 22%)` above the bottom, so the full control strip + seek bar are open.
- Touch devices: layer removed entirely; taps go straight to YouTube.
- Right-drag pan still works over the upper video area (until you click into it).

Files: js/space/radio.js, css/dec02.css, sw.js (VERSION architect-shell-2026-12-08b)
