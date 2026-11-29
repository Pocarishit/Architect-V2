# Nov 30 (s): Kami's library, compressed for GitHub's web uploader

GitHub kept failing with "file is too large", even with 1.5 MB files, because the uploader also chokes on a big commit (~45 MB). The library is now compressed to 17 MB in ~1 MB files, uploaded in 4 small commits (about 5 MB each).

## Upload (4 commits, in order)
0. If a `kami-kb` folder exists in the repo already, delete it first (open it → ··· → Delete directory → commit).
1. Open folder `1 - code + index` → select everything inside (js, kami-kb, sw.js) → drag into GitHub "Upload files" → commit.
2. Open `2 - library part 1` → drag the `kami-kb` folder in → commit.
3. Same for `3 - library part 2`.
4. Same for `4 - library part 3`.

After Vercel deploys: Ctrl+Shift+R. Kami settings footer should say build 2026-11-30s.

## Changed
- js/ai/kami-library.js: reads library v4 (meta.bin + index-N.bin + lib-N.bin, deflate per lesson, range requests). Still reads the old v3 if that's what's deployed.
- kami-kb/: 19 files, 17 MB (was 30 files, 42 MB). Same 5,333 lessons, same search results.
- sw.js, js/ai/kami.js: build 2026-11-30s.
