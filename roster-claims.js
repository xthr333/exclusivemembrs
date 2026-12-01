const byId = id => document.getElementById(id);
const publicHandle = /^[a-z0-9][a-z0-9_-]{2,23}$/;
let roster;

function readRoster() {
  roster ??= fetch('/api/members/roster-credits', { credentials: 'omit' }).then(async response => {
    if (!response.ok) throw new Error('The roster is temporarily unavailable.');
    const { entries } = await response.json();
    return entries ?? [];
  }).catch(error => {
    roster = null;
    throw error;
  });
  return roster;
}

export function addRosterOwnership(container, handle, entry = null) {
  if (!container || !publicHandle.test(handle) || container.querySelector('[data-roster-ownership]')) return;
  const action = document.createElement('p');
  action.dataset.rosterOwnership = '';
  container.append(action);
  const render = record => {
    if (!record || record.handle !== handle) {
      action.remove();
      return;
    }
    const link = document.createElement('a');
    link.className = 'text-link';
    if (!record.linked) {
      link.textContent = 'Claim this profile';
      link.href = 'claim.html?artist=' + encodeURIComponent(handle);
    } else if (publicHandle.test(record.publicUsername ?? '')) {
      link.textContent = 'View the artist’s member profile';
      link.href = 'member.html?username=' + encodeURIComponent(record.publicUsername);
    } else {
      action.remove();
      return;
    }
    action.replaceChildren(link);
  };
  if (entry) render(entry);
  else readRoster().then(entries => render(entries.find(record => record.handle === handle))).catch(() => action.remove());
}

async function send(action, payload) {
  const response = await fetch('/api/platform/roster_claim_' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Claim requests are temporarily unavailable.');
  return data;
}

function handleForm(form, target, callback) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    target.textContent = 'Working…';
    try {
      if (await callback(Object.fromEntries(new FormData(form))) === false) return;
    } catch (error) {
      target.textContent = error.name === 'TimeoutError' ? 'The request timed out. Contact EXM if you did not receive a reference.' : error.message;
      button.disabled = false;
      return;
    }
    button.disabled = false;
  });
}

const request = byId('roster-claim-request');
if (request) {
  const status = byId('roster-claim-load');
  const select = byId('roster-claim-handle');
  const receipt = byId('roster-claim-receipt');
  const result = byId('roster-claim-result');
  const requested = new URLSearchParams(location.search).get('artist');
  readRoster().then(entries => {
    const available = entries.filter(entry => !entry.linked && publicHandle.test(entry.handle))
      .sort((left, right) => left.credit.localeCompare(right.credit));
    if (requested && !available.some(entry => entry.handle === requested)) {
      status.textContent = 'This artist profile is unavailable for a new claim. You can still check an existing request below.';
      return;
    }
    if (!available.length) {
      status.textContent = 'There are no profiles available to claim.';
      return;
    }
    select.append(new Option('Select an artist profile', ''));
    for (const entry of available) select.append(new Option(entry.credit + ' (@' + entry.handle + ')', entry.handle));
    select.value = requested || '';
    request.hidden = false;
  }).catch(error => { status.textContent = error.message; });

  handleForm(request, result, async values => {
    const data = await send('request', values);
    request.reset();
    select.value = requested || '';
    request.querySelectorAll('select, input:not([readonly]), button').forEach(control => { control.disabled = true; });
    result.textContent = 'Pending review. Save the private reference below.';
    receipt.value = data.receipt;
    receipt.hidden = byId('roster-claim-receipt-label').hidden = false;
    byId('roster-claim-reference').value = data.receipt;
    return false;
  });
  const accept = byId('roster-claim-accept');
  const acceptance = byId('roster-claim-accept-status');
  handleForm(accept, acceptance, async ({ code }) => {
    await send('accept', { code: code.trim() });
    accept.reset();
    acceptance.textContent = 'Invitation accepted. EXM will finalize your claim.';
  });
  const check = byId('roster-claim-check');
  const feedback = byId('roster-claim-status');
  const messages = {
    pending: 'Pending. EXM is reviewing your request.',
    approved: 'Approved. Follow your private invitation from EXM. If you already accepted it, EXM will finalize the claim.',
    rejected: 'Rejected. Contact EXM privately if you need help.',
    claimed: 'Claimed. Sign in to manage your member profile.',
  };
  handleForm(check, feedback, async values => {
    const { status } = await send('status', values);
    feedback.textContent = messages[status] || 'Status unavailable.';
  });
}
