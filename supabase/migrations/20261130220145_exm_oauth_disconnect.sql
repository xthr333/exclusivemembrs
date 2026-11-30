-- Serialize provider link changes and OAuth session issuance on the existing
-- profile row. Disconnect removes the link and its account's sessions together.
grant delete on exm_member.oauth_identities to service_role;

create or replace function public.exm_member_oauth_link(p_token text, p_provider text, p_subject text)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  member_id uuid := exm_member.actor(p_token);
begin
  perform 1 from exm_member.profiles where id = member_id for update;
  if not found or exm_member.actor(p_token) is distinct from member_id or exm_member.needs_mfa(member_id) then
    return false;
  end if;
  insert into exm_member.oauth_identities (provider, subject_hash, profile_id, linked_at)
    values (p_provider, p_subject, member_id, clock_timestamp())
    on conflict do nothing;
  return exists (
    select 1 from exm_member.oauth_identities
      where provider = p_provider and subject_hash = p_subject and profile_id = member_id
  );
end;
$$;

create function public.exm_member_oauth_connections(p_token text)
returns text[] language sql stable security invoker set search_path = ''
as $$
  select case when member_id is not null then array(
    select provider from exm_member.oauth_identities where profile_id = member_id order by provider
  ) end
  from (select exm_member.actor(p_token) as member_id) as acting_member
$$;

create function public.exm_member_oauth_disconnect(p_token text, p_provider text)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  member_id uuid := exm_member.actor(p_token);
begin
  perform 1 from exm_member.profiles where id = member_id for update;
  if not found or exm_member.actor(p_token) is distinct from member_id or exm_member.needs_mfa(member_id) then
    return null;
  end if;
  delete from exm_member.oauth_identities where profile_id = member_id and provider = p_provider;
  if not found then return false; end if;

  delete from exm_member.sessions where profile_id = member_id;
  return true;
end;
$$;

create function public.exm_member_oauth_open_session(
  p_id uuid, p_provider text, p_subject text, p_started_ms bigint, p_token text
)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from exm_member.profiles where id = p_id for update;
  if not found or not exists (
    select 1 from exm_member.oauth_identities
    where provider = p_provider and subject_hash = p_subject and profile_id = p_id
      and linked_at <= to_timestamp(p_started_ms / 1000.0)
  ) then return null; end if;

  return public.exm_member_open_hosted_session(p_id, p_token);
end;
$$;

revoke all on function public.exm_member_oauth_connections(text),
  public.exm_member_oauth_disconnect(text,text),
  public.exm_member_oauth_open_session(uuid,text,text,bigint,text) from public, anon, authenticated;
grant execute on function public.exm_member_oauth_connections(text),
  public.exm_member_oauth_disconnect(text,text),
  public.exm_member_oauth_open_session(uuid,text,text,bigint,text) to service_role;
