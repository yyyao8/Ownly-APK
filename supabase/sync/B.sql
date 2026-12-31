-- B only. No Auth accounts on this project.
begin;
create or replace function public.ownly_sync_bind(p_owner uuid,p_ledger uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare binding jsonb;
begin
  insert into ownly_sync.ledgers(owner_id,ledger_id) values(p_owner,p_ledger)
    on conflict do nothing;
  select to_jsonb(r) into binding from ownly_sync.ledgers r
    where r.owner_id=p_owner and r.ledger_id=p_ledger;
  return binding;
end $$;
revoke all on function public.ownly_sync_bind(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ownly_sync_bind(uuid,uuid) to service_role;
notify pgrst, 'reload schema';
commit;
