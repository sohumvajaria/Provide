/**
 * Recurring distribution schedules for mobile (and similar) food sites.
 *
 * parseSchedule is intentionally conservative: a wrong date is worse than
 * no date. Unparseable text returns null; callers keep the original string.
 */

import rrulePkg from 'rrule';

const { rrulestr } = rrulePkg;

export const NC_TIMEZONE = 'America/New_York';

/** @typedef {'summer' | 'school_year'} Season */

/**
 * @typedef {{
 *   date: string,
 *   startTime: string | null,
 *   endTime: string | null,
 * }} ExplicitDate
 */

/**
 * @typedef {{
 *   rrule: string | null,
 *   startTime: string | null,
 *   endTime: string | null,
 *   timezone: 'America/New_York',
 *   raw: string,
 *   explicitDates?: ExplicitDate[],
 * }} Schedule
 */

const RRULE_DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

const DOW_CODE = {
  sunday: 'SU',
  sun: 'SU',
  monday: 'MO',
  mon: 'MO',
  tuesday: 'TU',
  tue: 'TU',
  tues: 'TU',
  wednesday: 'WE',
  wed: 'WE',
  thursday: 'TH',
  thu: 'TH',
  thur: 'TH',
  thurs: 'TH',
  friday: 'FR',
  fri: 'FR',
  saturday: 'SA',
  sat: 'SA',
};

const ORDINAL = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  fifth: 5,
  '5th': 5,
};

const REJECT_RE =
  /\b(by appointment|call for|call ahead|until food|food runs out|winter|november|december|january|february|receive food once|must be a)\b/i;

/**
 * @param {string | null | undefined} text
 * @returns {string}
 */
function normalizeRaw(text) {
  return String(text)
    .replace(/\u00a0/g, ' ')
    .replace(/[–—]/g, '-')
    // Collapse a.m./p.m. so period checks do not treat them as sentences.
    .replace(/\ba\.?\s*m\.?/gi, 'am')
    .replace(/\bp\.?\s*m\.?/gi, 'pm')
    .replace(/\bnoon\b/gi, '12:00 pm')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} text
 * @returns {string}
 */
function stripTrailingNoise(text) {
  return text
    .replace(/[.;]+$/g, '')
    .replace(/\s*(?:of every month|every month|of the month|each month)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parse a clock time to HH:MM 24h. Returns null if unparseable.
 * Accepts "9:00 AM", "9am", "13:00", "1-3" left/right halves separately.
 *
 * @param {string} raw
 * @returns {string | null}
 */
export function parseClockTime(raw) {
  if (typeof raw !== 'string') return null;
  const t = raw.trim().toLowerCase();
  const m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?$/i);
  if (!m) return null;
  let hour = Number.parseInt(m[1], 10);
  const minute = m[2] != null ? Number.parseInt(m[2], 10) : 0;
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (minute < 0 || minute > 59 || hour < 0 || hour > 23) return null;
  const ampm = m[3] ? m[3].replace(/\./g, '').toLowerCase() : null;
  if (ampm === 'am' || ampm === 'pm') {
    if (hour < 1 || hour > 12) return null;
    if (ampm === 'am') {
      if (hour === 12) hour = 0;
    } else if (hour !== 12) {
      hour += 12;
    }
  } else if (hour > 23) {
    return null;
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * @param {string} text
 * @returns {{ startTime: string | null, endTime: string | null, rest: string } | null}
 */
function extractTimeRange(text) {
  // "9:00 AM - 11:00 AM", "10am-12pm", "1-3pm", "9-11", "starts at 11:30am", "8:00am"
  const startsAt = text.match(
    /\bstarts?\s+at\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)\b/i
  );
  if (startsAt) {
    const startTime = parseClockTime(startsAt[1]);
    if (!startTime) return null;
    const rest = stripTrailingNoise(
      `${text.slice(0, startsAt.index)} ${text.slice(startsAt.index + startsAt[0].length)}`
    );
    return { startTime, endTime: null, rest };
  }

  const range = text.match(
    /(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)\s*[-–—]|to\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)/i
  );
  // Prefer explicit start-end with a dash / to
  const dash = text.match(
    /(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)\s*(?:-|–|—|to)\s*(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)/i
  );
  if (dash) {
    let startRaw = dash[1].trim();
    let endRaw = dash[2].trim();
    // "1-3pm" -> apply pm to start
    if (!/[ap]\.?m\.?/i.test(startRaw) && /[ap]\.?m\.?/i.test(endRaw)) {
      const ampm = endRaw.match(/([ap]\.?m\.?)/i)?.[1];
      if (ampm) startRaw = `${startRaw}${ampm}`;
    }
    const startTime = parseClockTime(startRaw);
    const endTime = parseClockTime(endRaw);
    if (!startTime || !endTime) return null;
    const rest = stripTrailingNoise(
      `${text.slice(0, dash.index)} ${text.slice(dash.index + dash[0].length)}`
    );
    return { startTime, endTime, rest };
  }

  const single = text.match(
    /\b(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))\b/i
  );
  if (single) {
    const startTime = parseClockTime(single[1]);
    if (!startTime) return null;
    const rest = stripTrailingNoise(
      `${text.slice(0, single.index)} ${text.slice(single.index + single[0].length)}`
    );
    return { startTime, endTime: null, rest };
  }

  // Day-only strings are allowed (time null).
  void range;
  return { startTime: null, endTime: null, rest: stripTrailingNoise(text) };
}

