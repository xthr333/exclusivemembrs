-- Reserve a single provider submission before contacting Supabase Auth.
alter table exm_member.roster_claim_requests
  add column native_invite_requested_at timestamptz,
  add column native_invite_submitted_at timestamptz;

create function exm_member.roster_invite_dispatch(p_token text,p_id uuid,p_action text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare caller uuid := exm_member.actor(p_token);
declare claim exm_member.roster_claim_requests;
begin
  if caller is null then return jsonb_build_object('error','signin'); end if;
  if not exists(select 1 from exm_member.founder_authority where profile_id=caller)
    or not exm_member.allowed(caller,'{}') then return jsonb_build_object('error','forbidden'); end if;
  select * into claim from exm_member.roster_claim_requests where id=p_id;
  if not found then return jsonb_build_object('error','missing'); end if;
  perform 1 from exm_member.roster_credits where handle=claim.handle and profile_id is null for update;
  if not found then return jsonb_build_object('error','claimed'); end if;
  select * into claim from exm_member.roster_claim_requests where id=p_id for update;

  if p_action='submitted' and claim.native_invite_requested_at is not null then
    update exm_member.roster_claim_requests set native_invite_submitted_at=coalesce(native_invite_submitted_at,now()) where id=p_id;
    return jsonb_build_object('status','submitted');
  end if;
  if claim.status<>'approved' or claim.existing_account_id is not null or claim.invitation_expires_at is not null then
    return jsonb_build_object('error','claim_state');
  end if;
  if p_action='rate_limited' and claim.native_invite_requested_at is not null and claim.native_invite_submitted_at is null then
    if not exists(select 1 from auth.users u where lower(u.email)=claim.email and u.deleted_at is null) then
      update exm_member.roster_claim_requests set native_invite_requested_at=null where id=p_id;
    end if;
    return jsonb_build_object('status','rate_limited');
  end if;
  if p_action<>'reserve' then return jsonb_build_object('error','claim_state'); end if;

  perform pg_advisory_xact_lock(hashtextextended('exm:roster-invite:' || claim.email,0));
  if claim.native_invite_submitted_at is not null or exists(
    select 1 from auth.users u where lower(u.email)=claim.email and u.deleted_at is null and u.invited_at>=claim.reviewed_at
  ) then return jsonb_build_object('status','submitted'); end if;
  if exists(select 1 from exm_member.roster_claim_requests c where c.email=claim.email and c.native_invite_requested_at is not null) then
    return jsonb_build_object('error','invite_uncertain');
  end if;
  if exists(select 1 from auth.users u where lower(u.email)=claim.email and u.deleted_at is null) then
    return jsonb_build_object('error','invite_existing_account');
  end if;
  update exm_member.roster_claim_requests set native_invite_requested_at=now() where id=p_id;
  insert into exm_member.audit(actor_id,action,subject) values(caller,'roster_claim_invite_requested',claim.handle);
  return jsonb_build_object('status','reserved','email',claim.email);
end;
$$;

create function public.exm_member_roster_invite_dispatch(p_token text,p_id uuid,p_action text)
returns jsonb language sql security invoker set search_path = ''
as $$ select exm_member.roster_invite_dispatch(p_token,p_id,p_action) $$;

revoke all on function exm_member.roster_invite_dispatch(text,uuid,text),
  public.exm_member_roster_invite_dispatch(text,uuid,text) from public,anon,authenticated;
grant execute on function exm_member.roster_invite_dispatch(text,uuid,text),
  public.exm_member_roster_invite_dispatch(text,uuid,text) to service_role;
