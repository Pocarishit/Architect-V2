# Nov 30 (v): feed Kami from inside Architect — no more GitHub uploads for knowledge

Kami settings → KNOWLEDGE → Add knowledge. Pick Kami_LLM.zip (or any .zip of lessons, .md / .txt files, or a .jsonl
of {title, course, text}). Architect reads and indexes it in your browser (~10 s for Kami_LLM), keeps it on this
device, and uploads one pack file to your media storage (R2) so your other devices download it once. Each pack can
be switched on/off or removed. Kami's prompt lists what he's been fed, and answers that use it show "Library · …".

## Upload (1 commit, ~200 KB)
Open this folder, Ctrl+A the items INSIDE it (css, js, sw.js, this file), drag them into GitHub's Upload files. Commit.
Then Ctrl+Shift+R → Kami settings shows "build 2026-11-30v" and a KNOWLEDGE section.

## Then
- Add knowledge → Kami_LLM.zip. Wait for "Added …".
- Optional cleanup in GitHub: delete the folders "1 - code + index", "2 - library part 1", "3 - library part 2",
  "4 - library part 3" — not needed anymore.

## Files
- js/ai/kami-packs.js (new): reads zips/files, builds the pack, stores it (IndexedDB + media storage), searches it.
- js/ai/kami-library.js: searches the built-in library (if present) + your packs together, best passages first.
- js/ai/kami-brain.js: "Your library" in Kami's prompt lists what he was actually fed.
- js/ai/kami.js: KNOWLEDGE section in settings; "Library · …" under answers; build 2026-11-30v.
- css/kami.css, sw.js.
