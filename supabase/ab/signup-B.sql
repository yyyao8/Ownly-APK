-- Apply AFTER B.sql on project B. B never creates an Auth user.
begin;
create or replace function public.ownly_ab_v3_bind(p_owner uuid,p_ledger uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare binding jsonb;
begin
  insert into ownly_ab_v2.routes(owner_id,ledger_id,site) values(p_owner,p_ledger,'B')
    on conflict do nothing;
  select to_jsonb(r) into binding from ownly_ab_v2.routes r
    where r.owner_id=p_owner and r.ledger_id=p_ledger and r.site='B';
  return binding;
end $$;
revoke all on function public.ownly_ab_v3_bind(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ownly_ab_v3_bind(uuid,uuid) to service_role;
notify pgrst, 'reload schema';
commit;
