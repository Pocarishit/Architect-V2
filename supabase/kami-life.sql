-- Architect — Kami, Living Purpose · Phase 0: server life (2026-12-06)
-- Run once in Supabase → SQL Editor → New query → Run. Safe to re-run.
--
-- Kami keeps working with no browser open. A job is a unit of work (goal, acceptance, steps, why, predicted /
-- observed, artifacts, budget, owner). The worker (api/kami-worker.js, on a schedule) claims a job, runs ONE
-- step, checkpoints it and exits. A crash loses at most one step, never the job.
--
-- All §3.1 tables are created now so later phases don't need another migration. Phase 0 uses
-- kami_jobs, kami_steps, kami_memory, kami_runs and kami_control. kami_harness / kami_attempts / kami_wake are
-- empty until Phases 2–3.
--
-- Additions to the spec's §3.1 columns (needed for the unit of work in §2): kami_jobs.next_step, .why,
-- .artifacts, .run_owner, .harness_version, .report; kami_steps.why, .predicted, .observed, .status.

-- ─────────────────────────────────────────────── tables
create table if not exists public.kami_jobs (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  goal            text not null check (length(trim(goal)) > 0),
  acceptance      text not null check (length(trim(acceptance)) > 0),
  status          text not null default 'pending' check (status in ('pending','running','waiting','done','failed','cancelled')),
  priority        int  not null default 0,
  parent_job      uuid references public.kami_jobs (id) on delete set null,
  created_at      timestamptz not null default now(),
  started_at      timestamptz,
  heartbeat_at    timestamptz,
  next_wake_at    timestamptz,
  budget_tokens   int  not null default 80000 check (budget_tokens between 1000 and 2000000),
  spent_tokens    int  not null default 0,
  attempts        int  not null default 0,
  last_error      text,
  next_step       text,
  why             text,
  artifacts       jsonb not null default '[]'::jsonb,
  report          text,
  run_owner       text,
  harness_version text,
  max_steps       int  not null default 60 check (max_steps between 1 and 200),
  tz              text not null default 'UTC',
  fail_streak     int  not null default 0
);
-- re-run safety for tables created by an earlier copy of this file
alter table public.kami_jobs add column if not exists tz text not null default 'UTC';
alter table public.kami_jobs add column if not exists fail_streak int not null default 0;
create index if not exists kami_jobs_claim_idx on public.kami_jobs (status, priority desc, created_at);
create index if not exists kami_jobs_user_idx  on public.kami_jobs (user_id, created_at desc);

create table if not exists public.kami_steps (
  id          uuid primary key default gen_random_uuid(),
  job_id      uuid not null references public.kami_jobs (id) on delete cascade,
  idx         int  not null,
  intent      text not null default '',
  action_json jsonb not null default '{}'::jsonb,
  result_json jsonb,                       -- null = proposed but not yet carried out (resume re-runs the same action)
  status      text not null default 'proposed' check (status in ('proposed','done','failed','skipped')),
  why         text,
  predicted   text,
  observed    text,
  tokens      int not null default 0,
  ms          int not null default 0,
  created_at  timestamptz not null default now(),
  unique (job_id, idx)                     -- every step is idempotent and replayable
);

create table if not exists public.kami_memory (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  person      text not null default 'me',  -- whose memory (kami-mind keeps one per person in the Space)
  kind        text not null check (kind in ('trait','vital','day','month','pattern')),
  key         text not null,
  text        text not null,
  weight      real not null default 1,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  source_json jsonb not null default '{}'::jsonb,
  unique (user_id, person, kind, key)
);

create table if not exists public.kami_harness (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  block          text not null check (block in ('persona','actions','flow','retrieval','brief')),
  version        int  not null,
  text           text not null,
  status         text not null default 'candidate' check (status in ('candidate','live','retired')),
  parent_version int,
  created_at     timestamptz not null default now(),
  unique (user_id, block, version)
);

