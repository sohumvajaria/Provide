/**
 * Fallback for pages with no feed or structured data: reduce the page to
 * readable text and ask Claude Haiku to extract only the shifts the page
 * explicitly states. Every returned item is schema-checked; anything
 * malformed is dropped. Requires OPENAI_API_KEY or ANTHROPIC_API_KEY.
 *
 * Page text comes from loadPageText(), tried in this order:
 *   1. Galaxy Digital need pages: the server-rendered #shifts-table (the
 *      portal's RSS feed lists needs but no shift times, and the rendered
 *      DOM paginates the table, so the static HTML is the best source).
 *   2. VolunteerMatters project pages: the public shifts.json the page calls.
 *   3. Static HTML, unless it has < 3000 chars of visible text or no
 *      date-like strings; then the page is rendered in headless Chromium.
 */
import * as cheerio from 'cheerio';
import { z } from 'zod';
import { TYPES, cleanText, createHttp, nyDateString, nyLocalToDate, nyParts, parseDateTime, slugify, toNyIso, truncate } from '../lib.mjs';
import { isScheduleText } from '../normalize.mjs';
import { createRenderer } from '../render.mjs';
import { parseGalaxyDetail } from './galaxy.mjs';
import { openaiKey, openaiMessages } from '../openai.mjs';

export const MODEL = 'claude-haiku-4-5';
const API_URL = 'https://api.anthropic.com/v1/messages';
const MAX_PAGE_CHARS = 40000;
const MAX_ITEMS = 30;
export const MIN_VISIBLE_CHARS = 3000;
export const RECURRENCE_WINDOW_DAYS = 30;
export const MAX_RECURRENCE_OCCURRENCES = 40;

/** Strip scripts, styles, navigation, and footers; keep link targets inline so signup URLs survive. */
export function pageToText(html, pageUrl) {
  const $ = cheerio.load(html);
  $('script, style, noscript, template, svg, iframe, nav, footer, header, select, option, [role="navigation"], [aria-hidden="true"]').remove();
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href');
    const text = cleanText($(a).text());
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
    let abs = href;
    try {
      abs = new URL(href, pageUrl).href;
    } catch {
      /* keep as written */
    }
    $(a).replaceWith(` ${text} <${abs}> `);
  });
  $('br, p, div, li, tr, h1, h2, h3, h4, h5, h6, td, th').each((_, el) => {
    $(el).append('\n');
  });
  const text = $('body').text() || $.root().text();
  return text
    .split('\n')
    .map((l) => cleanText(l))
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_PAGE_CHARS);
}

const MONTH_DAY_RE =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?!\d)/i;
const NUMERIC_DATE_RE = /(?<![\d/])(?:1[0-2]|0?[1-9])\/(?:3[01]|[12]\d|0?[1-9])(?:\/(?:\d{4}|\d{2}))?(?![\d/])/;
const ISO_DATE_RE = /\b20\d{2}-[01]\d-[0-3]\d\b/;

/** True when the text has a month-name date ("Oct 7"), an M/D date ("10/7"), or an ISO date. */
export function hasDateLike(text) {
  return MONTH_DAY_RE.test(text) || NUMERIC_DATE_RE.test(text) || ISO_DATE_RE.test(text);
}

export function needsRender(visibleText) {
  return visibleText.length < MIN_VISIBLE_CHARS || !hasDateLike(visibleText);
}

function isHost(url, suffix) {
  try {
    return new URL(url).hostname.toLowerCase().endsWith(suffix);
  } catch {
    return false;
  }
}

/** Shifts from a Galaxy Digital need page's server-rendered table, or null when it is not one or has none. */
export function galaxyShifts(html, url) {
  if (!isHost(url, '.galaxydigital.com')) return null;
  const items = parseGalaxyDetail(html, url);
  return items.length ? items : null;
}

