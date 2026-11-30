-- Each signed-in player's saved deck lists, picked on the home page instead of pasting the same list every game.
-- A deck is named by the player, and the name is its key: saving under a name that exists replaces that deck's list.
-- Row-level security keeps every deck private to the account that owns it, like games and labels.

create table public.decks (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  name       text        not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  list       text        not null check (octet_length(list) between 1 and 20000),  -- as pasted from TCG Live's deck builder
  updated_at timestamptz not null default now(),
  primary key (user_id, name)
);

-- At most 100 decks per player. Saving over an existing deck is always allowed: an upsert runs this trigger before it
-- finds the conflict, so a player at the limit could otherwise never update a deck.
-- The trigger runs before row-level security checks the row, so it only ever looks at the caller's own decks: a row
-- for anyone else goes straight on to be refused by the policy, and its errors can't hint at what another player has.
create function public.decks_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is distinct from auth.uid() then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('decks ' || new.user_id::text, 0));
  if not exists (select 1 from public.decks where user_id = new.user_id and name = new.name)
     and (select count(*) from public.decks where user_id = new.user_id) >= 100 then
    raise exception 'You can save at most 100 decks. Delete one to save another.' using errcode = 'P0001';
  end if;
  return new;
end $$;

revoke all on function public.decks_before_insert() from public, anon, authenticated;

create trigger decks_before_insert before insert on public.decks
  for each row execute function public.decks_before_insert();

alter table public.decks enable row level security;

create policy "Players read their own decks" on public.decks for select to authenticated using ((select auth.uid()) = user_id);
create policy "Players add their own decks" on public.decks for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Players change their own decks" on public.decks for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Players delete their own decks" on public.decks for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.decks from anon;
grant select, insert, update, delete on public.decks to authenticated;
