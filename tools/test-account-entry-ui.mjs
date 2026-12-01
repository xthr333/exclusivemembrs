import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const { chromium } = await import(process.env.EXM_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.EXM_CHROMIUM || undefined });
const origin = 'https://account.exm.test';
const dist = resolve(import.meta.dirname, '../dist');
const inbox = 'rehearsal@example.test';

async function openAccount({ query = '', rehearsal = false, mode = 'members', oauth = false, ownerTest = false, publicSignup = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  const calls = [];
  let signedIn = false;
  let testerPass = false;
  await page.route('**/*', route => {
    const { origin: requestOrigin, pathname } = new URL(route.request().url());
    if (requestOrigin !== origin) return route.abort();
    if (pathname === '/api/exm-mode.js') {
      return route.fulfill({ contentType: 'application/javascript', body:
        'window.EXMHostedMode = ' + JSON.stringify(mode) + '; window.EXMPublicSignup = ' + publicSignup + '; window.EXMSignupRehearsal = ' + rehearsal +
        '; window.EXMOAuthOwnerTest = ' + ownerTest + ';',
      });
    }
    if (!pathname.startsWith('/api/')) {
      const internal = ['/account.html', '/member-account.js', '/member-hub.html',
        '/member-platform.js', '/member-operations.js'].includes(pathname);
      return route.fulfill({ path: oauth ? resolve(dist, '../dist-preview', pathname.slice(1))
        : resolve(dist, internal ? '__exm' : '.', pathname.slice(1)) });
    }

    const action = pathname.split('/').at(-1);
    const body = route.request().postDataJSON();
    calls.push({ action, body });
    const json = (status, data) => route.fulfill({ status, json: data });
    if (pathname === '/api/preview/login') return json(404, {});
    if (oauth && action === 'oauth-options') return json(200, { providers: ['google'] });
    if (ownerTest && action === 'oauth-options') {
      if (signedIn) testerPass = true;
      return testerPass ? json(200, { providers: ['google'] }) : json(404, {});
    }
    if (ownerTest && action === 'oauth-connections') return json(200, { connected: [] });
    if (ownerTest && action === 'logout') {
      signedIn = false;
      return json(200, { signedOut: true });
    }
    if (oauth && action === 'oauth-connections') return json(200, { connected: ['discord'] });
    if (oauth && action === 'oauth-disconnect' && signedIn) {
      signedIn = false;
      return json(200, { signedOut: true });
    }
    if (oauth && action === 'oauth-start') return json(200, { url: 'https://unexpected.example.test/oauth' });
    if (action === 'session') return signedIn ? json(200, { profile: {
      username: 'rehearsal', displayName: 'Rehearsal Member', bio: '', avatar: 'initials',
      links: [], discoverable: false, creativeRoles: [],
    } }) : json(401, {});
    if (action === 'profile' && signedIn) return json(200, { awards: [] });
    if (pathname === '/api/platform/dashboard') return json(200, {
      username: 'rehearsal', rank: 'New Member', level: 2, xp: 125, points: 15,
      profileComplete: true, upcoming: [], announcements: [], streak: 1, nextLevelXp: 200,
      levelFloor: 100, checkedIn: false, equipped: {}, milestones: [], roles: [],
      history: [{ activity: 'check_in', points: 5, xp: 5, occurred_at: '2026-11-30T00:00:00Z' }],
    });
    if (action === 'login' && body.email !== inbox) return json(401, { error: 'Email or password is incorrect.' });
    if (action === 'login') {
      signedIn = true;
      return json(200, { recoveryCodes: ownerTest ? [] : ['local-test-recovery-code'] });
    }
    if (action === 'recover') return json(200, { reference: 'local-test-reference' });
    if (action === 'signup') {
      return body.email === inbox ? json(202, {}) : json(403, { error: 'Public signup is closed.' });
    }
    if (action === 'signup-verify') {
      return body.code === '123456' ? json(200, { verified: true }) : json(401, { error: 'This signup code is invalid or expired.' });
    }
    if (action === 'signup-invite') return json(200, { verified: true });
    if (action === 'signup-complete') return json(201, { message: 'Account created. Sign in to save your one-time recovery codes.' });
    if (action === 'roster-credits') return json(200, { entries: [] });
    return json(404, {});
  });
  await page.goto(origin + '/account.html' + query);
  await page.getByRole('navigation', { name: 'Account options' }).waitFor();
  return { page, calls };
}

try {
  const { page, calls } = await openAccount({ rehearsal: true });
  const options = page.getByRole('navigation', { name: 'Account options' });
  assert.equal(await options.getByRole('link', { name: 'Sign In', exact: true }).getAttribute('aria-current'), 'true');
  assert.equal(await page.locator('#member-login').isVisible(), true);
  assert.equal(await page.locator('#member-recover').isVisible(), false);
  assert.equal(await page.getByRole('link', { name: 'Request a roster claim' }).getAttribute('href'), 'claim.html');
  assert.equal(await page.getByRole('link', { name: 'DM @exclusivemembrs for help with a claim' }).getAttribute('href'),
    'https://www.instagram.com/exclusivemembrs/');
  await page.getByRole('link', { name: 'Sign up', exact: true }).click();
  await page.getByText('Public registration is coming soon.').waitFor();
  assert.equal(await page.locator('#public-signup-start').isVisible(), false);
  assert.equal(await options.getByRole('link', { name: 'Create Account' }).getAttribute('aria-current'), 'true');
  assert.equal(await page.locator('#create-account-title').evaluate(heading => heading === document.activeElement), true);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  assert.deepEqual(calls.map(call => call.action), ['session']);
  await page.getByRole('region', { name: 'Create account' }).getByRole('link', { name: 'Sign in' }).click();
  await page.locator('#login-email').fill('visitor@example.test');
  await page.locator('#login-password').fill('A local test password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByText('Email or password is incorrect.').waitFor();
  await page.getByText('Need help signing in?', { exact: true }).press('Enter');
  await page.getByRole('link', { name: 'Contact EXM support' }).waitFor();
  await page.locator('#recovery-username').fill('account-test');
  await page.locator('#recovery-code').fill('r'.repeat(32));
  await page.getByRole('button', { name: 'Create support reference' }).click();
  await page.getByText('local-test-reference', { exact: true }).waitFor();
  await page.close();

  const off = await openAccount({ query: '?signup=rehearsal#create-account' });
  await off.page.getByText('Public registration is coming soon.').waitFor();
  assert.equal(await off.page.locator('#public-signup-start').isVisible(), false);
  assert.deepEqual(off.calls.map(call => call.action), ['session']);
  let releaseAnonymousDashboard;
  const pendingAnonymousDashboard = new Promise(resolve => { releaseAnonymousDashboard = resolve; });
  await off.page.route('**/api/platform/dashboard', async route => {
    await pendingAnonymousDashboard;
    await route.fulfill({ status: 401, json: {} });
  });
  await off.page.goto(origin + '/member-hub.html');
  await off.page.locator('#hub-status').getByText('Loading…', { exact: true }).waitFor();
  assert.equal(await off.page.locator('#daily-check-in').isVisible(), false);
  assert.equal(await off.page.locator('#member-xp').isVisible(), false);
  releaseAnonymousDashboard();
  await off.page.locator('#hub-signed-out').waitFor();
  assert.equal(await off.page.locator('#hub-create-account').isVisible(), false);
  assert.equal(await off.page.locator('#daily-check-in').isVisible(), false);
  assert.equal(await off.page.locator('#hub-my-profile').isVisible(), false);
  await off.page.close();

  const open = await openAccount({ publicSignup: true });
  await open.page.route('**/api/platform/rewards', route => route.fulfill({ status: 401, json: {} }));
  await open.page.goto(origin + '/member-hub.html#rewards');
  const create = open.page.locator('#hub-signed-out').getByRole('link', { name: 'Create account' });
  await create.waitFor();
  assert.equal(await create.getAttribute('href'), 'account.html?next=rewards#create-account');
  await create.click();
  await open.page.locator('#public-signup-start').waitFor();
  await open.page.close();

  const fixtureInvite = 'a'.repeat(56);
  const invite = await openAccount({ publicSignup: true, query: '?invite=1#invite=' + fixtureInvite });
  assert.equal(new URL(invite.page.url()).hash, '#create-account');
  const inviteStart = invite.page.locator('#public-signup-start');
  assert.equal(await inviteStart.getByLabel('Email', { exact: true }).isVisible(), false);
  await inviteStart.getByLabel('Date of birth').fill('2000-06-15');
  await inviteStart.getByRole('checkbox').check();
  await inviteStart.getByRole('button', { name: 'Accept invitation' }).click();
  await invite.page.getByRole('heading', { name: 'Finish your account' }).waitFor();
  await invite.page.reload();
  await invite.page.getByRole('heading', { name: 'Finish your account' }).waitFor();
  assert.deepEqual(invite.calls.filter(call => call.action === 'signup-invite').map(call => call.body), [
    { token: fixtureInvite, birthDate: '2000-06-15', privacyAccepted: true },
  ]);
  assert.deepEqual(await invite.page.evaluate(() => Object.entries(sessionStorage)), [['exm:invite:accepted', 'yes']]);
  await invite.page.close();

  const events = await openAccount({ mode: 'events' });
  await events.page.getByText('Need help signing in?', { exact: true }).click();
  await events.page.getByRole('link', { name: 'Contact EXM support' }).waitFor();
  assert.equal(await events.page.locator('#member-recover').isVisible(), false);
  await events.page.close();

  const { page: claimAccount } = await openAccount({ query: '?next=claim#sign-in' });
  await claimAccount.locator('#login-email').fill(inbox);
  await claimAccount.locator('#login-password').fill('A local test password');
  await claimAccount.locator('#member-login button[type="submit"]').click();
  await claimAccount.locator('#member-codes').getByText('local-test-recovery-code').waitFor();
  const resumeClaim = claimAccount.getByRole('link', { name: 'Continue to Claim Invitation' });
  assert.equal(await resumeClaim.getAttribute('href'), 'claim.html#roster-claim-accept');
  await resumeClaim.click();
  await claimAccount.waitForURL(origin + '/claim.html#roster-claim-accept');
  await claimAccount.goto(origin + '/account.html?next=claim#sign-in');
  await claimAccount.waitForURL(origin + '/claim.html#roster-claim-accept');
  await claimAccount.close();

  const privateSignup = await openAccount({ query: '?signup=rehearsal&next=inventory', rehearsal: true });
  const privatePage = privateSignup.page;
  const start = privatePage.locator('#public-signup-start');
  async function requestCode(email) {
    await start.getByLabel('Date of birth').fill('2000-06-15');
    await start.getByLabel('Email', { exact: true }).fill(email);
    await start.getByRole('checkbox').check();
    await start.getByRole('button', { name: 'Send verification code' }).click();
  }
  await requestCode('visitor@example.test');
  await privatePage.getByText('Check that you used the email authorized for this rehearsal.', { exact: false }).waitFor();
  await requestCode(inbox);
  await privatePage.getByRole('heading', { name: 'Enter your verification code' }).waitFor();
  const otp = privatePage.getByLabel('Verification code', { exact: true });
  const pendingEmailKey = 'exm:signup:pending-email:rehearsal';
  await otp.fill('654321');
  const callsBeforeReload = privateSignup.calls.filter(call => call.body).length;
  await privatePage.reload();
  await otp.waitFor();
  assert.equal(await otp.inputValue(), '', 'Refreshing restores the form and leaves the code field blank.');
  assert.equal(privateSignup.calls.filter(call => call.body).length, callsBeforeReload, 'Restoration must not send another code.');
  const stored = await privatePage.evaluate(() => ({
    session: Object.entries(sessionStorage).filter(([key]) => key.startsWith('exm:signup:')),
    local: Object.entries(localStorage).filter(([key]) => key.startsWith('exm:signup:')),
  }));
  assert.deepEqual(stored, { session: [[pendingEmailKey, inbox]], local: [] });

  await privatePage.goto(origin + '/account.html#create-account');
  await privatePage.getByText('Public registration is coming soon.').waitFor();
  assert.equal(await otp.isVisible(), false, 'Saved rehearsal state must not open public signup.');
  await privatePage.goto(origin + '/account.html?signup=rehearsal&next=inventory');
  await otp.waitFor();
  assert.equal(privateSignup.calls.filter(call => call.body).length, callsBeforeReload);

  await privatePage.getByRole('link', { name: 'Sign In', exact: true }).first().click();
  await privatePage.getByRole('link', { name: 'Sign up', exact: true }).click();
  await otp.fill('654321');
  const verify = privatePage.getByRole('button', { name: 'Verify code' });
  await verify.click();
  await privatePage.getByText('This signup code is invalid or expired.').waitFor();
  await otp.fill('123456');
  await verify.click();
  await privatePage.getByRole('heading', { name: 'Finish your account' }).waitFor();
  assert.equal(await privatePage.evaluate(key => sessionStorage.getItem(key), pendingEmailKey), null);
  await privatePage.getByLabel('Unique username').fill('rehearsal');
  await privatePage.getByLabel('Display or stage name').fill('Rehearsal Member');
  await privatePage.getByLabel('New password', { exact: true }).fill('A local test password');
  await privatePage.getByLabel('Confirm new password', { exact: true }).fill('A local test password');
  await privatePage.getByRole('button', { name: 'Finish creating account' }).click();
  await privatePage.getByText('Account created. Sign in to save your one-time recovery codes.').waitFor();
  assert.equal(await privatePage.locator('#login-email').inputValue(), inbox);
  assert.equal(await privatePage.locator('#login-password').evaluate(input => input === document.activeElement), true);
  assert.deepEqual(privateSignup.calls.filter(call => call.action === 'signup-verify').at(-1).body, { email: inbox, code: '123456' });
  assert.equal(new URL(privatePage.url()).searchParams.get('next'), 'inventory');
  await privatePage.locator('#login-password').fill('A local test password');
  await privatePage.getByRole('button', { name: 'Sign in', exact: true }).click();
  await privatePage.getByRole('heading', { name: 'Save your recovery codes' }).waitFor();
  assert.equal(await privatePage.getByRole('link', { name: 'Continue to Inventory' }).getAttribute('href'), 'member-hub.html#inventory');
  let releaseDashboard;
  const pendingDashboard = new Promise(resolve => { releaseDashboard = resolve; });
  await privatePage.route('**/api/platform/dashboard', async route => {
    await pendingDashboard;
    await route.fallback();
  });
  await privatePage.goto(origin + '/account.html');
  await privatePage.waitForURL(/member-hub\.html#dashboard$/);
  await privatePage.locator('#hub-status').getByText('Loading…', { exact: true }).waitFor();
  assert.equal(await privatePage.locator('#daily-check-in').isVisible(), false);
  releaseDashboard();
  await privatePage.getByRole('heading', { name: 'Welcome, @rehearsal' }).waitFor();
  const nav = privatePage.getByRole('navigation', { name: 'Member hub', exact: true });
  assert.deepEqual(await nav.getByRole('link').allTextContents(), ['Dashboard', 'Community', 'Rewards', 'My Profile']);
  for (const [id, expected] of [['member-level', '2'], ['member-xp', '125'], ['member-balance', '15']]) {
    assert.equal((await privatePage.locator('#' + id).innerText()).trim(), expected);
  }
  await privatePage.getByRole('button', { name: 'Check in today' }).waitFor();
  await privatePage.getByRole('heading', { name: 'Recent activity' }).waitFor();
  for (const width of [320, 390, 1280]) {
    await privatePage.setViewportSize({ width, height: 720 });
    assert.equal(await privatePage.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await privatePage.getByText('Member tools', { exact: true }).press('Enter');
  assert.equal(await privatePage.getByRole('link', { name: 'Staff tools' }).isVisible(), false);
  await privatePage.goto(origin + '/account.html#profile-visibility');
  await privatePage.getByRole('heading', { name: 'Edit profile', exact: true, level: 1 }).waitFor();
  assert.equal(await privatePage.locator('#member-profile [name="discoverable"]').isChecked(), false);
  await privatePage.getByRole('link', { name: 'My Profile', exact: true }).waitFor();
  assert.equal(await privatePage.locator('#oauth-link-account').isVisible(), false, 'Normal hosted editor hides OAuth controls.');
  assert.equal(privateSignup.calls.some(call => call.action === 'oauth-options'), false);
  const linkOne = privatePage.getByLabel('Link one', { exact: true });
  const saveProfile = privatePage.locator('#member-profile button[type="submit"]');
  await linkOne.fill('https://127.0.0.1/');
  assert.match(await linkOne.evaluate(input => input.validationMessage), /public HTTPS/);
  await saveProfile.click();
  assert.equal(privateSignup.calls.some(call => call.action === 'profile'), false);
  await linkOne.fill('https://portfolio.example.org/music');
  assert.equal(await linkOne.evaluate(input => input.validationMessage), '');
  await saveProfile.click();
  await privatePage.getByText('Profile saved.', { exact: true }).waitFor();
  assert.deepEqual(privateSignup.calls.find(call => call.action === 'profile').body.links,
    ['https://portfolio.example.org/music']);
  const oauthPreview = await openAccount({ oauth: true, query: '#edit-profile' });
  const oauthPage = oauthPreview.page;
  await oauthPage.getByRole('button', { name: 'Sign in with Google' }).waitFor();
  assert.equal(await oauthPage.getByRole('button', { name: 'Sign in with Discord' }).count(), 0);
  assert.equal(await oauthPage.locator('#oauth-link-account').isVisible(), false);
  await oauthPage.locator('#login-email').fill(inbox);
  await oauthPage.locator('#login-password').fill('A local test password');
  await oauthPage.getByRole('button', { name: 'Sign in', exact: true }).click();
  await oauthPage.getByText('Manage sign-in providers', { exact: true }).click();
  await oauthPage.getByLabel('Current EXM password').fill('A local test password');
  await oauthPage.getByRole('button', { name: 'Connect Google' }).click();
  await oauthPage.getByText('This sign-in provider is unavailable. Try again.', { exact: true }).waitFor();
  assert.equal(await oauthPage.getByLabel('Current EXM password').inputValue(), '');
  assert.equal(new URL(oauthPage.url()).origin, origin, 'An unexpected provider redirect is rejected.');
  assert.deepEqual(oauthPreview.calls.find(call => call.action === 'oauth-start').body,
    { action: 'link', provider: 'google', password: 'A local test password' });
  await oauthPage.getByLabel('Current EXM password').fill('A local test password');
  await oauthPage.getByRole('button', { name: 'Disconnect Discord' }).click();
  await oauthPage.getByText('Provider disconnected. All EXM sessions for this account were signed out.', { exact: true }).waitFor();
  assert.deepEqual(oauthPreview.calls.find(call => call.action === 'oauth-disconnect').body,
    { provider: 'discord', password: 'A local test password' });
  await oauthPage.close();
  const owner = await openAccount({ ownerTest: true, query: '?oauth-test=1#edit-profile' });
  await owner.page.locator('#member-login').waitFor();
  assert.equal(await owner.page.getByRole('button', { name: 'Sign in with Google' }).isVisible(), false);
  await owner.page.locator('#login-email').fill(inbox);
  await owner.page.locator('#login-password').fill('A local test password');
  await owner.page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await owner.page.getByText('Manage sign-in providers', { exact: true }).click();
  await owner.page.getByRole('button', { name: 'Connect Google' }).waitFor();
  await owner.page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await owner.page.getByRole('button', { name: 'Sign in with Google' }).waitFor();
  await owner.page.close();
  console.log('PASS: Account entry at three widths, closed signup, claim guidance, recovery, rehearsal restoration without resending, verification, inventory handoff, dashboard authorization before rendering, private editor, and dev-only provider visibility and redirect validation.');
} finally {
  await browser.close();
}
