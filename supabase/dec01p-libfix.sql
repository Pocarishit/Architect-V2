-- Architect — Library rows: write permission fix (Dec 1p)
-- Run once in Supabase -> SQL Editor -> New query -> Run. Safe to re-run. Run after dec01-libsplit.sql.
-- Writing a Library now checks access itself (your own Variables, or a shared category you own or are in)
-- instead of going through the table's row rules, which were refusing some writes.
create or replace function public.var_lib_put(k text, e text, d jsonb, hh text)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare ts timestamptz;
begin
  if auth.uid() is null or not public.var_lib_can(k) then
    raise exception 'No access to this Library (%)', k using errcode = 'P0403';
  end if;
  insert into public.architect_var_libs (owner_key, entry_id, data, h, user_id, updated_at)
  values (k, e, d, hh, auth.uid(), now())
  on conflict (owner_key, entry_id) do update set data = excluded.data, h = excluded.h, user_id = auth.uid(), updated_at = now()
  returning updated_at into ts;
  return ts;
end;
$$;
revoke all on function public.var_lib_put(text, text, jsonb, text) from public, anon;
grant execute on function public.var_lib_put(text, text, jsonb, text) to authenticated;
