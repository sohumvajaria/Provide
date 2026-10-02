/**
 * Galaxy Digital volunteer portals (used by Inter-Faith Food Shuttle). The
 * need detail page (/need/detail/?need_id=N) is server-rendered: title,
 * description, meeting location, and one #shifts-table row per dated shift
 * with its open-spot count. Parsed deterministically, no model involved.
 */
import * as cheerio from 'cheerio';
import { cleanText, createHttp, nyLocalToDate, toNyIso, truncate } from '../lib.mjs';
import { missionBlock } from '../validate.mjs';

const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const DATE = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Z][a-z]{2}) (\\d{1,2}), (\\d{4})';
const TIME = '(\\d{1,2}):(\\d{2}) ?([AaPp])[Mm]';
// "Tue Sep 29, 2026 @ 8:00am to 11:00am", or a shift that ends on a later day.
const SLOT_RE = new RegExp(`^${DATE} @ ${TIME}(?: to (?:${DATE} @ )?${TIME})?$`);
const DURATION_RE = /([\d.]+)\s*hours?/i;
const SPOTS_RE = /^(\d+) of (\d+)$/;
const PHONE_RE = /\b(?:\+?1[.\-\s])?\(?\d{3}\)?[.\-\s]?\d{3}[.\-\s]\d{4}\b/;

function to24(h, m, ap) {
  let hour = Number(h) % 12;
  if (ap.toUpperCase() === 'P') hour += 12;
  return [hour, Number(m)];
}

/** Text of one cell, with <br> treated as a separator rather than glued together. */
function cellText($, el) {
  const html = ($(el).html() || '').replace(/<br\s*\/?>/gi, ' ');
  return cleanText(cheerio.load(`<div>${html}</div>`)('div').text());
}

/** Lines of one cell, split on <br>. */
function linesOf($, el) {
  const html = $(el).html() || '';
  return html
    .split(/<br\s*\/?>/i)
    .map((chunk) => cleanText(cheerio.load(`<div>${chunk}</div>`)('div').text()))
    .filter(Boolean);
}

/**
 * Parse a "Begins" cell. Wall-clock times are New York time. Returns null for
 * the header row and anything else that is not a dated shift.
 */
export function parseSlot(text, durationHours = null) {
  const m = cleanText(text).match(SLOT_RE);
  if (!m) return null;
  const [, mon, day, year, sh, sm, sap, emon, eday, eyear, eh, em, eap] = m;
  if (!MONTHS[mon]) return null;
  const [h1, m1] = to24(sh, sm, sap);
  const start = nyLocalToDate(+year, MONTHS[mon], +day, h1, m1);

  if (!eh) {
    // No end time on the page; fall back to the Duration column when it has one.
    if (!Number.isFinite(durationHours) || durationHours <= 0) return { start, end: null };
    return { start, end: new Date(start.getTime() + durationHours * 3600000) };
  }

  const [h2, m2] = to24(eh, em, eap);
  let end = emon
    ? nyLocalToDate(+eyear, MONTHS[emon], +eday, h2, m2)
    : nyLocalToDate(+year, MONTHS[mon], +day, h2, m2);
  // A same-day end that lands before the start is an overnight shift.
  if (!emon && end.getTime() <= start.getTime()) {
    end = nyLocalToDate(+year, MONTHS[mon], +day + 1, h2, m2);
  }
  return { start, end };
}

/** "0 of 1" -> full, "3 of 5" -> open; otherwise read the Respond button. */
export function parseAvailability(spotsText, respondText) {
  const m = cleanText(spotsText).match(SPOTS_RE);
  if (m) return Number(m[1]) > 0 ? 'open' : 'full';
  const respond = cleanText(respondText);
  if (/waitlist|full|closed|ended/i.test(respond)) return 'full';
  if (/respond|sign ?up|register|volunteer/i.test(respond)) return 'open';
  return 'unknown';
}

