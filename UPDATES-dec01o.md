# Dec 1 (o) — the real cause of slow / lost saves

Diagnosis (live, Dec 1): Supabase's database was stalling for seconds at a time. One account's Variables row was
~5 MB (JSON) — almost all of it chat Libraries (Zone Cubes) — and a shared category held another ~5 MB copy.
Every small edit rewrote and re-downloaded those megabytes; slow statements reached Supabase's time limit,
and board / Path saves timed out behind them. Timed-out saves were then given up (or dropped from the queue).

1. Run `supabase/dec01-libsplit.sql` (and `dec01-fastsave.sql` if not yet).
2. Push this zip. Everyone reloads (Ctrl+Shift+R) — build 2026-12-01o.

- Big Libraries now live in their own rows (architect_var_libs) and are written only when they change.
  Existing ones move over automatically on the next save. The Variables row drops from ~5 MB to a few KB.
- Temporary Supabase errors (statement timeout, 5xx, gateway, connection) are now retried and kept on the device,
  never dropped.
