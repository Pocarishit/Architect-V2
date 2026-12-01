-- Architect — fast saves (Dec 1k)
-- Run once in Supabase -> SQL Editor -> New query -> Run. Safe to re-run.
--
-- Before: every save uploaded the WHOLE board (every object) and the WHOLE Variables copy (every chat and
-- note). Big boards took seconds, could hit Supabase's time limit, and when two people edited the same
-- board at once the later full upload wiped out the other person's objects.
-- After: the app sends only what changed (objects added, changed or deleted). The server folds it into the
-- current copy, so two people's edits both survive.
-- Both functions run as the signed-in user (security invoker): the same row rules apply as before.

-- ─── Blueprints ───────────────────────────────────────────────────────────────────────────────
-- up:   objects added or changed (whole objects, matched by id)
-- del:  ids of objects deleted
-- ids:  the full stacking order, only when it changed (null = keep the server's order; new ones go on top)
-- prev: the card preview, sent now and then (null = keep)
create or replace function public.blueprint_patch(b uuid, up jsonb default '[]'::jsonb, del text[] default '{}', ids text[] default null, prev jsonb default null)
returns timestamptz
language plpgsql
security invoker
set search_path = public
as $$
declare
  ts timestamptz := now();
  n int;
begin
  -- one save at a time per board, so two people's patches never read the same old copy
  perform 1 from public.blueprints where id = b for update;
  if not found then raise exception 'Board not found or no access' using errcode = '42501'; end if;

  with cur as (
    select e, ord from public.blueprints bp,
      jsonb_array_elements(coalesce(bp.data -> 'elements', '[]'::jsonb)) with ordinality t(e, ord)
    where bp.id = b
  ),
  upd as (
    select e, ord from jsonb_array_elements(coalesce(up, '[]'::jsonb)) with ordinality u(e, ord)
    where e ? 'id'
  ),
  merged as (
    select coalesce(u.e, c.e) as e,
           coalesce(c.e ->> 'id', u.e ->> 'id') as id,
           coalesce(c.ord, 1000000000 + u.ord) as k0
    from cur c full join upd u on (c.e ->> 'id') = (u.e ->> 'id')
  ),
  ordered as (
    select m.e, case when o.pos is not null then o.pos else 2000000000 + m.k0 end as k
    from merged m
    left join unnest(ids) with ordinality o(id, pos) on o.id = m.id
    where not (m.id = any (coalesce(del, '{}')))
  )
  update public.blueprints bp
     set data = jsonb_set(coalesce(bp.data, '{"v":1}'::jsonb), '{elements}', coalesce((select jsonb_agg(e order by k) from ordered), '[]'::jsonb)),
         preview = coalesce(prev, bp.preview),
         updated_at = ts
   where bp.id = b;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Board not found or no access' using errcode = '42501'; end if;
  return ts;
end;
$$;
grant execute on function public.blueprint_patch(uuid, jsonb, text[], text[], jsonb) to authenticated;

-- ─── Variables ────────────────────────────────────────────────────────────────────────────────
-- keys:   top-level parts that changed (sections, ideas, gone, …) — replaced whole
-- ent_up: chats/variables added or changed (matched by id); ent_del: ids removed; ent_ids: order when it changed
-- expect: the version this device last saw. If the account has moved on (another device saved), nothing is
--         written and null comes back — the app then does its full merge, as before.
create or replace function public.myvars_patch(r uuid, expect timestamptz, keys jsonb default '{}'::jsonb, ent_up jsonb default '[]'::jsonb, ent_del text[] default '{}', ent_ids text[] default null)
returns timestamptz
language plpgsql
security invoker
set search_path = public
as $$
declare
  ts timestamptz := now();
  cur_ts timestamptz;
begin
  select updated_at into cur_ts from public.architect_variables where id = r for update;
  if not found then raise exception 'Variables row not found or no access' using errcode = '42501'; end if;
  if expect is not null and cur_ts is distinct from expect then return null; end if;

  with cur as (
    select e, ord from public.architect_variables v,
      jsonb_array_elements(coalesce(v.data -> 'entries', '[]'::jsonb)) with ordinality t(e, ord)
    where v.id = r
  ),
  upd as (
    select e, ord from jsonb_array_elements(coalesce(ent_up, '[]'::jsonb)) with ordinality u(e, ord)
    where e ? 'id'
  ),
  merged as (
    select coalesce(u.e, c.e) as e,
           coalesce(c.e ->> 'id', u.e ->> 'id') as id,
           coalesce(c.ord, 1000000000 + u.ord) as k0
    from cur c full join upd u on (c.e ->> 'id') = (u.e ->> 'id')
  ),
  ordered as (
    select m.e, case when o.pos is not null then o.pos else 2000000000 + m.k0 end as k
    from merged m
    left join unnest(ent_ids) with ordinality o(id, pos) on o.id = m.id
    where not (m.id = any (coalesce(ent_del, '{}')))
  )
  update public.architect_variables v
     set data = (coalesce(v.data, '{}'::jsonb) || (coalesce(keys, '{}'::jsonb) - 'entries'))
                || jsonb_build_object('entries', coalesce((select jsonb_agg(e order by k) from ordered), '[]'::jsonb)),
         updated_at = ts
   where v.id = r;
  return ts;
end;
$$;
grant execute on function public.myvars_patch(uuid, timestamptz, jsonb, jsonb, text[], text[]) to authenticated;
