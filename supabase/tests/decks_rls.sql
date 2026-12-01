-- Checks who can do what with saved decks (supabase/migrations/20261130120000_saved_decks.sql), the way the API runs
-- it: each statement as the anon or authenticated role, with a signed-in user's id in the JWT claims, under row-level
-- security. It runs in one transaction that is rolled back, so it leaves nothing behind.
-- Run it with scripts/check-pool-rls.sh. Any failed check stops it with "FAILED: <what>".

\set ON_ERROR_STOP on
begin;

create schema rls_test;
grant usage on schema rls_test to anon, authenticated;

-- True if the statement was refused (its effects are then rolled back); any other error is raised.
create function rls_test.fails(q text) returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when insufficient_privilege or check_violation or unique_violation or not_null_violation
            or foreign_key_violation or raise_exception then
  return true;
end $$;

create function rls_test.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;

-- The error code a statement fails with, or null if it succeeds (its effects then kept).
create function rls_test.sqlstate(q text) returns text language plpgsql as $$
begin
  execute q;
  return null;
exception when others then
  return sqlstate;
end $$;

create function rls_test.n(q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  execute format('select count(*) from (%s) q', q) into c;
  return c;
end $$;

create function rls_test.act(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when uid is null then '' else json_build_object('sub', uid, 'role', 'authenticated')::text end, true);
  if uid is null then execute 'set local role anon'; else execute 'set local role authenticated'; end if;
end $$;
grant execute on all functions in schema rls_test to anon, authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'alice@example.test'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@example.test');

-- ---------- anon ----------
select rls_test.act(null);
select rls_test.check(rls_test.fails('select * from public.decks'), 'anon cannot read decks');
select rls_test.check(rls_test.fails($q$insert into public.decks (user_id, name, list) values ('00000000-0000-0000-0000-00000000000a', 'x', 'y')$q$), 'anon cannot add a deck');
reset role;

-- ---------- Alice saves, updates and reads her decks ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(not rls_test.fails($q$insert into public.decks (name, list) values ('Gardevoir', '4 Ralts SVI 84')$q$), 'a player can save a deck');
select rls_test.check(not rls_test.fails($q$insert into public.decks (name, list) values ('Gardevoir', '3 Ralts SVI 84') on conflict (user_id, name) do update set list = excluded.list$q$), 'saving under the same name updates the deck');
select rls_test.check((select list from public.decks where name = 'Gardevoir') = '3 Ralts SVI 84', 'the update replaced the list');
select rls_test.check(rls_test.fails($q$insert into public.decks (user_id, name, list) values ('00000000-0000-0000-0000-00000000000b', 'Planted', 'x')$q$), 'a player cannot save a deck as someone else');
select rls_test.check(rls_test.fails($q$insert into public.decks (name, list) values ('', 'x')$q$), 'a deck needs a name');
select rls_test.check(rls_test.fails($q$insert into public.decks (name, list) values (' padded ', 'x')$q$), 'a deck name has no spaces at its ends');
select rls_test.check(rls_test.fails($q$insert into public.decks (name, list) values (repeat('n', 61), 'x')$q$), 'a deck name is at most 60 characters');
select rls_test.check(rls_test.fails($q$insert into public.decks (name, list) values ('Empty', '')$q$), 'a deck needs a list');
select rls_test.check(rls_test.fails($q$insert into public.decks (name, list) values ('Huge', repeat('x', 20001))$q$), 'a deck list is at most 20,000 bytes');
reset role;

-- ---------- Bob sees and changes only his own ----------
select rls_test.act('00000000-0000-0000-0000-00000000000b');
select rls_test.check(rls_test.n('select * from public.decks') = 0, 'a player cannot read another player''s decks');
update public.decks set list = 'stolen';
delete from public.decks;
reset role;
select rls_test.check((select list from public.decks where user_id = '00000000-0000-0000-0000-00000000000a' and name = 'Gardevoir') = '3 Ralts SVI 84',
  'a player cannot change or delete another player''s decks');

-- ---------- At most 100 decks, and a full account can still update one ----------
select rls_test.act('00000000-0000-0000-0000-00000000000b');
insert into public.decks (name, list) select 'Deck ' || i, 'list' from generate_series(1, 100) i;
select rls_test.check(rls_test.fails($q$insert into public.decks (name, list) values ('Deck 101', 'list')$q$), 'at most 100 decks');
select rls_test.check(not rls_test.fails($q$insert into public.decks (name, list) values ('Deck 7', 'new list') on conflict (user_id, name) do update set list = excluded.list$q$), 'a player at the limit can still update a deck');
delete from public.decks where name = 'Deck 1';
select rls_test.check(not rls_test.fails($q$insert into public.decks (name, list) values ('Deck 101', 'list')$q$), 'deleting a deck frees a place');
select rls_test.check(rls_test.fails('select public.decks_before_insert()'), 'players cannot call the trigger function');
reset role;

-- Bob is at the limit with no deck named Lugia. Alice saving one as Bob is refused by row-level security, the same as
-- for a name he has, so the error can't tell her which names he has or how many decks.
delete from public.decks where user_id = '00000000-0000-0000-0000-00000000000b' and name = 'Deck 101';
insert into public.decks (user_id, name, list) values ('00000000-0000-0000-0000-00000000000b', 'Deck 101', 'list');
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(rls_test.sqlstate($q$insert into public.decks (user_id, name, list) values ('00000000-0000-0000-0000-00000000000b', 'Lugia', 'x')$q$) = '42501',
  'saving as another player at their limit is refused by row-level security, not the limit');
select rls_test.check(rls_test.sqlstate($q$insert into public.decks (user_id, name, list) values ('00000000-0000-0000-0000-00000000000b', 'Deck 7', 'x')$q$) = '42501',
  'saving as another player under a name they have is refused the same way');
reset role;

-- Deleting an account deletes its decks.
delete from auth.users where id = '00000000-0000-0000-0000-00000000000b';
select rls_test.check(rls_test.n($q$select * from public.decks where user_id = '00000000-0000-0000-0000-00000000000b'$q$) = 0, 'deleting an account deletes its decks');

select 'All saved deck access checks passed.' as result;
rollback;