create table if not exists public.kami_attempts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  problem_key     text not null,
  rationale       text not null default '',
  edit_json       jsonb not null default '{}'::jsonb,
  predicted_json  jsonb not null default '{}'::jsonb,
  observed_json   jsonb,
  score_before    real,
  score_after     real,
  accepted        boolean,
  provenance_json jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

create table if not exists public.kami_runs (
  id              uuid primary key default gen_random_uuid(),
  job_id          uuid references public.kami_jobs (id) on delete cascade,
  harness_version text,
  outcome         text,
  score           real,
  notes           text,
  created_at      timestamptz not null default now()
);

create table if not exists public.kami_wake (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null unique default auth.uid() references auth.users (id) on delete cascade,
  next_wake_at  timestamptz,
  reason        text,
  budget_left   int,
  last_brief_at timestamptz
);

-- Kill switch: one row. paused = true stops every worker before it touches anything.
-- (The env flag KAMI_OFF=1 on Vercel does the same without SQL.)
create table if not exists public.kami_control (
  id         int primary key default 1 check (id = 1),
  paused     boolean not null default false,
  reason     text,
  updated_at timestamptz not null default now()
);
insert into public.kami_control (id) values (1) on conflict (id) do nothing;

-- ─────────────────────────────────────────────── access
-- Owners read their own Kami data and may commission / cancel / answer jobs. Only the worker
-- (service_role, which bypasses RLS) runs steps, writes results or edits the harness.
alter table public.kami_jobs     enable row level security;
alter table public.kami_steps    enable row level security;
alter table public.kami_memory   enable row level security;
alter table public.kami_harness  enable row level security;
alter table public.kami_attempts enable row level security;
alter table public.kami_runs     enable row level security;
alter table public.kami_wake     enable row level security;
alter table public.kami_control  enable row level security;

drop policy if exists "kami_jobs: owner reads"   on public.kami_jobs;
drop policy if exists "kami_jobs: owner creates" on public.kami_jobs;
create policy "kami_jobs: owner reads"   on public.kami_jobs for select to authenticated using (user_id = auth.uid());
create policy "kami_jobs: owner creates" on public.kami_jobs for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending' and spent_tokens = 0 and attempts = 0);
-- status changes from the browser go through kami_cancel / kami_answer below, never a raw update

drop policy if exists "kami_steps: owner reads" on public.kami_steps;
create policy "kami_steps: owner reads" on public.kami_steps for select to authenticated
  using (exists (select 1 from public.kami_jobs j where j.id = job_id and j.user_id = auth.uid()));

drop policy if exists "kami_memory: owner" on public.kami_memory;
create policy "kami_memory: owner" on public.kami_memory for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "kami_harness: owner reads"  on public.kami_harness;
drop policy if exists "kami_attempts: owner reads" on public.kami_attempts;
drop policy if exists "kami_runs: owner reads"     on public.kami_runs;
drop policy if exists "kami_wake: owner reads"     on public.kami_wake;
drop policy if exists "kami_control: read"         on public.kami_control;
create policy "kami_harness: owner reads"  on public.kami_harness  for select to authenticated using (user_id = auth.uid());
create policy "kami_attempts: owner reads" on public.kami_attempts for select to authenticated using (user_id = auth.uid());
create policy "kami_runs: owner reads"     on public.kami_runs     for select to authenticated
  using (exists (select 1 from public.kami_jobs j where j.id = job_id and j.user_id = auth.uid()));
create policy "kami_wake: owner reads"     on public.kami_wake     for select to authenticated using (user_id = auth.uid());
create policy "kami_control: read"         on public.kami_control  for select to authenticated using (true);

grant select, insert on public.kami_jobs to authenticated;
grant select on public.kami_steps, public.kami_harness, public.kami_attempts, public.kami_runs, public.kami_wake, public.kami_control to authenticated;
grant select, insert, update, delete on public.kami_memory to authenticated;

