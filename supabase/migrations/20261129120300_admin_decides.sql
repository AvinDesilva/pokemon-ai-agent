-- Admins update a shared game's status and reason only: the check fields (checked_version, checked_at) are the
-- job's, so an admin's write can't touch them, and every admin update is a decision.
revoke update (checked_version, checked_at) on public.pool_games from authenticated;

-- Any change an admin makes to a shared game's status or reason makes it the admin's decision (decided_by 'admin'),
-- not only a change of status: so an admin can keep a game the check held (or approved) as it is, without the check
-- changing it later. Setting it to pending still hands it back to the job ('job'). As in 20261129120200_pool_check.sql
-- otherwise: a signed-in caller here is an admin (only admins can update shared games); the job's secret key and SQL
-- in the dashboard have no signed-in user, and leave decided_by as the statement gives it.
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
    new.decided_by := case when new.status = 'pending' then 'job' else 'admin' end;
  end if;
  return new;
end $$;
