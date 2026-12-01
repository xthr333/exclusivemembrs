import { normalizeProfileLink, profileLinkError } from './profile-links.js';

(() => {
  const byId = id => document.getElementById(id);
  const status = byId('account-status');
  const access = byId('account-access');
  const accountPage = byId('account-page');
  const signIn = byId('sign-in');
  const createAccount = byId('create-account');
  const accountOptions = access.querySelectorAll('.account-entry-nav a');
  const dashboard = byId('member-dashboard');
  const profile = byId('member-profile');
  const profileLinkInputs = [...profile.querySelectorAll('[name="links"]')];
  function validateProfileLink(input) {
    const valid = !input.value.trim() || normalizeProfileLink(input.value) !== null;
    input.setCustomValidity(valid ? '' : profileLinkError);
    return valid;
  }
  for (const input of profileLinkInputs) {
    input.addEventListener('input', () => validateProfileLink(input));
  }
  const codes = byId('member-codes');
  const codesList = byId('member-codes-list');
  const recoveryReference = byId('member-recovery-reference');
  const accountTitle = byId('account-title');
  const accountParams = new URLSearchParams(location.search);
  const invitePage = accountParams.get('invite') === '1';
  let inviteToken = invitePage && location.hash.startsWith('#invite=') ? location.hash.slice(8) : '';
  if (inviteToken) history.replaceState(history.state, '', '#create-account');
  const oauthOwnerTest = window.EXMHostedMode === 'members' && window.EXMOAuthOwnerTest === true &&
    accountParams.get('oauth-test') === '1';
  const nextView = accountParams.get('next');
  const signupRehearsal = window.EXMSignupRehearsal === true && accountParams.get('signup') === 'rehearsal';
  const destinations = {
    rewards: ['member-hub.html#rewards', 'Continue to Rewards Shop'],
    inventory: ['member-hub.html#inventory', 'Continue to Inventory'],
    claim: ['claim.html#roster-claim-accept', 'Continue to Claim Invitation'],
  };
  const returnToFlow = window.EXMHostedMode !== 'events' && Object.hasOwn(destinations, nextView);
  const [memberDestination, continueLabel] = returnToFlow
    ? destinations[nextView] : ['member-hub.html#dashboard', 'Continue to Dashboard'];
  const continueToMemberHub = byId('account-continue-rewards');
  if (returnToFlow) {
    continueToMemberHub.href = memberDestination;
    continueToMemberHub.textContent = continueLabel;
  }
  const photo = byId('profile-photo');
  const camera = byId('profile-camera');
  const photoPreview = byId('profile-photo-preview');
  const photoStatus = byId('profile-photo-status');
  const saveStatus = byId('profile-save-status');
  const saveButton = profile.querySelector('button[type="submit"]');
  let pendingPhoto = null;
  let photoVersion = 0;
  let preparingPhoto = false;

  // Canvas can emit extended WebP with a color profile. Keep only the opaque
  // still-image chunk so the server can enforce its narrow avatar format.
  function avatarWebp(data) {
    const prefix = 'data:image/webp;base64,';
    if (!data.startsWith(prefix)) return '';
    const bytes = Uint8Array.from(atob(data.slice(prefix.length)), c => c.charCodeAt(0));
    if (bytes.length < 20) return '';
    const tag = offset => String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const view = new DataView(bytes.buffer);
    if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP' || view.getUint32(4, true) + 8 !== bytes.length) return '';
    if (tag(12) !== 'VP8X') return data;
    if (view.getUint32(16, true) !== 10 || bytes.length < 30 || bytes[20] !== 0x20) return '';
    let still = null;
    for (let i = 30; i + 8 <= bytes.length;) {
      const size = view.getUint32(i + 4, true);
      const end = i + 8 + size + (size % 2);
      if (end > bytes.length) return '';
      if (['VP8 ', 'VP8L'].includes(tag(i))) {
        if (still || end !== bytes.length) return '';
        still = bytes.subarray(i, end);
      } else if (tag(i) !== 'ICCP') return '';
      i = end;
    }
    if (!still) return '';
    const clean = new Uint8Array(12 + still.length);
    clean.set(bytes.subarray(0, 12));
    new DataView(clean.buffer).setUint32(4, clean.length - 8, true);
    clean.set(still, 12);
    let binary = '';
    for (const byte of clean) binary += String.fromCharCode(byte);
    return prefix + btoa(binary);
  }

  async function preparePhoto(input) {
    const version = ++photoVersion;
    pendingPhoto = null;
    photoPreview.hidden = true;
    const file = input.files[0];
    if (!file) {
      preparingPhoto = false;
      saveButton.disabled = false;
      photoStatus.textContent = '';
      restoreAvatarPreview();
      return;
    }
    preparingPhoto = true;
    saveButton.disabled = true;
    saveStatus.textContent = '';
    photoStatus.textContent = 'Preparing your preview…';
    const url = URL.createObjectURL(file);
    try {
      if (file.size > 25 * 1024 * 1024) {
        throw new Error('This photo is over 25 MB. Choose a smaller photo.');
      }
      const image = new Image();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          image.onload = image.onerror = null;
          image.src = '';
          reject(new Error('This photo took too long to open. Choose it again, or try a smaller JPEG or screenshot.'));
        }, 20000);
        image.onload = () => { clearTimeout(timer); resolve(); };
        image.onerror = () => {
          clearTimeout(timer);
          reject(new Error('This browser could not open the photo. On iPhone, try a screenshot or export it as JPEG.'));
        };
        image.src = url;
      });
      if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 50_000_000) {
        throw new Error('Choose a photo up to 50 megapixels.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('This browser could not make an avatar preview.');
      const size = Math.min(image.naturalWidth, image.naturalHeight);
      ctx.fillStyle = '#20222b';
      ctx.fillRect(0, 0, 256, 256);
      ctx.drawImage(image, (image.naturalWidth - size) / 2, (image.naturalHeight - size) / 2, size, size, 0, 0, 256, 256);
      let optimized;
      for (const quality of [.83, .7, .55, .4]) {
        optimized = avatarWebp(canvas.toDataURL('image/webp', quality));
        if (optimized.startsWith('data:image/webp;base64,') && optimized.length <= 65559) break;
      }
      if (!optimized.startsWith('data:image/webp;base64,') || optimized.length > 65559) {
        throw new Error('This browser could not make a small WebP. Try a different image or browser.');
      }
      if (version !== photoVersion) return;
      pendingPhoto = optimized.split(',')[1];
      photoPreview.src = optimized;
      photoPreview.hidden = false;
      profile.elements.avatar.value = 'custom';
      photoStatus.textContent = 'Photo ready. Tap Save profile below to apply it.';
    } catch (error) {
      if (version === photoVersion) {
        photoStatus.textContent = error.message;
        input.value = '';
        restoreAvatarPreview();
      }
    } finally {
      URL.revokeObjectURL(url);
      if (version === photoVersion) {
        preparingPhoto = false;
        saveButton.disabled = false;
      }
    }
  }
  for (const input of [photo, camera]) {
    input.addEventListener('change', () => preparePhoto(input));
  }

  let savedAvatar = 'initials';
  let savedAvatarURL = '';
  function restoreAvatarPreview() {
    profile.elements.avatar.value = savedAvatar;
    photoPreview.hidden = savedAvatar !== 'custom' || !savedAvatarURL;
    if (!photoPreview.hidden) photoPreview.src = savedAvatarURL;
  }

  async function request(action, payload) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
    const response = await fetch('/api/members/' + action, { signal: controller.signal, ...(payload === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }) });
    const data = await response.json().catch(error => {
      if (controller.signal.aborted || response.ok) throw error;
      return {};
    });
    return { code: response.status, data };
    } catch (error) {
      throw new Error(error.name === 'AbortError'
        ? 'The connection timed out. Your edits are still here. Reconnect, then check whether your change saved before trying again.'
        : 'Could not reach EXM. Your edits are still here. Check your connection and try again.');
    } finally {
      clearTimeout(timer);
    }
  }

  function showAccess() {
    status.textContent = '';
    for (const feedback of access.querySelectorAll('.account-feedback')) feedback.textContent = '';
    byId('account-recovery').open = false;
    access.hidden = false;
    accountPage.classList.add('is-signed-out');
    showAccountEntry();
    dashboard.hidden = true;
    codesList.replaceChildren();
    byId('oauth-link-form')?.reset();
    codes.hidden = true;
    continueToMemberHub.hidden = true;
    accountTitle.textContent = 'My Account';
    ++photoVersion;
    preparingPhoto = false;
    saveButton.disabled = false;
    saveStatus.textContent = '';
    pendingPhoto = null;
    photo.value = '';
    camera.value = '';
    photoPreview.removeAttribute('src');
    photoPreview.hidden = true;
    photoStatus.textContent = '';
  }

  function showAccountEntry(focusHeading = false) {
    const showSignup = location.hash === '#create-account' || (!location.hash && (signupRehearsal || invitePage));
    signIn.hidden = showSignup;
    createAccount.hidden = !showSignup;
    const panel = showSignup ? createAccount : signIn;
    for (const option of accountOptions) {
      if (option.hash === '#' + panel.id) option.setAttribute('aria-current', 'true');
      else option.removeAttribute('aria-current');
    }
    if (focusHeading) panel.querySelector('h2').focus();
  }

  function signInAfterSignup(email) {
    history.replaceState(history.state, '', '#sign-in');
    showAccountEntry();
    byId('login-email').value = email;
    byId('login-password').focus();
  }

  window.addEventListener('hashchange', () => {
    if (!access.hidden) showAccountEntry(true);
  });

  async function showSession() {
    const { code, data } = await request('session');
    if (code === 401) {
      showAccess();
      return;
    }
    if (code !== 200 || !data.profile) throw new Error('Member API unavailable');
    const editorAnchor = ['#edit-profile', '#profile-visibility'].includes(location.hash);
    if (returnToFlow || !editorAnchor) {
      if (codes.hidden) {
        location.replace(memberDestination);
        return;
      }
      continueToMemberHub.hidden = false;
    }
    const account = data.profile;
    profile.elements.displayName.value = account.displayName;
    profile.elements.bio.value = account.bio;
    savedAvatar = account.avatar;
    savedAvatarURL = '/api/members/avatar?username=' + encodeURIComponent(account.username);
    if (!pendingPhoto) {
      restoreAvatarPreview();
    }
    profileLinkInputs.forEach((input, position) => {
      input.value = account.links[position] || '';
      input.setCustomValidity('');
    });
    profile.elements.discoverable.checked = account.discoverable;
    for (const input of profile.querySelectorAll('[name="creativeRoles"]')) {
      input.checked = account.creativeRoles.includes(input.value);
    }
    byId('account-handle').textContent = '@' + account.username;
    byId('recovery-reference-value').textContent = '';
    recoveryReference.hidden = true;
    status.textContent = '';
    access.hidden = true;
    accountPage.classList.remove('is-signed-out');
    dashboard.hidden = false;
    accountTitle.textContent = 'Edit profile';
    if (editorAnchor && codes.hidden) {
      byId(location.hash.slice(1)).scrollIntoView();
    }
  }

  function onSubmit(form, handle) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      const isProfile = form === profile;
      if (button.disabled) return;
      button.disabled = true;
      if (isProfile) photo.disabled = camera.disabled = true;
      const feedback = isProfile ? saveStatus : form.closest('[data-account-entry]')?.querySelector('.account-feedback') || status;
      feedback.textContent = isProfile ? 'Saving profile…' : 'Working…';
      try {
        await handle(Object.fromEntries(new FormData(form)), form, feedback);
      } catch (error) {
        const target = !isProfile && access.hidden ? status : feedback;
        target.textContent = error.message || 'Member accounts are temporarily unavailable. Please try again.';
      } finally {
        if (isProfile) photo.disabled = camera.disabled = false;
        button.disabled = isProfile && preparingPhoto;
      }
    });
  }

  /* exm:fixture */
  onSubmit(byId('member-signup'), async (formData, form) => {
    const { code, data } = await request('signup', formData);
    status.textContent = data.message || data.error || 'Account setup is temporarily unavailable.';
    if (code === 202) {
      signInAfterSignup(formData.email);
      form.reset();
    }
  });
  /* /exm:fixture */

  if (window.EXMPublicSignup === true || signupRehearsal) {
    const signupPanel = byId('public-signup');
    const unavailable = byId('signup-unavailable');
    const start = byId('public-signup-start');
    const verify = byId('public-signup-verify');
    const finish = byId('public-signup-finish');
    const signupFeedback = createAccount.querySelector('.account-feedback');
    const emailInput = byId('public-signup-email');
    const emailField = emailInput.closest('.field');
    const startButton = start.querySelector('button[type="submit"]');
    const inviteHelp = byId('public-invite-help');
    const inviteResumeKey = 'exm:invite:accepted';
    const pendingEmailKey = 'exm:signup:pending-email:' + (signupRehearsal ? 'rehearsal' : 'public');
    let signupEmail = '';
    const rememberPendingEmail = email => {
      try {
        if (email) sessionStorage.setItem(pendingEmailKey, email);
        else sessionStorage.removeItem(pendingEmailKey);
      } catch {
        // The current signup still works if the browser blocks storage.
      }
    };
    const showSignupStep = step => {
      for (const form of [start, verify, finish]) form.hidden = form !== step;
      if (!createAccount.hidden) step.querySelector('input').focus();
    };
    const showInviteFields = active => {
      emailField.hidden = active;
      emailInput.required = !active;
      inviteHelp.hidden = !active;
      startButton.textContent = active ? 'Accept invitation' : 'Send verification code';
    };
    const rememberAcceptedInvite = accepted => {
      try {
        if (accepted) sessionStorage.setItem(inviteResumeKey, 'yes');
        else sessionStorage.removeItem(inviteResumeKey);
      } catch {
        // The verified signup cookie remains usable if browser storage is blocked.
      }
    };
    const showSignupError = (code, data, fallback) => {
      if (code === 403 && data.error === 'Public signup is closed.') {
        if (signupRehearsal) {
          signupFeedback.textContent = 'Public registration is coming soon. Check that you used the email authorized for this rehearsal.';
        } else {
          signupPanel.hidden = true;
          unavailable.hidden = false;
          signupFeedback.textContent = '';
        }
      } else {
        signupFeedback.textContent = data.error || fallback;
      }
    };

    unavailable.hidden = true;
    signupPanel.hidden = false;
    showInviteFields(Boolean(inviteToken));
    let resumeInvite = false;
    try {
      signupEmail = sessionStorage.getItem(pendingEmailKey) || '';
      resumeInvite = invitePage && !inviteToken && sessionStorage.getItem(inviteResumeKey) === 'yes';
    } catch {
      // There is no saved step to restore if the browser blocks storage.
    }
    if (resumeInvite) {
      showSignupStep(finish);
    } else if (signupEmail && !inviteToken) {
      verify.reset();
      showSignupStep(verify);
    }

    onSubmit(start, async formData => {
      if (inviteToken) {
        const { code, data } = await request('signup-invite', {
          token: inviteToken, birthDate: formData.birthDate, privacyAccepted: formData.privacyAccepted === 'on',
        });
        if (code !== 200 || data.verified !== true) {
          showSignupError(code, data, 'Could not accept the invitation. Try again.');
          return;
        }
        inviteToken = '';
        signupEmail = '';
        rememberPendingEmail('');
        rememberAcceptedInvite(true);
        start.reset();
        signupFeedback.textContent = 'Invitation accepted. Choose a username and password.';
        showSignupStep(finish);
        return;
      }
      const { code, data } = await request('signup', {
        email: formData.email, birthDate: formData.birthDate, privacyAccepted: formData.privacyAccepted === 'on',
      });
      if (code !== 202) {
        showSignupError(code, data, 'Could not send a verification code. Try again.');
        return;
      }
      signupFeedback.textContent = '';
      signupEmail = formData.email;
      rememberPendingEmail(signupEmail);
      start.reset();
      showSignupStep(verify);
    });
    onSubmit(verify, async formData => {
      const { code, data } = await request('signup-verify', { email: signupEmail, code: formData.code });
      if (code !== 200) {
        showSignupError(code, data, 'Could not verify the code. Try again.');
        return;
      }
      rememberPendingEmail('');
      signupFeedback.textContent = 'Email verified.';
      verify.reset();
      showSignupStep(finish);
    });
    onSubmit(finish, async formData => {
      const { code, data } = await request('signup-complete', formData);
      if (code === 201) {
        rememberAcceptedInvite(false);
        showInviteFields(false);
        finish.reset();
        signInAfterSignup(signupEmail);
        signIn.querySelector('.account-feedback').textContent = data.message || 'Account created. Sign in to save your recovery codes.';
        signupEmail = '';
        signupFeedback.textContent = '';
        showSignupStep(start);
      } else if (code === 401) {
        rememberAcceptedInvite(false);
        showInviteFields(false);
        showSignupError(code, data, 'Request a new verification code to continue.');
        finish.reset();
        byId('public-signup-email').value = signupEmail;
        showSignupStep(start);
      } else {
        showSignupError(code, data, 'Could not finish your account. Try again.');
      }
    });
    byId('public-signup-restart').addEventListener('click', () => {
      rememberPendingEmail('');
      verify.reset();
      signupFeedback.textContent = '';
      byId('public-signup-email').value = signupEmail;
      showSignupStep(start);
    });
  }

  onSubmit(byId('member-login'), async (formData, form, feedback) => {
    const { code, data } = await request('login', formData);
    if (code !== 200) {
      feedback.textContent = data.error || 'Sign-in is temporarily unavailable.';
      return;
    }
    form.reset();
    // Show the one-time copy immediately even if the following session read fails.
    access.hidden = true;
    accountPage.classList.remove('is-signed-out');
    dashboard.hidden = false;
    codes.hidden = !data.recoveryCodes?.length;
    const items = (data.recoveryCodes || []).map(code => {
      const item = document.createElement('li');
      const value = document.createElement('code');
      value.textContent = code;
      item.append(value);
      return item;
    });
    codesList.replaceChildren(...items);
    if (oauthOwnerTest && codes.hidden) {
      location.reload();
      return;
    }
    await showSession();
  });

  if (window.EXMHostedMode === 'events') {
    byId('member-recover').hidden = true;
    byId('recovery-guidance').hidden = true;
    byId('recovery-no-code').hidden = true;
  } else onSubmit(byId('member-recover'), async (formData, form, feedback) => {
    recoveryReference.hidden = true;
    byId('recovery-reference-value').textContent = '';
    const { code, data } = await request('recover', formData);
    feedback.textContent = data.error || (code === 200 ? 'Recovery reference created.' : 'Recovery is temporarily unavailable.');
    if (code !== 200) return;
    byId('recovery-reference-value').textContent = data.reference;
    recoveryReference.hidden = false;
    form.reset();
  });

  onSubmit(profile, async formData => {
    const invalidLink = profileLinkInputs.find(input => !validateProfileLink(input));
    if (invalidLink) {
      invalidLink.reportValidity();
      return;
    }
    const progress = byId('profile-save-progress');
    progress.textContent = '';
    const { code, data } = await request('profile', {
      ...formData,
      creativeRoles: new FormData(profile).getAll('creativeRoles'),
      links: new FormData(profile).getAll('links').map(link => link.trim()).filter(Boolean),
      discoverable: profile.elements.discoverable.checked,
      avatarData: formData.avatar === 'custom' ? pendingPhoto : null,
    });
    saveStatus.textContent = code === 200 ? 'Profile saved.' : code === 401
      ? 'Your sign-in expired. Keep this page open, sign in to EXM in another tab, then save again. Your edits are still here.'
      : data.error || 'Could not save your profile.';
    if (code === 200) {
      savedAvatar = formData.avatar;
      pendingPhoto = null;
      photo.value = '';
      camera.value = '';
      photoStatus.textContent = '';
      restoreAvatarPreview();
      const awards = (data.awards || []).map(award => award === 'first_bio' ? 'First bio earned.' : 'First custom avatar earned.').join(' ');
      const wallet = data.progress;
      if (wallet) progress.textContent = [awards, wallet.points + ' spendable points.',
        wallet.xp + ' lifetime XP.', wallet.nextLevelXp ? (wallet.nextLevelXp - wallet.xp) + ' XP to the next level.' : ''].filter(Boolean).join(' ');
    }
  });

  byId('member-logout').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const { code, data } = await request('logout', {});
      if (code === 200 || code === 401) {
        if (oauthOwnerTest) location.reload();
        else showAccess();
      }
      else status.textContent = data.error || 'Could not sign out.';
    } catch {
      status.textContent = 'Could not sign out. Please try again.';
    } finally {
      button.disabled = false;
    }
  });

  async function showOAuthOptions() {
    if (window.EXMHostedMode && !oauthOwnerTest) return;
    const signInOptions = byId('oauth-sign-in');
    const linkOptions = byId('oauth-link-account');
    if (!signInOptions || !linkOptions) return;
    const { code, data } = await request(oauthOwnerTest ? 'oauth-options?test=1' : 'oauth-options');
    if (code !== 200 || !Array.isArray(data.providers)) return;
    const linkForm = byId('oauth-link-form');
    const password = byId('oauth-link-password');
    const messages = {
      unlinked: 'Sign in with your EXM password first, then connect this provider in Edit profile.',
      failed: 'Provider sign-in could not be completed. Try again.',
      cancelled: 'Provider sign-in was cancelled.',
      disconnected: 'Provider disconnected. All EXM sessions for this account were signed out.',
      linked: 'Provider connected. You can use it the next time you sign in.',
      'link-unavailable': 'This provider could not be connected. Contact EXM support if you need help.',
      'link-failed': 'Provider connection could not be completed. Try again.',
      'link-cancelled': 'Provider connection was cancelled.',
    };
    const result = accountParams.get('oauth');
    for (const [action, section] of [['login', signInOptions], ['link', linkOptions]]) {
      const list = section.querySelector('[data-oauth-buttons]');
      const feedback = section.querySelector('[role="status"]');
      async function start(event) {
        event.preventDefault();
        const button = action === 'link' ? event.submitter : event.currentTarget;
        if (!button || list.querySelector(':disabled')) return;
        for (const control of list.children) control.disabled = true;
        feedback.textContent = '';
        const body = { action, provider: button.value };
        if (action === 'link') body.password = password.value;
        try {
          if (button.dataset.operation === 'disconnect') {
            const disconnected = await request('oauth-disconnect', { provider: button.value, password: password.value });
            if (disconnected.code === 200 && disconnected.data.signedOut === true) {
              location.replace('account.html?' + (oauthOwnerTest ? 'oauth-test=1&' : '') + 'oauth=disconnected');
            } else {
              feedback.textContent = disconnected.data.error || 'Could not disconnect the provider.';
            }
            return;
          }
          const start = await request('oauth-start', body);
          if (start.code !== 200) {
            feedback.textContent = start.data.error || 'This sign-in provider is unavailable.';
            return;
          }
          const target = new URL(start.data.url);
          const allowed = button.value === 'google'
            ? 'https://accounts.google.com/o/oauth2/v2/auth' : 'https://discord.com/oauth2/authorize';
          if (target.origin + target.pathname !== allowed || target.username || target.password) throw new Error();
          location.assign(target.href);
        } catch {
          feedback.textContent = 'This sign-in provider is unavailable. Try again.';
        } finally {
          if (action === 'link') password.value = '';
          for (const control of list.children) control.disabled = false;
        }
      }
      function addProviderButton(name, disconnect = false) {
        const button = document.createElement('button');
        button.type = action === 'link' ? 'submit' : 'button';
        button.className = 'btn btn-dark';
        button.value = name;
        if (disconnect) button.dataset.operation = 'disconnect';
        const verb = disconnect ? 'Disconnect ' : action === 'link' ? 'Connect ' : 'Sign in with ';
        button.textContent = verb + (name === 'google' ? 'Google' : 'Discord');
        if (action === 'login') button.addEventListener('click', start);
        list.append(button);
      }
      const shown = ['google', 'discord'].filter(name => data.providers.includes(name));
      if (action === 'link') {
        // Connections remain manageable even while a provider is disabled.
        section.hidden = false;
        async function loadConnections() {
          if (!linkOptions.open) return;
          const connections = await request('oauth-connections');
          if (connections.code !== 200 || !Array.isArray(connections.data.connected)) {
            throw new Error('Could not load provider connections.');
          }
          const connected = ['google', 'discord'].filter(name => connections.data.connected.includes(name));
          list.replaceChildren();
          for (const name of shown) if (!connected.includes(name)) addProviderButton(name);
          for (const name of connected) addProviderButton(name, true);
        }
        linkOptions.addEventListener('toggle', () => loadConnections().catch(error => { feedback.textContent = error.message; }));
        linkForm.addEventListener('submit', start);
      } else {
        for (const name of shown) addProviderButton(name);
        section.hidden = !shown.length && result !== 'disconnected';
      }
      if (Object.hasOwn(messages, result) && (action === 'link') === result.startsWith('link')) {
        feedback.textContent = messages[result];
        if (action === 'link') linkOptions.open = true;
      }
    }
  }
  showOAuthOptions().catch(() => {});

  /* exm:fixture */
  fetch('/api/preview/login').then(async response => {
    if (!response.ok) return;
    const { profiles } = await response.json();
    byId('preview-signin').hidden = false;
    const group = byId('preview-signin-buttons');
    for (const name of profiles) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-dark';
      button.textContent = 'Test ' + name;
      button.addEventListener('click', async () => {
        if (group.querySelector('button:disabled')) return;
        button.disabled = true;
        try {
          const result = await fetch('/api/preview/login', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ profile: name }),
          });
          if (result.ok) location.assign('member-hub.html');
          else status.textContent = (await result.json()).error || 'Preview sign-in is unavailable.';
        } catch {
          status.textContent = 'Preview sign-in is unavailable.';
        } finally {
          button.disabled = false;
        }
      });
      group.append(button);
    }
  }).catch(() => {});

  if (location.hostname === 'localhost' && new URLSearchParams(location.search).has('test-fixture')) {
    byId('fixture-signup').hidden = false;
  }
  /* /exm:fixture */
  showSession().catch(() => { status.textContent = 'Member accounts are temporarily unavailable.'; });
})();
