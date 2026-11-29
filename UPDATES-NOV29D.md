# Nov 29d: blank screen when Supabase is slow

Copy `js/data/supabase.js` and `sw.js` over the repo and push. sw.js version: architect-shell-2026-11-29d.

- A failed login refresh now waits 5 s, then 10, 20, 40 and up to 60 s before trying again. Before this, every request on every device retried at once, which kept a slow Supabase project overloaded.
- A refresh that hangs gives up after 10 s.
- The app opens after 8 s at most, even while Supabase is slow, instead of staying on a blank screen.
