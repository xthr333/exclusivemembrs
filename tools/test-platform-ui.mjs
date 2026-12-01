import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { handleMemberRequest } from '../server/member-api.mjs';

const { chromium } = await import(process.env.EXM_PLAYWRIGHT_MODULE || 'playwright');
const root = resolve(import.meta.dirname, process.env.EXM_BUILD_PROFILE === 'public' ? '../dist' : '../dist-preview');
const origin = 'http://localhost';
const legacy = 'https://legacy.exm.test';
const projectPrefix = '/exclusivemembrs';
const browser = await chromium.launch({ executablePath: process.env.EXM_CHROMIUM || undefined });

try {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  // Serve the actual built files in Chromium. Block every external service,
  // including Supabase, to verify the public fallback without production calls.
  const serve = async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin && url.origin !== legacy) return route.abort();
    const isLegacy = url.origin === legacy;
    const path = isLegacy ? url.pathname.slice(projectPrefix.length) : url.pathname;
    if (isLegacy && !url.pathname.startsWith(projectPrefix + '/')) return route.fulfill({ status: 404 });
    const file = resolve(root, '.' + path + (path.endsWith('/') ? 'index.html' : ''));
    if (!file.startsWith(root + sep)) return route.abort();
    if (!(await stat(file).catch(() => null))?.isFile()) {
      return route.fulfill({ status: 404, path: resolve(root, '404.html') });
    }
    return route.fulfill({ path: file });
  };
  await context.route('**/*', serve);

  const page = await context.newPage();
  const pages = (await readdir(root)).filter(file => file.endsWith('.html'));
  const widthsToTest = [320, 768, 1280];
  for (const width of widthsToTest) {
    await page.setViewportSize({ width, height: 720 });
    for (const file of pages) {
      await page.goto(origin + '/' + file);
      await page.locator('h1').waitFor();
      const widths = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(widths[0] <= widths[1], file + ': document overflow at ' + width + ' px');
      const broken = await page.locator('img').evaluateAll(images =>
        images.filter(img => img.complete && !img.naturalWidth).map(img => img.getAttribute('src')));
      assert.deepEqual(broken, [], file + ': broken loaded images');
    }
  }

  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto(origin + '/1ilriskk.html');
    const soundCloud = page.getByRole('link', { name: /SoundCloud/i });
    await soundCloud.waitFor();
    assert.equal(await soundCloud.getAttribute('href'), 'https://on.soundcloud.com/UohLK1Nt8vN4DCNagg');
    assert.equal(await page.getByRole('link', { name: /Instagram/i }).first().getAttribute('href'),
      'https://www.instagram.com/riskianoo');
    assert.equal(await page.getByRole('link', { name: /SongWars champion/i }).getAttribute('href'),
      'hall-of-fame.html#season-iii');
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(origin + '/updates.html');
  await page.getByRole('heading', { name: 'Announcements', level: 1 }).waitFor();
  const updatesStatus = page.locator('#updates-status');
  await updatesStatus.getByText('Showing saved announcements. Live updates are temporarily unavailable.').waitFor();
  await page.locator('#updatesFeed').getByRole('heading', { name: 'BALLHOGS WIN DOUBLE IMPACT.' }).waitFor();
  const update = page.locator('#updatesFeed article').filter({ hasText: 'SongWars IV applications are open' });
  assert.equal(await update.locator('time').innerText(), 'November 30, 2026');
  assert.equal(await page.locator('#updatesFeed').getAttribute('aria-busy'), 'false');
  const unavailableSnapshot = route => route.abort();
  await page.route('**/updates.json', unavailableSnapshot);
  await page.reload();
  await updatesStatus.getByText('Announcements are temporarily unavailable. Try again in a moment.').waitFor();
  assert.equal(await page.locator('#updatesFeed article').count(), 0);
  await page.unroute('**/updates.json', unavailableSnapshot);

  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(origin + '/');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  assert.ok(await skip.evaluate(node => node === document.activeElement));
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  assert.equal(await nav.getByRole('link', { name: 'ExclusiveMembrs home' }).getAttribute('href'), 'index.html');
  const menu = nav.getByRole('button', { name: 'Menu' });
  const navEvents = nav.getByRole('link', { name: 'Events', exact: true });
  const account = nav.getByRole('link', { name: 'Account', exact: true });
  assert.equal(await account.isVisible(), true, 'Account remains visible with the mobile menu closed.');
  assert.ok((await account.boundingBox()).height >= 44);
  await menu.click();
  assert.equal(await menu.getAttribute('aria-expanded'), 'true');
  assert.equal(await nav.getByRole('link', { name: 'Announcements' }).isVisible(), true);
  await navEvents.focus();
  await page.keyboard.press('Escape');
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  assert.equal(await menu.evaluate(node => node === document.activeElement), true);
  await menu.click();
  await page.getByRole('link', { name: 'Explore Events', exact: true }).focus();
  assert.equal(await menu.getAttribute('aria-expanded'), 'false', 'The mobile menu closes as focus leaves navigation.');
  await menu.click();
  await navEvents.click();
  await page.waitForURL(origin + '/events.html');
  await page.goBack();
  await page.waitForURL(origin + '/');
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');

  const logo = page.locator('.welcome-logo');
  for (const [width, height] of [[320, 568], [390, 650]]) {
    await page.setViewportSize({ width, height });
    await page.goto(origin + '/');
    assert.equal(await logo.evaluate(node => getComputedStyle(node).animationName), 'none');
    assert.equal(await page.getByRole('link', { name: 'Join EXM', exact: true }).getAttribute('href'),
      'https://exclusivemembrs.com/account#create-account');
    for (const action of await page.locator('.event-entry-actions a').all()) {
      const box = await action.boundingBox();
      assert.ok(box && box.y + box.height <= height, 'Hero action fits at ' + width + '×' + height);
    }
  }
  const spotlight = page.locator('#spotlight-track');
  await spotlight.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.getElementById('spotlight-track').scrollLeft > 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await logo.evaluate(node => getComputedStyle(node).animationName), 'exm-logo-glitch');
  assert.equal(await logo.evaluate(node => getComputedStyle(node).animationIterationCount), '1');
  await page.goto(origin + '/standings.html#legacy');
  await page.waitForURL(origin + '/events.html');
  const legacySection = page.locator('#leaderboard');
  await legacySection.getByRole('row').filter({ hasText: 'BitchYouNotAYop' }).waitFor();
  assert.equal(await legacySection.getByRole('link', { name: 'BitchYouNotAYop', exact: true }).getAttribute('href'), 'bitchyounotayop.html');
  assert.equal(await legacySection.getByRole('row').count(), 21);
  assert.match(await legacySection.locator('tr[data-rank="1"]').innerText(), /Mayo_/);
  assert.match(await legacySection.locator('tr[data-rank="2"]').innerText(), /BitchYouNotAYop/);
  assert.match(await legacySection.locator('tr[data-rank="3"]').innerText(), /LR/);
  assert.equal(await legacySection.getByRole('columnheader', { name: 'Judge Score' }).count(), 0);
  assert.equal(await legacySection.getByRole('columnheader', { name: 'Championships' }).count(), 1);
  const methodology = legacySection.locator('.events-explainer');
  assert.equal(await methodology.getAttribute('open'), null);
  await methodology.getByText('How rankings work').click();
  await methodology.getByText(/XP and Rewards Points/).waitFor();
  await methodology.getByText('How rankings work').click();
  assert.equal(await page.locator('#results').isVisible(), false);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    assert.ok(await legacySection.getByRole('row').nth(1).isVisible());
    if (process.env.EXM_SCREENSHOTS && width !== 320) {
      await page.screenshot({ path: resolve(process.env.EXM_SCREENSHOTS, 'exm-events-' + width + '.png') });
    }
  }
  await page.getByLabel('Competition period').selectOption('s2');
  assert.equal(await legacySection.getByRole('row').nth(1).getByRole('cell').nth(3).textContent(), '—');
  assert.equal(await legacySection.getByText('Best round:', { exact: false }).count(), 0);
  await page.getByLabel('Competition period').selectOption('s3');
  assert.equal(await legacySection.getByText(/recorded events?/).count(), 0);
  const artistTab = page.getByRole('tab', { name: 'Artists' });
  await artistTab.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'Producers' }).getAttribute('aria-selected'), 'true');
  await legacySection.getByText('No verified producer competition results in this period.').waitFor();
  assert.equal(await legacySection.getByRole('link', { name: 'Vantiva / Tiva' }).getAttribute('href'), 'vantiva.html');
  assert.equal(await legacySection.getByRole('link', { name: 'Browse the EXM roster' }).getAttribute('href'), 'artists.html');
  await page.goto(origin + '/legacy.html#legacy-bracket');
  await page.getByText('Judge Score 46–39.5 / 50', { exact: true }).waitFor();
  assert.equal(await page.locator('.events-bracket li').count(), 13);
  assert.equal(await page.getByText('BallHogs · Mayo_ + LR', { exact: true }).count(), 1);
  assert.equal(await page.getByText('Final 46–39.5', { exact: true }).count(), 1);
  assert.equal(await page.getByText('Winner — Mayo_', { exact: true }).count(), 1);
  assert.equal(await page.getByText('Archive listing — Mayo_', { exact: true }).count(), 1);
  await page.getByRole('link', { name: 'Standings', exact: true }).click();
  await page.getByRole('heading', { name: 'Leaderboard' }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: 'Results', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Hall of Fame', exact: true }).click();
  await page.getByRole('heading', { name: 'Hall of Fame', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Final result', exact: true }).click();
  await page.getByText('Judge Score 46–39.5 / 50', { exact: true }).waitFor();
  await page.goto(origin + '/index.html#songwars');
  await page.waitForURL(origin + '/events.html#featured-event');

  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(origin + '/events.html');
  const calendarLink = page.getByRole('link', { name: 'EXM events', exact: true });
  await calendarLink.click();
  await page.getByRole('heading', { name: 'EXM events', level: 1 }).waitFor();
  assert.equal(await calendarLink.getAttribute('aria-current'), 'location');
  assert.equal(await page.locator('#leaderboard').isVisible(), false);
  const calendar = page.locator('#calendar');
  assert.equal(await calendar.getByRole('link', { name: 'Apply as an artist' }).getAttribute('href'),
    'https://songwars-s3-registration.b26xkz4v97.chatgpt.site/season-4/apply');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await calendar.getByRole('link', { name: 'Read recap' }).click();
  await page.getByRole('heading', { name: 'Results', exact: true, level: 1 }).waitFor();
  await page.goBack();
  await page.getByRole('heading', { name: 'EXM events', level: 1 }).waitFor();
  await page.goto(origin + '/index.html');
  await page.getByRole('link', { name: 'View requirements and apply' }).click();
  await calendar.getByText('Applications open · Event date tentative').waitFor();
  await page.route('**/songwars-legacy.json', route => route.abort());
  await page.goto(origin + '/events.html#calendar-live');
  await calendar.getByRole('heading', { name: 'Live', exact: true }).waitFor();
  await calendar.getByText('No live events are listed.', { exact: true }).waitFor();
  await page.unroute('**/songwars-legacy.json');

  if (process.env.EXM_BUILD_PROFILE !== 'public') {
    const eventID = 'f588fed2-2af3-41fc-9d3d-79751f0dcd99';
    const eventPayload = [
      { id: eventID, name: 'Fixture community stream', status: 'live', stream: 'https://example.test/live' },
      { id: 'scheduled-fixture', name: 'Fixture meetup', status: 'registration_open',
        startsAt: '2026-11-29T18:00:00.000Z', applicationMode: 'artist', rsvp: 'https://example.test/rsvp' },
      { id: 'completed-fixture', name: 'Fixture game night', status: 'completed', replay: 'https://example.test/replay' },
      { id: 'draft-fixture', name: 'Fixture draft', status: 'draft' },
    ];
    await page.route('**/api/platform/events', route => route.fulfill({ json: { items: eventPayload } }));
    await page.goto(origin + '/events.html?calendar-fixture=1#event-' + eventID);
    const live = calendar.locator('[data-calendar-group="live"]');
    await live.getByRole('link', { name: 'Watch live', exact: false }).waitFor();
    assert.equal(await live.locator('details').getAttribute('open'), '', 'Native event deep links open the details.');
    assert.equal(await live.locator('[data-calendar-empty]').isVisible(), false);
    await calendar.locator('[data-calendar-group="upcoming"]').getByText('Fixture meetup', { exact: false }).first().waitFor();
    await calendar.getByText('Fixture meetup · registration open', { exact: true }).click();
    const application = calendar.locator('#event-scheduled-fixture form');
    assert.equal(await calendar.locator('#event-scheduled-fixture time').getAttribute('datetime'), '2026-11-29T18:00:00.000Z');
    await application.getByLabel('Test display name').fill('Fixture Artist');
    await application.getByLabel('Synthetic contact ending in .test').fill('artist@example.test');
    await application.getByLabel('Discord username').fill('fixtureartist');
    await application.getByLabel('Instagram handle or profile link').fill('fixtureartist');
    await application.getByLabel('Public music link').fill('https://example.test/music');
    for (const checkbox of await application.getByRole('checkbox').all()) await checkbox.check();
    assert.ok((await application.getByRole('checkbox').first().boundingBox()).height < 24);
    await page.route('**/api/platform/apply', route => route.fulfill({ status: 400, json: { error: 'Check your contact details.' } }));
    await application.getByRole('button', { name: 'Submit test application' }).click();
    await application.getByRole('status').getByText('Check your contact details.').waitFor();
    assert.equal(await application.getByLabel('Test display name').inputValue(), 'Fixture Artist');
    await page.unroute('**/api/platform/apply');
    await calendar.locator('[data-calendar-group="past"]').getByText('Fixture game night', { exact: false }).first().waitFor();
    assert.equal(await calendar.getByText('Fixture draft', { exact: false }).count(), 0);
    await page.unroute('**/api/platform/events');
    await page.goto(origin + '/events.html#calendar');
    await page.locator('#event-calendar-status').getByText('Showing saved events.', { exact: false }).waitFor();
  }

  const linkedStandings = await context.newPage();
  await linkedStandings.addInitScript(() => { window.EXMHostedMode = 'members'; });
  await linkedStandings.route('**/api/members/roster-credits', route => route.fulfill({ json: { entries: [
    { handle: 'bitchyounotayop', linked: true, publicUsername: 'verified-rehearsal' },
    { handle: 'mayo_', linked: true },
    { handle: '1ilriskk', linked: false },
  ] } }));
  await linkedStandings.route('**/api/members/avatar?username=verified-rehearsal',
    route => route.fulfill({ path: resolve(root, 'assets/brand/exm-logo.webp') }));
  await linkedStandings.goto(origin + '/events.html');
  const linkedPanel = linkedStandings.locator('#leaderboard');
  await linkedPanel.locator('a[href="member.html?username=verified-rehearsal"]').waitFor();
  await linkedPanel.locator('a[href="member.html?username=verified-rehearsal"] .has-photo img').waitFor();
  assert.equal(await linkedPanel.getByRole('link', { name: 'Mayo_', exact: true }).getAttribute('href'), 'mayo.html');
  assert.equal(await linkedPanel.getByRole('link', { name: 'Mayo_', exact: true }).locator('img').count(), 0);
  assert.equal(await linkedPanel.getByRole('link', { name: 'LR', exact: true }).getAttribute('href'), '1ilriskk.html');
  assert.equal(await linkedPanel.getByRole('link', { name: 'Wasi', exact: true }).getAttribute('href'), 'legacy.html?artist=wasi');
  await linkedStandings.goto(origin + '/legacy.html?artist=mayo_');
  await linkedStandings.getByRole('heading', { name: 'Mayo_', exact: true }).waitFor();
  const rankLink = linkedStandings.locator('h1 + [data-songwars-rank]').getByRole('link', { name: 'All-time SongWars rank #1' });
  await rankLink.waitFor();
  assert.equal(await rankLink.getAttribute('href'), 'events.html#leaderboard');
  await linkedStandings.getByText('Pilot · Winner', { exact: true }).waitFor();
  await linkedStandings.getByText('Season I · Archive listing', { exact: true }).waitFor();
  assert.equal(await linkedStandings.locator('.legacy-player-stats strong').first().textContent(), '80');
  await linkedStandings.goto(origin + '/bitchyounotayop.html');
  await linkedStandings.locator('h1 + [data-songwars-rank]').getByRole('link', { name: 'All-time SongWars rank #2' }).waitFor();
  await linkedStandings.goto(origin + '/events.html');
  await linkedPanel.locator('a[href="member.html?username=verified-rehearsal"]').waitFor();
  await linkedStandings.getByLabel('Competition period').selectOption('s2');
  assert.equal(await linkedPanel.getByRole('link', { name: 'BitchYouNotAYop', exact: true }).getAttribute('href'), 'member.html?username=verified-rehearsal');
  await linkedStandings.close();

  const claimPage = await context.newPage();
  await claimPage.setViewportSize({ width: 320, height: 680 });
  await claimPage.route('**/api/members/roster-credits', route => route.fulfill({ json: { entries: [
    { handle: '1ilriskk', credit: 'LR', linked: false },
    { handle: 'wasi', credit: 'Wasi', linked: false },
    { handle: 'mayo_', credit: 'Mayo_', linked: true },
  ] } }));
  await claimPage.goto(origin + '/legacy.html?artist=wasi');
  await claimPage.getByRole('link', { name: 'Claim this profile' }).waitFor();
  await claimPage.goto(origin + '/mayo.html');
  await claimPage.getByText('Verified account', { exact: true }).waitFor();
  assert.equal(await claimPage.getByRole('link', { name: 'Claim this profile' }).count(), 0);
  assert.equal(await claimPage.getByRole('link', { name: 'View the artist’s member profile' }).count(), 0);
  await claimPage.goto(origin + '/1ilriskk.html');
  await claimPage.getByRole('link', { name: 'Claim this profile' }).click();
  await claimPage.waitForURL(origin + '/claim.html?artist=1ilriskk');
  assert.equal(await claimPage.getByLabel('Artist profile').inputValue(), '1ilriskk');
  const receipt = 'd4e8b958-1153-48ff-a3aa-68898f9dbee8';
  const contact = 'artist@example.test';
  await claimPage.route('**/api/platform/roster_claim_request', route => {
    assert.deepEqual(route.request().postDataJSON(), {
      handle: '1ilriskk', email: contact, evidence: 'fixture public profile',
    });
    return route.fulfill({ status: 201, json: { status: 'pending', receipt } });
  });
  await claimPage.getByLabel('Private contact email').fill(contact);
  await claimPage.getByLabel('Public artist link or handle EXM can verify').fill('fixture public profile');
  await claimPage.getByRole('button', { name: 'Request this profile' }).click();
  await claimPage.getByText('Pending review. Save the private reference below.').waitFor();
  assert.equal(await claimPage.getByLabel('Private contact email').inputValue(), '');
  assert.equal(await claimPage.getByLabel('Private reference', { exact: true }).inputValue(), receipt);
  assert.equal(await claimPage.evaluate(() => document.documentElement.scrollWidth), 320);
  let claimState = 'approved';
  await claimPage.route('**/api/platform/roster_claim_status', route => {
    assert.deepEqual(route.request().postDataJSON(), { receipt });
    return route.fulfill({ json: { status: claimState } });
  });
  for (const [state, text] of [
    ['approved', 'Approved. Follow your private invitation from EXM. If you already accepted it, EXM will finalize the claim.'],
    ['rejected', 'Rejected. Contact EXM privately if you need help.'],
    ['claimed', 'Claimed. Sign in to manage your member profile.'],
  ]) {
    claimState = state;
    await claimPage.getByRole('button', { name: 'Check status' }).click();
    await claimPage.getByRole('status').getByText(text, { exact: true }).waitFor();
  }
  await claimPage.route('**/api/platform/roster_claim_accept', route => {
    assert.deepEqual(route.request().postDataJSON(), { code: receipt });
    return route.fulfill({ json: { status: 'approved' } });
  });
  await claimPage.getByLabel('Private invitation code').fill(receipt);
  await claimPage.getByRole('button', { name: 'Accept invitation' }).click();
  await claimPage.getByText('Invitation accepted. EXM will finalize your claim.').waitFor();
  assert.equal(await claimPage.getByLabel('Private invitation code').inputValue(), '');
  await claimPage.close();

  if (pages.includes('member.html')) {
    const directory = await context.newPage();
    await directory.addInitScript(() => { window.EXMHostedMode = 'members'; });
    const official = { username: 'verified-mayo', displayName: 'Verified Mayo', creativeRoles: ['artist'], avatar: 'custom' };
    const community = { username: 'fixture-film', displayName: 'Mayo_', creativeRoles: ['filmmaker'], avatar: 'initials' };
    const requestedProfiles = [];
    await directory.route('**/api/members/roster-credits', route => route.fulfill({ json: { entries: [
      { handle: 'ybdd', linked: true, founder: true },
      { handle: 'mayo_', linked: true, publicUsername: official.username, titles: [{ season: 3 }] },
    ] } }));
    await directory.route('**/api/members/public-profile?**', route => {
      const username = new URL(route.request().url()).searchParams.get('username');
      requestedProfiles.push(username);
      return route.fulfill({ json: { profile: username === official.username ? official : null } });
    });
    await directory.route('**/api/members/avatar?username=verified-mayo',
      route => route.fulfill({ path: resolve(root, 'assets/brand/exm-logo.webp') }));
    await directory.route('**/api/members/directory?**', route => {
      const { searchParams } = new URL(route.request().url());
      const role = searchParams.get('role');
      const query = searchParams.get('q').toLowerCase();
      const profiles = [official, community].filter(profile =>
        (!role || profile.creativeRoles.includes(role)) &&
        (profile.username.includes(query) || profile.displayName.toLowerCase().includes(query)));
      return route.fulfill({ json: { profiles, nextAfter: null } });
    });
    await directory.goto(origin + '/artists.html#members');
    const cards = directory.locator('#directory-results');
    const linked = cards.locator('[data-roster-card="mayo_"]');
    const publicMember = cards.getByRole('link', { name: 'Mayo_', exact: true });
    await linked.getByRole('link', { name: 'Verified Mayo', exact: true }).waitFor();
    await publicMember.waitFor();
    assert.equal(await cards.locator('a[href="member.html?username=verified-mayo"]').count(), 1);
    assert.deepEqual(requestedProfiles, ['verified-mayo']);
    assert.equal(await linked.locator('img').getAttribute('src'), '/api/members/avatar?username=verified-mayo');
    assert.equal(await linked.getByRole('link', { name: 'SongWars standings' }).getAttribute('href'), 'events.html#leaderboard');
    assert.equal(await cards.locator('[data-roster-card="ybdd"] .directory-profile').getAttribute('href'), 'ybdd.html');
    const communityCard = cards.locator('li').filter({ has: directory.getByRole('link', { name: 'Mayo_', exact: true }) });
    assert.equal(await communityCard.getByText('Community member').count(), 1);
    assert.equal(await communityCard.getByText(/Verified account|SongWars Champion/).count(), 0);
    const filter = directory.getByLabel('Creative role');
    await filter.selectOption('official');
    await publicMember.waitFor({ state: 'hidden' });
    assert.equal(await cards.locator('li').count(), 11);
    await filter.selectOption('filmmaker');
    await publicMember.waitFor();
    assert.equal(await cards.locator('li').count(), 1);
    const claim = directory.getByRole('link', { name: 'Claim your EXM profile' });
    assert.equal(await claim.getAttribute('href'), 'https://www.instagram.com/exclusivemembrs/');
    await directory.close();
  }

  if (pages.includes('member.html')) {
    const profile = await context.newPage();
    await profile.setViewportSize({ width: 320, height: 640 });
    const longName = 'LocalArtist'.repeat(5);
    let profileRequests = 0;
    await profile.route('**/api/members/public-profile?**', route => {
      if (++profileRequests === 1) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({ json: { profile: {
      username: 'local-artist', displayName: longName, bio: 'Local profile', creativeRoles: [],
      verifiedActivity: [], links: ['invalid legacy link', 'https://portfolio.example.com/work'], staffRoles: [], followers: 0, following: 0,
      } } });
    });
    const progress = { level: 2, rank: 'New Member', xp: 125, nextLevelXp: 200, levelFloor: 100 };
    let request = 0;
    await profile.route('**/api/platform/public_progress?**', route => {
      request += 1;
      if (request === 1) return route.fulfill({ status: 503, json: { error: 'Preview temporarily unavailable' } });
      return route.fulfill({ json: { ...progress, equipped: request === 2 ? {
        frame: { appearance: 'chrome', name: 'Chrome Frame' },
        banner: { appearance: 'ember', name: 'Ember Banner' },
      } : {} } });
    });
    await profile.goto(origin + '/member.html?username=local-artist');
    await profile.getByRole('button', { name: 'Retry profile', exact: true }).click();
    const name = profile.getByRole('heading', { name: longName, exact: true });
    const retryProgress = profile.getByRole('button', { name: 'Retry profile progress' });
    await name.waitFor();
    assert.equal(await profile.locator('#public-profile-links li').count(), 1);
    assert.equal(await profile.getByRole('link', { name: 'portfolio.example.com' }).getAttribute('href'),
      'https://portfolio.example.com/work');
    await retryProgress.focus();
    await profile.keyboard.press('Enter');
    await profile.getByRole('progressbar', { name: 'Progress to level 3' }).waitFor();
    await profile.locator('#public-avatar.cosmetic-chrome').waitFor();
    await profile.locator('#public-profile-banner.cosmetic-ember').waitFor();
    assert.ok(await name.evaluate(element => element.scrollWidth <= element.clientWidth));
    assert.ok(await profile.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    await profile.evaluate(() => document.dispatchEvent(new CustomEvent('exm:profile', {
      detail: { username: 'local-artist' },
    })));
    await profile.locator('#public-profile-banner').waitFor({ state: 'hidden' });
    assert.equal(await profile.locator('#public-avatar.cosmetic-chrome').count(), 0);
    await profile.close();
  }

  const noScript = await browser.newContext({
    javaScriptEnabled: false, reducedMotion: 'reduce', viewport: { width: 320, height: 640 },
  });
  await noScript.route('**/*', serve);
  const fallback = await noScript.newPage();
  await fallback.goto(origin + '/artists.html');
  assert.equal(await fallback.locator('[data-roster-card]').count(), 11);
  assert.equal(await fallback.locator('#directory-filters').isVisible(), false);
  await fallback.goto(origin + '/events.html#calendar');
  await fallback.locator('#calendar').getByRole('link', { name: 'Apply as an artist' }).waitFor();
  await fallback.goto(origin + '/updates.html');
  const noScriptUpdates = fallback.locator('noscript .system-message');
  assert.equal(await noScriptUpdates.isVisible(), true);
  assert.match(await noScriptUpdates.innerText(), /Enable JavaScript to view recent announcements/);
  const missing = await fallback.goto(origin + '/missing/nested/page');
  assert.equal(missing.status(), 404);
  const fallbackNav = fallback.getByRole('navigation', { name: 'Main navigation' });
  await fallbackNav.getByRole('link', { name: 'Media', exact: true }).click();
  await fallback.waitForURL(origin + '/media.html');
  await fallback.locator('footer').getByRole('link', { name: 'EXM Divisions' }).click();
  await fallback.waitForURL(origin + '/divisions.html');
  assert.equal(await fallback.getByRole('link', { name: 'See the W3 portfolio' }).getAttribute('href'), 'studios.html');
  await fallback.goto(legacy + projectPrefix + '/index.html');
  assert.ok(await fallback.locator('.nav-mark').evaluate(image => image.naturalWidth > 0));
  await fallbackNav.getByRole('link', { name: 'Events', exact: true }).click();
  await fallback.waitForURL(legacy + projectPrefix + '/events.html');
  await fallback.getByRole('link', { name: 'SongWars winners', exact: true }).click();
  await fallback.waitForURL(legacy + projectPrefix + '/hall-of-fame.html');
  await fallback.getByRole('heading', { name: 'BallHogs', exact: true }).waitFor();
  const orderHelp = fallback.locator('footer').getByRole('link', { name: 'Shipping, returns & order help' });
  await orderHelp.focus();
  await fallback.keyboard.press('Enter');
  await fallback.waitForURL(legacy + projectPrefix + '/order-help.html');

  if (process.env.EXM_MEMBER_UI_TEST === '1') {
    for (const variable of ['EXM_MEMBER_AUTH_URL', 'EXM_MEMBER_DATA_URL']) {
      assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env[variable]).hostname));
    }
    const fixtureIP = '198.51.100.' + (randomBytes(1)[0] % 254 + 1);
    await context.route('**/api/members/*', async route => {
      const incoming = route.request();
      const headers = { ...await incoming.allHeaders(), 'CF-Connecting-IP': fixtureIP };
      const response = await handleMemberRequest(new Request(incoming.url(), {
        method: incoming.method(), headers, body: incoming.postData() ?? undefined,
      }), { ...process.env, EXM_MEMBER_PREVIEW_SIGNUP: 'fixture' });
      await route.fulfill({
        status: response.status, headers: Object.fromEntries(response.headers), body: await response.text(),
      });
    });

    await page.goto(origin + '/account.html?test-fixture=1&next=rewards');
    const runId = randomBytes(5).toString('hex');
    const email = 'browser-' + runId + '@example.test';
    const username = 'browser-' + runId;
    const password = 'Local browser test password';
    await page.locator('#signup-email').fill(email);
    await page.locator('#signup-username').fill(username);
    await page.locator('#signup-password').fill(password);
    await page.locator('#confirm-password').fill(password);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await page.getByText('If your account was created', { exact: false }).waitFor();
    assert.equal(await page.locator('#login-email').inputValue(), email);
    await page.locator('#login-password').fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('@' + username, { exact: true }).waitFor();
    assert.equal(await page.locator('#member-codes-list li').count(), 8);
    const continueToRewards = page.getByRole('link', { name: 'Continue to Rewards Shop' });
    await continueToRewards.waitFor();
    assert.equal(await continueToRewards.getAttribute('href'), 'member-hub.html#rewards');
    const code = await page.locator('#member-codes-list code').first().textContent();
    assert.ok((await context.cookies()).some(cookie => cookie.name === '__Host-exm_session' && cookie.secure && cookie.httpOnly));
    await page.getByLabel('Display name', { exact: true }).fill('Local browser profile');
    await page.getByLabel('Photographer', { exact: true }).check();
    await page.getByLabel('Show my profile in the community directory', { exact: true }).check();
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.getByText('Profile saved.', { exact: true }).waitFor();
    await continueToRewards.click();
    await page.waitForURL(origin + '/member-hub.html#rewards');
    await page.goto(origin + '/account.html?test-fixture=1#edit-profile');
    await page.getByText('@' + username, { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Display name', { exact: true }).inputValue(), 'Local browser profile');
    assert.equal(await page.locator('#member-codes').isVisible(), false);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    await page.getByText('Need help signing in?', { exact: true }).click();
    await page.locator('#recovery-username').fill(username);
    await page.getByLabel('Recovery code', { exact: true }).fill(code);
    await page.getByRole('button', { name: 'Create support reference' }).click();
    await page.getByText('Recovery reference created.', { exact: true }).waitFor();
    assert.match(await page.locator('#recovery-reference-value').textContent(), /^[0-9a-f-]{36}$/);
    await page.goto(origin + '/artists.html#members');
    await page.getByLabel('Name or username', { exact: true }).fill(username);
    await page.getByLabel('Creative role', { exact: true }).selectOption('photographer');
    await page.getByRole('button', { name: 'Search members' }).click();
    const filtered = page.locator('#directory-results');
    const matchingProfile = filtered.locator('a[href="member.html?username=' + username + '"]');
    await matchingProfile.waitFor();
    assert.equal(await filtered.locator('li').count(), 1);
    await matchingProfile.click();
    await page.getByRole('heading', { name: 'Local browser profile' }).waitFor();
    assert.equal(await page.locator('#public-profile-roles').textContent(), 'Photographer');
    assert.equal(await page.getByRole('button', { name: 'Follow', exact: true }).isVisible(), false);

    const secondPassword = 'Another local browser password';
    const secondEmail = 'friend-' + runId + '@example.test';
    const secondUsername = 'friend-' + runId;
    const browserSignup = await page.evaluate(async ({ email, username, password }) => {
      const response = await fetch('/api/members/signup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, username, password, confirmPassword: password }),
      });
      return response.status;
    }, { email: secondEmail, username: secondUsername, password: secondPassword });
    assert.equal(browserSignup, 202);
    await page.goto(origin + '/account.html?test-fixture=1');
    await page.locator('#login-email').fill(secondEmail);
    await page.locator('#login-password').fill(secondPassword);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('@' + secondUsername, { exact: true }).waitFor();
    await page.goto(origin + '/member.html?username=' + username);
    await page.getByRole('button', { name: 'Follow', exact: true }).click();
    await page.getByRole('button', { name: 'Unfollow', exact: true }).waitFor();
    await page.getByText('0 followers · 0 following', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Unfollow', exact: true }).click();
    await page.getByRole('button', { name: 'Follow', exact: true }).waitFor();
    console.log('PASS: Chromium signup, recovery-code display, secure session, profile edit, reload, logout, recovery, directory filtering, follow and unfollow with local data.');
  }
  console.log('PASS: ' + pages.length * widthsToTest.length + ' Chromium layout checks, keyboard/back navigation, reduced motion, legacy subpath, event calendar, announcements feedback, and offline/no-script fallbacks.');
} finally {
  await browser.close();
}
