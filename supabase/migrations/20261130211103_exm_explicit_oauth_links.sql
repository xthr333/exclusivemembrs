-- Provider links attach to the existing Supabase-backed EXM profile.
-- Only the Worker can request a link or lookup after verifying the OAuth subject.
create table exm_member.oauth_identities (
  provider text not null check (provider in ('google', 'discord')),
  subject_hash text not null check (subject_hash ~ '^[a-f0-9]{64}$'),
  profile_id uuid not null references exm_member.profiles(id) on delete cascade,
  linked_at timestamptz not null default now(),
  primary key (provider, subject_hash),
  unique (profile_id, provider)
);
alter table exm_member.oauth_identities enable row level security;
revoke all on exm_member.oauth_identities from public, anon, authenticated;
grant select, insert on exm_member.oauth_identities to service_role;

create function public.exm_member_oauth_link(p_token text, p_provider text, p_subject text)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  member_id uuid := exm_member.actor(p_token);
begin
  if member_id is null or exm_member.needs_mfa(member_id) then
    return false;
  end if;
  insert into exm_member.oauth_identities (provider, subject_hash, profile_id)
    values (p_provider, p_subject, member_id)
    on conflict do nothing;
  return exists (
    select 1 from exm_member.oauth_identities
      where provider = p_provider and subject_hash = p_subject and profile_id = member_id
  );
end;
$$;

create function public.exm_member_oauth_lookup(p_provider text, p_subject text)
returns uuid language sql stable security invoker set search_path = ''
as $$
  select profile_id from exm_member.oauth_identities
    where provider = p_provider and subject_hash = p_subject
$$;

revoke all on function public.exm_member_oauth_link(text,text,text),
  public.exm_member_oauth_lookup(text,text) from public, anon, authenticated;
grant execute on function public.exm_member_oauth_link(text,text,text),
  public.exm_member_oauth_lookup(text,text) to service_role;
