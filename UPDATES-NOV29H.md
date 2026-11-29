# Architect — Nov 29h fix (Kami: Gemini, NVIDIA, Gemini voice)

Copy everything here over the repo (same paths) and push. There's one new folder, `api/` (with `kami.js`), which is the NVIDIA relay. Your service worker is now on version `architect-shell-2026-11-29h`. This update includes nov29g's files too, so it works even if nov29g was never pushed.

## Fixed
- **Gemini keys failing:** the default model `gemini-2.5-flash` has most likely been retired, and newer Gemini models spend tokens thinking, which could leave the answer empty.
  - Gemini now asks your key which models exist and uses the newest stable Flash. It remembers that for a day and looks again if Google retires it.
  - A model you typed that no longer exists falls back to the newest one too.
  - The output limit is raised to 8192 tokens, and Gemini's "thought" text is skipped.
- **NVIDIA keys (`nvapi-…`):** now detected. NVIDIA blocks calls made straight from a browser, so they go through `/api/kami`. That's a small Vercel Function in this update, which forwards only NVIDIA's chat and model-list requests and only from your own site. The key is never stored there.
  - It picks Llama 3.3 70B by default, or the closest model your key has. `<think>` blocks are removed from the answers.
- **Test keys:** a button under API KEYS. It sends a tiny request with each key and shows the result under the row, e.g. "Works · gemini-3.7-flash", or the exact error and its code.

## New: Gemini voice (no VoiceStudio needed)
- **Voice source:** Auto by default. Auto uses Gemini's text-to-speech with your Gemini keys, and falls back to the browser voice if that fails. You can also choose Gemini voice, VoiceStudio or Browser voice.
- **Voice:** Charon (deep, measured) by default, prompted to speak slowly and calmly like an all-knowing god. Algieba, Alnilam, Iapetus, Orus, Fenrir, Enceladus and Gacrux are also available.
- **Depth:** 0.9 by default. It plays the voice slightly slower with the pitch dropping with it, so it sounds deeper. Set 0.75 for deepest, 1 for natural.
- **Saving quota:** each reply costs at most 2 voice requests. The first sentence starts playing while the rest is made.
- **When it falls back:** the label above the eye says why, e.g. BROWSER VOICE · GEMINI VOICE OUT OF QUOTA. If one Gemini key runs out of voice quota, the next Gemini key is tried.

## Checks I ran (headless Chrome, stand-in APIs)
- A key with the retired `gemini-2.5-flash` recovered by itself and answered with `gemini-3.7-flash`.
- Stable models were picked over preview ones, and Flash-Lite, image and TTS models were skipped for chat.
- An NVIDIA key went through `/api/kami`; embedding models were skipped, Llama 3.3 70B was picked, and the `<think>` block was removed.
- Gemini voice made a request to `gemini-3.1-flash-tts-preview` with Charon, and the audio played and moved the eye.
- When the voice was out of quota, the browser voice took over and the label said why.
- Key rotation and Organs exclusion still work, with no errors in the console.

## Limits
- **Not tested with your real keys** (this workspace can't reach Google or NVIDIA). Press Test keys after pushing; the row tells you exactly what's wrong if one fails.
- **Gemini free-tier voice limits are small:** after a few replies the voice may fall back to the browser voice until the quota resets. A paid Gemini key removes this.
- **NVIDIA "403 Authorization failed":** some personal NVIDIA accounts are blocked from the API by NVIDIA itself. That's on their side (it's in their forums), not a Kami bug.
- **The relay only runs once deployed on Vercel.** Opening Architect from a local file has no `/api/kami`, and Kami will say so.
