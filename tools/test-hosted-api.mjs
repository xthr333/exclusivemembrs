import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import app from '../server/production.mjs';
import { isLoopback, provider } from '../server/member-api.mjs';

const env = { ...process.env, EXM_MEMBER_MODE: 'events' };
for (const name of ['EXM_MEMBER_AUTH_URL', 'EXM_MEMBER_DATA_URL']) {
  assert.ok(env[name] && isLoopback(env[name]), 'Only run against the local fixture.');
}
assert.equal(env.EXM_PREVIEW_DB_CONTAINER, 'exm-integrated-fixture-pg');
assert.equal(env.EXM_PREVIEW_DB_NAME, 'exm_fixture');
env.ASSETS = { async fetch(request) {
  const path = new URL(request.url).pathname;
  const file = path === '/' ? '/index.html' : path.includes('.') ? path : path + '.html';
  const data = await readFile(new URL('../dist' + file, import.meta.url)).catch(() => null);
  return new Response(data, { status: data ? 200 : 404 });
} };
const origin = 'https://exclusivemembrs.com';
const suffix = randomBytes(6).toString('hex');
const password = 'Isolated hosted workflow test ' + suffix;
const ip = '192.0.2.' + (parseInt(suffix.slice(0, 2), 16) % 247 + 1);
const send = (path, { data, cookie, mode = 'events', host = origin, requestOrigin = origin } = {}) =>
  app.fetch(new Request(host + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { Origin: requestOrigin, Cookie: cookie || '', 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: data === undefined ? undefined : JSON.stringify(data),
  }), { ...env, EXM_MEMBER_MODE: mode });
const platform = (path, options) => send('/api/platform/' + path, options);
const members = (path, options) => send('/api/members/' + path, options);

assert.equal((await send('/account', { mode: 'off' })).status, 404);
assert.equal((await platform('events', { mode: 'off' })).status, 404);
assert.equal((await send('/', { mode: 'off' })).status, 200);
assert.equal((await send('/__exm/account')).status, 404);
assert.equal((await send('/api/preview/login')).status, 404);
assert.equal((await send('/api/exm-mode.js', { host: 'https://unrelated.invalid' })).status, 404);
assert.equal((await send('/account', { host: 'https://www.exclusivemembrs.com' })).headers.get('Location'), origin + '/account');
const page = await send('/account');
assert.equal(page.headers.get('X-Robots-Tag'), 'noindex, nofollow');
assert.doesNotMatch(await page.text(), /Preview test accounts|Create a test account/);
assert.doesNotMatch(await (await send('/member-account.js')).text(), /api\/preview\/login|test-fixture/);
assert.equal((await members('signup', { data: {} })).status, 403);
assert.equal((await members('recover', { data: {} })).status, 403);

const db = provider(env);
const handles = ['host-owner-' + suffix, 'host-artist-' + suffix];
const accounts = await Promise.all(handles.map(username =>
  db.createAccount({ email: username + '@example.com', password, email_confirm: true })));
for (const account of accounts) assert.match(account.id, /^[a-f0-9-]{36}$/);
const localSql = sql => execFileSync('docker', ['exec', '-i', env.EXM_PREVIEW_DB_CONTAINER, 'psql',
  '-U', 'postgres', '-d', env.EXM_PREVIEW_DB_NAME, '-v', 'ON_ERROR_STOP=1', '-q'], { input: sql });
const legacyHandle = 'legacy-' + suffix;
const unclaimedHandle = 'unclaimed-' + suffix;
localSql(`insert into exm_member.profiles(id,username,display_name) values
  ('${accounts[0].id}','${handles[0]}','Rehearsal owner'), ('${accounts[1].id}','${handles[1]}','Rehearsal artist');
  insert into exm_member.staff(profile_id,role) values ('${accounts[0].id}','owner');
  insert into exm_member.reserved_handles(username) values ('${legacyHandle}'), ('${unclaimedHandle}');
  insert into exm_member.roster_credits(handle,credit,category,route,profile_id) values
    ('${legacyHandle}','Rehearsal verified credit','artist','/legacy?artist=${legacyHandle}','${accounts[1].id}'),
    ('${unclaimedHandle}','Rehearsal unclaimed credit','artist','/legacy?artist=${unclaimedHandle}',null);`);
