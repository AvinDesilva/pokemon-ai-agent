-- The shared training pool (docs/training-pool-plan.md, part 1: the database).
--
-- Players share games they choose (opt-in, with consent) into a pool. A scheduled job, using the project's secret key
-- (which bypasses row-level security), re-runs the engine on each shared game and approves, holds or rejects it. A
-- labeler's games count once their blind labels on gold calibration games agree with the gold labels. Admins can
-- override any decision, curate the gold set, and freeze snapshots for the weight fit.
--
-- Who can do what (enforced here, not in the app):
--   players  share and withdraw their own games (at most 50 shares a day, withdrawn or not), add labels to their own
--            pending games, label gold games blind (themselves and at most 3 AI models), and read their own rows. They
--            can never set a game's status, read gold labels or gold notes, or see their gold agreement.
--   admins   (user ids in public.admins, added by SQL in the dashboard) read everything, set a game's status and
--            reason, curate gold games and gold labels, and freeze snapshots.
--   the job  uses the secret key: it writes statuses and labeler tiers.
--   anon     nothing.

-- ---------- Admins ----------

create table public.admins (
  user_id  uuid        primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.admins enable row level security;
-- No policies: nobody reads or changes this table through the API. is_admin() reads it.

/** Whether the caller is an admin. security definer, so it can read public.admins, which callers can't. */
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from public.admins where user_id = (select auth.uid())) $$;

-- Supabase lets anon and authenticated execute new public functions by default; only signed-in players need this one.
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ---------- Shared games ----------

create table public.pool_games (
  id              uuid        primary key default gen_random_uuid(),
  user_id         uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  -- Anonymised before upload: the two players are PlayerMe (the sharer) and PlayerOpp. The job checks this again.
  log             text        not null check (octet_length(log) between 1 and 256000),
  deck            text        not null default '' check (octet_length(deck) <= 20000),
  consent_at      timestamptz not null,
  consent_version smallint    not null check (consent_version >= 1),
  -- Set by the trigger below from the log, never by the client:
  --   game_key  SHA-256 of the log with both player names blanked: the same game, shared by either player.
  --   side_key  SHA-256 of the log as stored: the same game from the same side (a reused game, if another account).
  game_key        text        not null default '',
  side_key        text        not null default '',
  status          text        not null default 'pending' check (status in ('pending', 'held', 'approved', 'rejected')),
  reason          text        check (octet_length(reason) <= 2000),
  checked_version integer,
  checked_at      timestamptz,
  created_at      timestamptz not null default now(),
  unique (user_id, game_key)
);
create index pool_games_status on public.pool_games (status, created_at);
create index pool_games_user_time on public.pool_games (user_id, created_at);
create index pool_games_side on public.pool_games (side_key);

/** Line endings as library.ts hashLog has them: CRLF and CR become LF, outer whitespace trimmed. */
create function public.pool_normal_log(log text)
returns text
language sql
immutable
set search_path = ''
as $$ select btrim(regexp_replace(log, E'\r\n?', E'\n', 'g')) $$;

/**
 * Every share, kept when the game is withdrawn, so withdrawing a game doesn't free a share for the day. Only the trigger
 * below reads and writes it (no policies): it drops an account's shares older than a day as it goes.
 */
create table public.pool_share_log (
  user_id uuid        not null references auth.users (id) on delete cascade,
  at      timestamptz not null default now()
);
create index pool_share_log_user_time on public.pool_share_log (user_id, at);
alter table public.pool_share_log enable row level security;

/**
 * On a new shared game: the server sets everything the client mustn't choose (status, keys, check fields, time), and
 * an account can share at most 50 games in 24 hours, counted from the share log (withdrawals don't give shares back).
 * A lock per account makes shares sent at the same time take turns, so they can't all count the same total.
 */
create function public.pool_games_before_insert()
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
  insert into public.pool_share_log (user_id) values (new.user_id);
  new.status := 'pending';
  new.reason := null;
  new.checked_version := null;
  new.checked_at := null;
  new.created_at := now();
  new.side_key := encode(sha256(convert_to(normal, 'UTF8')), 'hex');
  new.game_key := encode(sha256(convert_to(replace(replace(normal, 'PlayerOpp', 'Player'), 'PlayerMe', 'Player'), 'UTF8')), 'hex');
  return new;
end $$;

create trigger pool_games_before_insert before insert on public.pool_games
  for each row execute function public.pool_games_before_insert();

/** An update can change only a game's status and reason (admins, through the API), and keeps the keys as they were. */
create function public.pool_games_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.log is distinct from old.log or new.user_id is distinct from old.user_id or new.deck is distinct from old.deck
     or new.consent_at is distinct from old.consent_at or new.consent_version is distinct from old.consent_version
     or new.game_key is distinct from old.game_key or new.side_key is distinct from old.side_key
     or new.created_at is distinct from old.created_at then
    raise exception 'Only a shared game''s status and check fields can change.' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger pool_games_before_update before update on public.pool_games
  for each row execute function public.pool_games_before_update();

