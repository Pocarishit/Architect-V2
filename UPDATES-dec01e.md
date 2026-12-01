# Dec 1 (e): Kami's hearing, round 3, with a built-in hearing check

## What changed
- Chrome speech now listens one phrase at a time (continuous mode off), exactly like Tomo, which hears you fine
  on this computer. Edge's recogniser doesn't handle continuous mode well. Kami restarts between phrases and
  keeps every word, then sends after a real pause.
- Hearing check: if Kami gets no words, the message now ends with a line like
  "Hearing check · Chrome speech in Edge · recogniser errors: no-speech×3 · restarts: 2 · your mic: open,
  loudest 41% · Groq key: yes".
  It shows which recogniser ran, what errors it raised, whether your microphone actually gave sound, and whether
  a Groq key is set, so the exact failure is visible.

## Upload
Contents of this folder (js, css, sw.js, this file) → GitHub upload → commit → Ctrl+Shift+R.
The Kami settings footer should read "build 2026-12-01e".
