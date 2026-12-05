# Dec 6 — Pasted text keeps its shape, everywhere

Push the 7 files in this zip to the same paths in the repo. 2 are new: `js/core/pretty.js` and `css/dec06.css`.
There's no SQL. Reload with Ctrl+Shift+R. Kami's settings should show build **2026-12-06**.

## What changes
- **Paste.** Paste from ChatGPT, Claude, Google Docs, Notion or a web page into any message box, note, card or
  Blueprint text. Bullets, numbered steps, nesting, headings, **bold**, *italic*, links and code come along as
  plain markdown-style text (`- `, `1. `, `**…**`). Before this, the browser dropped list numbers and bullets.
  Word/PDF bullets (`·⇥`) are tidied to `• `. A plain paste with nothing to fix is left to the browser.
- **Display.** Every place that shows written text now formats it:
  Side Chat, Variables notes, Space and object chats, Free View cards, Fleeting story cards, Path task notes,
  Parasites, Tracker notes and comments, Updates notes and results, Zones, Blueprint text, stickies and shapes,
  voice chat, lightbox captions, and Kami. You get real bullets (• ◦ ▪ by depth), numbered lists with hanging
  indents, nesting from the indent you typed, `- [ ]` / `- [x]` checkboxes, `#` headings, `>` quotes, `---`
  rules, ``` code blocks, inline code, ~~strike~~, and clickable links.
- **Editing is raw.** The saved text is never rewritten. Click into an editable note or card and you edit the
  plain text; the formatting comes back when you click away.
- **Kami** replies use the same formatter, so numbered and nested steps finally show properly.

## Files
| Path | Change |
|---|---|
| `js/core/pretty.js` | New. Paste converter + formatter + the watcher that formats text as it appears. |
| `css/dec06.css` | New. List, heading, quote, code and link styles (uses each theme's colours). |
| `js/main.js` | Calls `installPretty()` once at start-up. |
| `js/ai/kami.js` | `richText` uses the shared formatter. Build → 2026-12-06. |
| `js/data/catalogue.js` | Updates Catalogue entry. |
| `index.html` | Links `css/dec06.css`. |
| `sw.js` | Caches the 2 new files; shell version → 2026-12-06. |

## Adding a new place later
Add its CSS selector to `PRETTY_TARGETS` at the top of `js/core/pretty.js`. The element should hold the text
directly (buttons or icons beside it are fine).

## Verify
1. Paste the TIN ID steps into Side Chat and send. The bullets and the indented 1–5 show as a nested list.
2. Copy a numbered answer from ChatGPT (select the text, not the copy button) into a Free View card. The numbers
   are kept. Double-click the card: you're editing the raw `1.` / `- ` text. Click away: it's formatted again.
3. Same paste into a Blueprint sticky and a Path task note.
4. Code boxes (Settings → custom CSS/JS, widget HTML) still paste untouched.
