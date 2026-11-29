-- The training pool's checker job (docs/training-pool-plan.md, part 4: scripts/pool-check.ts).
--
-- Two additions to pool_games:
--   check_deck, check_turns, check_unrated
--            what the job read in a game when it last checked it: PlayerMe's deck, their turns, and how many of them
--            the engine couldn't rate. A deck is trusted by its Unrated share across the whole pool, and reading every
--            game again each run would take minutes per hundred games, so the job keeps each game's counts here
--            (for the engine version in checked_version). Only the job (secret key) writes them.
--   decided_by
--            who set the game's current status: 'job', or 'admin' once an admin sets it by hand. The job leaves an
--            admin's decision alone. An admin hands a game back to the job by setting it to pending. Set by the
--            trigger below, never by a client.

alter table public.pool_games
  add column check_deck    text    check (octet_length(check_deck) <= 500),
  add column check_turns   integer check (check_turns >= 0),
  add column check_unrated integer check (check_unrated >= 0 and check_unrated <= check_turns),
  add column decided_by    text    not null default 'job' check (decided_by in ('job', 'admin'));

-- As in 20261129120100_training_pool.sql, plus: a new game has no check counts, and is the job's to decide.
create or replace function public.pool_games_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recent integer;
  normal text := public.pool_normal_log(new.log);
begin
  perform pg_advisory_xact_lock(hashtextextended('pool_share ' || new.user_id::text, 0));
  delete from public.pool_share_log where user_id = new.user_id and at <= now() - interval '24 hours';
  select count(*) into recent from public.pool_share_log where user_id = new.user_id;
  if recent >= 50 then
    raise exception 'At most 50 shared games a day. Try again tomorrow.' using errcode = 'P0001';
  end if;
  new.status := 'pending';
  new.reason := null;
  new.checked_version := null;
  new.checked_at := null;
  new.check_deck := null;
  new.check_turns := null;
  new.check_unrated := null;
  new.decided_by := 'job';
  new.created_at := now();
  new.consent_at := now();
  new.log_key := encode(sha256(convert_to(replace(replace(normal, 'PlayerOpp', 'Player'), 'PlayerMe', 'Player'), 'UTF8')), 'hex');
  return new;
end $$;

/**
 * As in 20261129120100_training_pool.sql (only a game's status and check fields can change), plus who decided it. A
 * signed-in caller here is an admin (only admins can update shared games), so when one sets a status the game becomes
 * theirs: 'admin', or back to 'job' if they set it to pending. Without a signed-in user (the job's secret key, or SQL
 * in the dashboard) decided_by is left as the statement gives it; the job never sets it.
 */
create or replace function public.pool_games_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.log is distinct from old.log or new.user_id is distinct from old.user_id or new.deck is distinct from old.deck
     or new.consent_at is distinct from old.consent_at or new.consent_version is distinct from old.consent_version
     or new.log_key is distinct from old.log_key
     or new.created_at is distinct from old.created_at then
    raise exception 'Only a shared game''s status and check fields can change.' using errcode = 'P0001';
  end if;
  if (select auth.uid()) is not null then
    new.decided_by := case
      when new.status is distinct from old.status then (case when new.status = 'pending' then 'job' else 'admin' end)
      else old.decided_by end;
  end if;
  return new;
end $$;

-- Admins keep their column grants (status, reason, checked_version, checked_at). The new columns get none: only the
-- trigger and the job write them. Players and admins can read them (the table's select grant).
