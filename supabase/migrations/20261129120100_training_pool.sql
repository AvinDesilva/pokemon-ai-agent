-- The shared training pool (docs/training-pool-plan.md, part 1: the database).
--
-- Players share games they choose (opt-in, with consent) into a pool. A scheduled job, using the project's secret key
-- (which bypasses row-level security), re-runs the engine on each shared game and approves, holds or rejects it. A
-- labeler's games count once their blind labels on gold calibration games agree with the gold labels. Admins can
-- override any decision, curate the gold set, and freeze snapshots for the weight fit.
--
-- Who can do what (enforced here, not in the app):
--   players  share their own games, each with its labels in one call (share_pool_game), and withdraw them (at most 50
--            shares a day, withdrawn or not), label gold games blind (themselves and at most 3 AI models), and read
--            their own rows. They can never set a game's status, read gold labels or gold notes, or see their gold
--            agreement.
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
  -- When the player agreed, and to which version of the consent text. The trigger sets the time: a client's clock
  -- isn't evidence.
  consent_at      timestamptz not null default now(),
  consent_version smallint    not null check (consent_version >= 1),
  -- Set by the trigger below from the log, never by the client: the SHA-256 of the log with both player names
  -- blanked, so the same log matches whichever player is named which. Another account's game with the same log_key
  -- is a reused log (the job holds it). It does NOT match the other player's own copy of a game: the two copies
  -- differ in hidden information (your draws name the card, the opponent's don't), so those are two games here, each
  -- with its sharer's labels.
  log_key         text        not null default '',
  status          text        not null default 'pending' check (status in ('pending', 'held', 'approved', 'rejected')),
  reason          text        check (octet_length(reason) <= 2000),
  checked_version integer,
  checked_at      timestamptz,
  created_at      timestamptz not null default now(),
  unique (user_id, log_key)
);
create index pool_games_status on public.pool_games (status, created_at);
create index pool_games_user_time on public.pool_games (user_id, created_at);
create index pool_games_log_key on public.pool_games (log_key);

/**
 * The log as library.ts hashLog reads it: CRLF and CR become LF, and outer whitespace is trimmed. The characters are
 * exactly the ones JavaScript's String.prototype.trim removes (WhiteSpace and LineTerminator: tab, LF, VT, FF, CR,
 * space, NBSP, U+1680, U+2000-U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and the BOM), listed out rather than
 * a regex class, whose meaning depends on the locale.
 */
