# Dec 4 — Architect SYSTEM Updates (sheet 5)

Push the files in this zip (16 files) to the same paths in the repo. The zip has 2 new files: `css/dec04.css`
and `js/space/vplayer.js`. There's no SQL to run. Reload with Ctrl+Shift+R. Kami's settings should show build
**2026-12-04**.

## Fleeting Moments: delete in place, Vertical | Horizontal
- **Delete Moment** is in each card's right-click menu, in both layouts, and it works inside the Moment Zone.
  After you confirm, only that moment and the board lines attached to it are removed. The zone, the timeline
  and the other moments stay, and the deletion is still there after a reload.
- **Vertical | Horizontal** switch. On the board it sits under the "Fleeting Moments" title. Before this
  update the Dec 3 toggle was hidden there. The zone reopens in the layout you last chose, and switching
  never duplicates moments or changes their times.

## Variables: shared player, connector-based Next, right-click Zones
- **Play without unlocking.** You can press ▶ on a YouTube embed (including one in a locked Zone), on a
  YouTube link card, or on the **PLAY** chip of a message that contains a YouTube link. Playing doesn't enter
  Edit mode or unlock anything.
- **Upper half.** One player opens in the top half of the canvas column, and the canvas stays usable below
  it. The Zones pane and the side chat don't move. The player is YouTube's own, with its own title and
  controls (CC, settings, full screen), plus a small × beside it. There's no extra title, header or Radio
  badge.
- **Shared like Radio.** It is a Radio underneath, so it follows Radio's rules for who controls it (the aux),
  who follows it, and Tune in. People in the Space who have the same Variable open get the player too. Play,
  pause, seek and video changes sync over the Space's live channel. Playing another video switches it in the
  same player. Closing it only closes it for you.
- **Next →** appears beside the player only when the current video's outgoing connector leads to another
  playable video. It follows the connector, not the order on screen.
- **Zones show only their name.** A still right-click anywhere in a Zone opens its menu, which now holds Edit
  mode, Rename, Color, Present, Export, Capture and Remove. A right-drag only pans.

## Variables: docked Zones sidebar, open canvas
- The title is the Variable (for example AI Automation), and its selector switches Variables. The Zones
  hierarchy (groups, nested chats, active highlight) is docked under it again. The popup copy is gone, and so
  is + New chat (New chat is still in the right-click menus). Both panes still collapse by dragging.
- **Free View is an open canvas like a Blueprint's.** You can pan in all four directions and zoom out
  (5–800%). There's no wall at the chat's edge, and no frame or scrollbars. Panning toward an edge keeps adding
  canvas, so it never stops or snaps back. Fit now fits the content.

## Architect: Organs space and Fleeting Ideas removed from the UI
- **New Organs space…** is gone from the space menu, and the Organs space is no longer listed or openable.
- **Fleeting Ideas** is gone too: the Ideas row, Side Chat's lightbulb, and Path's "Back to ideas" (menu and
  drag). The phone dock button that opens Fleeting Moments is now labelled **Moments**.
- Nothing is deleted. The Organ chats, the Organs space record and saved ideas stay on your account.

## Verify
1. Moment Zone → Horizontal → right-click a test moment → Delete Moment → confirm. Switch back to Vertical and
   reload: it's gone in both layouts, and the other moments keep their times.
2. Two accounts in the shared Space, same Variable open. Play a locked Zone embed, then a message's PLAY chip.
   The second account follows after Tune in, and neither object unlocks. Pan and zoom below the player, follow
   Next along a connector, and close the player: the canvas view is where it was.
3. AI Automation › General › The Future Of Wealth Creation: the hierarchy is docked and the selector doesn't
   copy it. Zoom out to about 31% and pan past every side of the Zone.
4. Space menu: New space… works and New Organs space… is gone. Fleeting Moments opens normally.
