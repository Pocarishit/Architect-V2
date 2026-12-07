# Dec 8c — Recurring tasks in Paths

Task ⋯ menu → **Repeat…** → Every day / Weekdays / Weekends / pick days / Stop repeating.

- A recurring task is **never deleted**: not by the new-day clean-up of setpoint paths, not by "Clear done".
- When you tick it, it remembers the day. On its next repeat day it **unchecks itself** (on load / at day turnover).
- Off-days: a ticked task stays ticked until its next repeat day.
- A small badge (↻ Daily, ↻ Mon Wed…) shows on the task.
- Delete it manually from the ⋯ menu if you no longer want it.

**Ship order:** 1) run `supabase/paths-repeat-dec08.sql` in Supabase  2) push files  3) hard-refresh.

Files: js/views/paths.js, css/dec06.css, supabase/paths-repeat-dec08.sql, sw.js (VERSION architect-shell-2026-12-08c)
