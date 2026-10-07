/**
 * Shared helpers for the volunteer pipeline: America/New_York time math,
 * schema formatting, ids, and a polite HTTP client (robots.txt, 1 req/s per
 * domain, 20 s timeout).
 */

export const USER_AGENT =
  'ProvideNC-VolunteerBot/1.0 (+https://provide-nc.org; provide.nc.team@gmail.com)';
export const ROBOTS_TOKEN = 'providenc-volunteerbot';
export const TZ = 'America/New_York';

export const TYPES = [
  'food-drive',
  'pantry',
  'meal-service',
  'packing',
  'delivery',
  'water-distribution',
  'well-testing',
  'clinic-support',
  'health-screening',
  'outreach',
  'other',
];
export const TIMES_OF_DAY = ['morning', 'afternoon', 'evening', 'flexible'];
export const DAY_TYPES = ['weekday', 'weekend', 'both'];

/** Keys every published item carries, in the order they are written. */
export const SCHEMA_KEYS = [
  'id',
  'name',
  'description',
  'type',
  'address',
  'lat',
  'lng',
  'city',
  'scheduleSummary',
  'scheduleStart',
  'scheduleEnd',
  'timeOfDay',
  'dayType',
  'contactName',
  'contactEmail',
  'contactPhone',
  'website',
  'notes',
];
export const EXTRA_KEYS = ['seriesId', 'recurrenceSummary', 'source', 'sourceUrl', 'verifiedAt', 'verifiedVia'];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
  weekday: 'short',
});
const offsetFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  timeZoneName: 'longOffset',
});

const pad = (n) => String(n).padStart(2, '0');

/** Wall-clock parts of an instant in America/New_York. */
export function nyParts(date) {
  const out = {};
  for (const { type, value } of partsFormatter.formatToParts(date)) out[type] = value;
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour),
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(out.weekday),
  };
}

/** UTC offset of America/New_York at an instant, as "-04:00" or "-05:00". */
export function nyOffset(date) {
  const name = offsetFormatter.formatToParts(date).find((p) => p.type === 'timeZoneName')?.value || '';
  const m = name.match(/GMT([+-]\d{2}):?(\d{2})?/);
  return m ? `${m[1]}:${m[2] || '00'}` : '+00:00';
}

function offsetMinutes(date) {
  const [h, m] = nyOffset(date).split(':').map(Number);
  return h * 60 + Math.sign(h || 1) * m;
}

/** Instant for a wall-clock time in America/New_York (month is 1-12). */
export function nyLocalToDate(year, month, day, hour = 0, minute = 0) {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  let t = naive - offsetMinutes(new Date(naive)) * 60000;
  t = naive - offsetMinutes(new Date(t)) * 60000;
  return new Date(t);
}

/** "2026-07-21T13:30:00-04:00" */
export function toNyIso(date) {
  const p = nyParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${nyOffset(date)}`;
}

/** "2026-09-27" in New York. */
export function nyDateString(date) {
  const p = nyParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * Parse a time string into an instant. Strings with a Z or numeric offset are
 * absolute; bare "YYYY-MM-DDTHH:MM[:SS]" strings are New York wall-clock time.
 */
export function parseDateTime(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const s = value.trim();
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?)?$/);
  if (!m) return null;
  return nyLocalToDate(+m[1], +m[2], +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
}

function clock(p) {
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h12}:${pad(p.minute)} ${p.hour < 12 ? 'AM' : 'PM'}`;
}

/** "Tuesday, July 21 · 1:30 PM – 3:30 PM" (same format as the manual listings). */
export function formatScheduleSummary(start, end) {
  const s = nyParts(start);
  const day = `${WEEKDAYS[s.weekday]}, ${MONTHS[s.month - 1]} ${s.day}`;
  if (!end) return `${day} · ${clock(s)}`;
  const e = nyParts(end);
  const sameDay = s.year === e.year && s.month === e.month && s.day === e.day;
  if (sameDay) return `${day} · ${clock(s)} – ${clock(e)}`;
  return `${day} · ${clock(s)} – ${WEEKDAYS[e.weekday]}, ${MONTHS[e.month - 1]} ${e.day} · ${clock(e)}`;
}

