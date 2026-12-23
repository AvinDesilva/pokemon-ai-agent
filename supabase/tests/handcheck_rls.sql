-- Checks who can do what with the hand-check (supabase/migrations/20261223120000_handcheck.sql), the way the API runs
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
  ('00000000-0000-0000-0000-00000000000b', 'bob@example.test'),
  ('00000000-0000-0000-0000-0000000000ad', 'handcheck-admin@example.test');
insert into public.admins (user_id) values ('00000000-0000-0000-0000-0000000000ad');

-- ---------- anon ----------
select rls_test.act(null);
select rls_test.check(rls_test.fails('select * from public.handcheck_turns'), 'anon cannot read the turns');
select rls_test.check(rls_test.fails('select * from public.handcheck_answers'), 'anon cannot read answers');
select rls_test.check(rls_test.fails('select * from public.handcheck_reviewers'), 'anon cannot read reviewers');
reset role;

-- ---------- Only admins add, change and retire turns ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(rls_test.fails($q$insert into public.handcheck_turns (set_name, n, game, seq, log) values ('s', 1, 'g1', 4, 'log')$q$), 'a player cannot add a turn');
reset role;
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
select rls_test.check(not rls_test.fails($q$insert into public.handcheck_turns (id, set_name, n, game, seq, arch, log) values
  ('10000000-0000-0000-0000-000000000001', 'mistake-2026-12', 1, 'g1', 4, 'Absol', 'Player drew a card.'),
  ('10000000-0000-0000-0000-000000000002', 'mistake-2026-12', 2, 'g2', 9, 'Budew', 'Player drew a card.'),
  ('10000000-0000-0000-0000-000000000003', 'mistake-2026-12', 3, 'g3', 7, '', 'Player drew a card.')$q$), 'an admin can add turns');
select rls_test.check(rls_test.fails($q$insert into public.handcheck_turns (set_name, n, game, seq, log) values ('Bad Name', 1, 'g', 1, 'x')$q$), 'a set name is lower-case letters, digits and dashes');
select rls_test.check(rls_test.fails($q$insert into public.handcheck_turns (set_name, n, game, seq, log) values ('mistake-2026-12', 1, 'g9', 1, 'x')$q$), 'a set has one turn per number');
select rls_test.check(rls_test.fails($q$insert into public.handcheck_turns (set_name, n, game, seq, log) values ('mistake-2026-12', 9, 'g1', 4, 'x')$q$), 'a set has each turn once');
select rls_test.check(rls_test.fails($q$insert into public.handcheck_turns (set_name, n, game, seq, log) values ('mistake-2026-12', 9, 'g9', 1, '')$q$), 'a turn needs its game''s log');
select rls_test.check(not rls_test.fails($q$insert into public.handcheck_turns (set_name, n, game, seq, log) values ('mistake-2026-12', 1, 'g1', 4, 'x') on conflict (set_name, game, seq) do nothing$q$), 'adding a turn that is there already keeps it');
update public.handcheck_turns set active = false where n = 3;
reset role;

-- ---------- Players read the active turns and keep their own answers ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(rls_test.n('select * from public.handcheck_turns') = 2, 'a player reads only the active turns');
update public.handcheck_turns set log = 'changed';
delete from public.handcheck_turns;
reset role;
select rls_test.check(rls_test.n($q$select * from public.handcheck_turns where log = 'Player drew a card.'$q$) = 3, 'a player cannot change or delete turns');
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(not rls_test.fails($q$insert into public.handcheck_answers (turn_id, blind, engine, engine_version, ts) values ('10000000-0000-0000-0000-000000000001', 'Good', 'Mistake', 36, 1700000000000)$q$), 'a player can save a blind rating');
select rls_test.check(not rls_test.fails($q$insert into public.handcheck_answers (turn_id, blind, agree, note, engine, engine_version, ts) values ('10000000-0000-0000-0000-000000000001', 'Good', 'Disagree', 'Missed the KO', 'Mistake', 36, 1700000000001)
  on conflict (user_id, turn_id) do update set agree = excluded.agree, note = excluded.note, ts = excluded.ts$q$), 'a player can add whether they agree, and why');
