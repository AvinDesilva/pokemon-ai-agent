-- Checks who can do what in the training pool (supabase/migrations/20261129120100_training_pool.sql), the way the API
-- runs it: each statement as the anon or authenticated role, with a signed-in user's id in the JWT claims, under
-- row-level security. It runs in one transaction that is rolled back, so it leaves nothing behind.
-- Run it with scripts/check-pool-rls.sh. Any failed check stops it with "FAILED: <what>".

\set ON_ERROR_STOP on
begin;

create schema rls_test;
grant usage on schema rls_test to anon, authenticated, service_role;

-- Run a statement; true if it was refused, and then its effects are rolled back (the block is a savepoint). A
-- statement that succeeds keeps its effects. Refused means no privilege or a row-level security policy (42501), a
-- broken constraint, or one of the triggers' own exceptions (P0001). Any other error (a typo, a missing column) is
-- raised, so a check can't pass by accident.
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

-- The number of rows a query returns.
create function rls_test.n(q text) returns bigint language plpgsql as $$
declare c bigint;
begin
  execute format('select count(*) from (%s) q', q) into c;
  return c;
end $$;

-- One label, as share_pool_game takes it, in a JSON array.
create function rls_test.label(seq integer, kind text, model text, label text, confidence integer, better_line text default null)
returns jsonb language sql as $$
  select jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('seq', seq, 'turn', seq, 'kind', kind, 'model', model,
    'label', label, 'confidence', confidence, 'better_line', better_line, 'at', '2026-11-28T10:00:00Z')))
$$;

grant execute on all functions in schema rls_test to anon, authenticated, service_role;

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
  ('00000000-0000-0000-0000-0000000000ad', 'admin@example.test'),
  ('00000000-0000-0000-0000-0000000000ae', 'admin2@example.test');
insert into public.admins (user_id) values ('00000000-0000-0000-0000-0000000000ad'), ('00000000-0000-0000-0000-0000000000ae');

-- Alice's view of a game: her own draw names the card. Bob's copy of the same game hides it.
\set alice_log 'E''Turn # 1 - PlayerMe''''s Turn\\r\\nPlayerMe drew (sv6-5_39) Pecharunt ex.\\nPlayerMe ended their turn.'''
\set bob_log 'E''Turn # 1 - PlayerOpp''''s Turn\\nPlayerOpp drew a card.\\nPlayerOpp ended their turn.'''

-- ---------- anon ----------
select rls_test.act(null);
select rls_test.check(rls_test.fails('select * from public.pool_games'), 'anon cannot read shared games');
select rls_test.check(rls_test.fails('select * from public.gold_games'), 'anon cannot read gold games');
select rls_test.check(rls_test.fails('select public.is_admin()'), 'anon cannot call is_admin');
select rls_test.check(rls_test.fails($q$select public.share_pool_game('x', 1)$q$), 'anon cannot share a game');
reset role;

-- ---------- Sharing ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(not public.is_admin(), 'a player is not an admin');
select rls_test.check(rls_test.fails($q$insert into public.pool_games (log, consent_at, consent_version) values ('x', now(), 1)$q$), 'a player shares only through share_pool_game, not a plain insert');
select public.share_pool_game(:alice_log, 1, '',
  rls_test.label(1, 'person', null, 'Good', 2) || rls_test.label(1, 'ai', 'claude', 'Best', 3, 'Attach first')) as g1 \gset
