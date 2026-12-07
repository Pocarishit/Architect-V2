# Dec 8 — Kami: no text limit

- **Message box:** the 4,000-character cap is gone. Paste or type as much as you want; the box grows to 40% of the screen, then scrolls.
- **Replies:** Kami could stop mid-answer (1,200 tokens on most providers, 4,096 on Gemini). Now: Gemini 32,768 · Anthropic 8,192 · Groq/OpenRouter/OpenAI/NVIDIA 8,192. If a model refuses that size, Kami remembers and uses 4,096 for that model, without showing an error.
- **NVIDIA relay** (`api/kami.js`): accepts requests up to 4 MB, up from 400 KB.
- The one limit left is each model's own context window. A message bigger than that gets an error from the provider, not from Architect.

Files: js/ai/kami.js, js/ai/kami-brain.js, css/kami.css, api/kami.js, sw.js
