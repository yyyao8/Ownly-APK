-- Ownly project A only. Run in Dashboard SQL Editor as the project owner.
-- No auth.users writes, production ledger tables, grants to anon or RPCs.
begin;

create table if not exists public.ownly_probe_ledgers (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  ledger_id uuid not null unique default gen_random_uuid(),
  site text not null default 'A' check (site = 'A')
);
create table if not exists public.ownly_probe_entries (
  ledger_id uuid primary key references public.ownly_probe_ledgers(ledger_id) on delete cascade,
  run_id uuid not null,
  sample_cents integer not null check (sample_cents = 1234)
);

alter table public.ownly_probe_ledgers enable row level security;
alter table public.ownly_probe_entries enable row level security;
revoke all on public.ownly_probe_ledgers, public.ownly_probe_entries from public, anon, authenticated;
grant select on public.ownly_probe_ledgers to authenticated;
grant select, insert on public.ownly_probe_entries to authenticated;
grant update (run_id, sample_cents) on public.ownly_probe_entries to authenticated;

-- Only the Dashboard owner may provision a ledger or choose a site.
drop policy if exists ownly_probe_assignment on public.ownly_probe_ledgers;
create policy ownly_probe_assignment on public.ownly_probe_ledgers
  for select to authenticated using (owner_id = (select auth.uid()));

drop policy if exists ownly_probe_owner on public.ownly_probe_entries;
create policy ownly_probe_owner on public.ownly_probe_entries
  for all to authenticated
  using (ledger_id in (select l.ledger_id from public.ownly_probe_ledgers l
                       where l.owner_id = (select auth.uid()) and l.site = 'A'))
  with check (ledger_id in (select l.ledger_id from public.ownly_probe_ledgers l
                            where l.owner_id = (select auth.uid()) and l.site = 'A'));

-- Fail closed if there are unrelated policies on these dedicated tables.
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public'
    and ((tablename = 'ownly_probe_ledgers' and policyname <> 'ownly_probe_assignment')
      or (tablename = 'ownly_probe_entries' and policyname <> 'ownly_probe_owner'))) then
    raise exception 'Unexpected policy on Ownly probe tables';
  end if;
end $$;
commit;