/** The public shifts.json a VolunteerMatters project page loads, or null for other URLs. */
export function volunteerMattersShiftsUrl(url, now) {
  if (!isHost(url, '.volunteermatters.org')) return null;
  const u = new URL(url);
  const m = u.pathname.match(/^\/project-catalog\/(\d+)\/?$/);
  return m ? `${u.origin}/project-catalog/${m[1]}/shifts.json?date=${nyDateString(now)}` : null;
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-10-07 10:00 AM" -> { day: "Wednesday, October 7, 2026", time: "10:00 AM" } */
function vmDateTime(value) {
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}:\d{2}\s*[AP]M)$/i);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1) return null;
  return { day: `${WEEKDAY_NAMES[date.getUTCDay()]}, ${MONTH_NAMES[mo - 1]} ${d}, ${y}`, time: m[4].toUpperCase() };
}

/** One readable line per shift in a VolunteerMatters shifts.json response. */
export function volunteerMattersShiftLines(json) {
  if (!Array.isArray(json)) return [];
  const lines = [];
  for (const s of json) {
    const start = vmDateTime(s?.startDateTime);
    if (!start) continue;
    const end = vmDateTime(s?.endDateTime);
    let when = `${start.day} ${start.time}`;
    if (end) when += end.day === start.day ? ` to ${end.time}` : ` to ${end.day} ${end.time}`;
    const max = Number(s.maxRequired);
    const open = Number(s.currentRequired);
    let spots = '';
    if (Number.isFinite(max) && Number.isFinite(open)) spots = open > 0 ? `${open} of ${max} spots open` : `full, 0 of ${max} spots open`;
    const age = Number(s.minimumAge) > 0 ? `minimum age ${Number(s.minimumAge)}` : '';
    lines.push([`Shift: ${when}`, cleanText(s.name), spots, age].filter(Boolean).join(' | '));
  }
  return lines;
}

/** Dated VolunteerMatters shifts. Branch names are not street addresses. */
export function volunteerMattersItems(json, source) {
  if (!Array.isArray(json)) return [];
  const out = [];
  for (const shift of json) {
    const start = parseVmInstant(shift?.startDateTime);
    if (!start) continue;
    const end = parseVmInstant(shift?.endDateTime);
    const open = Number(shift.currentRequired);
    out.push({
      adapter: 'html-llm',
      title: cleanText(shift.name) || source.orgName,
      description: cleanText(shift.name),
      start: toNyIso(start),
      end: end ? toNyIso(end) : null,
      allDay: false,
      ongoing: false,
      address: '',
      locationName: '',
      contactName: '',
      contactEmail: '',
      contactPhone: '',
      signupUrl: source.url,
      sourceUrl: source.url,
      availability: Number.isFinite(open) && open <= 0 ? 'full' : 'open',
      typeHint: source.defaultType || '',
      relevance: 1,
      evidence: cleanText(shift.name),
      price: null,
      notes: cleanText(shift.name),
    });
  }
  return out;
}

function parseVmInstant(value) {
  const m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})\s*([AP])M$/i);
  if (!m) return null;
  let hour = Number(m[4]) % 12;
  if (m[6].toUpperCase() === 'P') hour += 12;
  return nyLocalToDate(Number(m[1]), Number(m[2]), Number(m[3]), hour, Number(m[5]));
}

/**
 * Visible text for the model: platform shortcut, then static HTML, then a
 * Playwright render. `html` skips the first fetch when the caller already has
 * the page. Returns { text, via, html } where html is what the text came from.
 */
export async function loadPageText(url, { http, render, now = new Date(), log = () => {}, html } = {}) {
  const staticHtml = html ?? (await http.crawl(url));
  const staticText = pageToText(staticHtml, url);

  if (galaxyShifts(staticHtml, url)) return { text: staticText, via: 'galaxy-table', html: staticHtml };

  const shiftsUrl = volunteerMattersShiftsUrl(url, now);
  if (shiftsUrl) {
    try {
      const json = JSON.parse(await http.crawl(shiftsUrl));
      const lines = volunteerMattersShiftLines(json);
      if (lines.length) {
        const text = `Shifts (from ${shiftsUrl}):\n${lines.join('\n')}\n\n${staticText}`.slice(0, MAX_PAGE_CHARS);
        return { text, via: 'volunteermatters-json', html: staticHtml, shifts: json };
      }
      log(`  ${shiftsUrl} listed no shifts; falling back`);
    } catch (err) {
      log(`  ${shiftsUrl} unavailable (${err.message}); falling back`);
    }
  }

  if (!needsRender(staticText) || !render) return { text: staticText, via: 'static', html: staticHtml };
  try {
    const rendered = await render(url);
    return { text: pageToText(rendered, url), via: 'playwright', html: rendered };
  } catch (err) {
    log(`  render failed (${err.message}); using static HTML`);
    return { text: staticText, via: 'static (render failed)', html: staticHtml };
  }
}

