-- Private claim requests are independent of public roster credits and Auth users.
create table exm_member.roster_claim_requests (
  id uuid primary key default gen_random_uuid(),
  handle text not null references exm_member.roster_credits(handle),
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  evidence text not null check (char_length(evidence) between 1 and 500),
  receipt_hash text not null unique check (receipt_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'pending' check (status in ('pending','approved','rejected','claimed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index roster_claim_handle on exm_member.roster_claim_requests(handle);
create unique index roster_claim_approved_handle on exm_member.roster_claim_requests(handle) where status='approved';
alter table exm_member.roster_claim_requests enable row level security;
revoke all on exm_member.roster_claim_requests from public, anon, authenticated;
grant select, insert, update on exm_member.roster_claim_requests to service_role;

create function exm_member.request_roster_claim(p_handle text,p_email text,p_evidence text,p_hash text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from exm_member.roster_credits where handle=p_handle and profile_id is null for update;
  if not found then return jsonb_build_object('error','missing'); end if;
  insert into exm_member.roster_claim_requests(handle,email,evidence,receipt_hash)
    values(p_handle,p_email,p_evidence,p_hash) on conflict do nothing;
  if not found then return jsonb_build_object('error','claim_pending'); end if;
  return jsonb_build_object('status','pending');
end;
$$;

revoke all on function exm_member.request_roster_claim(text,text,text,text) from public, anon, authenticated;
grant execute on function exm_member.request_roster_claim(text,text,text,text) to service_role;

create function public.exm_member_roster_claim_request(p_handle text,p_email text,p_evidence text,p_hash text)
returns jsonb language sql security invoker set search_path = ''
as $$
  select exm_member.request_roster_claim(p_handle,p_email,p_evidence,p_hash)
$$;

create function public.exm_member_roster_claim_status(p_hash text)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select coalesce((select jsonb_build_object('status',status) from exm_member.roster_claim_requests
    where receipt_hash=p_hash),jsonb_build_object('error','missing'))
$$;

create function exm_member.review_roster_claim(p_token text,p_action text,p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare actor uuid := exm_member.actor(p_token);
declare claim exm_member.roster_claim_requests;
declare result jsonb;
begin
  if actor is null then return jsonb_build_object('error','signin'); end if;
  if not exists(select 1 from exm_member.founder_authority where profile_id=actor)
    or not exm_member.allowed(actor,'{}') then return jsonb_build_object('error','forbidden'); end if;

  if p_action='list' then
    return jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(r)) from (
      select id, handle, email, evidence, status, created_at from exm_member.roster_claim_requests
      order by case status when 'pending' then 0 when 'approved' then 1 else 2 end, created_at desc, id
      limit 100
    ) r),'[]'::jsonb));
  end if;

  select * into claim from exm_member.roster_claim_requests where id=p_id;
  if not found then return jsonb_build_object('error','missing'); end if;
  -- Lock the roster record first in every write so competing approvals and
  -- final links are serialized without changing any artist history.
  perform 1 from exm_member.roster_credits where handle=claim.handle and profile_id is null for update;
  if not found then return jsonb_build_object('error','claimed'); end if;
  select * into claim from exm_member.roster_claim_requests where id=p_id for update;

  if p_action='link' and claim.status='approved' then
    -- Require an EXM profile created by the completed signup and a provider
    -- invitation with confirmed ownership. The existing linker stays in charge
    -- of account uniqueness, champion badges, historical rewards and ownership.
    if not exists(select 1 from auth.users u join exm_member.profiles p on p.id=u.id
      where lower(u.email)=claim.email and u.invited_at >= claim.reviewed_at and u.email_confirmed_at >= u.invited_at
        and u.last_sign_in_at >= p.created_at and u.deleted_at is null
        and u.raw_app_meta_data -> 'exm_registration_pending' is distinct from 'true'::jsonb) then
      return jsonb_build_object('error','unverified_invite');
    end if;
    result := exm_member.link_invited_roster(p_token,claim.handle,claim.email);
    if result ? 'error' then return result; end if;
    update exm_member.roster_claim_requests set status='claimed', reviewed_at=now() where id=p_id;
    update exm_member.roster_claim_requests set status='rejected', reviewed_at=now()
      where handle=claim.handle and id<>p_id and status='pending';
    return jsonb_build_object('status','claimed');
  elsif p_action='approve' and claim.status='pending' then
    if exists(select 1 from exm_member.roster_claim_requests where handle=claim.handle and status='approved') then
      return jsonb_build_object('error','claim_pending');
    end if;
    update exm_member.roster_claim_requests set status='approved', reviewed_at=now() where id=p_id;
  elsif p_action='reject' and claim.status in ('pending','approved') then
    update exm_member.roster_claim_requests set status='rejected', reviewed_at=now() where id=p_id;
  else
    return jsonb_build_object('error','claim_state');
  end if;
  insert into exm_member.audit(actor_id,action,subject) values(actor,'roster_claim_' || p_action,claim.handle);
  return jsonb_build_object('status',case p_action when 'approve' then 'approved' else 'rejected' end);
end;
$$;

revoke all on function exm_member.review_roster_claim(text,text,uuid) from public, anon, authenticated;
grant execute on function exm_member.review_roster_claim(text,text,uuid) to service_role;

create function public.exm_member_roster_claim_review(p_token text,p_action text,p_id uuid default null)
returns jsonb language sql security invoker set search_path = ''
as $$
  select exm_member.review_roster_claim(p_token,p_action,p_id)
$$;

revoke all on function public.exm_member_roster_claim_request(text,text,text,text),
  public.exm_member_roster_claim_status(text), public.exm_member_roster_claim_review(text,text,uuid)
  from public, anon, authenticated;
grant execute on function public.exm_member_roster_claim_request(text,text,text,text),
  public.exm_member_roster_claim_status(text), public.exm_member_roster_claim_review(text,text,uuid)
  to service_role;

-- Route claim finalization exclusively through founder review and its approval state.
revoke execute on function public.exm_member_link_invited_roster(text,text,text) from service_role;
revoke execute on function exm_member.link_invited_roster(text,text,text) from service_role;