async function login(username) {
  const response = await members('login', { data: { email: username + '@example.com', password } });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { recoveryCodes: [] });
  assert.match(response.headers.get('Set-Cookie'), /Secure; HttpOnly; SameSite=Lax/);
  return response.headers.get('Set-Cookie').split(';')[0];
}
const [owner, ordinary] = await Promise.all(handles.map(login));
const event = { id: randomUUID(), name: 'Rehearsal event', description: 'Isolated database', kind: 'community',
  status: 'registration_open', capacity: 1, interest: 'https://example.com/interest', question: 'Why apply?' };
assert.equal((await platform('event_save', { cookie: ordinary, data: event })).status, 403);
assert.equal((await platform('event_save', { cookie: owner, data: event, requestOrigin: 'https://bad.invalid' })).status, 403);
assert.equal((await platform('event_save', { cookie: owner, data: event })).status, 200);
assert.ok(!(await (await platform('events')).json()).items.some(item => item.id === event.id));
assert.equal((await platform('studio', { cookie: owner })).status, 200);
assert.equal((await platform('studio', { cookie: ordinary })).status, 403);
assert.equal((await platform('event_publish', { cookie: owner, data: { id: event.id } })).status, 200);
const application = { event: event.id, name: 'Rehearsal applicant', contact: 'local-' + suffix + '@example.com', answer: 'To learn.' };
assert.equal((await platform('apply', { data: application })).status, 200);
assert.equal((await platform('apply', { data: application })).status, 200);
const review = 'applications?id=' + event.id;
assert.equal((await platform(review)).status, 401);
assert.equal((await platform(review, { cookie: ordinary })).status, 403);
const stored = (await (await platform(review, { cookie: owner })).json()).items;
assert.equal(stored.length, 1);
assert.equal(stored[0].contact, application.contact);
assert.equal((await platform('application_review', { cookie: owner,
  data: { event: event.id, id: stored[0].id, status: 'approved' } })).status, 200);
assert.equal((await (await platform(review, { cookie: owner })).json()).items[0].status, 'approved');
assert.ok(!(await (await platform('events')).text()).includes(application.contact));
assert.equal((await platform('check_in', { cookie: ordinary, data: {} })).status, 404);

