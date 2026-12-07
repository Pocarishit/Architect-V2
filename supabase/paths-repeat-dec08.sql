-- Dec 8 — recurring Path tasks. Safe to re-run.
-- repeat:  weekday bitmask (1=Sun, 2=Mon, 4=Tue, 8=Wed, 16=Thu, 32=Fri, 64=Sat; 127 = every day). null = normal task.
-- done_on: the day a recurring task was last ticked (so it unchecks on its next repeat day).
alter table public.path_tasks add column if not exists repeat smallint;
alter table public.path_tasks add column if not exists done_on date;
notify pgrst, 'reload schema';
