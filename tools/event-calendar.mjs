const views = [
  { id: 'upcoming', title: 'Upcoming', empty: 'There are no upcoming events on the calendar.', actions: ['interest', 'registration', 'artist', 'judge', 'staff', 'rsvp', 'tickets'] },
  { id: 'live', title: 'Live', empty: 'No live events are listed.', actions: ['stream', 'rsvp', 'tickets'] },
  { id: 'past', title: 'Past', empty: 'Event recaps will appear here.', actions: ['replay', 'recap'] },
];
const labels = new Map(Object.entries({
  interest: 'Express interest', registration: 'Register', artist: 'Apply as an artist', judge: 'Judge application', staff: 'Event staff application',
  rsvp: 'RSVP', tickets: 'Tickets',
  stream: 'Watch live', replay: 'Watch replay', recap: 'Read recap',
}));
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });
const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => value.replace(/[&<>"']/g, character => entities[character]);
const nonEmpty = value => typeof value === 'string' && Boolean(value.trim());
const zonedTime = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:Z|[+-]\d{2}:\d{2})$/;

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function validDetail(detail) {
  if (!detail || !nonEmpty(detail.label) || !nonEmpty(detail.value)) return false;
  const time = detail.datetime;
  return time === undefined || (typeof time === 'string' && zonedTime.test(time) &&
    validDate(time.slice(0, 10)) && Number.isFinite(Date.parse(time)));
}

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
    if ((event.statusLabel !== undefined && !nonEmpty(event.statusLabel)) ||
        (event.details !== undefined && (!Array.isArray(event.details) || !event.details.every(validDetail)))) {
      throw new Error(event.id + ': use labeled details and valid timestamps with an explicit time zone.');
    }
    if (event.date !== undefined && !validDate(event.date)) {
      throw new Error(event.id + ': use a real calendar date in YYYY-MM-DD format.');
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
  const status = event.statusLabel ? '<p class="calendar-status">' + escape(event.statusLabel) + '</p>\n' : '';
  const details = event.details?.length ? '<dl class="calendar-details">\n' + event.details.map(detail => {
    const value = escape(detail.value);
    return '<div><dt>' + escape(detail.label) + '</dt><dd>' + (detail.datetime
      ? '<time datetime="' + escape(detail.datetime) + '">' + value + '</time>' : value) + '</dd></div>';
  }).join('\n') + '\n</dl>\n' : '';
  return '<article class="events-result calendar-card" id="calendar-event-' + event.id + '">\n' +
    status + '<h3>' + escape(event.title) + '</h3>\n' + (time ? time + '\n' : '') + '<p>' + escape(event.summary) + '</p>\n' + details +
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
