(() => {
  if (!['exclusivemembrs.com', 'localhost', '127.0.0.1'].includes(location.hostname)) return;
  const statuses = document.querySelectorAll('[data-roster-status]');
  if (!statuses.length) return;
  fetch('/api/members/roster-credits').then(async response => {
    if (!response.ok) return;
    const { addRosterOwnership } = await import('./roster-claims.js');
    const { entries } = await response.json();
    const byHandle = new Map(entries.map(entry => [entry.handle, entry]));
    for (const status of statuses) {
      const entry = byHandle.get(status.dataset.rosterStatus);
      if (!entry) continue;
      status.textContent = entry.linked ? 'Verified account' : 'Unclaimed';
      addRosterOwnership(status.closest('.link-hub'), entry.handle, entry);
    }
  }).catch(() => {});
})();
