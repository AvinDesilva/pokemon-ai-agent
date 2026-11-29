-- Checks who can do what in the training pool (supabase/migrations/20261130120000_training_pool.sql), the way the API
-- runs it: each statement as the anon or authenticated role, with a signed-in user's id in the JWT claims, under
-- row-level security. It runs in one transaction that is rolled back, so it leaves nothing behind.
-- Run it with scripts/check-pool-rls.sh. Any failed check stops it with "FAILED: <what>".

\set ON_ERROR_STOP on
begin;

create schema rls_test;
grant usage on schema rls_test to anon, authenticated;

-- Run a statement; true if it was refused (its effects are rolled back either way: the block is a savepoint). Refused
-- means no privilege or a row-level security policy (42501), a broken constraint, or one of the triggers' own
-- exceptions (P0001). Any other error (a typo, a missing column) is raised, so a check can't pass by accident.
create function rls_test.fails(q text) returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when insufficient_privilege or check_violation or unique_violation or not_null_violation or raise_exception then
  return true;
end $$;

create function rls_test.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FAILED: %', what; end if;
end $$;

-- The number of rows a query returns.
create function rls_test.n(q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  execute format('select count(*) from (%s) q', q) into c;
  return c;
end $$;

grant execute on all functions in schema rls_test to anon, authenticated;

-- Act as a signed-in player (uid), or as anon (null). Only for the rest of the transaction.
create function rls_test.act(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when uid is null then '' else json_build_object('sub', uid, 'role', 'authenticated')::text end, true);
  if uid is null then execute 'set local role anon'; else execute 'set local role authenticated'; end if;
end $$;
grant execute on function rls_test.act(uuid) to anon, authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'alice@example.test'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@example.test'),
  ('00000000-0000-0000-0000-0000000000ad', 'admin@example.test');
insert into public.admins (user_id) values ('00000000-0000-0000-0000-0000000000ad');

-- ---------- anon ----------
select rls_test.act(null);
select rls_test.check(rls_test.fails('select * from public.pool_games'), 'anon cannot read shared games');
select rls_test.check(rls_test.fails('select * from public.gold_games'), 'anon cannot read gold games');
select rls_test.check(rls_test.fails('select public.is_admin()'), 'anon cannot call is_admin');
select rls_test.check(rls_test.fails($q$insert into public.pool_games (log, consent_at, consent_version) values ('x', now(), 1)$q$), 'anon cannot share a game');
reset role;

-- ---------- Sharing ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(not public.is_admin(), 'a player is not an admin');
-- The client can't choose its status, keys or check fields: the trigger sets them.
insert into public.pool_games (id, log, consent_at, consent_version, status, reason, game_key, side_key, checked_version)
  values ('10000000-0000-0000-0000-000000000001', E'Turn # 1 - PlayerMe''s Turn\r\nPlayerMe drew a card.\nPlayerOpp drew a card.', now(), 1, 'approved', 'trust me', 'k', 'k', 99);
select rls_test.check((select status = 'pending' and reason is null and checked_version is null from public.pool_games where id = '10000000-0000-0000-0000-000000000001'), 'a new shared game is pending, whatever the client sent');
select rls_test.check((select game_key = encode(sha256(convert_to(E'Turn # 1 - Player''s Turn\nPlayer drew a card.\nPlayer drew a card.', 'UTF8')), 'hex') from public.pool_games where id = '10000000-0000-0000-0000-000000000001'), 'game_key is the hash of the log with line endings normalised and both names blanked');
select rls_test.check(rls_test.fails($q$insert into public.pool_games (user_id, log, consent_at, consent_version) values ('00000000-0000-0000-0000-00000000000b', 'y', now(), 1)$q$), 'a player cannot share a game as another player');
select rls_test.check(rls_test.fails($q$insert into public.pool_games (log, consent_version) values ('z', 1)$q$), 'a share needs consent');
select rls_test.check(rls_test.fails($q$insert into public.pool_games (log, consent_at, consent_version) values (repeat('x', 256001), now(), 1)$q$), 'a log over 256 KB is refused');
select rls_test.check(rls_test.fails(E'insert into public.pool_games (log, consent_at, consent_version) values (E''Turn # 1 - PlayerMe''''s Turn\\nPlayerMe drew a card.\\nPlayerOpp drew a card.'', now(), 1)'), 'the same game twice from one account is refused');
-- Labels: on the player's own pending game only, valid values only.
insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, at) values
  ('10000000-0000-0000-0000-000000000001', 1, 1, 'person', '', 'Good', 2, now()),
  ('10000000-0000-0000-0000-000000000001', 1, 1, 'ai', 'claude', 'Best', 3, now());
select rls_test.check(rls_test.fails($q$insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, at) values ('10000000-0000-0000-0000-000000000001', 2, 2, 'ai', 'Claude!', 'Good', 2, now())$q$), 'an AI model name must be plain lowercase');
select rls_test.check(rls_test.fails($q$insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, at) values ('10000000-0000-0000-0000-000000000001', 2, 2, 'person', 'x', 'Good', 2, now())$q$), 'a person label has no model');
select rls_test.check(rls_test.fails($q$insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, at) values ('10000000-0000-0000-0000-000000000001', 2, 2, 'person', '', 'Great', 2, now())$q$), 'labels must be one of the five');
select rls_test.check(rls_test.fails($q$insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, at) values ('10000000-0000-0000-0000-000000000001', 2, 2, 'person', '', 'Good', 0, now())$q$), 'confidence must be 1 to 3');
-- Status: never the player's to set.
update public.pool_games set status = 'approved' where id = '10000000-0000-0000-0000-000000000001';
select rls_test.check((select status from public.pool_games where id = '10000000-0000-0000-0000-000000000001') = 'pending', 'a player cannot approve their own game');
reset role;

-- The other player sees none of it, and can't add labels to it. The same game from their side shares its game_key.
select rls_test.act('00000000-0000-0000-0000-00000000000b');
select rls_test.check(rls_test.n('select * from public.pool_games') = 0, 'a player cannot read another player''s shared games');
select rls_test.check(rls_test.n('select * from public.pool_labels') = 0, 'a player cannot read another player''s labels');
select rls_test.check(rls_test.fails($q$insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, at) values ('10000000-0000-0000-0000-000000000001', 3, 3, 'person', '', 'Good', 2, now())$q$), 'a player cannot label another player''s shared game');
insert into public.pool_games (id, log, consent_at, consent_version) values
  ('10000000-0000-0000-0000-000000000002', E'Turn # 1 - PlayerOpp''s Turn\nPlayerOpp drew a card.\nPlayerMe drew a card.', now(), 1);
delete from public.pool_games where id = '10000000-0000-0000-0000-000000000001';
reset role;
select rls_test.check((select count(distinct game_key) = 1 and count(distinct side_key) = 2 from public.pool_games), 'the same game from the other side: same game_key, different side_key');
select rls_test.check((select count(*) = 2 from public.pool_games), 'a player cannot withdraw another player''s game');

-- ---------- Admins ----------
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
select rls_test.check(public.is_admin(), 'an admin is an admin');
select rls_test.check(rls_test.n('select * from public.pool_games') = 2, 'an admin reads every shared game');
update public.pool_games set status = 'held', reason = 'finish calibration' where id = '10000000-0000-0000-0000-000000000001';
select rls_test.check((select status = 'held' from public.pool_games where id = '10000000-0000-0000-0000-000000000001'), 'an admin sets a status');
select rls_test.check(rls_test.fails($q$update public.pool_games set log = 'changed' where id = '10000000-0000-0000-0000-000000000001'$q$), 'not even an admin can change a shared log');
select rls_test.check(rls_test.fails($q$update public.pool_games set game_key = 'x' where id = '10000000-0000-0000-0000-000000000001'$q$), 'nobody can change a game''s keys');
reset role;

-- Once the game isn't pending, its labels are fixed.
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(rls_test.fails($q$insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, at) values ('10000000-0000-0000-0000-000000000001', 4, 4, 'person', '', 'Good', 2, now())$q$), 'no new labels once a game has been checked');
reset role;

-- ---------- The gold set ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(rls_test.fails($q$insert into public.gold_games (log) values ('g')$q$), 'a player cannot add gold games');
reset role;
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
insert into public.gold_games (id, log, note) values ('20000000-0000-0000-0000-000000000001', 'gold log', 'T1 was the mistake'), ('20000000-0000-0000-0000-000000000002', 'retired log', null);
update public.gold_games set active = false where id = '20000000-0000-0000-0000-000000000002';
insert into public.gold_labels (gold_game_id, seq, turn, label, confidence) values ('20000000-0000-0000-0000-000000000001', 1, 1, 'Mistake', 3);
select rls_test.check(rls_test.fails($q$insert into public.gold_labels (gold_game_id, seq, turn, label, confidence, labeled_by) values ('20000000-0000-0000-0000-000000000001', 2, 2, 'Good', 3, '00000000-0000-0000-0000-00000000000a')$q$), 'an admin labels gold turns only as themselves');
reset role;
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(rls_test.n('select id, log, deck, active, created_at from public.gold_games') = 1, 'a player reads active gold games only');
select rls_test.check(rls_test.fails('select note from public.gold_games'), 'a player cannot read an admin''s note on a gold game');
select rls_test.check(rls_test.fails('select added_by from public.gold_games'), 'a player cannot see which admin added a gold game');
select rls_test.check(rls_test.n('select * from public.admin_gold_games()') = 0, 'the admin gold list is empty for players');
select rls_test.check(rls_test.n('select * from public.gold_labels') = 0, 'a player cannot read the gold answers');
insert into public.calibration_labels (gold_game_id, seq, turn, kind, model, label, confidence) values ('20000000-0000-0000-0000-000000000001', 1, 1, 'person', '', 'Good', 2);
select rls_test.check(rls_test.fails($q$update public.calibration_labels set label = 'Mistake'$q$), 'a calibration answer is final');
select rls_test.check(rls_test.fails($q$insert into public.calibration_labels (gold_game_id, seq, turn, kind, model, label, confidence) values ('20000000-0000-0000-0000-000000000002', 1, 1, 'person', '', 'Good', 2)$q$), 'no calibration on a retired gold game');
select rls_test.check(rls_test.fails($q$insert into public.calibration_labels (user_id, gold_game_id, seq, turn, kind, model, label, confidence) values ('00000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-000000000001', 2, 2, 'person', '', 'Good', 2)$q$), 'a player cannot answer calibration as another player');
-- AI models: at most 3 names per account, so new names can't be used to probe the gold answers.
insert into public.calibration_labels (gold_game_id, seq, turn, kind, model, label, confidence) values
  ('20000000-0000-0000-0000-000000000001', 1, 1, 'ai', 'model-a', 'Good', 2),
  ('20000000-0000-0000-0000-000000000001', 1, 1, 'ai', 'model-b', 'Best', 2),
  ('20000000-0000-0000-0000-000000000001', 1, 1, 'ai', 'model-c', 'Mistake', 2),
  ('20000000-0000-0000-0000-000000000001', 2, 2, 'ai', 'model-a', 'Good', 2);
select rls_test.check(rls_test.fails($q$insert into public.calibration_labels (gold_game_id, seq, turn, kind, model, label, confidence) values ('20000000-0000-0000-0000-000000000001', 1, 1, 'ai', 'model-d', 'Inaccuracy', 2)$q$), 'at most 3 AI models per account calibrate');
reset role;
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
select rls_test.check(rls_test.n('select * from public.admin_gold_games()') = 2 and rls_test.n($q$select * from public.admin_gold_games() where note = 'T1 was the mistake'$q$) = 1, 'an admin reads every gold game with its note');
reset role;

-- ---------- Tiers (the job writes them) ----------
insert into public.labeler_tiers (user_id, model, tier, gold_n, gold_kappa) values
  ('00000000-0000-0000-0000-00000000000a', '', 'trusted', 20, 0.71), ('00000000-0000-0000-0000-00000000000b', 'claude', 'calibrating', 4, 0.2);
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check((select tier from public.labeler_tiers) = 'trusted', 'a player reads their own tier');
select rls_test.check(rls_test.n('select user_id from public.labeler_tiers') = 1, 'a player reads only their own tiers');
select rls_test.check(rls_test.fails('select gold_kappa from public.labeler_tiers'), 'a player cannot read their gold agreement');
select rls_test.check(rls_test.n('select * from public.admin_labeler_tiers()') = 0, 'the admin tier list is empty for players');
select rls_test.check(rls_test.fails($q$update public.labeler_tiers set tier = 'trusted'$q$), 'a player cannot set a tier');
select rls_test.check(rls_test.fails($q$insert into public.labeler_tiers (user_id, tier) values ('00000000-0000-0000-0000-00000000000a', 'trusted')$q$), 'a player cannot add a tier');
reset role;
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
select rls_test.check(rls_test.n('select * from public.admin_labeler_tiers()') = 2, 'an admin reads every tier with its numbers');
reset role;

-- ---------- Snapshots ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(rls_test.fails($q$insert into public.training_snapshots (engine_version, fingerprint, game_ids) values (8, 'f', '{}')$q$), 'a player cannot freeze a snapshot');
select rls_test.check(rls_test.n('select * from public.training_snapshots') = 0, 'a player cannot read snapshots');
reset role;
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
insert into public.training_snapshots (engine_version, fingerprint, game_ids) values (8, 'f', array['10000000-0000-0000-0000-000000000001'::uuid]);
select rls_test.check(rls_test.n('select * from public.training_snapshots') = 1, 'an admin freezes and reads snapshots');
reset role;

-- ---------- Withdrawal ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
delete from public.pool_games where id = '10000000-0000-0000-0000-000000000001';
reset role;
select rls_test.check(not exists (select 1 from public.pool_games where id = '10000000-0000-0000-0000-000000000001'), 'a player withdraws their own game');
select rls_test.check(not exists (select 1 from public.pool_labels where pool_game_id = '10000000-0000-0000-0000-000000000001'), 'withdrawing removes its labels');

-- ---------- Rate limit ----------
-- Alice has shared one game today (withdrawn above). Withdrawing doesn't give a share back.
select rls_test.act('00000000-0000-0000-0000-00000000000a');
do $$
begin
  for i in 1..49 loop
    insert into public.pool_games (log, consent_at, consent_version) values ('game ' || i, now(), 1);
  end loop;
end $$;
select rls_test.check(rls_test.fails($q$insert into public.pool_games (log, consent_at, consent_version) values ('game 50', now(), 1)$q$), 'at most 50 shared games a day, withdrawn ones included');
delete from public.pool_games;
select rls_test.check(rls_test.fails($q$insert into public.pool_games (log, consent_at, consent_version) values ('game 51', now(), 1)$q$), 'withdrawing games doesn''t free shares for the day');
select rls_test.check(rls_test.fails('select * from public.pool_share_log'), 'a player cannot read the share log');
reset role;

select 'All training pool access checks passed.' as result;
rollback;
