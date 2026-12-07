-- ARCHITECT — Kami's server life, Dec 7 patch. Run AFTER kami-life.sql. Safe to re-run.
-- Adds: a last-tick stamp (so "cron never ran" is visible), a per-user claim for the manual tick, and a schedule
-- that reads CRON_SECRET from Supabase Vault (so the secret is never pasted into the cron command).

-- 1. last tick ─────────────────────────────────────────────────────────────────────────────────────────────
alter table public.kami_control add column if not exists last_tick_at  timestamptz;
alter table public.kami_control add column if not exists last_tick_via text;

-- 2. claim only one user's jobs (manual tick: POST /api/kami-worker?mine=1) ──────────────────────────────────
create or replace function public.kami_claim_user(u uuid, n int default 4, owner text default 'manual')
returns setof public.kami_jobs language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.kami_control where id = 1 and paused) then return; end if;
  return query
  with picked as (
    select id from public.kami_jobs
     where user_id = u
       and ((status = 'pending' and (next_wake_at is null or next_wake_at <= now()))
         or (status = 'running' and (heartbeat_at is null or heartbeat_at < now() - interval '90 seconds')))
     order by priority desc, created_at
     limit greatest(1, least(n, 20))
     for update skip locked
  )
  update public.kami_jobs k
     set status = 'running', heartbeat_at = now(), started_at = coalesce(k.started_at, now()),
         attempts = k.attempts + 1, run_owner = owner
    from picked where k.id = picked.id
  returning k.*;
end $$;
revoke all on function public.kami_claim_user(uuid, int, text) from public, anon, authenticated;
grant execute on function public.kami_claim_user(uuid, int, text) to service_role;

-- 3. UPDATE on kami_jobs stays RPC-only, on purpose ───────────────────────────────────────────────────────
-- A table-wide UPDATE grant would let the browser set status / run_owner / heartbeat_at / spent_tokens /
-- budget_tokens directly — i.e. mark a job running without a claim, or refill its own budget — which breaks the
-- checkpoint invariants. Every legitimate change already has an RPC: kami_cancel, kami_reopen, kami_answer,
-- kami_unanswer, kami_extend. No client code calls api.db.update('kami_jobs').

-- 4. the schedule (needs pg_cron + pg_net: Database → Extensions → enable both) ──────────────────────────────
-- Step A — store the secret once (paste YOUR value; it must equal Vercel's CRON_SECRET exactly):
--   select vault.create_secret('PASTE_CRON_SECRET_HERE', 'kami_cron_secret');
--   -- to change it later: select vault.update_secret((select id from vault.secrets where name = 'kami_cron_secret'), 'NEW');
--
-- Step B — the schedule (contains no secret; safe to share):
--   select cron.schedule('kami-worker', '*/2 * * * *', $$
--     select net.http_post(
--       url     := 'https://architect-compass.vercel.app/api/kami-worker',
--       headers := jsonb_build_object(
--                    'Content-Type', 'application/json',
--                    'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'kami_cron_secret')),
--       body    := '{}'::jsonb,
--       timeout_milliseconds := 60000);
--   $$);
--
-- Check it:
--   select jobid, schedule, active, command from cron.job;
--   select status_code, left(content, 300) as content, created from net._http_response order by id desc limit 5;
--   select last_tick_at, last_tick_via from public.kami_control;
-- Stop it:  select cron.unschedule('kami-worker');   (or: update public.kami_control set paused = true;)