/**
 * @param {string} token
 * @returns {number | null}
 */
function parseOrdinal(token) {
  const key = token.toLowerCase().replace(/,/g, '');
  if (Object.prototype.hasOwnProperty.call(ORDINAL, key)) return ORDINAL[key];
  return null;
}

/**
 * @param {string} token
 * @returns {string | null}
 */
function parseDowCode(token) {
  const key = token.toLowerCase().replace(/s$/, '');
  if (Object.prototype.hasOwnProperty.call(DOW_CODE, key)) return DOW_CODE[key];
  // "saturdays" already stripped trailing s above; "thursdays" -> thursday
  const key2 = token.toLowerCase().replace(/days$/, 'day').replace(/s$/, '');
  if (Object.prototype.hasOwnProperty.call(DOW_CODE, key2)) return DOW_CODE[key2];
  return null;
}

/**
 * @param {string} dayPart
 * @returns {string[] | null} e.g. ["2SA","4SA"] or ["TU"]
 */
function parseDayPartToByDay(dayPart) {
  const cleaned = dayPart
    .replace(/&/g, ' and ')
    .replace(/,/g, ' ')
    .replace(/\band\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;

  // "last Friday"
  const last = cleaned.match(/^last\s+([a-z]+)$/i);
  if (last) {
    const code = parseDowCode(last[1]);
    if (!code) return null;
    return [`-1${code}`];
  }

  // "1st and 3rd Thursday" / "2nd Saturday" / "1st, 2nd, and 5th Saturdays"
  const nthList = cleaned.match(
    /^((?:(?:first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th)(?:\s+|,\s*|))+)\s*([a-z]+)$/i
  );
  if (nthList) {
    const ordTokens = nthList[1]
      .trim()
      .split(/[\s,]+/)
      .filter((t) => t && !/^and$/i.test(t));
    const dayToken = nthList[2];
    const code = parseDowCode(dayToken);
    if (!code || !ordTokens.length) return null;
    /** @type {string[]} */
    const byday = [];
    for (const ot of ordTokens) {
      const n = parseOrdinal(ot);
      if (n == null) return null;
      byday.push(`${n}${code}`);
    }
    return byday;
  }

  // "every Tuesday" / "Tuesday" / "Tuesdays"
  const every = cleaned.match(/^(?:every\s+)?([a-z]+)$/i);
  if (every) {
    const code = parseDowCode(every[1]);
    if (!code) return null;
    return [code];
  }

  return null;
}

/**
 * Parse free-text distribution schedules into an RFC 5545 rrule Schedule.
 * Returns null when the text is ambiguous or multi-clause.
 *
 * @param {string | null | undefined} text
 * @returns {Schedule | null}
 */
export function parseSchedule(text) {
  if (typeof text !== 'string') return null;
  const originalRaw = String(text)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!originalRaw) return null;
  const raw = normalizeRaw(text);
  if (!raw) return null;
  if (REJECT_RE.test(raw)) return null;
  // Multi-sentence / multi-clause: refuse rather than guess.
  if (/[;\n]/.test(text) || (raw.match(/\./g) || []).length >= 1) {
    // Allow a single trailing period, but not an internal sentence break.
    const withoutTrailing = raw.replace(/\.+$/, '');
    if (withoutTrailing.includes('.')) return null;
  }
  const timeBits = extractTimeRange(raw);
  if (!timeBits) return null;
  let dayPart = timeBits.rest
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove leading "every"
  // Prefer monthly ordinal forms.
  dayPart = dayPart.replace(/^every\s+/i, (match, offset, full) => {
    // Keep "every" for weekly "every Tuesday"; strip when followed by ordinal.
    const after = full.slice(offset + match.length);
    if (/^(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\b/i.test(after)) {
      return '';
    }
    return match;
  });
  dayPart = dayPart.replace(/\s+/g, ' ').trim();

  // Multi weekly days without ordinals: "Monday, Wednesday, Friday" or "Tues & Thurs"
  // Only accept when the whole dayPart is a pure weekday list (every week).
  const pureWeekdays = dayPart
    .replace(/\bevery\b/gi, ' ')
    .replace(/&/g, ' ')
    .replace(/\band\b/gi, ' ')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const weekdayTokens = pureWeekdays ? pureWeekdays.split(' ') : [];
  const allWeekdays =
    weekdayTokens.length >= 1 &&
    weekdayTokens.every((tok) => parseDowCode(tok) != null) &&
    !/\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\b/i.test(
      dayPart
    );

  /** @type {string | null} */
  let rruleStr = null;

  if (
    allWeekdays &&
    !/\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\b/i.test(raw)
  ) {
    const codes = [...new Set(weekdayTokens.map((t) => parseDowCode(t)))];
    if (!codes.length || codes.some((c) => !c)) return null;
    rruleStr = `FREQ=WEEKLY;BYDAY=${codes.join(',')}`;
    // leftover check: dayPart consumed entirely
  } else {
    // Restore commas for ordinal parser: rewrite from original rest
    const ordinalDayPart = timeBits.rest
      .replace(/\bevery\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const byday = parseDayPartToByDay(ordinalDayPart);
    if (!byday) return null;
    if (byday.every((d) => /^[A-Z]{2}$/.test(d))) {
      rruleStr = `FREQ=WEEKLY;BYDAY=${byday.join(',')}`;
    } else {
      rruleStr = `FREQ=MONTHLY;BYDAY=${byday.join(',')}`;
    }
  }

  if (!rruleStr) return null;

  // Final safety: reject mixed monthly+weekly phrasing we didn't fully model.
  if (
    /\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|last)\b/i.test(raw) &&
    /FREQ=WEEKLY/.test(rruleStr)
  ) {
    return null;
  }

  // Validate rrule parses.
  try {
    rrulestr(rruleStr);
  } catch {
    return null;
  }

  return {
    rrule: rruleStr,
    startTime: timeBits.startTime,
    endTime: timeBits.endTime,
    timezone: NC_TIMEZONE,
    raw: originalRaw,
  };
}

/**
 * Calendar Y/M/D in America/New_York for a Date.
 * @param {Date} date
 * @returns {{ year: number, month: number, day: number, weekday: number }}
 */
function nyParts(date) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: NC_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).map((p) => [p.type, p.value])
  );
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: weekdayMap[parts.weekday],
  };
}