select rls_test.check((select status = 'pending' and reason is null and checked_version is null and check_turns is null and decided_by = 'job' from public.pool_games where id = :'g1'), 'a new shared game is pending, and the job''s to decide');
select rls_test.check((select consent_at = now() from public.pool_games where id = :'g1'), 'the consent time is the server''s');
select rls_test.check((select log_key = encode(sha256(convert_to(E'Turn # 1 - Player''s Turn\nPlayer drew (sv6-5_39) Pecharunt ex.\nPlayer ended their turn.', 'UTF8')), 'hex') from public.pool_games where id = :'g1'), 'log_key is the hash of the log with line endings normalised and both names blanked');
select rls_test.check(rls_test.n(format('select * from public.pool_labels where pool_game_id = %L', :'g1')) = 2, 'a game is shared with its labels');
select rls_test.check(rls_test.fails(format('select public.share_pool_game(%s || %L, 1)', :'alice_log', E'\n\t \r\n' || U&'\00A0\3000\2028\FEFF')), 'the same game with other trailing whitespace is refused (trimmed like JavaScript''s trim)');
select rls_test.check(rls_test.fails(format('select public.share_pool_game(%L || %s, 1)', U&'\FEFF\00A0 ' || E'\n', :'alice_log')), 'the same game with other leading whitespace is refused');
select rls_test.check(rls_test.fails(format('select public.share_pool_game(replace(replace(replace(%s, %L, %L), %L, %L), %L, %L), 1)', :'alice_log', 'PlayerMe', '@@', 'PlayerOpp', 'PlayerMe', '@@', 'PlayerOpp')), 'the same log with the names swapped is refused');
select rls_test.check(rls_test.fails($q$select public.share_pool_game('z', null)$q$), 'a share needs consent');
select rls_test.check(rls_test.fails($q$select public.share_pool_game(repeat('x', 256001), 1)$q$), 'a log over 256 KB is refused');
-- Labels: valid values only, and a share with a bad label keeps nothing, not even the game.
select rls_test.check(rls_test.fails($q$select public.share_pool_game('labels 1', 1, '', rls_test.label(2, 'ai', 'Claude!', 'Good', 2))$q$), 'an AI model name must be plain lowercase');
select rls_test.check(rls_test.fails($q$select public.share_pool_game('labels 2', 1, '', rls_test.label(2, 'person', 'x', 'Good', 2))$q$), 'a person label has no model');
select rls_test.check(rls_test.fails($q$select public.share_pool_game('labels 3', 1, '', rls_test.label(2, 'person', null, 'Great', 2))$q$), 'labels must be one of the five');
select rls_test.check(rls_test.fails($q$select public.share_pool_game('labels 4', 1, '', rls_test.label(2, 'person', null, 'Good', 0))$q$), 'confidence must be 1 to 3');
select rls_test.check(rls_test.fails($q$select public.share_pool_game('labels 5', 1, '', rls_test.label(2, 'person', null, 'Good', 2, repeat('x', 501)))$q$), 'a better line over 500 characters is refused');
select rls_test.check(rls_test.fails($q$select public.share_pool_game('labels 6', 1, '', (select jsonb_agg(l) from generate_series(1, 201) i, jsonb_array_elements(rls_test.label(i, 'person', null, 'Good', 2)) l))$q$), 'at most 200 labels on one shared game');
select rls_test.check(rls_test.fails($q$select public.share_pool_game('labels 7', 1, '', '{"seq": 1}')$q$), 'labels must be an array');
select rls_test.check(rls_test.n($q$select * from public.pool_games where log like 'labels %'$q$) = 0, 'a refused share keeps neither the game nor its labels');
select rls_test.check(rls_test.fails(format($q$insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, at) values (%L, 2, 2, 'person', '', 'Good', 2, now())$q$, :'g1')), 'labels come only with their game: none added later');
-- Status: never the player's to set.
update public.pool_games set status = 'approved' where id = :'g1';
select rls_test.check((select status from public.pool_games where id = :'g1') = 'pending', 'a player cannot approve their own game');
reset role;

