-- A only. Admin preassignment MUST precede the first login.
begin;
create table if not exists ownly_sync.routes(
  owner_id uuid primary key references auth.users(id),
  ledger_id uuid unique not null default gen_random_uuid(),
  site text not null default 'B' check(site in ('A','B'))
);
alter table ownly_sync.routes enable row level security;
revoke all on ownly_sync.routes from public,anon,authenticated,service_role;
create table if not exists ownly_sync.signup_allow (
  email text primary key check(email=lower(btrim(email)) and email <> ''),
  expires_at timestamptz not null
);
alter table ownly_sync.signup_allow enable row level security;
revoke all on ownly_sync.signup_allow from public, anon, authenticated, service_role;

-- Before User Created hook. No public API grants. Email only limits enrolment.
grant usage on schema ownly_sync to supabase_auth_admin;
grant select on ownly_sync.signup_allow to supabase_auth_admin;
drop policy if exists ownly_signup_read on ownly_sync.signup_allow;
create policy ownly_signup_read on ownly_sync.signup_allow for select to supabase_auth_admin using (true);
create or replace function public.ownly_sync_signup(event jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if coalesce(event #>> '{user,is_anonymous}', 'false')='false'
     and event #>> '{user,app_metadata,provider}'='email'
     and exists(select 1 from ownly_sync.signup_allow
       where email=lower(btrim(event #>> '{user,email}')) and expires_at>now()) then
    return '{}'::jsonb;
  end if;
  return '{"error":{"http_code":403,"message":"Registration unavailable"}}'::jsonb;
end $$;
revoke all on function public.ownly_sync_signup(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.ownly_sync_signup(jsonb) to supabase_auth_admin;


create or replace function public.ownly_sync_route(p_owner uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r ownly_sync.routes;
begin
  perform 1 from auth.users where id=p_owner and email_confirmed_at is not null
    and is_anonymous=false and role='authenticated' and deleted_at is null and email is not null;
  if not found then return null; end if;
  insert into ownly_sync.routes(owner_id) values(p_owner) on conflict(owner_id) do nothing;
  select * into strict r from ownly_sync.routes where owner_id=p_owner;
  if r.site='A' then
    insert into ownly_sync.ledgers values(p_owner,r.ledger_id) on conflict do nothing;
    perform 1 from ownly_sync.ledgers where owner_id=p_owner and ledger_id=r.ledger_id;
    if not found then return null; end if;
  end if;
  return to_jsonb(r);
end $$;
revoke all on function public.ownly_sync_route(uuid) from public,anon,authenticated;
grant execute on function public.ownly_sync_route(uuid) to service_role;
notify pgrst,'reload schema';
commit;
