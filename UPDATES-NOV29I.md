# Architect — Nov 29i fix (Kami: new Gemini key format)

Copy everything here over the repo (same paths) and push. It contains every Kami file (nov29g + nov29h + this fix), so it's safe whatever you pushed before. The service worker version is now `architect-shell-2026-11-29i`.

## Fixed
- **Gemini key showed UNKNOWN:** Google AI Studio now issues keys that start with `AQ.` instead of `AIza`. Both are now recognised as Gemini and sent to Gemini's API the way Google supports for the new keys (`?key=`).
- **Pasted keys are cleaned:** surrounding quotes, spaces and line breaks are removed.
- **Service menu per key:** the label beside each key is now a menu. If a key ever shows UNKNOWN again (a new format), pick its service there and it's used straight away. Picking the detected service again removes the override; a dashed border means you picked it yourself.

## Checks (headless Chrome, stand-in APIs)
- An `AQ.` key wrapped in quotes and spaces was detected as GEMINI, sent cleaned, and answered.
- An unrecognised key showed UNKNOWN. After picking GEMINI from the menu it was used, and Test keys passed.
- The NVIDIA relay, Gemini voice and rotation still work, with no errors in the console.
