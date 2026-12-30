-- Both projects, B first. Export and verify a private backup before pruning.
begin;
set local lock_timeout='5s';
lock table ownly_sync.versions in share row exclusive mode;
create or replace function ownly_sync.trim_versions() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  -- The existing exchange RPC holds the ledger row lock until commit.
  delete from ownly_sync.versions
    where ledger_id=new.ledger_id and revision<=new.revision-3;
  return new;
end $$;
revoke all on function ownly_sync.trim_versions() from public, anon, authenticated, service_role;
drop trigger if exists ownly_keep_three on ownly_sync.versions;
create trigger ownly_keep_three after insert on ownly_sync.versions
for each row execute function ownly_sync.trim_versions();

with heads as (select ledger_id,max(revision) as head from ownly_sync.versions group by ledger_id)
delete from ownly_sync.versions v using heads h
where v.ledger_id=h.ledger_id and v.revision<=h.head-3;
commit;
