# Nov 30 (w): Kami actually finds his lessons

Problem: asked about burnout, Kami said none of his passages covered it — but the library has
"Hero Rants › Burnout" and "Business Mastery › wHaT aBoUt BuRnOuT".

Why: (1) "burnt out" didn't match "burnout"; (2) the match bar was too high, so real hits (score 10–13) were dropped;
(3) follow-ups like "what does the Kami LLM say?" searched for "kami llm" and pulled LLM lessons; (4) Kami had no way
to search again when the first passages missed.

Fixes:
- Query understanding: "burnt/burned/burning out" → burnout; related words searched too (burnout → tired, exhausted,
  rest, recovery; procrastinating → lazy, discipline, distraction; clients → customers, prospects; …).
  Asking-words (kami, llm, library, say, tell, hello…) are ignored.
- Match bar 12 → 10, plus "keep what's close to the best match". Up to 8 passages, 9,000 chars.
- Follow-ups: searches the question alone AND with your last 3 messages, merged.
- Kami can search his library himself: if the passages don't cover it, he searches (silently), then answers
  from what he finds. He only says "nothing in my library" after a search finds nothing.

Tested on the library: "I feel burnt out" → Hero Rants › Burnout (top), Tired, wHaT aBoUt BuRnOuT.
"I keep procrastinating" → How champions think, State of Mind Management… "hello" → nothing (no junk).

## Upload (1 commit)
Open this folder, Ctrl+A the items inside (js, sw.js, this file), drag into Upload files, commit. Ctrl+Shift+R.
Kami settings footer: build 2026-11-30w.
