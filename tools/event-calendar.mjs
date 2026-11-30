const views = [
  { id: 'upcoming', title: 'Upcoming', empty: 'There are no upcoming events on the calendar.', actions: ['interest', 'registration', 'rsvp', 'tickets'] },
  { id: 'live', title: 'Live', empty: 'No live events are listed.', actions: ['stream', 'rsvp', 'tickets'] },
  { id: 'past', title: 'Past', empty: 'Event recaps will appear here.', actions: ['replay', 'recap'] },
];
const labels = new Map(Object.entries({
  interest: 'Express interest', registration: 'Register', rsvp: 'RSVP', tickets: 'Tickets',
  stream: 'Watch live', replay: 'Watch replay', recap: 'Read recap',
}));
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });
const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => value.replace(/[&<>"']/g, character => entities[character]);

function safeLink(value) {
  if (typeof value !== 'string' || value !== value.trim()) return false;
  if (value.startsWith('#')) return idPattern.test(value.slice(1));
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

function validate(events) {
  if (!Array.isArray(events)) throw new Error('The EXM event calendar must be a list.');
  const ids = new Set();
  const statuses = new Set(['draft', ...views.map(view => view.id)]);
  for (const event of events) {
    if (!event || typeof event.id !== 'string' || !idPattern.test(event.id) || ids.has(event.id) ||
        ![event.title, event.summary].every(text => typeof text === 'string' && text.trim()) ||
        !statuses.has(event.status)) {
      throw new Error('Each event needs a unique ID, title, summary and valid status.');
    }
    ids.add(event.id);
    if (event.date !== undefined) {
      const timestamp = Date.parse(event.date);
      if (typeof event.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(event.date) ||
          !Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== event.date) {
        throw new Error(event.id + ': use a real calendar date in YYYY-MM-DD format.');
      }
    }
    if (!event.links || typeof event.links !== 'object' || Array.isArray(event.links) ||
        !Object.entries(event.links).every(([kind, url]) => labels.has(kind) && safeLink(url))) {
      throw new Error(event.id + ': use supported actions with public HTTPS links or page anchors.');
    }
  }
}

function card(event, actions) {
  const links = actions.filter(kind => Object.hasOwn(event.links, kind)).map(kind =>
    '<li><a class="text-link" href="' + escape(event.links[kind]) + '">' +
    (kind === 'interest' && event.links[kind].startsWith('#') ? 'Interest details' : labels.get(kind)) + '</a></li>');
  const time = event.date ? '<p><time datetime="' + event.date + '">' + dateFormat.format(new Date(event.date)) + '</time></p>' : '';
  return '<article class="events-result calendar-card" id="calendar-event-' + event.id + '">\n' +
    '<h3>' + escape(event.title) + '</h3>\n' + (time ? time + '\n' : '') + '<p>' + escape(event.summary) + '</p>\n' +
    (links.length ? '<ul class="calendar-links">' + links.join('') + '</ul>\n' : '') + '</article>';
}

export function renderEventCalendar(events) {
  validate(events);
  const nav = views.map(view => '<a class="text-link" href="#calendar-' + view.id + '">' + view.title + '</a>');
  const sections = views.map(view => {
    const entries = events.filter(event => event.status === view.id);
    const content = entries.length ? '<div class="events-result-list">\n' + entries.map(event => card(event, view.actions)).join('\n') + '\n</div>' :
      '<p class="events-empty" data-calendar-empty>' + view.empty + '</p>';
    return '<section class="calendar-group" data-calendar-group="' + view.id + '" aria-labelledby="calendar-' + view.id + '">\n' +
      '<h2 id="calendar-' + view.id + '">' + view.title + '</h2>\n' + content +
      '\n<div class="event-calendar-list"></div>\n</section>';
  });
  return '<section id="calendar" class="event-calendar" aria-label="EXM event calendar">\n' +
    '<nav class="calendar-nav" aria-label="Calendar sections">' + nav.join('') + '</nav>\n' +
    '<p class="platform-status" id="event-calendar-status" role="status"></p>\n' +
    sections.join('\n') + '\n</section>';
}