/** morning < 12:00, afternoon 12:00-16:59, evening 17:00+, flexible when there is no fixed start. */
export function deriveTimeOfDay(start) {
  if (!start) return 'flexible';
  const { hour } = nyParts(start);
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

/** weekday / weekend from the New York calendar day; both when there is no fixed date. */
export function deriveDayType(start, end) {
  if (!start) return 'both';
  const kind = (d) => {
    const w = nyParts(d).weekday;
    return w === 0 || w === 6 ? 'weekend' : 'weekday';
  };
  const a = kind(start);
  if (end && nyDateString(end) !== nyDateString(start) && kind(end) !== a) return 'both';
  return a;
}

export function slugify(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&[a-z]+;/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** slugify(org + title + location)-YYYYMMDD-HHMM, or -ongoing when there is no start. */
export function makeId(org, title, location, start) {
  const parts = [org, title, location].filter(Boolean);
  const words = [];
  for (const w of slugify(parts.join(' ')).split('-')) {
    if (w && words[words.length - 1] !== w) words.push(w);
  }
  const base = words.join('-');
  if (!start) return `${base}-ongoing`;
  const p = nyParts(start);
  return `${base}-${p.year}${pad(p.month)}${pad(p.day)}-${pad(p.hour)}${pad(p.minute)}`;
}

export const round4 = (n) => Math.round(n * 10000) / 10000;

export function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function cleanText(value) {
  return String(value ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Trim to at most max chars, ending on a sentence or word boundary. */
export function truncate(text, max = 480) {
  const t = cleanText(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sentence = cut.lastIndexOf('. ');
  if (sentence > max * 0.5) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, cut.lastIndexOf(' '))}...`;
}

/* ------------------------------------------------------------------ */
/* robots.txt                                                          */
/* ------------------------------------------------------------------ */

/**
 * Parse robots.txt into the rule group that applies to our bot: the group
 * naming our token if there is one, otherwise the "*" group.
 */
export function parseRobots(text, token = ROBOTS_TOKEN) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent || !current) {
        current = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === 'allow' || key === 'disallow') current.rules.push({ allow: key === 'allow', path: value });
    if (key === 'crawl-delay' && Number.isFinite(Number(value))) current.crawlDelay = Number(value);
  }
  const mine = groups.find((g) => g.agents.some((a) => a !== '*' && token.startsWith(a)));
  const star = groups.find((g) => g.agents.includes('*'));
  return mine || star || { agents: [], rules: [], crawlDelay: null };
}

function robotsPatternToRegex(path) {
  const anchored = path.endsWith('$');
  const body = (anchored ? path.slice(0, -1) : path)
    .split('*')
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** Longest matching rule wins; Allow wins ties. Empty Disallow allows everything. */
export function robotsAllows(group, pathAndQuery) {
  let best = null;
  for (const rule of group.rules) {
    if (!rule.path) continue;
    if (!robotsPatternToRegex(rule.path).test(pathAndQuery)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

/* ------------------------------------------------------------------ */
/* HTTP client                                                         */
/* ------------------------------------------------------------------ */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Polite fetcher. Requests to the same host are spaced at least
 * minIntervalMs apart (or the robots.txt Crawl-delay, capped at 30 s), and
 * crawl() refuses paths robots.txt disallows for our bot.
 */
export function createHttp({ fetchImpl = globalThis.fetch, minIntervalMs = 1000, timeoutMs = 20000, log = () => {} } = {}) {
  const lastHit = new Map();
  const robotsCache = new Map();

  async function throttle(host, delayMs) {
    const wait = (lastHit.get(host) || 0) + delayMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit.set(host, Date.now());
  }

  async function raw(url, { method = 'GET', headers = {}, body, delayMs = minIntervalMs } = {}) {
    const host = new URL(url).host;
    await throttle(host, delayMs);
    return fetchImpl(url, {
      method,
      body,
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async function robotsFor(url) {
    const { origin } = new URL(url);
    if (!robotsCache.has(origin)) {
      let group = { agents: [], rules: [], crawlDelay: null };
      try {
        const res = await raw(`${origin}/robots.txt`);
        if (res.ok) group = parseRobots(await res.text());
      } catch (err) {
        log(`robots.txt unavailable for ${origin} (${err.message}); treating as allow-all`);
      }
      robotsCache.set(origin, group);
    }
    return robotsCache.get(origin);
  }

  /** Fetch a page from an organization's site, honoring robots.txt. */
  async function crawl(url, opts = {}) {
    const group = await robotsFor(url);
    const u = new URL(url);
    if (!robotsAllows(group, u.pathname + u.search)) {
      const err = new Error(`robots.txt disallows ${u.pathname}`);
      err.code = 'ROBOTS_DISALLOWED';
      throw err;
    }
    const delayMs = Math.max(minIntervalMs, Math.min(30, group.crawlDelay || 0) * 1000);
    const res = await raw(url, { ...opts, delayMs });
    const text = await res.text();
    log(`  HTTP ${res.status} ${Buffer.byteLength(text)} bytes ${url}`);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return text;
  }

  /** True when the URL answers 2xx/3xx to HEAD, or to GET if HEAD is refused. */
  async function linkWorks(url) {
    if (!/^https?:\/\//i.test(url || '')) return false;
    try {
      const head = await raw(url, { method: 'HEAD' });
      if (head.status < 400) return true;
    } catch {
      /* fall through to GET */
    }
    try {
      const get = await raw(url);
      await get.body?.cancel?.();
      return get.status < 400;
    } catch {
      return false;
    }
  }

  return { raw, crawl, linkWorks, robotsFor };
}

/* ------------------------------------------------------------------ */
/* Geocoding (US Census, free, no key)                                 */
/* ------------------------------------------------------------------ */

const CENSUS_URL =
  'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=';

function titleCase(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Pull the first usable match out of a Census geocoder response. */
export function parseCensusResponse(json) {
  const match = json?.result?.addressMatches?.[0];
  if (!match) return null;
  const lat = Number(match.coordinates?.y);
  const lng = Number(match.coordinates?.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    lat: round4(lat),
    lng: round4(lng),
    state: String(match.addressComponents?.state || '').toUpperCase(),
    city: titleCase(match.addressComponents?.city),
    matchedAddress: match.matchedAddress || '',
  };
}

export function createGeocoder(http, log = () => {}) {
  const cache = new Map();
  return async function geocode(address) {
    const key = cleanText(address).toLowerCase();
    if (!key) return null;
    if (!cache.has(key)) {
      let hit = null;
      try {
        const res = await http.raw(CENSUS_URL + encodeURIComponent(cleanText(address)));
        if (res.ok) hit = parseCensusResponse(await res.json());
      } catch (err) {
        log(`geocode failed for "${address}": ${err.message}`);
      }
      cache.set(key, hit);
    }
    return cache.get(key);
  };
}