-- The other player sees none of it, and can't add labels to it.
select rls_test.act('00000000-0000-0000-0000-00000000000b');
select rls_test.check(rls_test.n('select * from public.pool_games') = 0, 'a player cannot read another player''s shared games');
select rls_test.check(rls_test.n('select * from public.pool_labels') = 0, 'a player cannot read another player''s labels');
select rls_test.check(rls_test.fails(format($q$insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, at) values (%L, 3, 3, 'person', '', 'Good', 2, now())$q$, :'g1')), 'a player cannot label another player''s shared game');
-- Bob's own copy of the game, with a 500-character better line of 2-byte characters (the cap counts characters).
select public.share_pool_game(:bob_log, 1, '', rls_test.label(2, 'person', null, 'Mistake', 2, repeat('é', 500))) as g2 \gset
-- And Alice's log, reused.
select public.share_pool_game(:alice_log, 1) as g3 \gset
delete from public.pool_games where id = :'g1';
reset role;
select rls_test.check((select a.log_key = r.log_key from public.pool_games a, public.pool_games r where a.id = :'g1' and r.id = :'g3'), 'another account sharing the same log gets the same log_key (the job holds it as reused)');
select rls_test.check((select a.log_key <> b.log_key from public.pool_games a, public.pool_games b where a.id = :'g1' and b.id = :'g2'), 'the other player''s own copy of a game is a different log (its hidden information differs)');
select rls_test.check((select count(*) = 3 from public.pool_games), 'a player cannot withdraw another player''s game');

-- ---------- Admins ----------
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
select rls_test.check(public.is_admin(), 'an admin is an admin');
select rls_test.check(rls_test.n('select * from public.pool_games') = 3, 'an admin reads every shared game');
update public.pool_games set status = 'held', reason = 'finish calibration' where id = :'g1';
select rls_test.check((select status = 'held' and decided_by = 'admin' from public.pool_games where id = :'g1'), 'an admin sets a status, and the game is then the admin''s decision');
update public.pool_games set reason = 'look again later' where id = :'g1';
select rls_test.check((select decided_by = 'admin' from public.pool_games where id = :'g1'), 'changing only the reason keeps it the admin''s decision');
select rls_test.check(rls_test.fails(format($q$update public.pool_games set decided_by = 'job' where id = %L$q$, :'g1')), 'not even an admin sets who decided a game');
select rls_test.check(rls_test.fails(format($q$update public.pool_games set check_turns = 3 where id = %L$q$, :'g1')), 'only the job writes a game''s check counts');
update public.pool_games set status = 'pending', reason = null where id = :'g1';
select rls_test.check((select decided_by = 'job' from public.pool_games where id = :'g1'), 'an admin hands a game back to the job by setting it to pending');
reset role;
update public.pool_games set status = 'held' where id = :'g1';
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
update public.pool_games set status = 'held', reason = 'wait for me' where id = :'g1';
select rls_test.check((select decided_by = 'admin' from public.pool_games where id = :'g1'), 'an admin keeps a game the job held, and it becomes the admin''s decision');
select rls_test.check(rls_test.fails(format($q$update public.pool_games set checked_version = null where id = %L$q$, :'g1')), 'only the job writes when a game was checked');
update public.pool_games set status = 'pending', reason = null where id = :'g1';
select rls_test.check(rls_test.fails(format($q$update public.pool_games set log = 'changed' where id = %L$q$, :'g1')), 'not even an admin can change a shared log');
select rls_test.check(rls_test.fails(format($q$update public.pool_games set log_key = 'x' where id = %L$q$, :'g1')), 'nobody can change a game''s key');
select rls_test.check(rls_test.fails(format($q$update public.pool_games set consent_at = '2020-01-01' where id = %L$q$, :'g1')), 'nobody can change when consent was given');
reset role;

-- ---------- The checker job (the secret key: service_role, no signed-in user) ----------
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
set local role service_role;
update public.pool_games set status = 'held', reason = 'its log is reused', checked_version = 8, checked_at = now(),
  check_deck = 'Mega Absol ex', check_turns = 10, check_unrated = 1 where id = :'g3';