select rls_test.check((select agree from public.handcheck_answers) = 'Disagree', 'the answer was saved');
select rls_test.check(rls_test.fails($q$update public.handcheck_answers set blind = 'Mistake'$q$), 'a blind rating is final');
select rls_test.check(rls_test.fails($q$update public.handcheck_answers set engine = 'Best'$q$), 'the engine rating it was given against is kept');
select rls_test.check(rls_test.fails($q$insert into public.handcheck_answers (turn_id, blind, engine, engine_version, ts) values ('10000000-0000-0000-0000-000000000003', 'Good', 'Mistake', 36, 1)$q$), 'a retired turn takes no answers');
select rls_test.check(rls_test.fails($q$insert into public.handcheck_answers (turn_id, blind, engine, engine_version, ts) values ('10000000-0000-0000-0000-000000000002', 'Great', 'Mistake', 36, 1)$q$), 'a rating is one of the labels');
select rls_test.check(rls_test.fails($q$insert into public.handcheck_answers (user_id, turn_id, blind, engine, engine_version, ts) values ('00000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000002', 'Good', 'Mistake', 36, 1)$q$), 'a player cannot answer as someone else');
select rls_test.check(not rls_test.fails($q$insert into public.handcheck_reviewers (name, level) values ('Ash', 'Casual')$q$), 'a player can give their name and level');
select rls_test.check(rls_test.fails($q$insert into public.handcheck_reviewers (user_id, name) values ('00000000-0000-0000-0000-00000000000b', 'Not Bob')$q$), 'a player cannot name someone else');
select rls_test.check(rls_test.fails($q$update public.handcheck_reviewers set level = 'World champion'$q$), 'a level is one of the listed ones');
reset role;

select rls_test.act('00000000-0000-0000-0000-00000000000b');
select rls_test.check(rls_test.n('select * from public.handcheck_answers') = 0, 'a player cannot read another player''s answers');
select rls_test.check(rls_test.n('select * from public.handcheck_reviewers') = 0, 'a player cannot read another player''s name');
update public.handcheck_answers set note = 'stolen';
update public.handcheck_reviewers set name = 'stolen';
select rls_test.check(rls_test.fails('delete from public.handcheck_answers'), 'players cannot delete answers');
select rls_test.check(not rls_test.fails($q$insert into public.handcheck_answers (turn_id, blind, engine, engine_version, ts) values ('10000000-0000-0000-0000-000000000001', 'Mistake', 'Mistake', 36, 1)$q$), 'another player answers the same turn');
reset role;
select rls_test.check((select note from public.handcheck_answers where user_id = '00000000-0000-0000-0000-00000000000a') = 'Missed the KO', 'a player cannot change another player''s answer');
select rls_test.check((select name from public.handcheck_reviewers where user_id = '00000000-0000-0000-0000-00000000000a') = 'Ash', 'a player cannot change another player''s name');

-- ---------- Admins read everyone's answers ----------
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
select rls_test.check(rls_test.n('select * from public.handcheck_answers') = 2, 'an admin reads every answer');
select rls_test.check(rls_test.n('select * from public.handcheck_reviewers') = 1, 'an admin reads every name');
select rls_test.check(rls_test.n('select * from public.handcheck_turns') = 3, 'an admin reads retired turns too');
select rls_test.check(rls_test.fails('select public.handcheck_answers_before_update()'), 'players cannot call the trigger function');
reset role;

-- Deleting a turn deletes its answers; deleting an account deletes its answers and name.
delete from auth.users where id = '00000000-0000-0000-0000-00000000000a';
select rls_test.check(rls_test.n($q$select * from public.handcheck_answers where user_id = '00000000-0000-0000-0000-00000000000a'$q$) = 0, 'deleting an account deletes its answers');
select rls_test.check(rls_test.n($q$select * from public.handcheck_reviewers where user_id = '00000000-0000-0000-0000-00000000000a'$q$) = 0, 'deleting an account deletes its name');
delete from public.handcheck_turns where id = '10000000-0000-0000-0000-000000000001';
select rls_test.check(rls_test.n('select * from public.handcheck_answers') = 0, 'deleting a turn deletes its answers');

select 'All hand-check access checks passed.' as result;
rollback;
