# Architect — Nov 29g update (AI System: Kami)

Copy these files over the repo (same paths) and push. New: `js/ai/kami.js`, `js/ai/kami-brain.js`, `js/ai/kami-voice.js`, `js/ai/kami-eye.js`, `css/kami.css`. Changed: `js/views/shell.js` (3 lines: mounts Kami) and `sw.js` (version `architect-shell-2026-11-29g`, new files cached). No SQL. `index.html` is untouched — `kami.js` loads its own stylesheet.

Built on nov29f. Run `git apply --check architect-nov29g.patch` first; it applied cleanly to nov29f's `shell.js` and `sw.js`.

## What it does
- **Floating eye:** bottom-right corner, fixed (not draggable). On phones it sits above the bottom slider. Ctrl/⌘+Shift+K opens/closes from anywhere; Esc closes.
- **Kami panel:** same surface, lines and type as the Voice Chat panel. A full-screen sheet on phones.
  - The eye: a woven ring of light filaments with an open pupil (from your gif). The pupil follows the pointer. It beats and dilates with Kami's voice, tightens while listening, spins faster while thinking. It fades out at the top, and the conversation fades in under it.
  - The bottom: the text box, then a round voice button whose waveform moves when Kami speaks or listens. Tap to talk, tap again to stop. While Kami is speaking, tapping it cuts the voice.
  - Under each answer, one line shows what was searched (**SEARCHED 3 SPACES · 12 BLUEPRINTS · 40 TASKS · VARIABLES — USED 5**). Tap it to see the exact sources.
- **Data inside Architect is its only source.** Kami reads your Spaces and Blueprints (all text on the boards), Path columns and tasks (done / due), and Variables. For each question it picks the most relevant pieces and sends them along with a list of every title. If something isn't in Architect, it says so. Read-only: it can't edit, send or act outside Architect.
  - **Private Organs are left out by default.** You can turn them on in settings.
- **API keys (gear → API KEYS):** 5 slots, used in order. When a key runs out (quota or rate limit), Kami rests it for 10 minutes and moves to the next. If a key is refused, it's marked red until you edit it. It remembers which key is working.
  - Keys are detected from their prefix: `AIza…` Gemini, `sk-ant-…` Claude, `sk-…` OpenAI, `gsk_…` Groq, `sk-or-…` OpenRouter.
  - Each slot has an optional model field. Defaults: gemini-2.5-flash, claude-haiku-4-5, gpt-4.1-mini, llama-3.3-70b-versatile, openrouter/auto.
  - **Saved:** keys save on this device the moment you leave the field. Turn on "Sync settings to my account" if you want them on your other devices too.
  - **Repo fallback:** in `config.js`, add `kami: { keys: ['AIza…', 'sk-…'] }` inside `ARCHITECT_CONFIG`. These fill any empty slot. Only do this if the repo is private, because anyone who can open the site can read config.js.
- **Voice (VoiceStudio):** uses VoiceStudio's built-in API on your PC (`http://localhost:3900/v1/audio/speech`). The voice-design style is `male, middle-aged, very low pitch` at speed 0.92 (deep and slow), and you can change both in settings. Replies are split into sentences, and the next sentence is generated while the current one plays.
  - If VoiceStudio isn't running, Kami uses the deepest browser voice and shows **BROWSER VOICE · VOICESTUDIO OFFLINE**, so the switch is never silent.
  - The speaker icon in the header mutes spoken replies. Questions you ask by voice still get a spoken answer.

## One-time VoiceStudio setup (on your PC)
1. Install and open VoiceStudio. In the Model Manager, download the default VoiceStudio (OmniVoice) model.
2. Let Architect's site call it. Create the file `%USERPROFILE%\.config\omnivoice\env` containing this one line, then restart VoiceStudio:
   ```
   OMNIVOICE_ALLOWED_ORIGINS=https://architect-compass.vercel.app,http://localhost:3901,http://127.0.0.1:3901,app://voicestudio
   ```
3. Open Kami → gear → VOICE. It should say **Connected**. If Chrome asks to let the site access devices on your local network, click Allow. Press Test voice.
4. Optional, for a fixed god-voice: in VoiceStudio, design a voice you like and save it as a profile named `Kami`. Then put `Kami` in Kami's Voice field.

## Checks I ran (headless Chrome, with stand-in data and APIs)
- Dark, Light and Blueprint themes at 1280×800, and phone at 390×844. Every layout renders with no errors, and the eye follows the theme's colour.
- With no key, sending shows "Add an API key…" and opens settings. Key 1 returning 429 rested it and Key 2 answered; the rotation was saved, so Key 2 is now active.
- Keys survive a reload.
- A Variables "Organs" note was absent from what was sent to the model; a "Goals" item was found and used.
- VoiceStudio path: one request to `/v1/audio/speech` with the deep style. Its audio played and drove the eye (speaking → idle). With VoiceStudio down, it fell back to the browser voice and showed the chip.
- 60 fps with the panel open, and no long tasks.

## Not done / limits
- **Not tested on your real data or real API keys:** the workspace can't reach your site or the model APIs, so live answers are untested. If a provider renamed a default model, set the model in that key's slot.
- **Read-only:** "build and revise when asked" (writing to boards) isn't in this pass. Kami can draft things for you to place.
- **Voice input** needs Chrome or Edge (browser speech recognition).
- **VoiceStudio is local:** the god-voice only works on the PC running VoiceStudio. Your phone gets the browser voice, unless you expose VoiceStudio over your LAN or Tailscale and set its address in settings.
- **Organs:** I couldn't see your real Organs structure. Anything named or typed "Organ(s)" is excluded; tell me if Organs are marked some other way.
