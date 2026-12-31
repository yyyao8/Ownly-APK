-- Both projects, BEFORE the corresponding A.sql / B.sql.
begin;
create schema if not exists ownly_sync;
revoke all on schema ownly_sync from public,anon,authenticated,service_role;
create table if not exists ownly_sync.ledgers (
  owner_id uuid primary key,
  ledger_id uuid unique not null,
  unique(owner_id,ledger_id)
);
create table if not exists ownly_sync.versions (
  owner_id uuid not null,
  ledger_id uuid not null,
  revision integer not null check(revision>0),
  payload text not null check(octet_length(payload) between 2 and 1048576),
  digest text not null check(digest=encode(sha256(convert_to(payload,'UTF8')),'hex')),
  saved_at timestamptz not null default clock_timestamp(),
  primary key(ledger_id,revision),
  foreign key(owner_id,ledger_id) references ownly_sync.ledgers(owner_id,ledger_id)
);
alter table ownly_sync.ledgers enable row level security;
alter table ownly_sync.versions enable row level security;
revoke all on all tables in schema ownly_sync from public,anon,authenticated,service_role;

-- Only append. The expected revision serializes simultaneous writers.
-- (ledger, expected + 1, exact payload) doubles as the retry key.
create or replace function public.ownly_sync_exchange(p_owner uuid,p_ledger uuid,p_base integer,p_payload text,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare head integer; item ownly_sync.versions; result jsonb;
begin
  perform 1 from ownly_sync.ledgers where owner_id=p_owner and ledger_id=p_ledger for update;
  if not found then return null; end if;
  select coalesce(max(revision),0) into head from ownly_sync.versions where ledger_id=p_ledger;
  if p_payload is not null then
    if head=p_base then
      insert into ownly_sync.versions(owner_id,ledger_id,revision,payload,digest)
        values(p_owner,p_ledger,head+1,p_payload,p_digest);
      head:=head+1;
    elsif not exists(select 1 from ownly_sync.versions where ledger_id=p_ledger
         and revision=p_base+1 and digest=p_digest and payload=p_payload) then
      return jsonb_build_object('conflict',true);
    end if;
  end if;
  result:=jsonb_build_object('owner',p_owner,'ledger',p_ledger,'head',head);
  if head=0 then return result; end if;
  select * into item from ownly_sync.versions where ledger_id=p_ledger and owner_id=p_owner
    and revision=case when p_payload is not null then p_base+1 else coalesce(p_base,head) end;
  if not found then return null; end if;
  return result || jsonb_build_object('revision',item.revision,'payload',item.payload,
    'digest',item.digest,'saved',item.saved_at);
end $$;
revoke all on function public.ownly_sync_exchange(uuid,uuid,integer,text,text) from public,anon,authenticated;
grant execute on function public.ownly_sync_exchange(uuid,uuid,integer,text,text) to service_role;
notify pgrst,'reload schema';
commit;