const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'expected YYYY-MM-DDTHH:MM');

export const Recurrence = z.object({
  days: z.array(z.string()).min(1).max(7),
  interval: z.number().int().min(1).max(8).default(1),
  startTime: z.string().min(1).max(20),
  endTime: z.string().min(1).max(20),
});

export const LlmItem = z
  .object({
    title: z.string().min(3).max(200),
    description: z.string().max(2000).default(''),
    start: localDateTime.nullable().default(null),
    end: localDateTime.nullable().default(null),
    recurrence: Recurrence.nullable().default(null),
    ongoing: z.boolean().default(false),
    address: z.string().max(300).default(''),
    locationName: z.string().max(200).default(''),
    contactName: z.string().max(120).default(''),
    contactEmail: z.string().max(200).default(''),
    contactPhone: z.string().max(40).default(''),
    signupUrl: z.string().max(1000).default(''),
    availability: z.enum(['open', 'full', 'unknown']).default('unknown'),
    type: z.enum(TYPES),
    relevance: z.number().min(0).max(1),
    evidence: z.string().min(1).max(500),
  })
  .strict();

const WEEKDAY_INDEX = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  weds: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

/** Weekday numbers (0=Sunday) from names like "Monday" or "wed". Drops unknown values. */
export function parseWeekdays(days) {
  const out = [];
  const seen = new Set();
  for (const raw of days || []) {
    const key = String(raw)
      .trim()
      .toLowerCase()
      .replace(/\./g, '');
    const n = WEEKDAY_INDEX[key] ?? WEEKDAY_INDEX[key.slice(0, 3)];
    if (n === undefined || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

/** "09:00", "9:00 AM", "noon" -> [hour, minute] in 24-hour local time, or null. */
export function parseClock(value) {
  const s = cleanText(value).toLowerCase();
  if (!s) return null;
  if (s === 'noon' || s === '12 noon') return [12, 0];
  if (s === 'midnight') return [0, 0];
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?$/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] || 0);
  const ap = m[3];
  if (ap) {
    if (hour === 12) hour = 0;
    if (/^p/i.test(ap)) hour += 12;
  }
  if (hour > 23 || minute > 59) return null;
  return [hour, minute];
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const RANGE_RE =
  /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s*[–—-]\s*(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+from\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))\s+to\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))/gi;

function daysInRange(startName, endName) {
  const a = WEEKDAY_INDEX[startName.toLowerCase()];
  const b = WEEKDAY_INDEX[endName.toLowerCase()];
  if (a === undefined || b === undefined) return [];
  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const n = (a + i) % 7;
    days.push(DAY_NAMES[n]);
    if (n === b) break;
  }
  return days;
}

const SINGLE_RE =
  /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+from\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))\s+to\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))/gi;

const NOTE_LINE =
  /\b(must be \d|and older|under \d|minimum age|min\.?\s*age|dress code|what to bring|please bring|waiver)\b/i;

function compactClock(hour, minute) {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const suffix = hour < 12 ? 'AM' : 'PM';
  return minute ? `${h12}:${String(minute).padStart(2, '0')} ${suffix}` : `${h12} ${suffix}`;
}