const mode = 'members';
const artistEvent = {
  ...event, id: randomUUID(), name: 'Rehearsal artist intake', kind: 'other', applicationMode: 'artist',
};
assert.equal((await platform('event_save', { mode, cookie: owner, data: {
  ...artistEvent, applicationMode: 'external', registration: artistEvent.interest,
} })).status, 400);
assert.equal((await platform('event_save', { mode, cookie: owner, data: artistEvent })).status, 200);
const artistApplication = {
  ...application,
  event: artistEvent.id,
  discord: 'rehearsal.artist',
  instagram: 'https://instagram.com/Rehearsal.Artist/',
  music: 'https://example.com/private-music-link',
  joinedDiscord: true,
  voiceReady: true,
  devicesReady: true,
};
assert.equal((await platform('apply', { mode, data: artistApplication })).status, 409);
assert.equal((await platform('event_publish', { mode, cookie: owner, data: { id: artistEvent.id } })).status, 200);
assert.equal((await platform('apply', { mode, data: { ...application, event: artistEvent.id } })).status, 400);
assert.equal((await platform('apply', { mode, data: { ...artistApplication, instagram: '' } })).status, 400);
assert.equal((await platform('apply', { mode, data: { ...artistApplication, voiceReady: false } })).status, 400);
assert.equal((await platform('apply', { mode, data: { ...artistApplication, devicesReady: false } })).status, 400);
assert.equal((await platform('apply', { mode, data: { ...artistApplication, music: 'http://example.com/artist' } })).status, 400);
assert.equal((await platform('apply', { mode, cookie: ordinary, data: artistApplication })).status, 200);
assert.equal((await platform('apply', { mode, data: artistApplication })).status, 200);
const artistReview = 'applications?id=' + artistEvent.id;
assert.equal((await platform(artistReview, { mode, cookie: ordinary })).status, 403);
const { items: reviewedArtists } = await (await platform(artistReview, { mode, cookie: owner })).json();
assert.equal(reviewedArtists.length, 1);
const [reviewedArtist] = reviewedArtists;
assert.equal(reviewedArtist.discord_username, artistApplication.discord);
assert.equal(reviewedArtist.instagram_handle, 'rehearsal.artist');
assert.equal(reviewedArtist.music_url, artistApplication.music);
assert.equal(reviewedArtist.discord_readiness_attested, true);
assert.equal(reviewedArtist.devices_readiness_attested, true);
assert.equal(reviewedArtist.discord_verified_at, null);
assert.equal(reviewedArtist.devices_verified_at, null);
const decision = { event: artistEvent.id, id: reviewedArtist.id, status: 'approved' };
assert.equal((await platform('application_review', { mode, cookie: ordinary, data: { ...decision, discordVerified: true } })).status, 403);
assert.equal((await platform('application_review', { mode, cookie: owner, data: decision })).status, 409);
assert.equal((await platform('application_review', { mode, cookie: owner, data: { ...decision, status: 'waitlisted' } })).status, 200);
assert.equal((await platform('application_review', { mode, cookie: owner, data: { ...decision, discordVerified: true } })).status, 409);
assert.equal((await platform('application_review', { mode, cookie: owner, data: { ...decision, discordVerified: true, devicesVerified: true } })).status, 200);
const [verified] = (await (await platform(artistReview, { mode, cookie: owner })).json()).items;
assert.equal(verified.status, 'approved');
assert.ok(verified.discord_verified_at);
assert.ok(verified.devices_verified_at);
const publicCards = await (await platform('events', { mode })).text();
for (const privateData of [artistApplication.contact, artistApplication.music, artistApplication.discord]) {
  assert.ok(!publicCards.includes(privateData));
}
assert.equal((await platform('event_save', { mode, cookie: owner, data: { ...artistEvent, applicationMode: 'standard' } })).status, 200);
assert.equal((await platform('event_publish', { mode, cookie: owner, data: { id: artistEvent.id } })).status, 409);
const external = { ...event, id: randomUUID(), applicationMode: 'external', registration: 'https://example.com/official-intake' };
assert.equal((await platform('event_save', { mode, cookie: owner, data: external })).status, 200);
assert.equal((await platform('event_publish', { mode, cookie: owner, data: { id: external.id } })).status, 200);
assert.equal((await platform('apply', { mode, data: { ...application, event: external.id } })).status, 409);

const notice = { id: randomUUID(), name: 'Rehearsal notice', description: 'Isolated announcement', pinned: true, event: event.id };
assert.equal((await platform('notice_save', { mode, cookie: ordinary, data: notice })).status, 403);
assert.equal((await platform('notice_save', { mode, cookie: owner, data: notice })).status, 200);
const publicNotices = async () => (await (await platform('notices', { mode })).json()).items;
assert.ok(!(await publicNotices()).some(item => item.id === notice.id));
assert.equal((await platform('notice_publish', { mode, cookie: owner, data: { id: notice.id } })).status, 200);
assert.ok((await publicNotices()).some(item => item.id === notice.id && item.pinned));
assert.match(await (await send('/updates', { mode })).text(), /id="notice-board"/);
assert.equal((await platform('notice_archive', { mode, cookie: owner, data: { id: notice.id } })).status, 200);
assert.ok(!(await publicNotices()).some(item => item.id === notice.id));

const match = { id: randomUUID(), event: event.id, stage: 'Final', position: 1, left: 'Rehearsal A', right: 'Rehearsal B',
  leftScore: 3, rightScore: 2, winner: 'left', championship: true };
