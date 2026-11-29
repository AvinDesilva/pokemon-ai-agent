-- A function the daily keep-alive job (.github/workflows/supabase-keep-alive.yml) calls through the API, so the
-- Free-plan project sees real database activity and isn't paused. It reads no table and returns only the time, so
-- letting anyone call it reveals nothing.

create function public.keep_alive()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$ select now() $$;

-- Supabase's default privileges already let anon and authenticated execute new functions in the public schema, so
-- this grant only states the intent. Revoking from `public` would not take that away. A function that must stay
-- private needs `revoke execute ... from anon, authenticated` explicitly.
grant execute on function public.keep_alive() to anon, authenticated;