function clockRangeLabel(startTime, endTime) {
  const start = parseClock(startTime);
  const end = parseClock(endTime);
  if (!start || !end) return cleanText(`${startTime}-${endTime}`);
  const sameHalf = start[0] < 12 === end[0] < 12;
  if (sameHalf && start[1] === 0 && end[1] === 0) {
    const h12 = (hour) => (hour % 12 === 0 ? 12 : hour % 12);
    return `${h12(start[0])}-${h12(end[0])} ${start[0] < 12 ? 'AM' : 'PM'}`;
  }
  return `${compactClock(start[0], start[1])}-${compactClock(end[0], end[1])}`;
}

function dayPatternLabel(dayNumbers, interval) {
  const days = [...new Set(dayNumbers)].sort((a, b) => a - b);
  const names = days.map((d) => DAY_NAMES[d]);
  const set = new Set(days);
  let label = names.join(', ');
  if (set.size === 7) label = 'Every day';
  else if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) label = 'Every weekday';
  else if (set.size === 2 && set.has(0) && set.has(6)) label = 'Every weekend';
  else if (set.size === 1) label = `Every ${names[0]}`;
  else if (days.every((d, i) => i === 0 || d === days[i - 1] + 1)) label = `${names[0]}-${names[names.length - 1]}`;
  if (interval === 2) return label.replace(/^Every /, 'Every other ');
  if (interval > 2) return `Every ${interval} weeks on ${names.join(', ')}`;
  return label;
}

/** "Every weekday · 9-11 AM" from a recurrence object. */
export function formatRecurrenceSummary(recurrence) {
  const days = parseWeekdays(recurrence?.days);
  if (!days.length) return '';
  const when = dayPatternLabel(days, recurrence.interval || 1);
  const clocks = clockRangeLabel(recurrence.startTime, recurrence.endTime);
  return clocks ? `${when} · ${clocks}` : when;
}

function isHeadingLine(line) {
  if (!line || line.length > 60 || /[.!?]/.test(line)) return false;
  return schedulesOnLine(line).length === 0;
}

function schedulesOnLine(line) {
  RANGE_RE.lastIndex = 0;
  SINGLE_RE.lastIndex = 0;
  const found = [];
  for (const match of line.matchAll(RANGE_RE)) {
    found.push({
      days: daysInRange(match[1], match[2]),
      startTime: match[3],
      endTime: match[4],
      quote: cleanText(match[0]),
    });
  }
  for (const match of line.matchAll(SINGLE_RE)) {
    const quote = cleanText(match[0]);
    if (found.some((row) => row.quote.toLowerCase().includes(quote.toLowerCase()))) continue;
    found.push({
      days: [match[1]],
      startTime: match[2],
      endTime: match[3],
      quote,
    });
  }
  return found;
}

function splitSectionBody(lines) {
  const work = [];
  const notes = [];
  for (const line of lines) {
    if (NOTE_LINE.test(line)) notes.push(line);
    else work.push(line);
  }
  return {
    description: truncate(work.slice(0, 2).join(' '), 320),
    notes: cleanText(notes.join(' ')),
  };
}