alter table public.pool_games enable row level security;
create policy "Players share their own games" on public.pool_games for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Players read their own shared games; admins read all" on public.pool_games for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));
create policy "Admins set a shared game's status" on public.pool_games for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Players withdraw their own shared games; admins remove any" on public.pool_games for delete to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));

-- ---------- Labels on shared games ----------

create table public.pool_labels (
  pool_game_id uuid        not null references public.pool_games (id) on delete cascade,
  seq          integer     not null check (seq between 0 and 2000),
  turn         integer     not null check (turn between 0 and 1000),
  -- Who labeled: the account that shared the game, or one of its AI models (kind 'ai', model e.g. 'claude', 'gpt-5').
  kind         text        not null check (kind in ('person', 'ai')),
  model        text        not null default '',
  label        text        not null check (label in ('Best', 'Good', 'Inaccuracy', 'Mistake', 'Unsure')),
  confidence   smallint    not null check (confidence between 1 and 3),
  better_line  text        check (octet_length(better_line) <= 2000),
  at           timestamptz not null,
  primary key (pool_game_id, seq, kind, model),
  check ((kind = 'person' and model = '') or (kind = 'ai' and model ~ '^[a-z0-9][a-z0-9._-]{0,36}$'))
);

/** At most 200 labels on one shared game. A lock per game makes labels sent at the same time take turns counting. */
create function public.pool_labels_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('pool_labels ' || new.pool_game_id::text, 0));
  if (select count(*) from public.pool_labels where pool_game_id = new.pool_game_id) >= 200 then
    raise exception 'At most 200 labels on one shared game.' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger pool_labels_before_insert before insert on public.pool_labels
  for each row execute function public.pool_labels_before_insert();

alter table public.pool_labels enable row level security;
-- Labels go only onto the player's own games while they're still pending: once the job has looked at a game, its
-- labels are fixed (share the game again to change them).
create policy "Players label their own pending shared games" on public.pool_labels for insert to authenticated
  with check (exists (
    select 1 from public.pool_games g
    where g.id = pool_game_id and g.user_id = (select auth.uid()) and g.status = 'pending'
  ));
create policy "Players read labels on their own shared games; admins read all" on public.pool_labels for select to authenticated
  using ((select public.is_admin()) or exists (
    select 1 from public.pool_games g where g.id = pool_game_id and g.user_id = (select auth.uid())
  ));

-- ---------- The gold set (calibration) ----------

create table public.gold_games (
  id         uuid        primary key default gen_random_uuid(),
  log        text        not null check (octet_length(log) between 1 and 256000),
  deck       text        not null default '' check (octet_length(deck) <= 20000),
  note       text        check (octet_length(note) <= 2000),
  active     boolean     not null default true,
  added_by   uuid        default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.gold_games enable row level security;
-- Signed-in players read active gold games: they label them blind. Only the game itself (the column grants below): an
-- admin's note can hint at the answers, and added_by would say who the admins are.
create policy "Players read active gold games; admins read all" on public.gold_games for select to authenticated
  using (active or (select public.is_admin()));
create policy "Admins add gold games" on public.gold_games for insert to authenticated
  with check ((select public.is_admin()));
create policy "Admins change gold games" on public.gold_games for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins remove gold games" on public.gold_games for delete to authenticated
  using ((select public.is_admin()));

/** Every gold game with its note and who added it, for admins. Others get no rows. */
create function public.admin_gold_games()
returns setof public.gold_games
language sql
stable
security definer
set search_path = ''
as $$ select * from public.gold_games where (select public.is_admin()) order by created_at desc $$;

revoke execute on function public.admin_gold_games() from public, anon;
grant execute on function public.admin_gold_games() to authenticated;

-- The answers. Admins only, so players can't copy them.
create table public.gold_labels (
  gold_game_id uuid        not null references public.gold_games (id) on delete cascade,
  seq          integer     not null check (seq between 0 and 2000),
  turn         integer     not null check (turn between 0 and 1000),
  label        text        not null check (label in ('Best', 'Good', 'Inaccuracy', 'Mistake', 'Unsure')),
  confidence   smallint    not null check (confidence between 1 and 3),
  labeled_by   uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  at           timestamptz not null default now(),
  primary key (gold_game_id, seq, labeled_by)
);

alter table public.gold_labels enable row level security;
create policy "Admins read gold labels" on public.gold_labels for select to authenticated using ((select public.is_admin()));
create policy "Admins add their gold labels" on public.gold_labels for insert to authenticated
  with check ((select public.is_admin()) and labeled_by = (select auth.uid()));
create policy "Admins change their gold labels" on public.gold_labels for update to authenticated
  using ((select public.is_admin()) and labeled_by = (select auth.uid()))
  with check ((select public.is_admin()) and labeled_by = (select auth.uid()));
create policy "Admins remove gold labels" on public.gold_labels for delete to authenticated using ((select public.is_admin()));

-- A player's (or their model's) blind labels on gold turns. Final once given: no updates, so the tier can't be used
-- as an oracle by changing answers until it improves.
create table public.calibration_labels (
  user_id      uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  gold_game_id uuid        not null references public.gold_games (id) on delete cascade,
  seq          integer     not null check (seq between 0 and 2000),
  turn         integer     not null check (turn between 0 and 1000),
  kind         text        not null check (kind in ('person', 'ai')),
  model        text        not null default '',
  label        text        not null check (label in ('Best', 'Good', 'Inaccuracy', 'Mistake', 'Unsure')),
  confidence   smallint    not null check (confidence between 1 and 3),
  at           timestamptz not null default now(),
  primary key (user_id, gold_game_id, seq, kind, model),
  check ((kind = 'person' and model = '') or (kind = 'ai' and model ~ '^[a-z0-9][a-z0-9._-]{0,36}$'))
);

