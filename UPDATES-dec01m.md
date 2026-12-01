# Dec 1 (m) — less Supabase egress + fast saves

Includes everything from dec01j/k/l. Run `supabase/dec01-fastsave.sql` once if you haven't.

Egress cuts:
- Shared Variables categories: was a full download of every shared category every 15 s per open device.
  Now a tiny "what changed?" check every 30 s, downloading only changed categories.
- Space board outside-changes check: 15 s → 60 s, and skipped while live edits are arriving.
- Paths full reload safety net: every 5 min → 30 min (changes still show within 30 s).
- Kami's Path scan: every 5 min → 30 min (changes still trigger it).
- Variables check for other devices: 15 s → 30 s.
- Saves upload only what changed (dec01l).
