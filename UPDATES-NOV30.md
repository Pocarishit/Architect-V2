# Architect — Nov 30 update (SYSTEM updates + Kami layout)

Copy `api/`, `css/`, `js/`, `index.html` and `sw.js` over the repo (same paths), push, wait for Vercel, then Ctrl+Shift+R.
`config.js` is not included and not touched.

## System updates
1. **Canvas toolbar** — when the sidebar slides away, the tool stack + Undo/Redo glide to the canvas edge together. Right-click the canvas → **Show Toolbar** (checked) hides/shows it; hiding the sidebar never changes it.
2. **Variables Library** opens in **Compact Mode** over the Variables view (space + selected chat stay put). Expand button → full screen.
3. **Sync status** (whole app): Loading… / Reconnecting… / Offline / "Saving N changes…" (only if it takes a while) / **Saved** only after the server confirms.
4. **Calls** stay on screen and connected across Variables, Path, Blueprints and your other Space. Attached cameras stay on their canvas. While in a call, a Blueprint opens full-size over the Space instead of as its own page (that would hang up).
5. **Variables saving** — writes only land over the version you last saw; if another device saved first, the two are merged (both sides' notes kept, deletions respected) and written again. Failed writes retry by themselves. Unsaved edits on a device are merged with the account copy on open instead of overwriting it. Switching tabs mid-typing commits the edit first.
6. **Section tabs** (Position, Network, Traits…) — drag left/right to reorder; a line shows the drop spot; order is saved. The Free View pill + ··· are now one **VIEW** menu (status dot kept, current view checked, every old option still there).
7. **Voice Chat** — the chip in the message box is the destination picker (Architect Space, Personal Space, Path, any Variables chat, with search). Same names show their space. Chip and ROUTE TO stay in sync; the draft is never cleared.

## Kami
- New layout: big ASCII plexus eye, one eye-icon (settings) top-right, chat fading under the eye, chatbox, Voice Mode wave strip. Every colour follows the active theme.
- Floating button: smaller, transparent, locked in the corner; click again to close.
- **Faster**: answers stream in as they're written; Architect data is read in the background when Kami opens; Gemini thinking kept low; NVIDIA reasoning off.
- **"High demand"**: a busy model now falls back to the next Gemini model (incl. Flash-Lite), then the next key — with a clear message if all are busy.
- **NVIDIA**: any key shape works (nvapi-…, bearer_…, pasted with "Bearer "). Type a short model name like `glm-5.3-flash` — it's matched to NVIDIA's full id. Pick **NVIDIA** in the menu next to the key if it shows UNKNOWN.
- "Speak replies" moved into Settings → Voice.

## Nov 30b — the stuck "Offline · 1 change saved on this device"
- Architect no longer trusts the browser's own "offline" flag (often wrong on Windows with VPNs / virtual network adapters). Only real failed requests decide, and while offline it checks every 10 s and comes back by itself.
- The server check can't be fooled by a CORS quirk any more.
- One change that keeps failing no longer blocks every other edit behind it; the rest sync.
- Click the chip: see what's waiting, **Retry now**, or **Discard** a change that won't sync.

## Nov 30c — Kami's voice
- No spoken intro: the voice gets only Kami's words (the style instruction that was sometimes read aloud is gone).
- Faster: plays at 1.15× by default with the voice's pitch kept (it used to be slowed to 0.9×). Settings → Voice → Speed (0.8–1.6).
- Answers start with the answer — no "Based on your Architect…" openers.

## Nov 30d — Kami, the god of Architect
- Sees everything inside Architect: Spaces, Blueprints (+ their folders), Path, every Variables chat (yours and shared with you), Fleeting Ideas, Parasites tickets, Side Chat, update runs. Organs are now included (switch off in Kami → Settings → Privacy).
- Knows where everything lives: answers name the exact place ("Variables › AI Automation › Radical Usefulness") and show Open buttons that take you there.
- Instant shortcuts: "where is …", "find …", "open …", "take me to …" are answered straight from Kami's index — no AI call, no wait. "Open …" goes there directly.
- Faster: an index of every word finds the right pieces instantly; Architect is read in the background when the app loads and refreshed quietly after edits (never waited on twice); smaller requests to the model; Kami starts speaking on the first sentence while the rest is still being written.
- Kami reads and reasons — he doesn't edit Architect yet.

## Nov 30e — Kami's voice, ears and persona
- **Groq key** (Kami → Settings → Speech to text · Groq): paste your gsk_… key, press Test.
- **Hears clearly**: Groq Whisper (Large v3 Turbo) listens. Words appear instantly while you talk and are corrected in place every ~2 s as Whisper re-hears you. It's primed with the names in your Architect (chats, spaces, blueprints) and Kami's last answer, stops by itself after a short pause, and drops the ums/uhs.
- **Less voice delay**: Groq's Orpheus voice (fastest) is used first when a Groq key is there; Kami starts speaking on the first sentence while the rest is still being written, and each next sentence is made while the current one plays. Voice: Settings → Voice → Groq voice (Troy default).
- **Persona**: Kami now speaks as the creator and god of Architect (your KAMI system prompt), still grounded only in your Architect data. Say "[KAMI: OUT OF CHARACTER]" to drop the character.

## Nov 30f — Kami's hands (full control inside Architect)
Ask in plain words ("plan my launch", "tick off the voiceover", "add a checklist to Radical Usefulness", "make a blueprint for next week") and Kami does it, then shows what he did with Open buttons and one **Undo** for the whole batch.
- Path: add tasks / checklists (also planned for a later day), tick / untick, edit, move between columns, add columns, delete.
- Variables: write notes and checklist notes into any chat (yours or shared), create, rename, delete chats.
- Fleeting Ideas: drop ideas in.
- Blueprints: create a blueprint with a checklist and notes; add checklists/notes to any blueprint or to the Space on screen (goes through the open board's editor, so nothing is overwritten).
- Open anything.
- Deleting always asks you to Confirm first.
- Kami now also reads: ER problems and threads, people, tracker streaks, the set-point log and tracker comments (on top of everything before).

## Nov 30g — Kami adjustments
- No more "SEARCHED…" lines in the chat.
- Auto-send at the right moment: a finished sentence sends after a short pause; after "and / so / the…" or a trailing comma Kami waits a little longer.
- Phones: no duplicated words or messages (one recogniser on the mic, results rebuilt instead of added up, and the same message can't be sent twice).
- Kami calls you by your nickname (Kami → Settings → You; empty = your username). Never "child".
- Controls everywhere: Radio (play, pause, next, previous, a song by name, volume, shuffle, loop, what's playing), Timer (set/start "25 minute timer", pause, reset, add, stopwatch), theme, and switching views. Plain commands like "pause the radio", "next song", "volume 40", "start a 25 minute timer", "switch to light theme" happen instantly without the AI.
- Groq voice: fixed long sentences (Orpheus takes 200 characters a request, so speech is split at commas) and delivered "authoritatively".

## Nov 30h — Kami
- No outlines: the panel fades into the page; the chat box and buttons have no borders.
- Nothing written over the eye (its motion shows what Kami is doing; mic errors appear in the chat).
- Voice in character: every clip is lowered (default 3 semitones, with more chest) without slowing it down. Settings → Voice → Depth (Natural … Deepest). Works with the Groq and Gemini voices.
- Kami's nature: self-correction, relentless inquiry, synthesis, autonomous execution (an end state becomes steps he carries out), recalibration, pacification, preservation, memory curation, targeted erasure, world modeling, vigilance.
- Memory: "remember …" archives it on your account; "forget …" erases it. Settings → What Kami remembers lists everything, with × to remove.

## Nov 30i — Kami's hearing
- Found why "test, mike" became "Tess, Mike": Kami was handing Whisper a list of your Architect names as a hint, which makes Whisper hear names; and the half-heard live guess was fed back into the final pass, so its mistakes stuck. Both removed — Whisper now hears the audio plain, like ChatGPT does.
- The final pass uses Whisper Large v3 (most accurate); the live corrections while you talk use Turbo (fastest).
- Clearer recording (96 kbps instead of 32) and quiet microphones now count as speech, so every recording gets the full Whisper pass instead of the browser's guess.
- Your Architect names are still recognised — afterwards, only when a phrase is a near-exact sound-alike ("radical use fullness" → "Radical Usefulness"); ordinary words are never touched.

## Nov 30j — Kami's voice and ears, again
- Voice rebuilt, not just lowered: main voice 4 semitones down, a quiet second voice an octave below it, more chest, less nasal and hiss, a short dark room. Depth: God (default) · Deep · Deeper · Abyss · Natural.
- Settings → Voice → Test voice now says which voice actually spoke (Groq / Gemini / Browser) and whether the effect applied. The browser's own voice can't be processed — if that's what you hear, your Groq key isn't being used.
- Settings → Speech to text shows how Kami is hearing you. If it's the browser's recogniser (the weak one that heard "Tess, Mike"), Kami tells you once in the chat to add the Groq key.
- Listening no longer cuts you off at Whisper's own full stops; it waits for a real pause (≈1.25 s, longer after "and/so/the…").

## Nov 30k — no silent voice swaps
- Kami never switches to the browser's own voice silently any more: the first time it happens he says so in the chat, with the exact reason (e.g. Gemini voice out of quota, Groq terms not accepted, no Groq key) and what to do. The browser's voice can't be deepened or changed — that's why it sounded the same no matter what.
- Settings shows "Kami build 2026-11-30k" at the bottom, so you can see you're on the newest version.

## Nov 30l — Kami's hearing, rebuilt from the mic up
What was wrong (followed a word from the mic to Whisper):
1. The start of your words was cut off — recording only began once the mic had opened, after the tap. Now the mic stays warm for 45 s after use and the moment just before the tap is kept.
2. Chrome's noise suppression and auto-gain clipped soft consonants (the "t" in test, the "k" in mic). Off now; Kami levels the volume himself. Echo cancellation stays on.
3. Compressed Opus audio smeared the first syllable and very short clips made Whisper guess. Kami now sends clean 16 kHz WAV (Whisper's own format), trimmed, levelled to −1 dB and padded with silence.
4. The browser's weaker recogniser ran alongside and showed its guesses — removed; Whisper's live text shows instead (about once a second).
5. A new mic isn't always the one Chrome uses → Settings → Speech to text → Microphone: pick it, watch the level meter, press "Test microphone" and see exactly what Kami heard.
Also: "I heard nothing" now tells you to check the microphone instead of failing silently.

## Nov 30m — Kami's voice lab
- Settings → Voice now lists every voice Kami can use (Gemini: Algenib, Gacrux, Charon, Orus, Alnilam, Rasalgethi · Groq: Daniel, Austin, Troy). ▶ plays it with Kami's effect, "raw" plays it without, "Use" makes it his voice.
- If a voice service refuses (no key, out of quota, Groq terms not accepted) the row says so right there.
- Default Gemini voice is now Algenib (gravelly) instead of Charon.

## Nov 30n — Kami hears like Tomo
- Checked Tomo's code: it uses Chrome's own speech recogniser (Google's speech service) in English (US), one phrase at a time. Kami now does exactly the same by default.
- Why Kami was worse: he sent your voice to Whisper (good for long recordings, weaker on short commands like "test, mic"), and his browser fallback used your device's language instead of English (US).
- Settings → Hearing → "Kami hears with": Chrome speech (recommended) or Groq Whisper (for long talks or browsers without Chrome's recogniser).
- Chrome speech uses your system's default microphone — set your new mic as the default input in Windows sound settings.
