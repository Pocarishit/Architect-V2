# Dec 1: Kami fixes (voice input, speed, shortcuts, smooth thinking)

## 1. Kami can receive voice messages again
Chrome's speech recognition was listening one phrase at a time. It stopped on its own at the first short
breath, after about 5 seconds of quiet, or on a network blip. When that happened before anything was marked
final, Kami threw away what you'd said and went back to idle without saying anything.
- On a computer he now listens continuously. If Chrome stops early he restarts by himself and keeps every word
  heard so far. He sends after a real pause (about 1.3 s, longer after "and / so / the…").
- Half-heard words are kept, so nothing you said gets lost.
- Tap the button (or press Alt+M) again to send right away.
- He never goes quiet on you: no sound gives "I didn't catch anything", and a blocked mic, missing mic or lost
  connection each say why.
- If Chrome's speech service is down and you have a Groq key, he switches to Groq Whisper and keeps listening.
- An older listening session can no longer reset a newer one to idle mid-sentence.

## 2. Saving was slow because of Kami
Every time Kami read Architect (when the app loaded, every 2 minutes, and after any edit) he downloaded all your
blueprints with their full board data (up to 400 boards) plus hundreds of messages. Then he indexed everything
in one go, which froze the page. That download competed with your saves.
- Full board data is now downloaded only for boards that changed since he last read them. He checks names and
  dates first, which is a few KB.
- What he's read is kept on this device between visits.
- Nothing is read when the app loads, only when you open Kami. The automatic refresh moved from 2 min to 10 min
  (edits still mark his knowledge as out of date).
- Indexing pauses every few milliseconds, so the page and the eye stay smooth.
- The first time you open Kami after this update he reads everything once. After that it's fast.

## 3. Shortcuts (also listed in Kami settings → SHORTCUTS)
- Alt + K: open / close Kami (Ctrl/⌘ + Shift + K still works, except in Edge, where it duplicates the tab)
- Alt + M: talk (press again to send)
- Alt + S: settings
- Alt + N: new conversation
- ↑ in an empty box: edit your last message
- Esc: stop talking/listening, then close settings, then close Kami
If you've set a Space camera point to one of these Alt keys, Kami takes it. Change the camera point's key.

## 4. Smooth thinking animation
- The spin used to jump from 1× to 3.2× instantly, which made the ASCII grid strobe so the rotation looked like a
  stuttering loop. It now eases between speeds and tops out at 2.2×.
- While thinking, the gaze makes a slow steady circle instead of darting every half second.
- Frames are evenly paced (fixed step, leftover time kept), and trails fade by time instead of by frame.
- Voice wave: the strands no longer jump when the volume changes. Their phase was time × a changing speed.

## Upload (1 commit)
Open this folder, Ctrl+A the items inside (css, js, sw.js, this file), drag them into GitHub → Upload files,
commit. Then Ctrl+Shift+R. The Kami settings footer should read "build 2026-12-01".

## Files
- js/ai/kami-voice.js: hearing rebuilt (Chrome continuous + auto-restart, Whisper fallback, no silent fails)
- js/ai/kami-brain.js: boards fetched only when changed, kept on this device, indexing yields
- js/ai/kami.js: shortcuts, Alt+M talk, no read on app load, build 2026-12-01
- js/ai/kami-eye.js: smooth thinking (eased spin, slow gaze orbit, fixed-step frames, wave phase fix)
- css/kami.css: shortcuts list styling
- sw.js: cache version 2026-12-01

---
# Dec 1c: on top of the above (this zip contains everything from today)

## X opens Kami
Press X when you're not typing to open or close Kami. Alt+K still works.

## Hearing, again: the real cause
Chrome's speech recognition only listens to Windows' **default** microphone. It ignores the mic you picked in
Kami's settings, so with your new mic it was hearing silence. Now Kami also records the mic you picked, at the
same time as Chrome:
- If that mic hears you talking but Chrome hasn't produced any words after about 2 s, Kami switches to Groq
  Whisper using that recording, from the start of what you said, so nothing is lost.
- If the picked mic is silent, he says the mic is silent and tells you where to change it.
- The eye moves with your voice while you talk, so you can see whether he's hearing you.
This needs your Groq key in Kami's settings (Speech to text · Groq).

## Thinking animation is clearly visible again
It now comes on within about 0.3 s, eased rather than jumping. The web spins, glows and breathes, the iris
swirls, and the gaze circles steadily.

Kami settings footer: build 2026-12-01c.
