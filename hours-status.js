/**
 * Open-now status from a resource hours string.
 * America/New_York. Unparsed text is "Hours vary - call ahead", never a guess.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ProvideHours = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DAY = {
    su: 0, sun: 0, sunday: 0, sundays: 0,
    mo: 1, mon: 1, monday: 1, mondays: 1,
    tu: 2, tue: 2, tues: 2, tuesday: 2, tuesdays: 2,
    we: 3, wed: 3, wednesday: 3, wednesdays: 3,
    th: 4, thu: 4, thur: 4, thurs: 4, thursday: 4, thursdays: 4,
    fr: 5, fri: 5, friday: 5, fridays: 5,
    sa: 6, sat: 6, saturday: 6, saturdays: 6,
  };
  const MONTH = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
    apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
    aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
    nov: 11, november: 11, dec: 12, december: 12,
  };
  const MONTH_NAME = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const UNKNOWN = 'Hours vary - call ahead';

  function normalize(text) {
    return String(text || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[–—]/g, '-')
      .replace(/\ba\.?\s*m\.?/gi, 'am')
      .replace(/\bp\.?\s*m\.?/gi, 'pm')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseClock(raw) {
    const m = String(raw || '').trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (!m) return null;
    let hour = Number(m[1]);
    const minute = m[2] != null ? Number(m[2]) : 0;
    if (minute > 59 || hour < 0) return null;
    const ap = m[3];
    if (ap) {
      if (hour < 1 || hour > 12) return null;
      if (ap === 'am') hour = hour === 12 ? 0 : hour;
      else if (hour !== 12) hour += 12;
    } else if (m[2] == null || hour > 23) {
      return null;
    }
    return hour * 60 + minute;
  }

  function formatClock(minutes) {
    const mins = ((minutes % (24 * 60)) + 24 * 60) % (24 * 60);
    let hour = Math.floor(mins / 60);
    const minute = mins % 60;
    const ap = hour >= 12 ? 'PM' : 'AM';
    hour = hour % 12 || 12;
    return minute ? `${hour}:${String(minute).padStart(2, '0')} ${ap}` : `${hour} ${ap}`;
  }

  function dayCode(token) {
    const key = String(token || '').toLowerCase().replace(/\./g, '');
    if (Object.prototype.hasOwnProperty.call(DAY, key)) return DAY[key];
    return null;
  }

  function expandDays(spec) {
    const cleaned = spec.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned || /^(daily|every day|all week)$/i.test(cleaned)) return [0, 1, 2, 3, 4, 5, 6];
    const chunks = cleaned.split(/\s*(?:\/|,|&|\band\b)\s*/i).map((c) => c.trim()).filter(Boolean);
    const days = [];
    for (const chunk of chunks) {
      const range = chunk.match(/^([a-z]+)\s*-\s*([a-z]+)$/i);
      if (range) {
        const a = dayCode(range[1]);
        const b = dayCode(range[2]);
        if (a == null || b == null) return null;
        let d = a;
        for (let i = 0; i < 7; i += 1) {
          days.push(d);
          if (d === b) break;
          d = (d + 1) % 7;
        }
        continue;
      }
      const code = dayCode(chunk);
      if (code == null) return null;
      days.push(code);
    }
    return days.length ? [...new Set(days)] : null;
  }

  function monthSpan(text) {
    const m = text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*-\s*(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i);
    if (!m) return null;
    return { start: MONTH[m[1].toLowerCase()], end: MONTH[m[2].toLowerCase()], raw: m[0] };
  }

  function monthCovers(span, month) {
    if (!span) return true;
    if (span.start <= span.end) return month >= span.start && month <= span.end;
    return month >= span.start || month <= span.end;
  }

  function splitClauses(text) {
    const bits = [];
    for (const semi of text.split(';')) {
      const parts = semi.split(',');
      let buf = '';
      for (const part of parts) {
        const piece = part.trim();
        if (!piece) continue;
        if (buf && /^(mo|tu|we|th|fr|sa|su|mon|tue|wed|thu|fri|sat|sun)/i.test(piece)) {
          bits.push(buf);
          buf = piece;
        } else {
          buf = buf ? `${buf}, ${piece}` : piece;
        }
      }
      if (buf) bits.push(buf);
    }
    return bits;
  }

  function parseClause(clause) {
    let text = clause.replace(/\bph\s+off\b/gi, ' ').replace(/\s+/g, ' ').trim();
    if (!text || /^off$/i.test(text)) return { skip: true };
    if (/\b(\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth)\b/i.test(text)) return { skip: true };
    if (/\b(sunrise|sunset)\b/i.test(text)) return { skip: true };
    const span = monthSpan(text);
    if (span) text = text.replace(span.raw, ' ').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
    const time = text.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*-\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i);
    if (!time) {
      if (/\b(varies|call ahead|call for|by appointment|unknown|hours vary)\b/i.test(text)) return { skip: true };
      return { skip: true };
    }
    let start = parseClock(time[1]);
    let end = parseClock(time[2]);
    if (start == null || end == null) return { fail: true };
    const dayText = `${text.slice(0, time.index)} ${text.slice(time.index + time[0].length)}`
      .replace(/[()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const days = expandDays(dayText);
    if (!days) return { fail: true };
    return { window: { days, start, end, months: span } };
  }

  function parseHours(raw) {
    const text = normalize(raw);
    if (!text) return { kind: 'unknown', windows: [] };
    if (/^(24\s*hours|24\/7|open 24(\s*hours)?)$/i.test(text)) return { kind: 'always', windows: [] };
    if (/^(varies|hours vary|call ahead|call for hours|by appointment|unknown\b.*)$/i.test(text) && !/\d{1,2}\s*(?::\d{2})?\s*(?:am|pm)?\s*-/i.test(text)) {
      return { kind: 'unknown', windows: [] };
    }
    const windows = [];
    let failed = false;
    for (const clause of splitClauses(text)) {
      const parsed = parseClause(clause);
      if (parsed.fail) failed = true;
      else if (parsed.window) windows.push(parsed.window);
    }
    if (!windows.length || failed) return { kind: 'unknown', windows: [] };
    return { kind: 'weekly', windows };
  }

  function nyParts(date) {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      month: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hourCycle: 'h23',
    });
    const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
    const weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday];
    return {
      weekday,
      month: Number(parts.month),
      minutes: Number(parts.hour) * 60 + Number(parts.minute),
    };
  }

  function inSeason(window, month) {
    return monthCovers(window.months, month);
  }

  function coversNow(window, parts) {
    if (!window.days.includes(parts.weekday) || !inSeason(window, parts.month)) return false;
    if (window.end === window.start) return false;
    if (window.end > window.start) return parts.minutes >= window.start && parts.minutes < window.end;
    return parts.minutes >= window.start || parts.minutes < window.end;
  }

  function nextSeasonName(windows, month) {
    const starts = windows.map((w) => w.months && w.months.start).filter((n) => n);
    if (!starts.length) return null;
    const future = starts.filter((n) => n > month).sort((a, b) => a - b);
    return MONTH_NAME[future[0] || Math.min(...starts)];
  }

  function anyInSeason(windows, month) {
    return windows.some((w) => !w.months || inSeason(w, month));
  }

  function nextOpening(windows, parts) {
    for (let add = 0; add < 8; add += 1) {
      const weekday = (parts.weekday + add) % 7;
      const month = parts.month;
      const starts = windows
        .filter((w) => w.days.includes(weekday) && inSeason(w, month))
        .map((w) => w.start)
        .filter((start) => add > 0 || start > parts.minutes)
        .sort((a, b) => a - b);
      if (starts.length) return { add, weekday, start: starts[0] };
    }
    return null;
  }

  function describeHours(raw, now = new Date()) {
    const parsed = parseHours(raw);
    if (parsed.kind === 'unknown') return { state: 'unknown', open: false, label: UNKNOWN };
    if (parsed.kind === 'always') {
      return { state: 'open', open: true, allDay: true, label: 'Open now · open 24 hours' };
    }
    const parts = nyParts(now);
    if (!anyInSeason(parsed.windows, parts.month)) {
      const back = nextSeasonName(parsed.windows, parts.month);
      return {
        state: 'out-of-season',
        open: false,
        backIn: back,
        label: back ? `Closed for the season · back in ${back}` : 'Closed for the season',
      };
    }
    const current = parsed.windows.find((w) => coversNow(w, parts));
    if (current) {
      return { state: 'open', open: true, closes: formatClock(current.end), label: `Open now · closes ${formatClock(current.end)}` };
    }
    const next = nextOpening(parsed.windows, parts);
    if (!next) return { state: 'unknown', open: false, label: UNKNOWN };
    const when = next.add === 0 ? 'today' : WEEKDAY[next.weekday];
    return {
      state: 'closed',
      open: false,
      opensDay: when,
      opensAt: formatClock(next.start),
      label: `Closed · opens ${when} ${formatClock(next.start)}`,
    };
  }

  return { parseHours, describeHours, nyParts, UNKNOWN_LABEL: UNKNOWN };
});