/**
 * At most 3 AI model names per account in calibration. Each model name earns its own tier, and answers are final per
 * name, so a fresh name would be a fresh try: probing the gold answers with name after name, and reading which tiers
 * turn trusted. Calibration answers can't be deleted, so the names used stay counted. A lock per account makes answers
 * sent at the same time take turns counting.
 */
create function public.calibration_labels_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind <> 'ai' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('calibration_models ' || new.user_id::text, 0));
  if not exists (select 1 from public.calibration_labels where user_id = new.user_id and kind = 'ai' and model = new.model)
     and (select count(distinct model) from public.calibration_labels where user_id = new.user_id and kind = 'ai') >= 3 then
    raise exception 'At most 3 AI models per account can calibrate.' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger calibration_labels_before_insert before insert on public.calibration_labels
  for each row execute function public.calibration_labels_before_insert();

alter table public.calibration_labels enable row level security;
create policy "Players add their calibration labels" on public.calibration_labels for insert to authenticated
  with check ((select auth.uid()) = user_id and exists (select 1 from public.gold_games g where g.id = gold_game_id and g.active));
create policy "Players read their own calibration labels; admins read all" on public.calibration_labels for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));

-- ---------- Labeler tiers (written by the job) ----------

create table public.labeler_tiers (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  model      text        not null default '',  -- '' for the player's own labels, else the AI model
  tier       text        not null default 'calibrating' check (tier in ('calibrating', 'trusted', 'demoted')),
  gold_n     integer     not null default 0,  -- comparable gold turns (Unsure on either side doesn't count)
  gold_kappa real,                            -- weighted kappa against the gold labels
  updated_at timestamptz not null default now(),
  primary key (user_id, model)
);

alter table public.labeler_tiers enable row level security;
create policy "Players read their own tiers; admins read all" on public.labeler_tiers for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));
-- No insert, update or delete policies: only the job (secret key) writes tiers.

/**
 * Every labeler's tier with its agreement numbers, for admins. Players can read only their own tier itself (the
 * column grants below): showing them their kappa would let them tune answers against it.
 */
create function public.admin_labeler_tiers()
returns setof public.labeler_tiers
language sql
stable
security definer
set search_path = ''
as $$ select * from public.labeler_tiers where (select public.is_admin()) order by updated_at desc $$;

revoke execute on function public.admin_labeler_tiers() from public, anon;
grant execute on function public.admin_labeler_tiers() to authenticated;

-- ---------- Snapshots (what a fit was run on) ----------

create table public.training_snapshots (
  id             uuid        primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  created_by     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  engine_version integer     not null,
  fingerprint    text        not null check (octet_length(fingerprint) <= 200),
  game_ids       uuid[]      not null check (cardinality(game_ids) <= 100000),
  note           text        check (octet_length(note) <= 2000)
);

alter table public.training_snapshots enable row level security;
create policy "Admins read snapshots" on public.training_snapshots for select to authenticated using ((select public.is_admin()));
create policy "Admins freeze snapshots" on public.training_snapshots for insert to authenticated
  with check ((select public.is_admin()) and created_by = (select auth.uid()));

-- ---------- Table privileges ----------
-- Row-level security narrows these to the rows above. anon gets nothing.

revoke all on public.admins, public.pool_share_log, public.pool_games, public.pool_labels, public.gold_games, public.gold_labels,
  public.calibration_labels, public.labeler_tiers, public.training_snapshots from anon, authenticated;

grant select, insert, delete on public.pool_games to authenticated;
grant update (status, reason, checked_version, checked_at) on public.pool_games to authenticated;
grant select, insert on public.pool_labels to authenticated;
grant select (id, log, deck, active, created_at), insert, update, delete on public.gold_games to authenticated;
grant select, insert, update, delete on public.gold_labels to authenticated;
grant select, insert on public.calibration_labels to authenticated;
grant select (user_id, model, tier, updated_at) on public.labeler_tiers to authenticated;
grant select, insert on public.training_snapshots to authenticated;