/**
 * @param {{ year: number, month: number, day: number }} parts
 * @returns {Date} UTC noon anchor for that civil date (rrule-friendly)
 */
function civilDateUtc(parts) {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12, 0, 0));
}

/**
 * @param {unknown} value
 * @returns {string | null} YYYY-MM-DD
 */
function asDateKey(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return value.slice(0, 10);
  }
  if (value && typeof value === 'object' && typeof value.date === 'string') {
    return value.date.slice(0, 10);
  }
  return null;
}

/**
 * @param {object | null | undefined} schedule
 * @returns {string[]}
 */
function explicitDateKeys(schedule) {
  if (!schedule || !Array.isArray(schedule.explicitDates)) return [];
  /** @type {string[]} */
  const keys = [];
  for (const item of schedule.explicitDates) {
    const key = asDateKey(item);
    if (key) keys.push(key);
  }
  return keys.sort();
}

/**
 * Infer a conservative rrule from real occurrence dates.
 * Returns null when the pattern is not clean. Never invents dates.
 *
 * @param {Iterable<string | ExplicitDate>} occurrences YYYY-MM-DD or ExplicitDate
 * @returns {string | null}
 */
export function inferRruleFromDates(occurrences) {
  /** @type {string[]} */
  const dates = [];
  for (const item of occurrences) {
    const key = asDateKey(item);
    if (key) dates.push(key);
  }
  const unique = [...new Set(dates)].sort();
  if (unique.length < 2) return null;

  /** @type {{ y: number, m: number, d: number, dow: number, nth: number, isLast: boolean }[]} */
  const parsed = [];
  for (const key of unique) {
    const [ys, ms, ds] = key.split('-');
    const y = Number(ys);
    const m = Number(ms);
    const d = Number(ds);
    const utc = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const dow = utc.getUTCDay();
    const nth = Math.ceil(d / 7);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const isLast = d + 7 > daysInMonth;
    parsed.push({ y, m, d, dow, nth, isLast });
  }

  const dow0 = parsed[0].dow;
  if (!parsed.every((p) => p.dow === dow0)) return null;
  const dayCode = RRULE_DOW[dow0];

  // Weekly: every consecutive gap is exactly 7 days.
  let weekly = true;
  for (let i = 1; i < parsed.length; i += 1) {
    const a = Date.UTC(parsed[i - 1].y, parsed[i - 1].m - 1, parsed[i - 1].d);
    const b = Date.UTC(parsed[i].y, parsed[i].m - 1, parsed[i].d);
    if ((b - a) / 86400000 !== 7) {
      weekly = false;
      break;
    }
  }
  if (weekly) {
    const candidate = `FREQ=WEEKLY;BYDAY=${dayCode}`;
    return rruleCoversAllDates(candidate, unique) ? candidate : null;
  }

  // Monthly same ordinal week (1st-4th), or all last-weekday-of-month.
  const allSameNth = parsed.every((p) => p.nth === parsed[0].nth);
  const allLast = parsed.every((p) => p.isLast);
  /** @type {string | null} */
  let monthly = null;
  if (allLast) {
    monthly = `FREQ=MONTHLY;BYDAY=-1${dayCode}`;
  } else if (allSameNth && parsed[0].nth >= 1 && parsed[0].nth <= 4) {
    monthly = `FREQ=MONTHLY;BYDAY=${parsed[0].nth}${dayCode}`;
  }
  if (monthly && rruleCoversAllDates(monthly, unique)) return monthly;
  return null;
}

