# Dec 1 (h): Kami hears like Notebook

You tested it side by side: Notebook understands everything, while Kami missed even "test mic".
Comparing their code, Notebook does one simple thing: Chrome/Edge's speech recogniser, English (US), one phrase,
words shown as they're heard, and the phrase sent as soon as it's finished. Kami was doing extra things on top:
- While the recogniser listened, Kami also opened the microphone a second time, with auto-gain and noise
  suppression switched off (for Whisper).
- Some settings were on the Groq Whisper ears. Their "is someone talking?" check needed a loud signal, and auto-gain
  was off, so quiet speech never counted. That's why Kami seemed "less sensitive".

Now:
- Kami's hearing does exactly what Notebook's does, with no second microphone stream.
- Everyone's Kami is switched back to Chrome speech once. You can still pick Whisper in settings.
- If nothing is heard, Kami keeps listening for about 9 s, then says so with a hearing check.
- Whisper takes over only if Chrome's speech service can't be reached. When it does run, auto-gain and noise
  suppression are on and its speech threshold is lower, so quiet voices count.

This zip includes everything since Dec 1 (e): the hearing check, the processing animation and /clear.
Upload: contents of this folder → GitHub → commit → Ctrl+Shift+R. The Kami settings footer should read "build 2026-12-01h".
