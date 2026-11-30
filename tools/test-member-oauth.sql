-- Run after the OAuth migration on an isolated fixture DB, inside a rollback-only transaction.
-- It requires two enrolled fixture members without MFA.
do $$
begin
  if has_function_privilege('anon', 'public.exm_member_oauth_link(text,text,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.exm_member_oauth_lookup(text,text)', 'EXECUTE')
    or has_table_privilege('authenticated', 'exm_member.oauth_identities', 'SELECT') then
    raise exception 'OAuth identity registry leaked client permissions';
  end if;
end;
$$;

set local role service_role;
do $$
declare
  ids uuid[];
  token_one text := repeat('a', 64);
  token_two text := repeat('b', 64);
  subject_one text := repeat('4', 64);
  subject_two text := repeat('5', 64);
begin
  select array(select id from exm_member.profiles where not exm_member.needs_mfa(id) order by id limit 2) into ids;
  if cardinality(ids) <> 2 then raise exception 'Two eligible fixture profiles required'; end if;
  if public.exm_member_open_hosted_session(ids[1], token_one) is distinct from false
    or public.exm_member_open_hosted_session(ids[2], token_two) is distinct from false then
    raise exception 'Could not establish fixture sessions';
  end if;
  if public.exm_member_oauth_lookup('google', subject_one) is not null
    or public.exm_member_oauth_link(repeat('c',64), 'google', subject_one) is distinct from false then
    raise exception 'An unlinked subject or unauthorized link was accepted';
  end if;
  if public.exm_member_oauth_link(token_one, 'google', subject_one) is distinct from true then
    raise exception 'An authorized link failed';
  end if;
  if public.exm_member_oauth_link(token_one, 'google', subject_one) is distinct from true then
    raise exception 'Explicit link must be repeatable for the same profile';
  end if;
  if public.exm_member_oauth_lookup('google', subject_one) is distinct from ids[1] then
    raise exception 'Linked subject did not resolve to the existing profile';
  end if;
  if public.exm_member_oauth_link(token_two, 'google', subject_one) is distinct from false
    or public.exm_member_oauth_link(token_one, 'google', subject_two) is distinct from false
    or public.exm_member_oauth_lookup('google', subject_two) is not null then
    raise exception 'A conflicting profile or second same-provider link was accepted';
  end if;
  if public.exm_member_oauth_link(token_two, 'discord', subject_one) is distinct from true then
    raise exception 'A distinct provider link failed';
  end if;
  if public.exm_member_oauth_lookup('discord', subject_one) is distinct from ids[2] then
    raise exception 'Provider subjects must be namespaced';
  end if;
end;
$$;
reset role;