/**
 * True when every date is an occurrence of rrule (within the date span).
 * @param {string} rruleStr
 * @param {string[]} dateKeys sorted YYYY-MM-DD
 * @returns {boolean}
 */
function rruleCoversAllDates(rruleStr, dateKeys) {
  try {
    const dtstart = new Date(Date.UTC(2020, 0, 1, 12, 0, 0));
    const rule = rrulestr(rruleStr, { dtstart });
    for (const key of dateKeys) {
      const [ys, ms, ds] = key.split('-').map(Number);
      const day = new Date(Date.UTC(ys, ms - 1, ds, 12, 0, 0));
      const start = new Date(day.getTime() - 12 * 60 * 60 * 1000);
      const end = new Date(day.getTime() + 12 * 60 * 60 * 1000);
      const hits = rule.between(start, end, true);
      const ok = hits.some(
        (d) =>
          d.getUTCFullYear() === ys &&
          d.getUTCMonth() + 1 === ms &&
          d.getUTCDate() === ds
      );
      if (!ok) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {object} site
 * @returns {import('rrule').RRule | null}
 */
function ruleForSite(site) {
  const schedule = site?.schedule;
  if (!schedule || typeof schedule.rrule !== 'string' || !schedule.rrule) {
    return null;
  }
  try {
    // dtstart: far past so monthly/weekly rules produce history
    const dtstart = new Date(Date.UTC(2020, 0, 1, 12, 0, 0));
    return rrulestr(schedule.rrule, { dtstart });
  } catch {
    return null;
  }
}

/**
 * @param {object} site
 * @param {Date} date
 * @returns {boolean}
 */
export function isActiveOn(site, date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  const parts = nyParts(date);
  const key = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
  const explicits = explicitDateKeys(site?.schedule);
  if (explicits.length) {
    return explicits.includes(key);
  }
  const rule = ruleForSite(site);
  if (!rule) return false;
  const day = civilDateUtc(parts);
  const start = new Date(day.getTime() - 12 * 60 * 60 * 1000);
  const end = new Date(day.getTime() + 12 * 60 * 60 * 1000);
  const hits = rule.between(start, end, true);
  return hits.some((d) => {
    const p = {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
    };
    return p.year === parts.year && p.month === parts.month && p.day === parts.day;
  });
}

/**
 * @param {object} site
 * @param {Date} fromDate
 * @returns {Date | null}
 */
export function nextOccurrence(site, fromDate) {
  if (!(fromDate instanceof Date) || Number.isNaN(fromDate.getTime())) {
    return null;
  }
  const parts = nyParts(fromDate);
  const fromKey = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
  const explicits = explicitDateKeys(site?.schedule);
  if (explicits.length) {
    const nextKey = explicits.find((k) => k > fromKey);
    if (!nextKey) return null;
    const [ys, ms, ds] = nextKey.split('-').map(Number);
    return new Date(Date.UTC(ys, ms - 1, ds, 12, 0, 0));
  }
  const rule = ruleForSite(site);
  if (!rule) return null;
  const after = civilDateUtc(parts);
  // Exclusive of fromDate's civil day start: want strictly next if fromDate
  // is already an occurrence? Spec: "next" from a given day — if that day
  // is active, return the following occurrence.
  const next = rule.after(after, false);
  if (!next) return null;
  return new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate(), 12, 0, 0)
  );
}

/**
 * Summer: Jun 1 – Aug 31 (America/New_York).
 * School year: Sep 1 – May 31.
 * null season: always in season.
 *
 * @param {object} site
 * @param {Date} date
 * @returns {boolean}
 */
export function isInSeason(site, date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  const season = site?.season;
  if (season == null || season === '') return true;
  const { month, day } = nyParts(date);
  if (season === 'summer') {
    return month >= 6 && month <= 8;
  }
  if (season === 'school_year') {
    return month >= 9 || month <= 5;
  }
  void day;
  return false;
}

/**
 * Civil YYYY-MM-DD in America/New_York.
 * @param {Date} date
 * @returns {string}
 */
export function nyDateKey(date) {
  const { year, month, day } = nyParts(date);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Parse windowStart / windowEnd (ISO date string or epoch ms) to NY date key.
 * @param {unknown} value
 * @returns {string | null}
 */
export function toNyDateKey(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const d = new Date(`${value.slice(0, 10)}T12:00:00-04:00`);
    if (Number.isNaN(d.getTime())) return null;
    return nyDateKey(d);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return null;
    return nyDateKey(d);
  }
  return null;
}

/**
 * Per-site serving window. Inclusive of windowStart and windowEnd calendar days.
 * Missing both bounds: no window constraint (season gate alone).
 * Missing one bound: open-ended on that side.
 *
 * @param {object} site
 * @param {Date} date
 * @returns {boolean}
 */
export function isWithinServingWindow(site, date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  const startKey = toNyDateKey(site?.windowStart);
  const endKey = toNyDateKey(site?.windowEnd);
  if (!startKey && !endKey) return true;
  const todayKey = nyDateKey(date);
  if (startKey && todayKey < startKey) return false;
  if (endKey && todayKey > endKey) return false;
  return true;
}

/**
 * Currently available for map/stats: in season AND (if windows set) in window.
 * @param {object} site
 * @param {Date} date
 * @returns {boolean}
 */
export function isCurrentlyAvailable(site, date) {
  if (!isInSeason(site, date)) return false;
  return isWithinServingWindow(site, date);
}
