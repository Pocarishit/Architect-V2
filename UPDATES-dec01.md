# Dec 1 — Kami's mind, harness and thinking eye · Variables that scale · Voice Chat clears daily

## Kami
**His mind (per person, on your account).** Settings → KAMI'S MIND shows it.
- Traits: who you are (and everyone else in the Space).
- Vital: goals, decisions, commitments, dates. Only things that still matter in a month.
- Days: one short summary per day of your Path, your talks with Kami, and Voice Chat. Other people get their own Path days too.
- Months: days older than ~6 weeks fold into one line per month.
- Each new day, Kami quietly summarises yesterday with whichever key answers, keeps only what's important, and deletes the raw material. Greetings, small talk, moods and repeats never go in. A repeat updates the old line instead of adding a duplicate.
- Your old "What Kami remembers" list moves into Vital automatically.

**His brain = his library.** A doctrine distilled from his lessons is now part of every prompt:
- How he carries himself: Judgement Before Language, Stillness Mechanics.
- How he speaks: Tonal Control, Language Compression, Authority Through Finality.
- How he judges: State Primacy, Outcome Discipline, State of Neutrality.
- His mindset: Hero Rants.

**Harness.** Every model gets the same doctrine, the same reply protocol, the same calibration examples, and the same temperature and length. Whatever comes back is cleaned to his voice: no markdown, no emojis, no "As an AI", no "Great question" or "Hope this helps", never "child" or "mortal". A reply that breaks character is rewritten once before you see it.

**Fleeting Moments.** Kami can read them but can no longer add to them.

**Eye.** The eye sits idle. When he thinks, the pupil opens and the thinking orb (your GIF, rendered through ascii_ref.py's method in your theme colour) blooms out from the centre and pulses. When he starts answering, the orb folds back in and the eye re-forms. While he listens or speaks, his gaze holds still on you.

## Architect
- **Voice Chat clears each day.** Yesterday's messages wait in a small queue (max 400) until Kami summarises them, then they're gone. Messages still live where they were sent.
- **Variables sidebar scales.** It's now a share of the box (12–75%, drag the edge; double-click resets) instead of a fixed 180–520px. Names, headings, icons and rows grow with its width.
- **"Couldn't play…" on opening is gone.** The Radio only shows that message when you just picked the song yourself. On launch it stays silent and skips dead songs.

## Upload (1 commit)
Open this folder, Ctrl+A the items inside (css, js, tools, index.html, sw.js, this file), drag them into GitHub's Upload files, commit. Then reload with Ctrl+Shift+R. Kami settings footer should say: build 2026-12-01.

## Files
- New: js/ai/kami-mind.js, js/ai/kami-harness.js, js/ai/kami-think-data.js (the orb frames, about 120 KB, loaded only when the eye first thinks), css/dec1.css, tools/think_data.py (regenerates the orb from a GIF).
- Changed: js/ai/kami.js, kami-brain.js, kami-hands.js, kami-eye.js, css/kami.css, js/space/voicechat.js, sidebar.js, radio.js, index.html, sw.js.
