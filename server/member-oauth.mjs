const providers = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    identity: 'https://openidconnect.googleapis.com/v1/userinfo',
    subject: 'sub', scope: 'openid', prompt: 'select_account',
  },
  discord: {
    authorize: 'https://discord.com/oauth2/authorize',
    token: 'https://discord.com/api/oauth2/token',
    identity: 'https://discord.com/api/users/@me',
    subject: 'id', scope: 'identify', prompt: 'consent',
  },
};

export const oauthCallbackPath = '/api/members/oauth-callback';
export const isOAuthLoopback = url => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

export const isOAuthProvider = name => typeof name === 'string' && Object.hasOwn(providers, name);

export function oauthDevelopmentEnabled(request, env) {
  const requestURL = new URL(request.url);
  if (env.EXM_HOSTED || env.EXM_PREVIEW_CONSOLE !== '1' || !isOAuthLoopback(requestURL) ||
      env.EXM_OAUTH_DEV_ORIGIN !== requestURL.origin) return false;
  try {
    return [env.EXM_MEMBER_AUTH_URL, env.EXM_MEMBER_DATA_URL].every(value => isOAuthLoopback(new URL(value)));
  } catch {
    return false;
  }
}

export function oauthOwnerTestId(request, env) {
  if (env.EXM_HOSTED !== true || env.EXM_MEMBER_MODE !== 'members' ||
      env.EXM_OAUTH_OWNER_TEST !== '1' || new URL(request.url).origin !== 'https://exclusivemembrs.com') return null;
  const id = env.EXM_OAUTH_TEST_PROFILE_ID;
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id ?? '') ? id : null;
}

export function oauthProviders(request, env) {
  const origin = new URL(request.url).origin;
  return Object.fromEntries(Object.entries(providers).flatMap(([name, provider]) => {
    const key = 'EXM_' + name.toUpperCase() + '_OAUTH_';
    const id = env[key + 'CLIENT_ID'];
    const secret = env[key + 'CLIENT_SECRET'];
    const enabled = env[key + (env.EXM_HOSTED ? 'OWNER_TEST' : 'TESTED')];
    if (!id || !secret || enabled !== '1') return [];
    return [[name, { ...provider, id, secret, callback: origin + oauthCallbackPath }]];
  }));
}

export async function oauthAuthorize(provider, state, verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const authorize = new URL(provider.authorize);
  authorize.search = new URLSearchParams({
    client_id: provider.id, redirect_uri: provider.callback, response_type: 'code',
    scope: provider.scope, state, code_challenge: challenge, code_challenge_method: 'S256',
    prompt: provider.prompt,
  });
  return authorize.href;
}

export async function oauthSubject(provider, code, verifier) {
  const exchange = await fetch(provider.token, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, code_verifier: verifier,
      client_id: provider.id, client_secret: provider.secret, redirect_uri: provider.callback,
    }),
  });
  if (!exchange.ok) throw new Error('OAuth code could not be exchanged');
  const accessToken = (await exchange.json()).access_token;
  if (typeof accessToken !== 'string' || !accessToken || /\s/.test(accessToken)) throw new Error('OAuth token response was incomplete');
  const identity = await fetch(provider.identity, {
    redirect: 'error', signal: AbortSignal.timeout(8000), headers: { Authorization: 'Bearer ' + accessToken },
  });
  if (!identity.ok) throw new Error('OAuth identity could not be read');
  const subject = (await identity.json())[provider.subject];
  if (typeof subject !== 'string' || !/^[a-zA-Z0-9_-]{1,255}$/.test(subject)) throw new Error('OAuth subject was invalid');
  return subject;
}
