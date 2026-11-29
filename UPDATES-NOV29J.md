# Architect — Nov 29j fix (Kami: keys follow your account)

Copy everything here over the repo (same paths) and push. It contains every Kami file. The service worker version is now `architect-shell-2026-11-29j`.

## Cause
I checked the live site and nov29i is deployed (the `AQ.` fix and the NVIDIA relay are both up). "Add an API key…" meant the browser you asked from had no key saved: keys were stored per device, so a key added on one device (or browser) didn't exist on the others.

## Fixed
- **Keys sync to your account by default:** they're saved in your private Architect preferences row. Add them once on any device and every device signed in to your account gets them. If a device has none, it pulls them before answering.
- **Keys save as you type** (0.7 s after you stop), not only when you leave the box. Some phone keyboards never send that "leave the box" signal.
- **Clearer error:** you'll see either "No API key on this device yet…" or "Your key's service wasn't recognised…", never the vague message.
- **Turning sync off:** Settings → PRIVACY → "Sync settings to my account" keeps keys on one device only.

## Checks (headless Chrome, stand-in account preferences)
- A key typed on the desktop, without clicking out of the box, was saved on the device and in the account. A separate phone session with nothing saved pulled it and answered.
- A brand-new device with no keys anywhere showed the new message.
