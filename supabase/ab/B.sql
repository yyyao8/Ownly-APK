-- Ownly isolated phase 2 probe. Project B only.
begin;
create schema if not exists ownly_ab_v2;
revoke all on schema ownly_ab_v2 from public, anon, authenticated;
grant usage on schema ownly_ab_v2 to service_role;

create table if not exists ownly_ab_v2.routes (
  owner_id uuid primary key,
  ledger_id uuid not null unique,
  site text not null check (site='B'),
  unique (owner_id,ledger_id,site)
);
create table if not exists ownly_ab_v2.samples (
  ledger_id uuid primary key,
  owner_id uuid not null unique,
  site text not null default 'B' check (site = 'B'),
  run_id uuid not null,
  sample_cents integer not null check (sample_cents = 1234),
  foreign key (owner_id,ledger_id,site) references ownly_ab_v2.routes(owner_id,ledger_id,site)
);
alter table ownly_ab_v2.routes enable row level security;
alter table ownly_ab_v2.samples enable row level security;
revoke all on ownly_ab_v2.routes, ownly_ab_v2.samples from public, anon, authenticated;
grant select on ownly_ab_v2.routes to service_role;
grant select, insert, update(run_id) on ownly_ab_v2.samples to service_role;

-- NULL run_id checks the binding without writing. Other calls replace one fixed sample.
create or replace function public.ownly_ab_v2_probe(p_owner uuid, p_ledger uuid, p_run uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare result jsonb;
begin
  perform 1 from ownly_ab_v2.routes
    where owner_id=p_owner and ledger_id=p_ledger and site='B';
  if not found then return null; end if;
  if p_run is null then
    return jsonb_build_object('site','B','owner_id',p_owner,'ledger_id',p_ledger);
  end if;
  insert into ownly_ab_v2.samples (owner_id,ledger_id,site,run_id,sample_cents)
    values (p_owner,p_ledger,'B',p_run,1234)
    on conflict (ledger_id) do update set run_id=excluded.run_id
      where ownly_ab_v2.samples.owner_id=p_owner and ownly_ab_v2.samples.site='B';
  if not found then return null; end if;
  select to_jsonb(s) into result from ownly_ab_v2.samples s
    where s.owner_id=p_owner and s.ledger_id=p_ledger and s.site='B' and s.run_id=p_run;
  return result;
end $$;
revoke all on function public.ownly_ab_v2_probe(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.ownly_ab_v2_probe(uuid,uuid,uuid) to service_role;
notify pgrst, 'reload schema';
commit;
