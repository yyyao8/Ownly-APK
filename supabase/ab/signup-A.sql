-- Apply AFTER A.sql on project A. Keep signups disabled during deployment.
begin;
create table if not exists ownly_ab_v2.signup_window (
  singleton boolean primary key check(singleton),
  starts_at timestamptz not null default clock_timestamp()
);
insert into ownly_ab_v2.signup_window(singleton) values(true) on conflict do nothing;
create table if not exists ownly_ab_v2.signup_allow (
  email text primary key check(email=lower(btrim(email)) and email <> ''),
  expires_at timestamptz not null
);
alter table ownly_ab_v2.signup_allow enable row level security;
alter table ownly_ab_v2.signup_window enable row level security;
revoke all on ownly_ab_v2.signup_allow, ownly_ab_v2.signup_window from public, anon, authenticated, service_role;
alter table ownly_ab_v2.routes add column if not exists auto_b boolean not null default false check(not auto_b or site='B');

-- Before User Created hook. No public API grants. Email only limits enrolment.
grant usage on schema ownly_ab_v2 to supabase_auth_admin;
grant select on ownly_ab_v2.signup_allow to supabase_auth_admin;
drop policy if exists ownly_signup_read on ownly_ab_v2.signup_allow;
create policy ownly_signup_read on ownly_ab_v2.signup_allow for select to supabase_auth_admin using (true);
create or replace function public.ownly_before_signup(event jsonb)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if coalesce(event #>> '{user,is_anonymous}', 'false')='false'
     and event #>> '{user,app_metadata,provider}'='email'
     and exists(select 1 from ownly_ab_v2.signup_allow
       where email=lower(btrim(event #>> '{user,email}')) and expires_at>now()) then
    return '{}'::jsonb;
  end if;
  return '{"error":{"http_code":403,"message":"Registration unavailable"}}'::jsonb;
end $$;
revoke all on function public.ownly_before_signup(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.ownly_before_signup(jsonb) to supabase_auth_admin;

-- Restricted to the gateway. Historical unassigned identities remain unassigned.
create or replace function public.ownly_ab_v3_route(p_owner uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare created timestamptz; binding jsonb;
begin
  select created_at into created from auth.users
    where id=p_owner and email_confirmed_at is not null and is_anonymous=false
      and deleted_at is null and role='authenticated' and email is not null;
  if not found then return null; end if;
  select to_jsonb(r) into binding from ownly_ab_v2.routes r where owner_id=p_owner;
  if found then return binding; end if;
  if not exists(select 1 from ownly_ab_v2.signup_window where starts_at <= created) then
    return null;
  end if;
  insert into ownly_ab_v2.routes(owner_id,site,auto_b) values(p_owner,'B',true)
    on conflict(owner_id) do nothing;
  select to_jsonb(r) into binding from ownly_ab_v2.routes r where owner_id=p_owner;
  return binding;
end $$;
revoke all on function public.ownly_ab_v3_route(uuid) from public,anon,authenticated;
grant execute on function public.ownly_ab_v3_route(uuid) to service_role;
notify pgrst, 'reload schema';
commit;
