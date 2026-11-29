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

revoke execute on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;
