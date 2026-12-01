import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handleMemberRequest, provider } from '../server/member-api.mjs';
import devWorker from '../server/member-dev.mjs';
import productionWorker from '../server/production.mjs';

const origin = 'http://localhost:8788';
const env = {
  EXM_PREVIEW_CONSOLE: '1', EXM_OAUTH_DEV_ORIGIN: origin,
  EXM_MEMBER_AUTH_URL: 'http://localhost:54321/auth/v1',
  EXM_MEMBER_DATA_URL: 'http://localhost:54321/rest/v1',
  EXM_MEMBER_SERVICE_ROLE_KEY: 'fixture-service', EXM_MEMBER_ANON_KEY: 'fixture-anon',
  EXM_MEMBER_PEPPER: 'a'.repeat(64),
  EXM_GOOGLE_OAUTH_CLIENT_ID: 'fixture-google', EXM_GOOGLE_OAUTH_CLIENT_SECRET: 'fixture-google-secret',
  EXM_GOOGLE_OAUTH_TESTED: '1',
  EXM_DISCORD_OAUTH_CLIENT_ID: 'fixture-discord', EXM_DISCORD_OAUTH_CLIENT_SECRET: 'fixture-discord-secret',
  EXM_DISCORD_OAUTH_TESTED: '1',
};
const first = '12345678-1234-1234-1234-123456789012';
const second = '12345678-1234-1234-1234-123456789013';
const sessionCookie = '__Host-exm_session=' + '1'.repeat(64);
const otherCookie = '__Host-exm_session=' + '2'.repeat(64);
const hash = value => createHash('sha256').update(value).digest('hex');
const sessions = new Map([[hash('1'.repeat(64)), first], [hash('2'.repeat(64)), second]]);
const mappings = new Map();
const exchanged = new Set();
const linkTimes = new Map();
let failIdentity = false;
let banned = false;
let mfa = false;
let rateAllowed = true;
let activeFlow;
const visibleSubject = 'immutable-subject';
const now = Date.now;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (resource, init) => {
  const url = new URL(resource);
  if (url.origin === 'http://localhost:54321') {
    const body = init.body ? JSON.parse(init.body) : {};
    if (url.pathname.endsWith('/rpc/exm_member_rate')) return Response.json(rateAllowed);
    if (url.pathname.endsWith('/rpc/exm_member_close_session')) {
      sessions.delete(body.p_token);
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith('/rpc/exm_member_session')) {
      const id = sessions.get(body.p_token);
      return Response.json(id ? { id, username: id === first ? 'test-one' : 'test-two' } : null);
    }
    if (url.pathname.includes('/admin/users/')) {
      const id = url.pathname.split('/').at(-1);
      return Response.json({ id, email: id === first ? 'existing@example.test' : 'second@example.test',
        email_confirmed_at: '2026-11-30T00:00:00Z', ...(banned ? { banned_until: '2099-12-01T00:00:00Z' } : {}) });
    }
    if (url.pathname.endsWith('/token')) {
      return body.password === 'fixture-correct-password'
        ? Response.json({ user: { id: body.email === 'existing@example.test' ? first : second,
          factors: mfa ? [{ status: 'verified' }] : [] } })
        : Response.json({}, { status: 400 });
    }
    const key = body.p_provider + ':' + body.p_subject;
    if (url.pathname.endsWith('/rpc/exm_member_oauth_link')) {
      const actor = sessions.get(body.p_token);
      if (!actor || mappings.has(key) && mappings.get(key) !== actor) return Response.json(false);
      mappings.set(key, actor);
      linkTimes.set(key, Date.now());
      return Response.json(true);
    }
    if (url.pathname.endsWith('/rpc/exm_member_oauth_lookup')) return Response.json(mappings.get(key) ?? null);
    if (url.pathname.endsWith('/rpc/exm_member_oauth_connections')) {
      const member = sessions.get(body.p_token);
      return Response.json(member ? [...mappings].filter(([, id]) => id === member)
        .map(([identity]) => identity.split(':')[0]).sort() : null);
    }
    if (url.pathname.endsWith('/rpc/exm_member_oauth_disconnect')) {
      const member = sessions.get(body.p_token);
      if (!member || mfa) return Response.json(null);
      const identity = [...mappings].find(([candidate, id]) => id === member && candidate.startsWith(body.p_provider + ':'));
      if (!identity) return Response.json(false);
      mappings.delete(identity[0]);
      for (const [token, id] of sessions) if (id === member) sessions.delete(token);
      return Response.json(true);
    }
    if (url.pathname.endsWith('/rpc/exm_member_oauth_open_session')) {
      if (mfa || mappings.get(key) !== body.p_id || linkTimes.get(key) > body.p_started_ms) return Response.json(null);
      sessions.set(body.p_token, body.p_id);
      return Response.json(false);
    }
  }
  if (['https://oauth2.googleapis.com/token', 'https://discord.com/api/oauth2/token'].includes(url.href)) {
    const args = new URLSearchParams(init.body);
    assert.equal(args.get('redirect_uri'), (activeFlow.origin || origin) + '/api/members/oauth-callback');
    assert.equal(hash(args.get('code_verifier')), activeFlow.verifierHash);
    assert.match(args.get('client_secret'), /^fixture-(google|discord)-secret$/);
    const code = args.get('code');
    if (code.endsWith('-expired') || exchanged.has(code)) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    if (code.endsWith('-outage')) return Response.json({}, { status: 503 });
    exchanged.add(code);
    return Response.json({ access_token: 'fixture-provider-access-token' });
  }
  if (['https://openidconnect.googleapis.com/v1/userinfo', 'https://discord.com/api/users/@me'].includes(url.href)) {
    assert.equal(init.headers.Authorization, 'Bearer fixture-provider-access-token');
    if (failIdentity) return Response.json({}, { status: 401 });
    // Both return the same email as an existing account. It is never used as identity.
    return Response.json({ sub: visibleSubject, id: visibleSubject, email: 'existing@example.test' });
  }
  throw new Error('Unexpected network call in OAuth test: ' + url.pathname);
};