/** Pure parser over the need-detail HTML. */
export function parseGalaxyDetail(html, pageUrl) {
  const $ = cheerio.load(html);

  const title = cleanText($('h1.panel-title').first().text());
  const description = truncate(cleanText($('section.description .section-content').first().text()), 480);

  let locationName = '';
  let address = '';
  const locCell = $('section.location td')
    .filter((_, td) => !$(td).find('svg').length)
    .first();
  if (locCell.length) {
    const lines = linesOf($, locCell);
    const street = lines.findIndex((l) => /^\d+\s/.test(l));
    if (street >= 0) address = lines.slice(street).join(', ');
    locationName = lines.find((l) => !address.includes(l)) || '';
  }

  // The page-wide "Contact Us" link is site chrome, so only trust a mailto
  // inside the opportunity description.
  const mailto = $('section.description a[href^="mailto:"]').first().attr('href') || '';
  const contactEmail = cleanText(decodeURIComponent(mailto).replace(/^mailto:/i, '').split('?')[0]);
  const contactPhone = cleanText($('section.description').text()).match(PHONE_RE)?.[0] || '';

  const out = [];
  $('#shifts-table tr').each((_, tr) => {
    const cells = $(tr).children('td');
    if (cells.length < 2) return; // header row
    const duration = Number(cellText($, cells[2]).match(DURATION_RE)?.[1]);
    const slot = parseSlot(cellText($, cells[0]), Number.isFinite(duration) ? duration : null);
    if (!slot) return;
    const spots = cellText($, cells[3]);
    const closes = cellText($, cells[1]);
    out.push({
      adapter: 'galaxy',
      title,
      description,
      start: toNyIso(slot.start),
      end: slot.end ? toNyIso(slot.end) : null,
      allDay: false,
      address,
      locationName,
      contactName: '',
      contactEmail,
      contactPhone,
      signupUrl: pageUrl,
      sourceUrl: pageUrl,
      availability: parseAvailability(spots, cellText($, cells[4])),
      availabilityText: spots,
      typeHint: '',
      relevance: null,
      price: null,
      notes: closes ? `Registration closes ${closes}.` : '',
    });
  });
  return out;
}

export const MAX_PORTAL_DETAILS = 8;

/** Need-detail links on a Galaxy portal index page. */
export function parseGalaxyIndex(html, pageUrl) {
  const $ = cheerio.load(html);
  const links = [];
  const seen = new Set();
  $('a[href*="need_id="]').each((_, a) => {
    try {
      const href = new URL($(a).attr('href'), pageUrl);
      href.hash = '';
      const url = href.href;
      if (seen.has(url)) return;
      seen.add(url);
      links.push(url);
    } catch {
      /* skip a broken href */
    }
  });
  return links;
}

export async function extract(source, ctx = {}) {
  const http = ctx.http || createHttp({ log: ctx.log });
  const log = ctx.log || (() => {});
  if (/need_id=/i.test(source.url)) {
    const html = await http.crawl(source.url);
    return parseGalaxyDetail(html, source.url);
  }
  const indexHtml = await http.crawl(source.url);
  const links = parseGalaxyIndex(indexHtml, source.url).slice(0, source.maxDetails || MAX_PORTAL_DETAILS);
  log(`  ${links.length} Galaxy need link(s) on ${source.url}`);
  const out = [];
  for (const link of links) {
    let html;
    try {
      html = await http.crawl(link);
    } catch (err) {
      ctx.onDropped?.({ title: link, reason: `GET failed: ${err.message}` });
      continue;
    }
    for (const row of parseGalaxyDetail(html, link)) {
      const block = missionBlock(`${row.title} ${row.description}`);
      if (block) {
        ctx.onDropped?.({ title: row.title, reason: block });
        continue;
      }
      row.orgName = row.locationName || row.title;
      out.push(row);
    }
  }
  return out;
}
