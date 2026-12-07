# Dec 7 — Kami worker: auth contract, health, manual tick, visible failures

## Why the canary never ran (checked on the live database, Dec 7)
1. **pg_cron and pg_net aren't installed** (`pg_extension` has neither), so `cron.job` doesn't exist and the schedule snippet was never run. Nothing has ever called the worker.
2. **The 401 is a CRON_SECRET mismatch.** The old check was an exact string compare: `(req.headers.get('authorization') || '') !== \`Bearer ${secret}\``. A stray space, newline or quote in the Vercel value fails it, and so does a value different from the one you have.
3. **The canary job is on account `maveri` (a74b9081…), not `hiru`.** Its note will appear in maveri's Variables › Kami, not hiru's.

## Ship order
1. Push: `api/kami-worker.js`, `js/ai/kami-jobs.js`, `js/space/variables.js`, `js/ai/kami.js`, `css/dec06.css`, `sw.js`, `supabase/*`.
2. Supabase SQL editor: run `supabase/kami-life-dec07.sql`. It's safe to re-run.
3. Open `https://architect-compass.vercel.app/api/kami-worker?health=1` and check that `problems` lists only the schedule.
4. Schedule: follow `kami-life-dec07.sql` §4.
   - Enable pg_cron and pg_net.
   - Run `vault.create_secret(...)` once.
   - Run `cron.schedule(...)`.

## Auth contract
- **Cron requests.** Send CRON_SECRET in any one of these. Both sides are trimmed of whitespace and quotes before comparing.
  - `Authorization: Bearer <s>`
  - `x-cron-secret: <s>`
  - `?secret=<s>`
- **401 responses** now include `got` (which form arrived), `got_length` and `expected: {length, sha256_8}`. Check your value with:
  `printf %s '<s>' | sha256sum | cut -c1-8`
- **`GET ?health=1`** needs no secret. It returns:
  - which env vars are set
  - the secret's fingerprint
  - `last_tick_at` / `last_tick_via`
  - `paused`
  - a plain-language `problems` list
- **`POST ?mine=1`** with `Authorization: Bearer <your Supabase access token>` runs ONE tick for your own jobs. It needs neither CRON_SECRET nor pg_cron. The **Run one tick now** button in Variables › Kami calls it.
- Every successful tick, cron or manual, writes `kami_control.last_tick_at`. That separates "cron isn't installed" from "secret mismatch".

## Model
There's no model env var. Each job uses its owner's own Kami keys from Settings › Kami, synced to `architect_prefs.data.kami.keys`:
- hiru has 2 (Gemini `AQ.` with model gemini-3.8-flash, and OpenRouter `sk-or-`)
- maveri has 5

If the owner has no keys, the job goes to `waiting` with "Add a key, then tell me to continue."

## UPDATE on kami_jobs: not granted, on purpose
A table-wide grant would let the browser set `status`, `run_owner`, `heartbeat_at` or `budget_tokens` directly. That would skip the claim and allow refilling a budget, which breaks the checkpoint invariants. Every legitimate change already has an RPC:
- `kami_cancel`
- `kami_reopen`
- `kami_answer`
- `kami_unanswer`
- `kami_extend`

No client code calls `api.db.update('kami_jobs')`.

## Visible failure
When a job of yours is pending or running with no tick for 10 minutes, Variables › Kami shows:
- **"Waiting for the worker — no tick yet…"**
- the `problems` from `?health=1` (for example: not deployed, secret not set, no tick ever, paused)
- a **Run one tick now** button
