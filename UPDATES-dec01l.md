# Dec 1 (l) — fast saves

1. Run `supabase/dec01-fastsave.sql` once (Supabase → SQL Editor → New query → paste → Run).
2. Push these files, reload with Ctrl+Shift+R, footer should say build 2026-12-01l.

- Blueprints save only what changed (blueprint_patch). Two people editing one board no longer overwrite each other.
- Variables save only the parts/chats that changed (myvars_patch); another device saving first still merges.
- Without the SQL, everything falls back to the old full upload automatically.
- Sync pill only shows when offline or a change has failed for 20 s+ (from dec01k).
