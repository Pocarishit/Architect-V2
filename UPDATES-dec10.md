# Dec 10 — Architect SYSTEM Updates

## 1. Paths — "Setpoint Goal"
- The goal entry reads **Setpoint Goal** (was "Add a goal"), as the label and the input placeholder. Icon, styling, placement and goal creation are unchanged.

## 2. Sidebar — the four icons below the logo
- Variables → ringed planet, Path → angled fountain pen drawing a line, Blueprints → drafting compass with a curved crossbar, Call → solid video camera. Bold, soft-white, rounded (also used in the phone's icon sidebar).
- The four buttons get matching translucent red rounded-square backplates: faint edge highlight, soft shadow, no gloss. Slightly stronger on hover / active / in a call.
- The Architect logo and its button, custom views, More, the rail width, order, spacing and actions are unchanged.
- Fix: the Dec 9 backplates never showed (nov27.css hides every rail `::before` with `!important`); the four now override that.

## 3. Voice Chat — messages disappear at the next Set-Point
- New messages in the board's Voice chat carry the start of the next Set-Point (01:00, 06:00, 13:00, 19:00 GMT+8 — fixed, whatever the device's time zone). Shared cutoff: sent 12:59 → gone 13:00; sent 13:00 → gone 19:00.
- At the Set-Point they vanish for everyone without a refresh (timer + re-check when the tab comes back), and are removed from the shared copy, so they don't come back on reload or reconnect. An expired message is never re-sent by the lost-message recovery.
- Note above the composer: "Messages disappear at the next Set-Point".
- Existing history (messages without an expiry), Organ chats and calls are unchanged.

## 4. Fleeting Moments — anchored moments + timeline size controls
- Dragging the Moment Zone now moves only the zone: moments, connectors and the timeline stay put during and after the drag (resizing already worked this way).
- Right-click the timeline bar → **Length** (40–250%, grows/shrinks from the right end, left edge fixed, markers keep their order and relative spacing; connectors follow their markers, cards stay) and **Bar thickness** (2–24 px around the same centreline). Saved on the board object, so everyone sees the same bar. Reset returns 100% / 6 px.
- Acceptance check: drag the zone up / down / sideways, resize it across a card → card, connector and timeline stay. Right-click the bar → Length changes only the span; thickness only the line.

**Ship order:** push files → hard-refresh. No SQL.

Files: css/dec10.css (new), index.html, sw.js (VERSION architect-shell-2026-12-10), js/views/paths.js, js/space/sidebar.js, js/space/chat.js, js/space/fleeting.js, js/board/board.js
