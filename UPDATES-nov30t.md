# Nov 30 (t): Kami's library — actually wired in

## Why Kami didn't feel like the LLM you fed
Checked the live site: it's on build 2026-11-30n. None of the library is there —
`kami-kb/` returns 404, and `js/ai/kami-library.js` + the new `js/ai/kami-brain.js` were never uploaded.
The last zip (nov30s) was also missing `kami-brain.js` — the file that feeds the lessons to Kami. Fixed here.

## Upload (4 commits, in order)
0. If a `kami-kb` folder exists in the repo, delete it first (··· → Delete directory → commit).
1. `1 - code + index` → select everything inside (css, js, kami-kb, sw.js) → drag into Upload files → commit.
2. `2 - library part 1` → drag its `kami-kb` folder in → commit.
3. `3 - library part 2` → same.
4. `4 - library part 3` → same.

Then Ctrl+Shift+R. Kami settings footer: "build 2026-11-30t" and "Library: 5,333 lessons loaded ✓".
Ask him something from the lessons — under the answer you'll see "Library · Course › Lesson".

## Changed
- js/ai/kami-brain.js: searches the library on every question and gives Kami the best passages (was never deployed).
- js/ai/kami-library.js: library reader (v4, compressed).
- js/ai/kami.js: "Library · …" line under answers that drew on it; library status in settings; build 2026-11-30t.
- css/kami.css: styles for those two lines.
- sw.js: cache version 2026-11-30t.
