import { addRosterOwnership } from './roster-claims.js';
import { normalizeProfileLink } from './profile-links.js';

(() => {
  const byId = id => document.getElementById(id);
  const rolesText = roles => roles.map(role => role[0].toUpperCase() + role.slice(1)).join(' · ');
  const api = path => '/api/members/' + path;

  function renderAvatar(avatar, profile, lazy = false) {
    if (profile.avatar === 'custom') {
      const photo = document.createElement('img');
      photo.src = api('avatar?username=' + encodeURIComponent(profile.username));
      photo.className = 'member-photo';
      if (lazy) photo.loading = 'lazy';
      photo.width = photo.height = 96;
      photo.alt = '';
      photo.addEventListener('error', () => { avatar.textContent = profile.username.slice(0, 2).toUpperCase(); }, { once: true });
      avatar.replaceChildren(photo);
    } else if (profile.avatar === 'chrome') {
      const logo = document.createElement('img');
      logo.src = 'assets/brand/exm-logo.webp';
      logo.width = 90;
      logo.height = 36;
      logo.alt = '';
      avatar.replaceChildren(logo);
    } else {
      avatar.textContent = profile.username.slice(0, 2).toUpperCase();
    }
  }

  const filters = byId('directory-filters');
  if (filters) {
    const status = byId('directory-status');
    const results = byId('directory-results');
    const more = byId('directory-more');
    const search = filters.querySelector('button');
    const official = [...results.querySelectorAll('[data-roster-card]')];
    const handles = new Set(official.map(card => card.dataset.rosterCard));
    const creditsByUsername = new Map();
    const officialProfiles = new Map();
    const hosted = window.EXMHostedMode === 'members';
    const preview = !window.EXMHostedMode && ['localhost', '127.0.0.1'].includes(location.hostname);
    let roster;
    let query = '';
    let role = '';
    let after = '';
    let requestNumber = 0;

    function make(tag, text, className) {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      if (className) node.className = className;
      return node;
    }

    async function read(path) {
      const response = await fetch(api(path), { credentials: 'omit' });
      if (!response.ok) throw new Error('Directory unavailable');
      return response.json();
    }

    async function loadRoster() {
      const { entries } = await read('roster-credits');
      const byHandle = new Map((entries ?? []).map(entry => [entry.handle, entry]));
      for (const entry of byHandle.values()) {
        if (entry.linked && /^[a-z0-9][a-z0-9_-]{2,23}$/.test(entry.publicUsername ?? '')) {
          creditsByUsername.set(entry.publicUsername, entry);
        }
      }
      await Promise.all(official.map(async card => {
        const credit = byHandle.get(card.dataset.rosterCard);
        if (!credit) return;
        card.querySelector('[data-roster-status]').textContent = credit.linked ? 'Verified account' : 'Unclaimed';
        if (!credit.linked) addRosterOwnership(card, credit.handle, credit);
        const badges = card.querySelector('.directory-badges');
        badges.replaceChildren(
          ...(credit.founder ? [make('span', 'Founder', 'directory-badge')] : []),
          ...(credit.titles?.length ? [make('span', 'SongWars Champion', 'directory-badge')] : []),
        );
        if (creditsByUsername.get(credit.publicUsername) !== credit) return;
        try {
          const { profile } = await read('public-profile?username=' + encodeURIComponent(credit.publicUsername));
          if (profile?.username !== credit.publicUsername) return;
          officialProfiles.set(credit.handle, profile);
          const name = card.querySelector('.directory-profile');
          name.textContent = profile.displayName;
          name.href = 'member.html?username=' + encodeURIComponent(profile.username);
          const creativeRoles = new Set([card.dataset.creativeRole, ...profile.creativeRoles].filter(Boolean));
          const detail = card.querySelector('.directory-roles');
          detail.textContent = rolesText([...creativeRoles]);
          detail.hidden = !creativeRoles.size;
          renderAvatar(card.querySelector('.member-avatar'), profile, true);
        } catch {
          // Keep the existing public roster card if the detailed profile is unavailable.
        }
      }));
    }

    function communityCard(profile) {
      const card = make('li', null, 'directory-card');
      const avatar = make('span', null, 'member-avatar');
      avatar.setAttribute('aria-hidden', 'true');
      renderAvatar(avatar, profile, true);
      const identity = make('div', null, 'directory-identity');
      const heading = make('h2');
      const name = make('a', profile.displayName, 'directory-profile');
      name.href = 'member.html?username=' + encodeURIComponent(profile.username);
      heading.append(name);
      identity.append(heading, make('p', '@' + profile.username, 'directory-handle'));
      if (profile.creativeRoles.length) identity.append(make('p', rolesText(profile.creativeRoles), 'directory-roles'));
      identity.append(make('p', 'Community member', 'directory-affiliation'));
      const credit = creditsByUsername.get(profile.username);
      if (credit) {
        const badges = make('div', null, 'directory-badges');
        badges.append(make('span', 'Verified account', 'directory-badge'));
        if (credit.titles?.length) badges.append(make('span', 'SongWars Champion', 'directory-badge'));
        identity.append(badges);
        if (credit.titles?.length || credit.route?.startsWith('/legacy?artist=')) {
          const history = make('a', 'SongWars standings', 'directory-history');
          history.href = 'events.html#leaderboard';
          identity.append(history);
        }
      }
      card.append(avatar, identity);
      return card;
    }

    function rosterMatches(card) {
      const profile = officialProfiles.get(card.dataset.rosterCard);
      const name = card.querySelector('.directory-profile').textContent.toLowerCase();
      const usernames = [card.dataset.rosterCard, profile?.username ?? ''];
      const matchesQuery = name.includes(query) || usernames.some(username => username.includes(query));
      return matchesQuery && (!role || role === 'official' || card.dataset.creativeRole === role ||
        profile?.creativeRoles.includes(role));
    }

    async function load(append = false) {
      const request = ++requestNumber;
      if (!append) {
        query = filters.elements.q.value.trim().replace(/^@/, '').toLowerCase();
        role = filters.elements.role.value;
        after = '';
        results.replaceChildren(...official.filter(rosterMatches));
      }
      more.hidden = true;
      search.disabled = true;
      status.textContent = 'Loading Membrs…';
      try {
        if (hosted) {
          roster ??= loadRoster().catch(error => { roster = null; throw error; });
          await roster;
        }
        if (request !== requestNumber) return;
        if (!append) results.replaceChildren(...official.filter(rosterMatches));
        if (role !== 'official' && (hosted || preview)) {
          const params = new URLSearchParams({ q: query, role });
          if (append) params.set('after', after);
          const { profiles, nextAfter } = await read('directory?' + params);
          if (request !== requestNumber) return;
          results.append(...profiles.filter(profile => !handles.has(creditsByUsername.get(profile.username)?.handle))
            .map(communityCard));
          after = nextAfter || '';
          more.hidden = !after;
        }
        status.textContent = results.children.length ? '' : 'No Membrs match this search.';
      } catch {
        if (request === requestNumber) {
          status.textContent = results.children.length
            ? 'Showing the saved roster. Community profiles are temporarily unavailable.'
            : 'Could not load community profiles. Try searching again.';
          more.hidden = !after;
        }
      } finally {
        if (request === requestNumber) search.disabled = false;
      }
    }
    filters.addEventListener('submit', event => { event.preventDefault(); load(); });
    filters.elements.role.addEventListener('change', () => load());
    more.addEventListener('click', () => load(true));
    filters.hidden = false;
    load();
  }

  const details = byId('public-profile');
  if (details) {
    const status = byId('public-profile-status');
    const retry = byId('profile-retry');
    const button = byId('public-profile-follow');
    const block = byId('public-profile-block');
    const name = byId('member-name');
    const handle = byId('public-profile-handle');
    const params = new URLSearchParams(location.search);
    const self = params.get('view') === 'self';
    let username = params.get('username') || '';
    let following = false;
    let blocked = false;

    function unavailable(message, signIn = false) {
      details.hidden = true;
      name.textContent = 'Member profile';
      byId('profile-heading').append(name);
      status.textContent = message;
      byId('profile-signin').hidden = !signIn;
      return false;
    }

    async function load() {
      const response = await fetch(api(self ? 'public-profile?view=self' : 'public-profile?username=' + encodeURIComponent(username)));
      if (response.status === 401 && self) {
        return unavailable('Sign in to view your profile.', true);
      }
      if (response.status === 404) {
        return unavailable('This profile is unavailable.');
      }
      if (!response.ok) throw new Error('Profile unavailable');
      const { profile } = await response.json();
      username = profile.username;
      if (profile.isSelf) {
        byId('profile-self-actions').hidden = false;
        byId('profile-visibility').textContent = profile.publiclyVisible
          ? 'Your profile is visible in the public roster.'
          : 'Private profile · visible only to you.';
      }
      const founder = byId('profile-founder');
      founder.hidden = !profile.founder;
      const rosterRole = byId('profile-roster-role');
      rosterRole.hidden = !['artist', 'producer'].includes(profile.rosterCategory);
      rosterRole.textContent = profile.rosterCategory === 'artist' ? 'EXM Artist' : 'EXM Producer';
      byId('profile-affiliation').hidden = founder.hidden && rosterRole.hidden;
      const historyPanel = details.querySelector('[data-legacy-view="profile"]');
      historyPanel.dataset.person = profile.rosterHandle || '';
      document.dispatchEvent(new CustomEvent('exm:profile', { detail: { username, isSelf: profile.isSelf, publiclyVisible: profile.publiclyVisible } }));
      name.textContent = profile.displayName;
      handle.before(name);
      handle.textContent = '@' + profile.username;
      byId('public-profile-roles').textContent = rolesText(profile.creativeRoles);
      byId('public-profile-bio').textContent = profile.bio;
      renderAvatar(byId('public-avatar'), profile);
      byId('public-profile-team').textContent = profile.staffRoles.length
        ? 'EXM team · ' + profile.staffRoles.map(role => role.replaceAll('_', ' ')).join(' · ') : '';
      byId('public-champion').hidden = !profile.champion;
      byId('public-profile-links').replaceChildren(...profile.links.flatMap(value => {
        const href = normalizeProfileLink(value);
        if (!href) return [];
        const url = new URL(href);
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const host = url.hostname.replace(/^www\./, '');
        const platforms = [
          ['spotify.com', 'Spotify'], ['soundcloud.com', 'SoundCloud'], ['bandcamp.com', 'Bandcamp'],
          ['youtube.com', 'YouTube'], ['youtu.be', 'YouTube'], ['instagram.com', 'Instagram'],
          ['tiktok.com', 'TikTok'], ['twitch.tv', 'Twitch'], ['vimeo.com', 'Vimeo'],
          ['behance.net', 'Behance'], ['github.com', 'GitHub'],
        ];
        link.textContent = platforms.find(([domain]) => host === domain || host.endsWith('.' + domain))?.[1] || host;
        item.append(link);
        return [item];
      }));
      const history = byId('public-profile-history');
      history.hidden = !profile.verifiedActivity.length;
      history.querySelector('ul').replaceChildren(...profile.verifiedActivity.map(entry => {
        const item = document.createElement('li');
        item.textContent = new Date(entry.occurred_at).toLocaleDateString(undefined, { timeZone: 'UTC' }) +
          ' · ' + entry.activity.replaceAll('_', ' ');
        return item;
      }));
      byId('public-profile-counts').textContent = profile.followers + (profile.followers === 1 ? ' follower' : ' followers') + ' · ' + profile.following + ' following';
      block.hidden = !profile.canBlock;
      blocked = profile.blockedByViewer;
      block.textContent = blocked ? 'Unblock member' : 'Block member';
      button.hidden = !profile.canFollow;
      following = profile.isFollowing;
      button.textContent = following ? 'Unfollow' : 'Follow';
      details.hidden = false;
      byId('profile-signin').hidden = true;
      status.textContent = '';
      return true;
    }

    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const response = await fetch(api('follow'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, follow: !following }),
        });
        if (response.status === 401) {
          status.textContent = 'Sign in to follow members.';
          return;
        }
        if (!response.ok) throw new Error('Follow unavailable');
        if (await load()) status.textContent = following ? 'Following this member.' : 'Unfollowed this member.';
      } catch {
        status.textContent = 'Could not update this follow. Please try again.';
      } finally {
        button.disabled = false;
      }
    });
    block.addEventListener('click', async () => {
      if (block.disabled) return;
      block.disabled = true;
      try {
        const response = await fetch('/api/platform/set_block', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, blocked: !blocked }),
        });
        if (!response.ok) throw new Error('Block setting unavailable');
        if (await load()) status.textContent = blocked ? 'Member blocked. Manage blocks in the Member hub.' : 'Member unblocked.';
      } catch {
        status.textContent = 'Could not update the block. Try again.';
      } finally {
        block.disabled = false;
      }
    });
    async function openProfile() {
      retry.hidden = true;
      status.textContent = 'Loading profile…';
      try {
        await load();
      } catch {
        status.textContent = 'Could not load this profile. Try again.';
        retry.hidden = false;
      }
    }
    retry.addEventListener('click', openProfile);
    openProfile();
  }
})();