function call(path, { cookie, body, from = origin, configuration = env, host = origin } = {}) {
  const headers = new Headers();
  if (cookie) headers.set('Cookie', cookie);
  if (body) {
    headers.set('Origin', from);
    headers.set('Content-Type', 'application/json');
  }
  return handleMemberRequest(new Request(host + '/api/members/oauth-' + path, {
    headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  }), configuration);
}

async function start(name, action, cookie) {
  const result = await call('start', { cookie, body: {
    provider: name, action, password: 'fixture-correct-password', redirectTo: 'https://external.invalid/',
  } });
  assert.equal(result.status, 200);
  const request = new URL((await result.json()).url);
  const flowCookie = result.headers.get('Set-Cookie');
  assert.match(flowCookie, /^__Host-exm_oauth=.*Secure; HttpOnly; SameSite=Lax; Max-Age=600$/);
  const value = flowCookie.split(';')[0];
  const [, , , , verifier] = value.split('.');
  assert.equal(request.searchParams.get('redirect_uri'), origin + '/api/members/oauth-callback');
  assert.equal(request.searchParams.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'));
  assert.equal(request.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(request.searchParams.get('scope'), name === 'google' ? 'openid' : 'identify');
  assert.equal(request.searchParams.has('client_secret'), false);
  return { value, state: request.searchParams.get('state'), verifierHash: hash(verifier) };
}

const providerResult = (flow, code, cookie = '', state = flow.state) => {
  activeFlow = flow;
  return call('callback?' + new URLSearchParams({ code, state }), { cookie: flow.value + (cookie ? '; ' + cookie : '') });
};
const goesTo = (response, result) => {
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('Location'), '/account.html?oauth=' + result + (result.startsWith('link') ? '#edit-profile' : ''));
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.match(response.headers.getSetCookie()[0], /Max-Age=0$/);
};

try {
  assert.deepEqual(await (await call('options')).json(), { providers: ['google', 'discord'] });
  const optionsPath = '/api/members/oauth-options';
  assert.deepEqual(await (await devWorker.fetch(new Request(origin + optionsPath), env)).json(),
    { providers: ['google', 'discord'] });
  assert.deepEqual(await (await devWorker.fetch(new Request(origin + optionsPath), {
    ...env, EXM_GOOGLE_OAUTH_CLIENT_SECRET: '', EXM_DISCORD_OAUTH_CLIENT_SECRET: '',
  })).json(), { providers: [] });
  assert.equal((await productionWorker.fetch(new Request('https://exclusivemembrs.com' + optionsPath), {
    ...env, EXM_MEMBER_MODE: 'members',
  })).status, 404);

  assert.deepEqual(await (await call('options', { configuration: { ...env, EXM_GOOGLE_OAUTH_TESTED: '' } })).json(),
    { providers: ['discord'] });
  for (const configuration of [{ ...env, EXM_HOSTED: true }, { ...env, EXM_OAUTH_DEV_ORIGIN: 'http://localhost:9999' },
    { ...env, EXM_MEMBER_DATA_URL: 'https://hosted.invalid/rest/v1' }]) {
    assert.equal((await call('options', { configuration })).status, 404);
  }
  const link = { provider: 'google', action: 'link', password: 'fixture-correct-password' };
  assert.equal((await call('start', { body: link, cookie: sessionCookie, from: 'https://external.invalid' })).status, 403);
  assert.equal((await call('start', { body: link })).status, 401);
  assert.equal((await call('start', { body: { ...link, password: 'wrong' }, cookie: sessionCookie })).status, 401);
  rateAllowed = false;
  assert.equal((await call('start', { body: link, cookie: sessionCookie })).status, 429);
  rateAllowed = true;

  for (const name of ['google', 'discord']) {
    const unlinked = await start(name, 'login');
    goesTo(await providerResult(unlinked, name + '-no-state', '', 'bad-state'), 'failed');
    assert.equal(exchanged.has(name + '-no-state'), false);
    goesTo(await call('callback?' + new URLSearchParams({ state: unlinked.state, error: 'access_denied' }),
      { cookie: unlinked.value }), 'cancelled');
    goesTo(await call('callback?' + new URLSearchParams({ state: unlinked.state, error: 'server_error' }),
      { cookie: unlinked.value }), 'failed');
    goesTo(await providerResult(unlinked, name + '-expired'), 'failed');
    goesTo(await providerResult(unlinked, name + '-outage'), 'failed');
    failIdentity = true;
    goesTo(await providerResult(unlinked, name + '-identity-failed'), 'failed');
    failIdentity = false;
    Date.now = () => now() + 601_000;
    goesTo(await providerResult(unlinked, name + '-expired-flow'), 'failed');
    Date.now = now;
    assert.equal(exchanged.has(name + '-expired-flow'), false);
    goesTo(await providerResult(unlinked, name + '-email-match'), 'unlinked');
    assert.equal(mappings.size, name === 'google' ? 0 : 1);

    const flow = await start(name, 'link', sessionCookie);
    goesTo(await providerResult(flow, name + '-other-session', otherCookie), 'failed');
    goesTo(await call('callback?' + new URLSearchParams({ state: flow.state, error: 'access_denied' }),
      { cookie: flow.value + '; ' + sessionCookie }), 'link-cancelled');
    goesTo(await providerResult(flow, name + '-link', sessionCookie), 'linked');
    goesTo(await providerResult(flow, name + '-link', sessionCookie), 'link-failed');
    const conflict = await start(name, 'link', otherCookie);
    goesTo(await providerResult(conflict, name + '-conflict', otherCookie), 'link-unavailable');

    const login = await start(name, 'login');
    const response = await providerResult(login, name + '-sign-in');
    goesTo(response, 'signed-in');
    const cookie = response.headers.getSetCookie()[1];
    assert.match(cookie, /^__Host-exm_session=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=86400$/);
    assert.equal(sessions.get(hash(cookie.slice('__Host-exm_session='.length).split(';')[0])), first);
    assert.doesNotMatch(cookie, /fixture-provider/);

    const bannedLogin = await start(name, 'login');
    banned = true;
    goesTo(await providerResult(bannedLogin, name + '-banned'), 'failed');
    banned = false;
    const mfaLogin = await start(name, 'login');
    mfa = true;
    goesTo(await providerResult(mfaLogin, name + '-mfa'), 'failed');
    assert.equal((await call('start', { body: { ...link, provider: name }, cookie: sessionCookie })).status, 403);
    mfa = false;
  }
  assert.deepEqual([...mappings.values()], [first, first]);
  const body = { provider: 'google', password: link.password };
  assert.deepEqual(await (await call('connections', { cookie: sessionCookie })).json(), { connected: ['discord', 'google'] });
  assert.equal((await call('disconnect', { body })).status, 401);
  assert.equal((await call('disconnect', { body, cookie: sessionCookie, from: 'https://external.invalid' })).status, 403);
  assert.equal((await call('disconnect', { body: { ...body, password: 'wrong' }, cookie: sessionCookie })).status, 401);
  assert.equal((await call('disconnect', { body, cookie: otherCookie })).status, 409);
  const pending = await start('google', 'login');
  const disconnect = await call('disconnect', { body, cookie: sessionCookie,
    configuration: { ...env, EXM_GOOGLE_OAUTH_TESTED: '', EXM_DISCORD_OAUTH_TESTED: '' } });
  assert.equal(disconnect.status, 200);
  assert.equal(disconnect.headers.getSetCookie().length, 2);
  assert.ok(disconnect.headers.getSetCookie().every(value => value.endsWith('Max-Age=0')));
  assert.equal(sessions.has(hash('1'.repeat(64))), false);
  assert.equal(sessions.has(hash('2'.repeat(64))), true);
  assert.ok([...sessions.values()].every(id => id === second));
  goesTo(await providerResult(pending, 'after-disconnect'), 'unlinked');
  assert.equal((await call('connections', { cookie: sessionCookie })).status, 401);
  const logout = await handleMemberRequest(new Request(origin + '/api/members/logout', {
    method: 'POST', headers: { Origin: origin, Cookie: otherCookie },
  }), env);
  assert.equal(logout.status, 200);
  assert.equal(logout.headers.getSetCookie().length, 2);
  assert.ok(logout.headers.getSetCookie().every(value => value.endsWith('Max-Age=0')));
  assert.equal(sessions.size, 0);

  const production = 'https://exclusivemembrs.com';
  const ownerEnv = { ...env, EXM_MEMBER_MODE: 'members', EXM_PUBLIC_SIGNUP: 'verified-email',
    EXM_OAUTH_OWNER_TEST: '1', EXM_OAUTH_TEST_PROFILE_ID: first,
    EXM_GOOGLE_OAUTH_OWNER_TEST: '1', EXM_DISCORD_OAUTH_OWNER_TEST: '1' };
  const ownerRequest = (path, { cookie = '', data, config = ownerEnv, host = production } = {}) =>
    productionWorker.fetch(new Request(host + '/api/members/' + path, {
      headers: { Cookie: cookie, Origin: host, 'Content-Type': 'application/json' },
      ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}),
    }), config);
  sessions.set(hash('1'.repeat(64)), first);
  sessions.set(hash('2'.repeat(64)), second);
  const testOptions = 'oauth-options?test=1';
  assert.equal((await ownerRequest(testOptions)).status, 404);
  assert.equal((await ownerRequest(testOptions, { cookie: otherCookie })).status, 404);
  assert.equal((await ownerRequest('oauth-options', { cookie: sessionCookie })).status, 404);
  assert.equal((await ownerRequest(testOptions, { cookie: sessionCookie, host: 'https://preview.example.com' })).status, 404);
  assert.equal((await ownerRequest('oauth-start', { cookie: otherCookie, data: link })).status, 404);
  const ownerOptions = await ownerRequest(testOptions, { cookie: sessionCookie });
  assert.deepEqual(await ownerOptions.json(), { providers: ['google', 'discord'] });
  assert.deepEqual(await (await ownerRequest(testOptions, { cookie: sessionCookie, config: {
    ...ownerEnv, EXM_DISCORD_OAUTH_CLIENT_SECRET: '',
  } })).json(), { providers: ['google'] });
  const testerCookie = ownerOptions.headers.get('Set-Cookie');
  assert.match(testerCookie, /^__Host-exm_oauth_test=\d{13}\.[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=1800$/);
  const tester = testerCookie.split(';')[0];
  assert.equal((await ownerRequest(testOptions, { cookie: tester + '; ' + otherCookie })).status, 404);
  assert.equal((await ownerRequest(testOptions, { cookie: tester.replace(/.$/, tester.endsWith('a') ? 'b' : 'a') })).status, 404);
  Date.now = () => now() + 1801_000;
  assert.equal((await ownerRequest(testOptions, { cookie: tester })).status, 404);
  Date.now = now;

  async function ownerFlow(provider, action, cookie, code) {
    const initiated = await ownerRequest('oauth-start', { cookie, data: { ...link, provider, action } });
    assert.equal(initiated.status, 200);
    const target = new URL((await initiated.json()).url);
    assert.equal(target.searchParams.get('redirect_uri'), production + '/api/members/oauth-callback');
    const flow = initiated.headers.get('Set-Cookie').split(';')[0];
    activeFlow = { origin: production, verifierHash: hash(flow.split('.')[4]) };
    return ownerRequest('oauth-callback?' + new URLSearchParams({ code, state: target.searchParams.get('state') }),
      { cookie: flow + '; ' + cookie });
  }
  assert.equal((await ownerRequest('oauth-start', { data: { ...link, action: 'login' } })).status, 404);
  assert.equal((await ownerFlow('google', 'link', sessionCookie, 'hosted-owner-link')).headers.get('Location'),
    '/account.html?oauth-test=1&oauth=linked#edit-profile');
  assert.equal((await ownerRequest('logout', { cookie: sessionCookie, data: {} })).status, 200);
  assert.deepEqual(await (await ownerRequest(testOptions, { cookie: tester })).json(), { providers: ['google', 'discord'] });
  const signedIn = await ownerFlow('google', 'login', tester, 'hosted-owner-login');
  assert.equal(signedIn.headers.get('Location'), '/account.html?oauth-test=1&oauth=signed-in');
  const ownerOAuthCookie = signedIn.headers.getSetCookie().find(value => value.startsWith('__Host-exm_session=')).split(';')[0];
  assert.equal((await (await ownerRequest('session', { cookie: ownerOAuthCookie })).json()).profile.id, first);
  mappings.set('discord:' + await provider(ownerEnv).digest('oauth-identity:discord', visibleSubject), second);
  assert.equal((await ownerFlow('discord', 'login', tester, 'hosted-other-login')).headers.get('Location'),
    '/account.html?oauth-test=1&oauth=unlinked');
  assert.equal((await ownerRequest('oauth-start', { cookie: tester, data: { ...link, action: 'login' },
    config: { ...ownerEnv, EXM_OAUTH_OWNER_TEST: '' } })).status, 404);
  assert.equal((await ownerRequest(testOptions, { cookie: tester,
    config: { ...ownerEnv, EXM_OAUTH_TEST_PROFILE_ID: second } })).status, 404);
  assert.equal((await ownerRequest('logout', { cookie: ownerOAuthCookie, data: {} })).status, 200);
  assert.equal((await ownerRequest('session', { cookie: ownerOAuthCookie })).status, 401);
  console.log('PASS: production owner-only access, expired or tampered pass denial, canonical callback, other-account denial, and rollback gating.');
  console.log('PASS: provider gates, S256, invalid/expired state and codes, cancelled and failed authorization, password reauthentication, email-match denial, collision, ban/MFA checks, and password-confirmed disconnect with EXM session revocation.');
} finally {
  globalThis.fetch = originalFetch;
  Date.now = now;
}