assert.equal((await platform('match_save', { mode, cookie: ordinary, data: match })).status, 403);
assert.equal((await platform('match_save', { mode, cookie: owner, data: match })).status, 200);
assert.equal((await platform('match_publish', { mode, cookie: owner, data: { id: match.id, event: event.id } })).status, 409);
assert.equal((await platform('event_save', { mode, cookie: owner, data: { ...event, status: 'completed' } })).status, 200);
assert.equal((await platform('event_publish', { mode, cookie: owner, data: { id: event.id } })).status, 200);
assert.equal((await platform('match_publish', { mode, cookie: ordinary, data: { id: match.id, event: event.id } })).status, 403);
assert.equal((await platform('match_publish', { mode, cookie: owner, data: { id: match.id, event: event.id } })).status, 200);
const publicMatches = (await (await platform('matches?id=' + event.id, { mode })).json()).items;
assert.ok(publicMatches.some(item => item.id === match.id && item.winner === 'left' && item.leftScore === 3));

const newLogin = await members('login', { mode, data: { email: handles[1] + '@example.com', password } });
assert.equal(newLogin.status, 200);
const { recoveryCodes } = await newLogin.json();
assert.equal(recoveryCodes.length, 8);
const backup = { mode, data: { username: handles[1], code: recoveryCodes[0] } };
const [firstRecovery, usedCode] = await Promise.all([members('recover', backup), members('recover', backup)]);
assert.deepEqual([firstRecovery.status, usedCode.status].sort(), [200, 401]);
assert.equal((await members('profile', { mode, cookie: ordinary, data: {
  displayName: 'Rehearsal artist', bio: '', discoverable: true, creativeRoles: ['artist'],
} })).status, 200);
const rosterCredit = async (handle, cookie) => {
  const response = await members('roster-credits', { mode, cookie });
  assert.equal(response.status, 200);
  const { entries } = await response.json();
  return entries.find(entry => entry.handle === handle);
};
const linkedCredit = await rosterCredit(legacyHandle);
assert.equal(linkedCredit.linked, true);
assert.equal(linkedCredit.publicUsername, handles[1]);
const unclaimedCredit = await rosterCredit(unclaimedHandle);
assert.equal(unclaimedCredit.linked, false);
assert.ok(!Object.hasOwn(unclaimedCredit, 'publicUsername'));
assert.equal((await platform('check_in', { mode, cookie: ordinary, data: {} })).status, 200);
assert.equal((await platform('award', { mode, cookie: owner, data: {
  username: handles[1], activity: 'event_participation', category: 'artist', source: event.id,
} })).status, 200);
const ranking = async category => (await (await platform('rankings?category=' + category, { mode })).json()).rows;
assert.ok((await ranking('artist')).some(row => row.username === handles[1] && row.score === 25));
assert.ok(!(await ranking('producer')).some(row => row.username === handles[1]));
for (const action of ['redeem', 'equip']) {
  assert.equal((await platform(action, { mode, cookie: ordinary, data: { reward: 'signal-frame' } })).status, 200);
}
assert.ok((await (await platform('rewards', { mode, cookie: ordinary })).json()).items
  .some(item => item.slug === 'signal-frame' && item.owned && item.equipped));
assert.equal((await platform('owner', { mode, cookie: ordinary })).status, 403);
const standings = await ranking('artist');
assert.ok(standings.every(row => Array.isArray(row.titles) && typeof row.champion === 'boolean'));
assert.equal((await members('signup', { mode, data: {} })).status, 403);
const beforeMilestones = (await (await platform('dashboard', { mode, cookie: ordinary })).json()).points;
const photo = 'UklGRi4AAABXRUJQVlA4ICIAAABQAQCdASoQABAAAUAmJQBOgCgAAP74I2+pW/XRVki3AAAA';
const links = ['https://portfolio.example.com/work', 'https://music.example.org/releases', 'https://instagram.com/exm'];
const profileEdit = { displayName:'Rehearsal artist', bio:'Profile save fixture.', creativeRoles:['artist'],
  discoverable:false, avatar:'custom', links };
for (const unsafe of ['http://portfolio.example.com', 'https://user@portfolio.example.com',
  'https://portfolio.example.com:8443', 'https://recording.local', 'https://127.0.0.1', 'javascript:alert(1)']) {
  assert.equal((await members('profile', { mode, cookie:ordinary,
    data:{ ...profileEdit, avatarData:photo, links:[unsafe] } })).status, 400);
}
assert.equal((await members('profile', { mode, cookie:ordinary,
  data:{ ...profileEdit, avatarData:photo, links:[...links, 'https://example.net'] } })).status, 400);