-- ─────────────────────────────────────────────── browser-side verbs
-- Cancel: a stop is real because the state lives here. The worker re-reads status before every write.
create or replace function public.kami_cancel(j uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.kami_jobs set status = 'cancelled', next_step = null
   where id = j and user_id = auth.uid() and status in ('pending','running','waiting');
  return found;
end $$;

-- Answer a job that is waiting on you: the answer becomes the next step (atomically numbered), and the job
-- goes back to pending so the next worker tick picks it up.
create or replace function public.kami_answer(j uuid, answer text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform 1 from public.kami_jobs where id = j and user_id = auth.uid() and status = 'waiting' for update;
  if not found then return false; end if;
  select coalesce(max(idx), -1) + 1 into n from public.kami_steps where job_id = j;
  insert into public.kami_steps (job_id, idx, intent, action_json, result_json, status, observed)
  values (j, n, 'answer', jsonb_build_object('do', 'answer'), jsonb_build_object('ok', true, 'text', left(answer, 4000)), 'done', left(answer, 4000));
  update public.kami_jobs set status = 'pending', next_step = 'Continue with the user''s answer', heartbeat_at = null where id = j;
  return true;
end $$;
-- Undo for a cancel: back to pending, unless it already finished.
create or replace function public.kami_reopen(j uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.kami_jobs set status = 'pending', heartbeat_at = null, next_wake_at = null
   where id = j and user_id = auth.uid() and status = 'cancelled';
  return found;
end $$;

-- Undo for an answer the worker hasn't read yet.
create or replace function public.kami_unanswer(j uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare last_idx int; last_intent text;
begin
  perform 1 from public.kami_jobs where id = j and user_id = auth.uid() and status = 'pending' for update;
  if not found then return false; end if;
  select idx, intent into last_idx, last_intent from public.kami_steps where job_id = j order by idx desc limit 1;
  if last_intent is distinct from 'answer' then return false; end if;
  delete from public.kami_steps where job_id = j and idx = last_idx;
  update public.kami_jobs set status = 'waiting' where id = j;
  return true;
end $$;

-- More budget for a job that stopped on its ceiling (negative = undo).
create or replace function public.kami_extend(j uuid, extra int)
returns int language plpgsql security definer set search_path = public as $$
declare b int;
begin
  update public.kami_jobs
     set budget_tokens = least(2000000, greatest(1000, budget_tokens + extra)),
         status = case when status = 'waiting' and extra > 0 and spent_tokens < budget_tokens + extra then 'pending' else status end
   where id = j and user_id = auth.uid() and status in ('pending','running','waiting')
  returning budget_tokens into b;
  return b;
end $$;

-- The browser keeps kami_memory in step with kami-mind (prefs stays the cache): the rows that came from the
-- mind are replaced in one go. Rows from other sources (the worker, later phases) are left alone.
create or replace function public.kami_memory_sync(rows jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then return 0; end if;
  delete from public.kami_memory where user_id = auth.uid() and source_json->>'from' = 'prefs.kamiMind';
  insert into public.kami_memory (user_id, person, kind, key, text, first_seen, last_seen, source_json)
  select auth.uid(), coalesce(x->>'person', 'me'), x->>'kind', x->>'key', left(x->>'text', 2000),
         coalesce(to_timestamp((x->>'at')::bigint / 1000.0), now()), now(), jsonb_build_object('from', 'prefs.kamiMind')
    from jsonb_array_elements(coalesce(rows, '[]'::jsonb)) x
   where x->>'kind' in ('trait','vital','day','month') and coalesce(x->>'key', '') <> '' and coalesce(x->>'text', '') <> ''
  on conflict (user_id, person, kind, key) do update set text = excluded.text, last_seen = now(), source_json = excluded.source_json;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function public.kami_cancel(uuid), public.kami_answer(uuid, text), public.kami_reopen(uuid),
  public.kami_unanswer(uuid), public.kami_extend(uuid, int), public.kami_memory_sync(jsonb) to authenticated;

-- ─────────────────────────────────────────────── worker-side (service_role only)
-- Claim: pending jobs, plus running jobs whose heartbeat is older than 90 s (the worker died mid-step).
-- SKIP LOCKED: two overlapping ticks never take the same job.
create or replace function public.kami_claim(n int default 5, owner text default 'worker')
returns setof public.kami_jobs language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.kami_control where id = 1 and paused) then return; end if;
  return query
  with picked as (
    select id from public.kami_jobs
     where (status = 'pending' and (next_wake_at is null or next_wake_at <= now()))
        or (status = 'running' and (heartbeat_at is null or heartbeat_at < now() - interval '90 seconds'))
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

-- A note in a Variables chat, written the way the app's own saves are: row locked, note added once (its id is
-- the idempotency key), data.rev bumped past any device's, updated_at moved. An open tab's next save then fails
-- its version check and merges (notes merge by id), and its 15 s poll adopts this copy. The 450 ms autosave
-- can't revert it.
-- If the chat doesn't exist it's created in the section named `section_name` (or the first section).
create or replace function public.kami_var_note(u uuid, entry_id text, entry_name text, section_name text, note jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  r record; d jsonb; ents jsonb; e jsonb; i int; found_i int := -1; sec text; nid text := note->>'id';
begin
  if nid is null then raise exception 'note needs an id'; end if;
  select * into r from public.architect_variables where user_id = u order by updated_at desc limit 1 for update;
  if not found then
    insert into public.architect_variables (user_id, data) values (u, jsonb_build_object('entries', '[]'::jsonb, 'sections', null, 'gone', '[]'::jsonb, 'rev', 0))
    returning * into r;
  end if;
  d := coalesce(r.data, '{}'::jsonb);
  ents := coalesce(d->'entries', '[]'::jsonb);
  for i in 0 .. jsonb_array_length(ents) - 1 loop
    if ents->i->>'id' = entry_id then found_i := i; exit; end if;
  end loop;
  if found_i < 0 and entry_name is not null then
    for i in 0 .. jsonb_array_length(ents) - 1 loop
      if lower(ents->i->>'name') = lower(entry_name) then found_i := i; exit; end if;
    end loop;
  end if;
  if found_i < 0 then
    select s->>'id' into sec from jsonb_array_elements(coalesce(d->'sections', '[]'::jsonb)) s
     where section_name is not null and lower(s->>'name') = lower(section_name) limit 1;
    if sec is null then select s->>'id' into sec from jsonb_array_elements(coalesce(d->'sections', '[]'::jsonb)) s limit 1; end if;
    e := jsonb_build_object('id', entry_id, 'section', sec, 'name', coalesce(entry_name, 'Kami'), 'photo', null,
                            'notes', '[]'::jsonb, 'at', (extract(epoch from now()) * 1000)::bigint, 'owner', 'kami');
    ents := ents || jsonb_build_array(e);
    found_i := jsonb_array_length(ents) - 1;
  end if;
  e := ents->found_i;
  -- idempotent: the same note id never lands twice (a retried step writes nothing new)
  if exists (select 1 from jsonb_array_elements(coalesce(e->'notes', '[]'::jsonb)) x where x->>'id' = nid) then
    return e->>'id';
  end if;
  -- the last 600 notes, as the app keeps them
  e := jsonb_set(e, '{notes}', (
    select coalesce(jsonb_agg(x order by ord), '[]'::jsonb) from (
      select x, ord from jsonb_array_elements(coalesce(e->'notes', '[]'::jsonb) || jsonb_build_array(note)) with ordinality t(x, ord)
      order by ord desc limit 600) s));
  ents := jsonb_set(ents, array[found_i::text], e);
  d := jsonb_set(d, '{entries}', ents);
  d := jsonb_set(d, '{rev}', to_jsonb(greatest(coalesce((d->>'rev')::numeric, 0) + 1, (extract(epoch from clock_timestamp()) * 1000)::bigint)));
  update public.architect_variables set data = d, updated_at = clock_timestamp() where id = r.id;
  return e->>'id';
end $$;

revoke all on function public.kami_claim(int, text) from public, anon, authenticated;
revoke all on function public.kami_var_note(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.kami_claim(int, text), public.kami_var_note(uuid, text, text, text, jsonb) to service_role;

-- ─────────────────────────────────────────────── migrate kami-mind (prefs) → kami_memory
-- One pass now. From here on the browser keeps both in step (kami-mind.js writes the table after each save);
-- the prefs copy stays as the cache.
insert into public.kami_memory (user_id, person, kind, key, text, first_seen, last_seen, source_json)
select p.user_id, pe.key, 'trait', coalesce(t->>'id', md5(t->>'t')), left(t->>'t', 600),
       coalesce(to_timestamp((t->>'at')::bigint / 1000.0), now()), now(), jsonb_build_object('from', 'prefs.kamiMind')
  from public.architect_prefs p,
       jsonb_each(coalesce(p.data->'kamiMind'->'people', '{}'::jsonb)) pe,
       jsonb_array_elements(coalesce(pe.value->'traits', '[]'::jsonb)) t
 where t->>'t' is not null
on conflict (user_id, person, kind, key) do nothing;

insert into public.kami_memory (user_id, person, kind, key, text, first_seen, last_seen, source_json)
select p.user_id, pe.key, 'vital', coalesce(t->>'id', md5(t->>'t')), left(t->>'t', 600),
       coalesce(to_timestamp((t->>'at')::bigint / 1000.0), now()), now(), jsonb_build_object('from', 'prefs.kamiMind')
  from public.architect_prefs p,
       jsonb_each(coalesce(p.data->'kamiMind'->'people', '{}'::jsonb)) pe,
       jsonb_array_elements(coalesce(pe.value->'vital', '[]'::jsonb)) t
 where t->>'t' is not null
on conflict (user_id, person, kind, key) do nothing;

insert into public.kami_memory (user_id, person, kind, key, text, source_json)
select p.user_id, pe.key, 'day', dd.key,
       left(concat_ws(' · ', 'Path — ' || (dd.value->>'path'), 'With you — ' || (dd.value->>'talk'), 'Voice Chat — ' || (dd.value->>'voice')), 1200),
       jsonb_build_object('from', 'prefs.kamiMind')
  from public.architect_prefs p,
       jsonb_each(coalesce(p.data->'kamiMind'->'people', '{}'::jsonb)) pe,
       jsonb_each(coalesce(pe.value->'days', '{}'::jsonb)) dd
 where jsonb_typeof(dd.value) = 'object'
on conflict (user_id, person, kind, key) do nothing;

insert into public.kami_memory (user_id, person, kind, key, text, source_json)
select p.user_id, pe.key, 'month', mm.key, left(mm.value #>> '{}', 2000), jsonb_build_object('from', 'prefs.kamiMind')
  from public.architect_prefs p,
       jsonb_each(coalesce(p.data->'kamiMind'->'people', '{}'::jsonb)) pe,
       jsonb_each(coalesce(pe.value->'months', '{}'::jsonb)) mm
 where jsonb_typeof(mm.value) = 'string'
on conflict (user_id, person, kind, key) do nothing;

-- ─────────────────────────────────────────────── the schedule — SUPERSEDED: use supabase/kami-life-dec07.sql §4
-- (reads the secret from Vault; the worker accepts Bearer, x-cron-secret or ?secret=). Kept for reference:
-- Option A (any Supabase plan): pg_cron + pg_net call the worker every 2 minutes. Enable both extensions in
-- Database → Extensions first, put your site and CRON_SECRET in, then run:
--
--   select cron.schedule('kami-worker', '*/2 * * * *', $$
--     select net.http_get(
--       url     := 'https://architect-compass.vercel.app/api/kami-worker',
--       headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET'),
--       timeout_milliseconds := 60000);
--   $$);
--
-- To stop it: select cron.unschedule('kami-worker');   (or: update kami_control set paused = true;)