create function public.pool_normal_log(log text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(log, E'\r\n?', E'\n', 'g'),
    U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;

/**
 * Every share, kept when the game is withdrawn, so withdrawing a game doesn't free a share for the day. Only the triggers
 * below read and write it (no policies): they drop an account's shares older than a day as they go.
 */
create table public.pool_share_log (
  user_id uuid        not null references auth.users (id) on delete cascade,
  at      timestamptz not null default now()
);
create index pool_share_log_user_time on public.pool_share_log (user_id, at);
alter table public.pool_share_log enable row level security;

/**
 * On a new shared game: the server sets everything the client mustn't choose (status, key, check fields, consent and
 * creation times), and an account can share at most 50 games in 24 hours, counted from the share log (withdrawals don't
 * give shares back). A lock per account, held to the end of the transaction, makes shares sent at the same time take
 * turns, so they can't all count the same total. The share is logged after the insert (pool_games_after_insert), so a
 * row that is never inserted (a duplicate, or one skipped by `on conflict do nothing`) doesn't use a share.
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
  new.status := 'pending';
  new.reason := null;
  new.checked_version := null;
  new.checked_at := null;
  new.created_at := now();
  new.consent_at := now();
  new.log_key := encode(sha256(convert_to(replace(replace(normal, 'PlayerOpp', 'Player'), 'PlayerMe', 'Player'), 'UTF8')), 'hex');
  return new;
end $$;

create trigger pool_games_before_insert before insert on public.pool_games
  for each row execute function public.pool_games_before_insert();

create function public.pool_games_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.pool_share_log (user_id) values (new.user_id);
  return null;
end $$;

create trigger pool_games_after_insert after insert on public.pool_games
  for each row execute function public.pool_games_after_insert();

/** An update can change only a game's status and check fields (admins, through the API), and keeps its key as it was. */
create function public.pool_games_before_update()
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
  return new;
end $$;

create trigger pool_games_before_update before update on public.pool_games
  for each row execute function public.pool_games_before_update();

alter table public.pool_games enable row level security;
-- No insert policy: players share through share_pool_game below, never with a plain insert.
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
  better_line  text        check (char_length(better_line) <= 500),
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
-- No insert policy: labels arrive only with their game, through share_pool_game, and are fixed from then on (withdraw
-- the game and share it again to change them).
create policy "Players read labels on their own shared games; admins read all" on public.pool_labels for select to authenticated
  using ((select public.is_admin()) or exists (
    select 1 from public.pool_games g where g.id = pool_game_id and g.user_id = (select auth.uid())
  ));

/**
 * Share a game with its labels, the only way into the pool. One call is one transaction: the game and every label go
 * in together, or nothing does (a bad label, the daily limit, a game already shared), so a game can't end up shared
 * without its labels, and a refused share doesn't use one of the day's shares. The triggers above still set the key,
 * status and times, and count the share.
 *
 * labels is a JSON array of {seq, turn, kind, model, label, confidence, better_line, at}, model only for kind 'ai'.
 * Returns the new game's id.
 *
 * security definer, so it can write the tables, which players can't insert into directly: the game is always the
 * caller's own, and the labels go only onto it.
 */
create function public.share_pool_game(log text, consent_version integer, deck text default '', labels jsonb default '[]')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  game uuid;
begin
  if uid is null then
    raise exception 'Sign in to share a game.' using errcode = '42501';
  end if;
  if share_pool_game.labels is null or jsonb_typeof(share_pool_game.labels) <> 'array' then
    raise exception 'labels must be a JSON array.' using errcode = 'P0001';
  end if;
  insert into public.pool_games (user_id, log, deck, consent_version)
    values (uid, share_pool_game.log, coalesce(share_pool_game.deck, ''), share_pool_game.consent_version)
    returning id into game;
  insert into public.pool_labels (pool_game_id, seq, turn, kind, model, label, confidence, better_line, at)
    select game, l.seq, l.turn, l.kind, coalesce(l.model, ''), l.label, l.confidence, l.better_line, l.at
    from jsonb_to_recordset(share_pool_game.labels)
      as l(seq integer, turn integer, kind text, model text, label text, confidence smallint, better_line text, at timestamptz);
  return game;
end $$;

revoke execute on function public.share_pool_game(text, integer, text, jsonb) from public, anon;
grant execute on function public.share_pool_game(text, integer, text, jsonb) to authenticated;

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

-- The answers. Admins only, so players can't copy them. Removing an admin's account is refused while they have gold
-- labels (restrict), so the answer key can't vanish with an account: move them to another admin first, by SQL.
create table public.gold_labels (
  gold_game_id uuid        not null references public.gold_games (id) on delete cascade,
  seq          integer     not null check (seq between 0 and 2000),
  turn         integer     not null check (turn between 0 and 1000),
  label        text        not null check (label in ('Best', 'Good', 'Inaccuracy', 'Mistake', 'Unsure')),
  confidence   smallint    not null check (confidence between 1 and 3),
  labeled_by   uuid        not null default auth.uid() references auth.users (id) on delete restrict,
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

-- A player's (or their model's) blind labels on gold turns. Final once given: no updates or deletes, so the tier can't
-- be used as an oracle by changing answers until it improves. A gold game that has answers can't be deleted either
-- (restrict): retire it with active = false, which keeps its answers and the model names they used.
create table public.calibration_labels (
  user_id      uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  gold_game_id uuid        not null references public.gold_games (id) on delete restrict,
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
 * turn trusted. Calibration answers can't be deleted, nor can their gold games, so the names used stay counted. A lock
 * per account makes answers sent at the same time take turns counting.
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
  -- Who froze it. Kept as null if their account is removed: the snapshot still says what a fit was run on.
  created_by     uuid        default auth.uid() references auth.users (id) on delete set null,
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

-- No insert on pool_games or pool_labels: sharing goes through share_pool_game.
grant select, delete on public.pool_games to authenticated;
grant update (status, reason, checked_version, checked_at) on public.pool_games to authenticated;
grant select on public.pool_labels to authenticated;
grant select (id, log, deck, active, created_at), insert, update, delete on public.gold_games to authenticated;
grant select, insert, update, delete on public.gold_labels to authenticated;
grant select, insert on public.calibration_labels to authenticated;
grant select (user_id, model, tier, updated_at) on public.labeler_tiers to authenticated;
grant select, insert on public.training_snapshots to authenticated;
