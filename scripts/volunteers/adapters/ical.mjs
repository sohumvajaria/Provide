/**
 * iCalendar (.ics) feeds: VolunteerHub, Galaxy Digital, SignUpGenius,
 * Google Calendar, WordPress "The Events Calendar" (?ical=1), etc. Preferred
 * over scraping whenever a source offers one. Recurring events are expanded
 * inside the publishing window.
 */
import ical from 'node-ical';
import { cleanText, createHttp, toNyIso, truncate } from '../lib.mjs';

const WINDOW_DAYS = 60;

function textOf(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && 'val' in value) return String(value.val);
  return String(value);
}

function stripHtml(s) {
  return cleanText(textOf(s).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' '));
}

function mailtoOf(organizer) {
  const raw = typeof organizer === 'object' ? organizer?.val : organizer;
  const m = String(raw || '').match(/mailto:([^\s;]+)/i);
  return m ? m[1] : '';
}

function organizerName(organizer) {
  const cn = typeof organizer === 'object' ? organizer?.params?.CN : '';
  return cleanText(String(cn || '').replace(/^"|"$/g, ''));
}

function occurrences(event, from, to) {
  const durationMs = event.end ? event.end.getTime() - event.start.getTime() : 0;
  if (!event.rrule) return [{ start: event.start, end: event.end || null }];
  const excluded = new Set(Object.values(event.exdate || {}).map((d) => new Date(d).getTime()));
  return event.rrule
    .between(from, to, true)
    .filter((d) => !excluded.has(d.getTime()))
    .map((d) => ({ start: d, end: durationMs ? new Date(d.getTime() + durationMs) : null }));
}

/** Pure parser over ICS text. */
export function parseIcs(text, source, now = new Date()) {
  const data = ical.sync.parseICS(text);
  const horizon = new Date(now.getTime() + (WINDOW_DAYS + 1) * 86400000);
  const out = [];
  for (const event of Object.values(data)) {
    if (event.type !== 'VEVENT' || !(event.start instanceof Date)) continue;
    if (String(event.status || '').toUpperCase() === 'CANCELLED') continue;
    const allDay = event.datetype === 'date';
    const categories = [].concat(event.categories || []).map(textOf).join(', ');
    for (const occ of occurrences(event, now, horizon)) {
      // Long-finished history is noise, not a rejection worth reporting.
      if ((occ.end || occ.start).getTime() < now.getTime() - 86400000) continue;
      out.push({
        adapter: 'ical',
        title: stripHtml(event.summary),
        description: truncate(stripHtml(event.description), 480),
        start: allDay ? null : toNyIso(occ.start),
        end: allDay || !occ.end ? null : toNyIso(occ.end),
        allDay,
        address: stripHtml(event.location),
        locationName: '',
        contactName: organizerName(event.organizer),
        contactEmail: mailtoOf(event.organizer),
        contactPhone: '',
        signupUrl: textOf(event.url) || '',
        sourceUrl: source.url,
        availability: 'unknown',
        typeHint: categories,
        relevance: null,
        price: null,
        notes: '',
      });
    }
  }
  return out;
}

export async function extract(source, ctx = {}) {
  const http = ctx.http || createHttp();
  const text = await http.crawl(source.url, { headers: { accept: 'text/calendar, */*' } });
  if (!/BEGIN:VCALENDAR/.test(text)) throw new Error('response is not an iCalendar feed');
  return parseIcs(text, source, ctx.now || new Date());
}