/** Weekday time ranges on a page, one raw shift per occurrence, grouped by seriesId. */
export function dayRangeShifts(pageText, source, now) {
  const found = [];
  const seen = new Set();
  const sections = [];
  let current = { heading: '', lines: [] };
  for (const rawLine of String(pageText || '').split(/\n/)) {
    const line = cleanText(rawLine);
    if (!line) continue;
    if (isHeadingLine(line)) {
      if (current.heading || current.lines.length) sections.push(current);
      current = { heading: line, lines: [] };
      continue;
    }
    current.lines.push(line);
  }
  if (current.heading || current.lines.length) sections.push(current);

  for (const section of sections) {
    const schedules = [];
    const prose = [];
    for (const line of section.lines) {
      const rows = schedulesOnLine(line);
      if (rows.length) {
        schedules.push(...rows);
        let rest = line;
        rows.forEach((row) => {
          rest = rest.replace(row.quote, ' ');
        });
        rest = cleanText(rest.replace(/^[/\s|.-]+|[/\s|.-]+$/g, ''));
        if (rest && !isScheduleText(rest)) prose.push(rest);
      } else prose.push(line);
    }
    const copy = splitSectionBody(prose);
    const role = section.heading || 'Volunteer';
    for (const schedule of schedules) {
      const key = `${role.toLowerCase()}|${schedule.quote.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const recurrence = { days: schedule.days, interval: 1, startTime: schedule.startTime, endTime: schedule.endTime };
      const seriesId = slugify([source.orgName, role, schedule.days.join('-'), schedule.startTime, schedule.endTime].join(' '));
      const recurrenceSummary = formatRecurrenceSummary(recurrence);
      const occ = expandRecurrence(recurrence, now, { windowDays: 60 });
      for (const o of occ) {
        found.push({
          adapter: 'html-llm',
          title: role,
          role,
          description: copy.description,
          start: toNyIso(o.start),
          end: toNyIso(o.end),
          allDay: false,
          ongoing: false,
          address: '',
          locationName: '',
          contactName: '',
          contactEmail: '',
          contactPhone: '',
          signupUrl: source.url,
          sourceUrl: source.url,
          availability: 'unknown',
          typeHint: 'other',
          relevance: 1,
          evidence: schedule.quote,
          price: null,
          notes: copy.notes,
          seriesId,
          recurrenceSummary,
        });
      }
    }
  }
  found.sort((a, b) => String(a.start).localeCompare(String(b.start)));
  return found.slice(0, MAX_RECURRENCE_OCCURRENCES);
}

/** Street address in the HTML, including a footer split across a <br>. */
export function addressFromHtml(html) {
  const flat = String(html || '')
    .replace(/<br\s*\/?>/gi, ', ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
  const m = flat.match(
    /(?<![:\d])\b\d{1,6}\s+[A-Za-z0-9.'#][A-Za-z0-9.'# ]{1,60}?\b(?:Street|St|Road|Rd|Avenue|Ave|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct)\.?,?\s+[A-Za-z .'-]{2,40},\s*(?:NC|North Carolina)\s+\d{5}(?:-\d{4})?\b/i,
  );
  return m ? cleanText(m[0]) : '';
}

function nyDayNumber(date) {
  const p = nyParts(date);
  return Date.UTC(p.year, p.month - 1, p.day) / 86400000;
}

/**
 * Concrete start/end instants in the next `windowDays` days matching a weekly
 * (or every-N-weeks) pattern. The first future matching weekday is week 0;
 * later matches on that weekday are kept when their week offset is a multiple
 * of interval. Sorted soonest first. Does not cap the list.
 */
export function expandRecurrence(recurrence, now, { windowDays = RECURRENCE_WINDOW_DAYS } = {}) {
  const weekdays = new Set(parseWeekdays(recurrence?.days));
  const startClock = parseClock(recurrence?.startTime);
  const endClock = parseClock(recurrence?.endTime);
  const interval = recurrence?.interval || 1;
  if (!weekdays.size || !startClock || !endClock) return [];
  const origin = nyParts(now);
  const firstByWeekday = new Map();
  const out = [];
  for (let i = 0; i <= windowDays; i += 1) {
    const start = nyLocalToDate(origin.year, origin.month, origin.day + i, startClock[0], startClock[1]);
    if (start.getTime() <= now.getTime()) continue;
    const p = nyParts(start);
    if (nyDayNumber(start) - nyDayNumber(now) > windowDays) continue;
    if (!weekdays.has(p.weekday)) continue;
    if (!firstByWeekday.has(p.weekday)) firstByWeekday.set(p.weekday, start);
    const weeks = Math.round((nyDayNumber(start) - nyDayNumber(firstByWeekday.get(p.weekday))) / 7);
    if (weeks % interval !== 0) continue;
    let end = nyLocalToDate(p.year, p.month, p.day, endClock[0], endClock[1]);
    if (end.getTime() <= start.getTime()) {
      end = nyLocalToDate(p.year, p.month, p.day + 1, endClock[0], endClock[1]);
    }
    out.push({ start, end });
  }
  return out;
}

export function buildPrompt(source, pageText, now) {
  return [
    `You extract volunteer shifts from one web page for Provide, a North Carolina food, water, and health access site.`,
    `Today is ${nyDateString(now)} (America/New_York). The page belongs to "${source.orgName}" and was fetched from ${source.url}.`,
    '',
    'Rules:',
    '- Only extract volunteer shifts or roles that are explicitly stated on the page. Never invent or infer dates, times, addresses, contacts, or URLs.',
    '- If a field is not written on the page, use an empty string (or null for start/end). Do not fill gaps with plausible values.',
    '- start/end are local wall-clock times in America/New_York, formatted YYYY-MM-DDTHH:MM, copied from the page. If the page gives no time for a shift, set start and end to null.',
    '- If the page states a repeating weekly pattern instead of specific dates (for example "every other Monday and every Wednesday, 9-11 AM", or "Monday - Friday from 9:00 a.m. to 11:00 a.m."), do not invent dated start/end. Set start and end to null and fill recurrence: {days: weekday names, interval: 1 for every week or 2 for every other week, startTime: "HH:MM" 24-hour, endTime: "HH:MM" 24-hour}. A Monday-through-Friday range lists Monday, Tuesday, Wednesday, Thursday, and Friday. Use a separate opportunity per distinct interval (every-other Monday is interval 2; every Wednesday is interval 1).',
    '- Set ongoing=true only for roles the page describes as ongoing or flexible with no fixed shift time, and no repeating weekly hours.',
    '- Skip dated shifts in the past or more than 60 days from today. Return at most ' + MAX_ITEMS + ' items, soonest first.',
    '- availability: "full" if the page says full, waitlist, closed, or no spots; "open" if it shows open spots; otherwise "unknown".',
    `- type must be one of: ${TYPES.join(', ')}.`,
    '- relevance is 0 to 1: how clearly this is a hands-on volunteer role involving food, water, or health access. Fundraisers, galas, walks, donation drives for money, paid events, and member-only events score below 0.3.',
    '- evidence: a short verbatim quote from the page that shows the date and time (or the ongoing wording).',
    '- If you are unsure, return an empty list.',
    '',
    'Respond with JSON only, no prose, exactly this shape:',
    '{"opportunities":[{"title":"","description":"","start":"YYYY-MM-DDTHH:MM"|null,"end":"YYYY-MM-DDTHH:MM"|null,"recurrence":null,"ongoing":false,"address":"","locationName":"","contactName":"","contactEmail":"","contactPhone":"","signupUrl":"","availability":"open|full|unknown","type":"","relevance":0.0,"evidence":""}]}',
    'recurrence when used: {"days":["Monday","Wednesday"],"interval":1,"startTime":"09:00","endTime":"11:00"}',
    '',
    '<page>',
    pageText,
    '</page>',
  ].join('\n');
}

export async function callAnthropic(prompt, { apiKey = process.env.ANTHROPIC_API_KEY, openai = openaiKey(), fetchImpl = globalThis.fetch } = {}) {
  if (openai) {
    const reply = await openaiMessages(
      { max_tokens: 8000, temperature: 0, messages: [{ role: 'user', content: prompt }] },
      { apiKey: openai, fetchImpl, timeoutMs: 120000 },
    );
    return reply.content.map((c) => c.text).join('');
  }
  if (!apiKey) throw new Error('Set OPENAI_API_KEY or ANTHROPIC_API_KEY');
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 8000,
      temperature: 0,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`Anthropic API HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  return (body.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

function firstJsonObject(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function rawFromLlm(it, source, { start, end, notes = '', seriesId = '', recurrenceSummary = '' }) {
  return {
    adapter: 'html-llm',
    title: cleanText(it.title),
    description: truncate(it.description, 480),
    start: start ? toNyIso(start) : null,
    end: end ? toNyIso(end) : null,
    allDay: !it.ongoing && !start,
    ongoing: it.ongoing && !start,
    address: cleanText(it.address),
    locationName: cleanText(it.locationName),
    contactName: cleanText(it.contactName),
    contactEmail: cleanText(it.contactEmail),
    contactPhone: cleanText(it.contactPhone),
    signupUrl: cleanText(it.signupUrl),
    sourceUrl: source.url,
    availability: it.availability,
    typeHint: it.type,
    relevance: it.relevance,
    price: null,
    notes,
    ...(seriesId ? { seriesId } : {}),
    ...(recurrenceSummary ? { recurrenceSummary } : {}),
  };
}

/** Validate the model reply; returns { items, dropped }. Recurrence items are expanded into dated occurrences. */
export function parseModelReply(replyText, source, pageText, now = new Date()) {
  const json = firstJsonObject(replyText);
  const list = Array.isArray(json?.opportunities) ? json.opportunities : [];
  const items = [];
  const dropped = [];
  const haystack = cleanText(pageText).toLowerCase();
  const expanded = [];
  for (const candidate of list) {
    const parsed = LlmItem.safeParse(candidate);
    if (!parsed.success) {
      dropped.push({ title: String(candidate?.title || ''), reason: `malformed model output: ${parsed.error.issues[0]?.message}` });
      continue;
    }
    const it = parsed.data;
    const quote = cleanText(it.evidence).toLowerCase().slice(0, 60);
    if (!haystack.includes(quote)) {
      dropped.push({ title: it.title, reason: 'model evidence quote not found on page' });
      continue;
    }
    if (it.recurrence && !it.start) {
      const occ = expandRecurrence(it.recurrence, now);
      if (!occ.length) {
        dropped.push({ title: it.title, reason: 'recurrence produced no dates in the next 30 days' });
        continue;
      }
      const recurrenceSummary = formatRecurrenceSummary(it.recurrence);
      const seriesId = slugify(
        [source.orgName, it.title, (it.recurrence.days || []).join('-'), it.recurrence.interval, it.recurrence.startTime, it.recurrence.endTime].join(' ')
      );
      for (const o of occ) {
        expanded.push(rawFromLlm(it, source, { start: o.start, end: o.end, seriesId, recurrenceSummary }));
      }
      continue;
    }
    const start = it.start ? parseDateTime(it.start) : null;
    const end = it.end ? parseDateTime(it.end) : null;
    items.push(rawFromLlm(it, source, { start, end }));
  }
  expanded.sort((a, b) => String(a.start).localeCompare(String(b.start)));
  items.push(...expanded.slice(0, MAX_RECURRENCE_OCCURRENCES));
  for (const extra of expanded.slice(MAX_RECURRENCE_OCCURRENCES)) {
    dropped.push({
      title: extra.title,
      reason: `valid, but over the recurrence limit of ${MAX_RECURRENCE_OCCURRENCES} (soonest kept): ${extra.start}`,
    });
  }
  return { items, dropped };
}

export async function extract(source, ctx = {}) {
  const http = ctx.http || createHttp();
  const now = ctx.now || new Date();
  const callModel = ctx.callModel || callAnthropic;
  const log = ctx.log || (() => {});
  const own = ctx.render ? null : createRenderer();
  try {
    const { text: pageText, via, html, shifts } = await loadPageText(source.url, { http, render: ctx.render || own.render, now, log });
    log(`  page text: ${pageText.length} chars via ${via}`);
    const ranged = dayRangeShifts(pageText, source, now);
    if (ranged.length) {
      const footer = addressFromHtml(html);
      if (footer) for (const item of ranged) if (!item.address) item.address = footer;
      log(`  ${ranged.length} shift(s) from weekday time ranges on the page`);
      return ranged;
    }
    if (via === 'volunteermatters-json' && Array.isArray(shifts)) {
      const items = volunteerMattersItems(shifts, source);
      log(`  VolunteerMatters lists ${items.length} shift(s). The feed has times and branch names and no street address.`);
      return items;
    }
    const reply = await callModel(buildPrompt(source, pageText, now));
    const { items, dropped } = parseModelReply(reply, source, pageText, now);
    if (ctx.onDropped) for (const d of dropped) ctx.onDropped(d);
    return items;
  } finally {
    await own?.close();
  }
}