select rls_test.check((select status = 'held' and decided_by = 'job' and check_turns = 10 from public.pool_games where id = :'g3'), 'the job sets a status and check counts, and the game stays the job''s');
select rls_test.check(rls_test.fails(format($q$update public.pool_games set check_unrated = 11 where id = %L$q$, :'g3')), 'a game can''t have more Unrated turns than turns');
select rls_test.check(rls_test.fails(format($q$update public.pool_games set log = 'changed' where id = %L$q$, :'g3')), 'not even the job can change a shared log');
reset role;
select set_config('request.jwt.claims', '', true);

-- ---------- The gold set ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(rls_test.fails($q$insert into public.gold_games (log) values ('g')$q$), 'a player cannot add gold games');
reset role;
select rls_test.act('00000000-0000-0000-0000-0000000000ad');
insert into public.gold_games (id, log, note) values ('20000000-0000-0000-0000-000000000001', 'gold log', 'T1 was the mistake'), ('20000000-0000-0000-0000-000000000002', 'retired log', null);
update public.gold_games set active = false where id = '20000000-0000-0000-0000-000000000002';
insert into public.gold_labels (gold_game_id, seq, turn, label, confidence) values ('20000000-0000-0000-0000-000000000001', 1, 1, 'Mistake', 3);
select rls_test.check(rls_test.fails($q$insert into public.gold_labels (gold_game_id, seq, turn, label, confidence, labeled_by) values ('20000000-0000-0000-0000-000000000001', 2, 2, 'Good', 3, '00000000-0000-0000-0000-00000000000a')$q$), 'an admin labels gold turns only as themselves');
-- The admin page's requests, as the API sends them: a gold label saved again replaces the admin's earlier one (an
-- upsert), and a note or a retirement is a plain update.
insert into public.gold_labels (gold_game_id, seq, turn, label, confidence, labeled_by, at)
  values ('20000000-0000-0000-0000-000000000001', 1, 1, 'Inaccuracy', 2, '00000000-0000-0000-0000-0000000000ad', now())
  on conflict (gold_game_id, seq, labeled_by) do update set gold_game_id = excluded.gold_game_id, seq = excluded.seq, turn = excluded.turn,
    label = excluded.label, confidence = excluded.confidence, labeled_by = excluded.labeled_by, at = excluded.at;
select rls_test.check((select label = 'Inaccuracy' and confidence = 2 from public.gold_labels where seq = 1), 'an admin changes their gold label by saving it again');
update public.gold_labels set label = 'Mistake', confidence = 3 where seq = 1;
update public.gold_games set note = 'T1 was the mistake' where id = '20000000-0000-0000-0000-000000000001';
reset role;
select rls_test.check((select label = 'Mistake' from public.gold_labels where seq = 1), 'an admin changes their gold label');
select rls_test.check((select note = 'T1 was the mistake' from public.gold_games where id = '20000000-0000-0000-0000-000000000001'), 'an admin changes a gold game''s note');
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select rls_test.check(rls_test.n('select id, log, deck, active, created_at from public.gold_games') = 1, 'a player reads active gold games only');
select rls_test.check(rls_test.fails('select note from public.gold_games'), 'a player cannot read an admin''s note on a gold game');
select rls_test.check(rls_test.fails('select added_by from public.gold_games'), 'a player cannot see which admin added a gold game');
select rls_test.check(rls_test.n('select * from public.admin_gold_games()') = 0, 'the admin gold list is empty for players');
select rls_test.check(rls_test.n('select * from public.gold_labels') = 0, 'a player cannot read the gold answers');
-- As the calibration page sends it: the player's own id and the time are in the request.
insert into public.calibration_labels (user_id, gold_game_id, seq, turn, kind, model, label, confidence, at) values ('00000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000001', 1, 1, 'person', '', 'Good', 2, now());
select rls_test.check(rls_test.fails($q$update public.calibration_labels set label = 'Mistake'$q$), 'a calibration answer is final');
select rls_test.check(rls_test.fails($q$insert into public.calibration_labels (gold_game_id, seq, turn, kind, model, label, confidence) values ('20000000-0000-0000-0000-000000000001', 1, 1, 'person', '', 'Mistake', 2)$q$), 'a gold turn takes one answer per labeler');
select rls_test.check(rls_test.fails('delete from public.calibration_labels'), 'a calibration answer can''t be deleted');
update public.gold_games set note = 'changed', active = false;
update public.gold_labels set label = 'Good';
reset role;
select rls_test.check((select active and note = 'T1 was the mistake' from public.gold_games where id = '20000000-0000-0000-0000-000000000001'), 'a player cannot retire a gold game or change its note');
select rls_test.check((select label = 'Mistake' from public.gold_labels where seq = 1), 'a player cannot change gold labels');
select rls_test.act('00000000-0000-0000-0000-00000000000a');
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
-- Deleting a gold game would delete its answers and free the model names they used: retire it instead.
select rls_test.check(rls_test.fails($q$delete from public.gold_games where id = '20000000-0000-0000-0000-000000000001'$q$), 'a gold game with calibration answers cannot be deleted');
delete from public.gold_games where id = '20000000-0000-0000-0000-000000000002';
select rls_test.check(rls_test.n('select * from public.admin_gold_games()') = 1, 'a gold game nobody answered can be deleted');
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
select rls_test.act('00000000-0000-0000-0000-0000000000ae');
insert into public.training_snapshots (engine_version, fingerprint, game_ids) values (8, 'f', array[:'g1'::uuid]);
select rls_test.check(rls_test.n('select * from public.training_snapshots') = 1, 'an admin freezes and reads snapshots');
reset role;

