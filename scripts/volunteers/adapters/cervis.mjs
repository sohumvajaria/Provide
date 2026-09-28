/**
 * CERVIS volunteer consoles (used by Food Bank of Central & Eastern NC and
 * Second Harvest Food Bank of Metrolina). The opportunity detail page
 * (acts/webreg/eventdetail.php) is server-rendered: name, description,
 * meeting location, organizer, and one table row per dated shift. Parsed
 * deterministically, no model involved.
 */
import * as cheerio from 'cheerio';
import { cleanText, createHttp, nyLocalToDate, toNyIso, truncate } from '../lib.mjs';

const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const DAY = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), ([A-Z][a-z]{2}) (\\d{1,2}), (\\d{4})';
const TIME = '(\\d{1,2}):(\\d{2}) ?(AM|PM)';
// "Tue, Sep 29, 2026 - 1:00 PM to 3:30 PM (EDT)" or a shift that ends on a later day.
const SLOT_RE = new RegExp(`^${DAY} - ${TIME} to (?:${DAY} - )?${TIME}(?: \\([A-Z]{3,4}\\))?\\s*(.*)$`);

function to24(h, m, ampm) {
  let hour = Number(h) % 12;
  if (ampm === 'PM') hour += 12;
  return [hour, Number(m)];
}

/** Parse one slot label; wall-clock times are New York time (the page's own EST/EDT tag is ignored). */
export function parseSlot(text) {
  const m = cleanText(text).match(SLOT_RE);
  if (!m) return null;
  const [, mon, day, year, sh, sm, sap, emon, eday, eyear, eh, em, eap, label] = m;
  const [h1, m1] = to24(sh, sm, sap);
  const [h2, m2] = to24(eh, em, eap);
  const start = nyLocalToDate(+year, MONTHS[mon], +day, h1, m1);
  const end = emon
    ? nyLocalToDate(+eyear, MONTHS[emon], +eday, h2, m2)
    : nyLocalToDate(+year, MONTHS[mon], +day, h2, m2);
  return { start, end, label: cleanText(label) };
}

function linesOf($, el) {
  const html = $(el).html() || '';
  return html
    .split(/<br\s*\/?>/i)
    .map((chunk) => cleanText(cheerio.load(`<div>${chunk}</div>`)('div').text()))
    .filter((line) => line && !/view map/i.test(line));
}

function fieldCell($, label) {
  const b = $('b')
    .filter((_, el) => cleanText($(el).text()).toLowerCase() === `${label.toLowerCase()}:`)
    .first();
  if (!b.length) return null;
  const td = b.closest('td');
  const next = td.next('td');
  return next.length ? next : td;
}

/** Pure parser over the detail-page HTML. */
export function parseCervisDetail(html, pageUrl) {
  const $ = cheerio.load(html);

  const nameCell = fieldCell($, 'Opportunity Name');
  const title = cleanText(nameCell?.find('div').first().text() || '');

  const descCell = fieldCell($, 'Description');
  const blocks = [];
  descCell?.find('div').first().find('p, li').each((_, el) => {
    if ($(el).find('p, li').length) return;
    const t = cleanText($(el).text());
    if (t) blocks.push(/[.!?:;]$/.test(t) ? t : `${t};`);
  });
  const descText = blocks.length ? blocks.join(' ').replace(/;$/, '.') : descCell?.find('div').first().text();
  const description = truncate(descText || '', 480);

  let locationName = '';
  let address = '';
  const locCell = fieldCell($, 'Meeting Location');
  if (locCell) {
    const lines = linesOf($, locCell);
    address = lines.find((l) => /^\d+\s/.test(l) && /\bNC\b|North Carolina/i.test(l)) || '';
    locationName = lines.find((l) => l !== address) || '';
  }

  let contactName = '';
  let contactEmail = '';
  const orgCell = fieldCell($, 'Organizer');
  if (orgCell) {
    const lines = linesOf($, orgCell);
    contactEmail = lines.find((l) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(l)) || '';
    contactName = lines.find((l) => l !== contactEmail && !l.includes('@')) || '';
  }

  const out = [];
  $('#result_list tr.over').each((_, tr) => {
    const cells = $(tr).children('td');
    const slot = parseSlot($(cells[0]).text());
    if (!slot) return;
    const spots = cleanText($(cells[1]).text());
    const availability = /^\d+$/.test(spots) ? (Number(spots) > 0 ? 'open' : 'full') : 'full';
    out.push({
      adapter: 'cervis',
      title,
      description,
      start: toNyIso(slot.start),
      end: toNyIso(slot.end),
      allDay: false,
      address,
      locationName,
      contactName,
      contactEmail,
      contactPhone: '',
      signupUrl: pageUrl,
      sourceUrl: pageUrl,
      availability,
      availabilityText: spots,
      typeHint: '',
      relevance: null,
      price: null,
      notes: slot.label ? `Shift note from the organizer: ${slot.label}.` : '',
    });
  });
  return out;
}

export async function extract(source, ctx = {}) {
  const http = ctx.http || createHttp();
  const html = await http.crawl(source.url);
  return parseCervisDetail(html, source.url);
}
