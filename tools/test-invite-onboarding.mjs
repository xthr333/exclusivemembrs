import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import worker from '../server/production.mjs';
import { isLoopback, provider } from '../server/member-api.mjs';

const env = { ...process.env, EXM_MEMBER_MODE: 'members', EXM_PUBLIC_SIGNUP: 'verified-email' };
assert.ok([env.EXM_MEMBER_AUTH_URL, env.EXM_MEMBER_DATA_URL].every(url => url && isLoopback(url)));
const sql = input => execFileSync('docker', ['exec', '-i', 'exm-integrated-fixture-pg', 'psql', '-U', 'postgres',
  '-d', 'exm_fixture', '-v', 'ON_ERROR_STOP=1', '-Atq'], { input, encoding: 'utf8' }).trim();
assert.equal(sql('select current_database();'), 'exm_fixture');
assert.equal(sql('select count(*) from exm_member.founder_authority;'), '0', 'Use a fixture without an existing founder anchor.');

const suffix = randomBytes(5).toString('hex');
const username = 'invited-' + suffix;
const roster = 'roster-' + suffix;
const email = username + '@example.test';
const expiredEmail = 'expired-' + suffix + '@example.test';
const ownerEmail = 'founder-' + suffix + '@example.test';
const otherEmail = 'other-' + suffix + '@example.test';
const password = 'Invitation fixture password ' + suffix;
const origin = 'https://exclusivemembrs.com';
const ip = '198.51.100.' + (Number.parseInt(suffix.slice(0, 2), 16) % 254 + 1);
const send = (area, action, data, cookie, config = env, requestOrigin = origin) =>
  worker.fetch(new Request(origin + '/api/' + area + '/' + action, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'CF-Connecting-IP': ip, Origin: requestOrigin, Cookie: cookie || '', 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  }), config);
const member = (...args) => send('members', ...args);
const platform = (...args) => send('platform', ...args);
const cookieValue = response => response.headers.get('Set-Cookie').split(';')[0];
const db = provider(env);

async function makeInvite(recipient) {
  const response = await fetch(env.EXM_MEMBER_AUTH_URL + '/admin/generate_link', {
    method: 'POST', headers: { apikey: env.EXM_MEMBER_SERVICE_ROLE_KEY,
      Authorization: 'Bearer ' + env.EXM_MEMBER_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'invite', email: recipient }),
  });
  assert.ok(response.ok, 'Isolated Auth must generate the invite without sending mail.');
  const { hashed_token: token } = await response.json();
  assert.ok(/^[a-f0-9]{56,64}$/.test(token), 'Isolated Auth must return a hashed invite token.');
  return token;
}

let ownerId;
try {
  const owner = await db.createAccount({ email: ownerEmail, password, email_confirm: true });
  const other = await db.createAccount({ email: otherEmail, password, email_confirm: true });
  ownerId = owner.id;
  assert.ok([owner.id, other.id].every(id => /^[a-f0-9-]{36}$/.test(id)));
  sql(`begin;
    insert into exm_member.profiles(id,username,display_name) values
    ('${owner.id}','founder-${suffix}','Fixture founder'), ('${other.id}','other-${suffix}','Fixture member');
    insert into exm_member.staff(profile_id,role) values ('${owner.id}','owner');
    insert into exm_member.founder_authority(profile_id) values ('${owner.id}');
    insert into exm_member.reserved_handles(username) values ('${roster}');
    insert into exm_member.roster_credits(handle,credit,category,route) values ('${roster}','Fixture champion','artist','/legacy');
    insert into exm_member.roster_titles(handle,season,title,credited_as) values ('${roster}',3,'Fixture championship','Fixture artist');
    commit;`);

  const founderSession = cookieValue(await member('login', { email: ownerEmail, password }));
  const otherSession = cookieValue(await member('login', { email: otherEmail, password }));
  const claim = { handle: roster, email };
  const ageConsent = { birthDate: '2000-01-01', privacyAccepted: true };
  assert.equal((await platform('roster_link', claim, founderSession)).status, 409);
  assert.equal((await platform('roster_link', claim, otherSession)).status, 403);

  const expiredToken = await makeInvite(expiredEmail);
  sql(`update auth.users set confirmation_sent_at=now()-interval '7 days' where email='${expiredEmail}';`);
  assert.equal((await member('signup-invite', { ...ageConsent, token: expiredToken })).status, 401);
  const token = await makeInvite(email);
  const invite = { ...ageConsent, token };
  assert.equal((await member('signup-invite', invite, otherSession)).status, 409);
  assert.equal((await member('signup-invite', invite, '', { ...env, EXM_PUBLIC_SIGNUP: '' })).status, 404);
  assert.equal((await member('signup-invite', invite, '', env, 'https://unrelated.test')).status, 403);
  assert.equal((await member('signup-invite', { ...invite, privacyAccepted: false })).status, 400);
  const accepted = await member('signup-invite', invite);
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { verified: true });
  assert.match(accepted.headers.get('Set-Cookie'), /^__Host-exm_signup=.*Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
  const proof = cookieValue(accepted);
  assert.equal((await member('signup-invite', invite)).status, 401);
  assert.equal((await platform('roster_link', claim, founderSession)).status, 409);
  assert.equal((await member('login', { email, password })).status, 401);

  const details = { username, displayName: 'Invited artist', password, confirmPassword: password };
  assert.equal((await member('signup-complete', { ...details, username: roster }, proof)).status, 409);
  assert.equal((await member('signup-complete', details, proof)).status, 201);
  assert.ok(!(await member('signup-complete', details, proof)).ok);
  const signedIn = await member('login', { email, password });
  assert.equal(signedIn.status, 200);
  const artistSession = cookieValue(signedIn);
  assert.equal((await platform('roster_link', claim, artistSession)).status, 403);
  assert.equal((await platform('roster_link', claim, founderSession)).status, 200);
  assert.equal((await platform('roster_link', claim, founderSession)).status, 409);
  const profile = await member('public-profile?view=self', undefined, artistSession);
  const current = (await profile.json()).profile;
  assert.equal(current.username, username);
  assert.equal(current.rosterHandle, roster);
  assert.equal(current.champion, true);
  assert.equal(current.publiclyVisible, false);
  assert.equal((await member('profile', { displayName: 'Invited artist', bio: 'Fixture profile.',
    discoverable: false }, artistSession)).status, 200);
  assert.equal(sql(`select count(*) from exm_member.profiles p join auth.users u on p.id=u.id where u.email='${email}';`), '1');
  assert.equal(sql(`select count(*) from exm_member.roster_credits where handle='${roster}' and route='/legacy';`), '1');
  console.log('PASS: isolated Auth invite expiry and replay, password setup, verified sign-in, founder-only linking, one private profile, and preserved championship.');
} finally {
  sql(`begin;
    delete from exm_member.roster_titles where handle='${roster}';
    delete from exm_member.roster_credits where handle='${roster}';
    delete from exm_member.reserved_handles where username='${roster}';
    ${ownerId ? `delete from exm_member.founder_authority where profile_id='${ownerId}';` : ''}
    delete from exm_member.audit where actor_id in (select id from auth.users where email in ('${email}','${ownerEmail}','${otherEmail}'));
    delete from exm_member.ledger where profile_id in (select id from auth.users where email='${email}');
    delete from exm_member.inventory where profile_id in (select id from auth.users where email='${email}');
    ${ownerId ? `delete from exm_member.staff where profile_id='${ownerId}';` : ''}
    delete from auth.users where email in ('${email}','${expiredEmail}','${ownerEmail}','${otherEmail}');
    commit;`);
}