-- ---------- Removing an admin's account ----------
-- Neither the answer key nor the record of past fits goes with it.
select rls_test.check(rls_test.fails($q$delete from auth.users where id = '00000000-0000-0000-0000-0000000000ad'$q$), 'an account with gold labels cannot be removed');
delete from auth.users where id = '00000000-0000-0000-0000-0000000000ae';
select rls_test.check((select count(*) = 1 and bool_and(created_by is null) from public.training_snapshots), 'a snapshot stays when the admin who froze it is removed');

-- ---------- Withdrawal ----------
select rls_test.act('00000000-0000-0000-0000-00000000000a');
delete from public.pool_games where id = :'g1';
reset role;
select rls_test.check(not exists (select 1 from public.pool_games where id = :'g1'), 'a player withdraws their own game');
select rls_test.check(not exists (select 1 from public.pool_labels where pool_game_id = :'g1'), 'withdrawing removes its labels');

-- ---------- Rate limit ----------
-- Alice has shared one game today (withdrawn above); her refused shares used none. Withdrawing doesn't give a share
-- back, and neither a refused duplicate nor one skipped with `on conflict do nothing` uses one.
select rls_test.act('00000000-0000-0000-0000-00000000000a');
do $$
begin
  for i in 1..48 loop
    perform public.share_pool_game('game ' || i, 1);
  end loop;
end $$;
select rls_test.check(rls_test.fails($q$select public.share_pool_game('game 1', 1)$q$), 'the same game twice from one account is refused');
reset role;
insert into public.pool_games (user_id, log, consent_version) values ('00000000-0000-0000-0000-00000000000a', 'game 2', 1) on conflict do nothing;
select rls_test.act('00000000-0000-0000-0000-00000000000a');
select public.share_pool_game('game 49', 1);
select rls_test.check(rls_test.fails($q$select public.share_pool_game('game 50', 1)$q$), 'at most 50 shared games a day, withdrawn ones included');
delete from public.pool_games;
select rls_test.check(rls_test.fails($q$select public.share_pool_game('game 51', 1)$q$), 'withdrawing games doesn''t free shares for the day');
select rls_test.check(rls_test.fails('select * from public.pool_share_log'), 'a player cannot read the share log');
reset role;

select 'All training pool access checks passed.' as result;
rollback;
