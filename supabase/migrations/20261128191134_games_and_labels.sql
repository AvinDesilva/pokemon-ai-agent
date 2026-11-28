-- Each signed-in player's saved games and their turn labels. Row-level security keeps every row private to the
-- account that owns it: a player can read and change only their own games and labels.

create table public.games (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id         text        not null,                 -- hash of the log text (library.ts hashLog)
  log        text        not null,
  deck       text        not null default '',
  swap       boolean     not null default false,
  source     text        not null default 'manual' check (source in ('manual', 'agent-live')),
  added_at   timestamptz not null default now(),
  player     text        not null,                 -- the user's name in the log (GameRecord.user)
  opponent   text        not null,
  user_deck  text        not null default '',
  opp_deck   text        not null default '',
  winner     text,
  turns      integer     not null default 0,
  played_on  date,
  went_first boolean,
  primary key (user_id, id)
);

create table public.labels (
  user_id     uuid        not null default auth.uid(),
  game_id     text        not null,
  seq         integer     not null,                -- TurnReview.seq
  labeler     text        not null,
  turn        integer     not null,
  label       text        not null check (label in ('Best', 'Good', 'Inaccuracy', 'Mistake', 'Unsure')),
  confidence  smallint    not null check (confidence between 1 and 3),
  better_line text,
  at          timestamptz not null,
  engine      jsonb       not null,                -- { label, gap, version } when the label was made
  primary key (user_id, game_id, seq, labeler),
  foreign key (user_id, game_id) references public.games (user_id, id) on delete cascade
);

alter table public.games enable row level security;
alter table public.labels enable row level security;

create policy "Players read their own games" on public.games for select to authenticated using ((select auth.uid()) = user_id);
create policy "Players add their own games" on public.games for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Players change their own games" on public.games for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Players delete their own games" on public.games for delete to authenticated using ((select auth.uid()) = user_id);

create policy "Players read their own labels" on public.labels for select to authenticated using ((select auth.uid()) = user_id);
create policy "Players add their own labels" on public.labels for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Players change their own labels" on public.labels for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Players delete their own labels" on public.labels for delete to authenticated using ((select auth.uid()) = user_id);

-- Only signed-in players reach these tables through the API (row-level security narrows it to their own rows).
revoke all on public.games, public.labels from anon;
grant select, insert, update, delete on public.games, public.labels to authenticated;
