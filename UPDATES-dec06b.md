# Dec 6 (b) — Kami, Living Purpose · Phase 0: server life

This builds **Phase 0 only** (spec §8). Phases 1–4 (Blueprint, self-improvement, dreaming and the brief, the body)
each wait until the phase before them has passed its acceptance test in your deployment. That's the spec's own
rule, and Phase 0 can't be "passed" from here, because it needs your Supabase and Vercel.

Push on top of today's Dec 6 update. It's 10 files; 3 are new: `supabase/kami-life.sql`, `api/kami-worker.js`
and `js/ai/kami-jobs.js`. Kami's settings should show build **2026-12-06b**.

## What it does
- **Commission.** Ask Kami for something bigger than one reply, and give him a check for when it's done. He
  commissions it: `commission {goal, acceptance, budget}`. With no observable acceptance he asks for one first
  (spec §2: no acceptance means it isn't assignable yet).
- **Server life.** Every 2 minutes a worker claims jobs and runs **one step** of each. It checkpoints the step
  and exits. A job advances with your laptop closed.
- **Checkpoints.** Each step is written as `proposed` before it runs, with `unique(job_id, idx)`. Each write uses
  an id derived from the job and the step. A tick that dies mid-step is picked up 90 s later, and the same step
  is re-run without asking the model again. So a crash loses one step, and no step runs twice.
- **The chat shows it.** These arrive as bubbles from "Kami" in **Variables › Kami** (the hub entry
  `81dea119-…`; it's created in your `Kami` section if it's missing):
  - "On it"
  - his notes
  - progress every 10 steps
  - questions
  - the closing report, with what he made
- **Control.** Tell Kami to stop a job (`cancel_job`), answer one that's waiting (`answer_job`), or give it more
  budget (`extend_job`). Each of these and `commission` has an Undo (reopen, un-answer, take the budget back).
  Kami's prompt lists the jobs in flight.
- **Memory.** kami-mind's traits, vital facts, days and months are migrated into `kami_memory`, and the browser
  keeps the table in step after every save. The prefs copy stays as the cache.

## Invariants (spec §0)
1. **Fleeting Moments:** the worker has no verb that touches them.
2. **Deletes:** any delete becomes a question to you and moves the job to `waiting`.
3. **Writes:** they go through the app's own tables. Variables changes go through `kami_var_note`, which locks
   the row, adds the note once, bumps `data.rev` and moves `updated_at`. In-app actions keep their Undo.
4. **Reports:** the closing report quotes what the step results show. Done and failed are kept apart.
5. **No revert window:** an open tab's save checks `updated_at`. After a Kami write that check fails, and the tab
   merges, keeping notes by id, instead of overwriting. Its 15 s poll then adopts Kami's copy. This is tested.

## Ship order
1. **Supabase → SQL Editor → run `supabase/kami-life.sql`.** Safe to re-run.
2. **Vercel → Settings → Environment Variables**, then redeploy:
   - `SUPABASE_SERVICE_ROLE_KEY`: Supabase → Project Settings → API Keys → the *secret* / service_role key.
     Server only; never put it in `config.js`.
   - `CRON_SECRET`: any long random string.
3. **Push the files** below.
4. **Schedule the worker.** Vercel's free plan only allows a daily cron, and a more frequent one fails the
   deploy, so the schedule runs from Supabase:
   - Database → Extensions → enable `pg_cron` and `pg_net`.
   - Then run the `cron.schedule('kami-worker', '*/2 * * * *', …)` block at the bottom of `kami-life.sql`, with
     your site URL and `CRON_SECRET` filled in.
   - (On Vercel Pro you could use a `crons` entry in `vercel.json` instead.)
5. **Keys sync.** Kami → Settings → make sure keys sync to your account. The worker uses the same five key slots,
   read from your prefs row.

**Kill switch:** `update kami_control set paused = true;` stops it immediately. Or set `KAMI_OFF=1` on Vercel.

## Files
| Path | Change |
|---|---|
| `supabase/kami-life.sql` | New. All §3.1 tables, RLS, claim / cancel / answer / reopen / extend, `kami_var_note`, memory migration + sync, kill switch, schedule snippet. |
| `api/kami-worker.js` | New. The scheduled worker: claim → one checkpointed step → exit. |
| `js/ai/kami-jobs.js` | New. Commission / cancel / answer / extend, jobs in Kami's prompt, the memory mirror. |
| `js/ai/kami-hands.js` | 4 new actions plus their lines in `ACTIONS_PROMPT`. Nothing renamed or dropped. |
| `js/ai/kami-brain.js` | `systemPrompt()` includes the jobs in flight. |
| `js/ai/kami-mind.js` | After each save, mirrors into `kami_memory`. |
| `js/ai/kami.js` | Refreshes the job list before answering. Build → 2026-12-06b. |
| `js/data/catalogue.js` | Updates Catalogue entry. |
| `sw.js` | Caches `kami-jobs.js`; shell → 2026-12-06b. |
| `UPDATES-dec06b.md` | This note. |

## Where it differs from the spec (said, not silently picked)
- **Scheduler:** §3.2 says "Vercel cron, or a Supabase edge function on cron". It's **pg_cron + pg_net calling the
  Vercel function**, because Vercel Hobby can't run more often than daily.
- **Extra columns:** the unit of work (§2) needed fields §3.1 doesn't list:
  - `kami_jobs`: `next_step`, `why`, `artifacts`, `report`, `run_owner`, `harness_version`, `max_steps`, `tz`,
    `fail_streak`
  - `kami_steps`: `why`, `predicted`, `observed`, `status`
  - `kami_memory`: `person`, because kami-mind keeps one memory per person in the Space
  - a `kami_control` table for the kill switch
- **Harness:** `kami_harness` is created but empty. The worker uses the built-in harness (`kami-harness.js`) and
  records `builtin-2026-12-06` on each job. It reads `live` blocks if any exist. Versioning and promotion are
  Phase 2.
- **Server verbs** (deliberately small, read-mostly): `read_path`, `read_vars`, `read_memory`, `think`
  (+ artifact), `add_task`, `note`, `ask`, `finish`. The browser's full hands (boards, radio, chats…) aren't on
  the server yet.

## Verified here vs. not
**Tested here.** I ran `kami-life.sql` on Postgres 16 with Supabase-style roles and RLS stubs. It ran twice
cleanly. Then I ran the real worker code against it through a PostgREST stand-in, with a scripted stand-in
model:
- A 40-step job finished with 4 injected crashes, two overlapping workers each tick, and a stale tab trying to
  save.
- The model was asked exactly once per step. There were no duplicate tasks or notes, and the steps were
  contiguous.
- The stale tab's save was refused.
- Also passed: ask → wait → answer, delete → question, cancel / reopen, kill switch, budget ceiling, the memory
  migration and sync, and RLS (the browser can't set a job running or done).
- The app loads with the new modules, and the endpoint refuses a wrong secret.

**Not tested.**
- Real Supabase (its actual PostgREST, pg_cron, pg_net).
- Vercel's bundling of `api/kami-worker.js` and its import of `js/ai/kami-harness.js`.
- Calls to real model providers: request shapes are written from each provider's API and not run against a
  live key.

**Phase 0 acceptance is not yet passed.** Run the real test: commission a 40-step job, close the laptop, reopen
in
20 minutes. The job has advanced, `select job_id, idx, count(*) from kami_steps group by 1,2 having count(*) > 1`
returns nothing, and Variables › Kami shows what it did.
