-- The hand-check (/handcheck): signed-in players rate chosen turns blind, then say whether they agree with the engine's
-- rating. An admin loads the turns (each with its game's anonymised log) from the page; players read the active ones
-- and keep their own answers. Only admins read everyone's answers, to score them.

-- ---------- The turns ----------

create table public.handcheck_turns (
  id         uuid        primary key default gen_random_uuid(),
  -- Which set the turn belongs to, so a later set can sit beside this one.
  set_name   text        not null check (set_name ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  -- Its place in the set, as players meet it.
  n          integer     not null check (n between 1 and 500),
  -- The game's id where it came from (fullbench's) and the turn in it (the engine's half-turn number).
  game       text        not null check (game ~ '^[A-Za-z0-9_-]{1,40}$'),
  seq        integer     not null check (seq between 0 and 2000),
  -- The player's deck type, for the results table.
  arch       text        not null default '' check (char_length(arch) <= 80),
  -- The game's log, anonymised (Player and Opponent). Read by the engine in the browser.
  log        text        not null check (octet_length(log) between 1 and 256000),
  active     boolean     not null default true,
  created_at timestamptz not null default now(),
  unique (set_name, n),
  unique (set_name, game, seq)
);

alter table public.handcheck_turns enable row level security;
create policy "Players read active hand-check turns; admins read all" on public.handcheck_turns for select to authenticated
  using (active or (select public.is_admin()));
create policy "Admins add hand-check turns" on public.handcheck_turns for insert to authenticated with check ((select public.is_admin()));
create policy "Admins change hand-check turns" on public.handcheck_turns for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins delete hand-check turns" on public.handcheck_turns for delete to authenticated using ((select public.is_admin()));

revoke all on public.handcheck_turns from anon, authenticated;
grant select, insert, update, delete on public.handcheck_turns to authenticated;

-- ---------- Players' answers ----------
-- Never deleted by players: an answer, once given, stays (deleting the account deletes it).

create table public.handcheck_answers (
  user_id        uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  turn_id        uuid        not null references public.handcheck_turns (id) on delete cascade,
  -- The player's own rating, given before the engine's is shown. Final once given (the trigger below).
  blind          text        not null check (blind in ('Best', 'Good', 'Inaccuracy', 'Mistake', 'Not sure')),
  -- After the engine's rating is shown: whether they agree, and why.
  agree          text        check (agree in ('Agree', 'Disagree', 'Not sure')),
  note           text        not null default '' check (octet_length(note) <= 2000),
  -- The engine's rating when they rated, and its version: a later engine can rate the turn differently.
  engine         text        not null check (engine in ('Best', 'Good', 'Inaccuracy', 'Mistake', 'Unrated')),
  engine_version integer     not null check (engine_version between 1 and 100000),
  -- When the player last changed it, by their device's clock (milliseconds): the page keeps the newer of its own copy
  -- and this one.
  ts             bigint      not null check (ts > 0),
  updated_at     timestamptz not null default now(),
  primary key (user_id, turn_id)
);

-- The blind rating, and the engine rating it was given against, can't change once saved: changing them after seeing the
-- engine's verdict would make the blind rating meaningless.
create function public.handcheck_answers_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.blind is distinct from old.blind or new.engine is distinct from old.engine or new.engine_version is distinct from old.engine_version then
    raise exception 'Your rating of this turn is final: it was given before you saw the engine''s.' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end $$;

revoke all on function public.handcheck_answers_before_update() from public, anon, authenticated;

create trigger handcheck_answers_before_update before update on public.handcheck_answers
  for each row execute function public.handcheck_answers_before_update();

alter table public.handcheck_answers enable row level security;
create policy "Players read their own hand-check answers; admins read all" on public.handcheck_answers for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));
-- Only on an active turn: a retired turn takes no new answers.
create policy "Players add their own hand-check answers" on public.handcheck_answers for insert to authenticated
  with check ((select auth.uid()) = user_id and exists (select 1 from public.handcheck_turns t where t.id = turn_id and t.active));
create policy "Players change their own hand-check answers" on public.handcheck_answers for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.handcheck_answers from anon, authenticated;
grant select, insert, update on public.handcheck_answers to authenticated;

-- ---------- Who answered ----------

-- A player's name and level as they give them on the page, so the admin can weigh the answers.
create table public.handcheck_reviewers (
  user_id    uuid        primary key default auth.uid() references auth.users (id) on delete cascade,
  name       text        not null default '' check (char_length(name) <= 60),
  level      text        not null default '' check (level in ('', 'Casual', 'Ladder (Great Ball or below)', 'Ladder (Ultra Ball or Master Ball)', 'League Cups / Challenges', 'Regionals or above')),
  updated_at timestamptz not null default now()
);

alter table public.handcheck_reviewers enable row level security;
create policy "Players read their own reviewer line; admins read all" on public.handcheck_reviewers for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));
create policy "Players add their own reviewer line" on public.handcheck_reviewers for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Players change their own reviewer line" on public.handcheck_reviewers for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.handcheck_reviewers from anon, authenticated;
grant select, insert, update on public.handcheck_reviewers to authenticated;