assert.equal((await members('profile', { mode, cookie:ordinary, data:{ ...profileEdit, avatarData:'aW52YWxpZA==' } })).status, 400);
assert.equal((await members('profile', { mode, cookie:ordinary, data:profileEdit })).status, 400);
const savedPhotos = await Promise.all([1,2].map(() =>
  members('profile', { mode, cookie:ordinary, data:{ ...profileEdit, avatarData:photo } })));
assert.ok(savedPhotos.every(response => response.status === 200));
for (const cookie of [undefined, owner, ordinary]) {
  const hiddenCredit = await rosterCredit(legacyHandle, cookie);
  assert.equal(hiddenCredit.linked, true);
  assert.ok(!Object.hasOwn(hiddenCredit, 'publicUsername'));
}
const saveResults = await Promise.all(savedPhotos.map(response => response.json()));
assert.deepEqual(saveResults.map(result => result.awards.length).sort(), [0,2]);
const profileResult = saveResults.find(result => result.awards.length);
assert.deepEqual(profileResult.awards, ['first_bio','first_avatar']);
assert.equal(profileResult.progress.points - beforeMilestones, 20);
const repeatedEdit = await members('profile', { mode, cookie:ordinary, data:{ ...profileEdit, avatarData:photo } });
const repeatedResult = await repeatedEdit.json();
assert.deepEqual(repeatedResult.awards, []);
assert.equal(repeatedResult.progress.points, profileResult.progress.points);
assert.equal(repeatedResult.progress.xp, profileResult.progress.xp);
const profilePath = 'public-profile?username=' + handles[1];
const selfPath = 'public-profile?view=self';
assert.equal((await members(profilePath, { mode })).status, 404);
assert.equal((await members(profilePath, { mode, cookie:owner })).status, 404);
assert.equal((await members(selfPath, { mode })).status, 401);
for (const path of [selfPath, profilePath]) {
  const response = await members(path, { mode, cookie:ordinary });
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  const { profile } = await response.json();
  assert.equal(profile.isSelf, true);
  assert.equal(profile.publiclyVisible, false);
  assert.equal(profile.username, handles[1]);
  assert.equal(profile.bio, profileEdit.bio);
  assert.deepEqual(profile.links, links);
  assert.equal(profile.rosterHandle, legacyHandle);
  assert.equal(profile.founder, false);
  assert.ok(!Object.hasOwn(profile, 'email'));
}
const avatarPath = 'avatar?username=' + handles[1];
assert.equal((await members(avatarPath, { mode })).status, 404);
assert.equal((await members(avatarPath, { mode, cookie:owner })).status, 404);
const ownAvatar = await members(avatarPath, { mode, cookie:ordinary });
assert.equal(ownAvatar.headers.get('Content-Type'), 'image/webp');
assert.equal(Buffer.from(await ownAvatar.arrayBuffer()).toString('base64'), photo);
assert.equal((await members('profile', { mode, cookie:ordinary, data:{ ...profileEdit, discoverable:true } })).status, 200);
assert.equal((await members(avatarPath, { mode })).status, 200);
const publicProfile = (await (await members(profilePath, { mode })).json()).profile;
assert.equal(publicProfile.isSelf, false);
assert.equal(publicProfile.rosterHandle, legacyHandle);
assert.ok(!Object.hasOwn(publicProfile, 'publiclyVisible'));
const freshSignIn = await members('login', { mode, data:{ email:handles[1] + '@example.com', password } });
assert.equal(freshSignIn.status, 200);
const freshSession = await members('session', { mode, cookie:freshSignIn.headers.get('Set-Cookie').split(';')[0] });
assert.equal((await freshSession.json()).profile.avatar, 'custom');
console.log('PASS: isolated production Worker routes, session cookies, publish and review, application privacy, signup and recovery gates, category rankings, redemption and equip.');
