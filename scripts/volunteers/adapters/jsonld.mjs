/**
 * schema.org Event objects embedded as <script type="application/ld+json">.
 */
import * as cheerio from 'cheerio';
import { cleanText, createHttp, parseDateTime, toNyIso, truncate } from '../lib.mjs';

function* walk(node) {
  if (Array.isArray(node)) {
    for (const n of node) yield* walk(n);
    return;
  }
  if (!node || typeof node !== 'object') return;
  yield node;
  if (node['@graph']) yield* walk(node['@graph']);
}

function isEvent(node) {
  const types = [].concat(node['@type'] || []);
  return types.some((t) => /Event$/.test(String(t)));
}

function addressOf(location) {
  const loc = [].concat(location || [])[0];
  if (!loc) return { address: '', locationName: '' };
  if (typeof loc === 'string') return { address: cleanText(loc), locationName: '' };
  const a = loc.address;
  let address = '';
  if (typeof a === 'string') address = a;
  else if (a && typeof a === 'object') {
    const region = [a.addressRegion, a.postalCode].filter(Boolean).join(' ');
    address = [a.streetAddress, a.addressLocality, region].filter(Boolean).join(', ');
  }
  return { address: cleanText(address), locationName: cleanText(loc.name || '') };
}

function priceOf(offers) {
  const prices = [].concat(offers || []).map((o) => Number(o?.price)).filter(Number.isFinite);
  return prices.length ? Math.max(...prices) : null;
}

function isDateOnly(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

/** Pure parser over page HTML. */
export function parseJsonLd(html, source) {
  const $ = cheerio.load(html);
  const out = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    let data;
    try {
      data = JSON.parse($(el).contents().text());
    } catch {
      return;
    }
    for (const node of walk(data)) {
      if (!isEvent(node)) continue;
      if (/Cancelled|Postponed/i.test(String(node.eventStatus || ''))) continue;
      const allDay = isDateOnly(node.startDate);
      const start = allDay ? null : parseDateTime(node.startDate);
      const end = allDay ? null : parseDateTime(node.endDate);
      const organizer = [].concat(node.organizer || [])[0] || {};
      const { address, locationName } = addressOf(node.location);
      out.push({
        adapter: 'jsonld',
        title: cleanText(node.name),
        description: truncate(cleanText(String(node.description || '').replace(/<[^>]+>/g, ' ')), 480),
        start: start ? toNyIso(start) : null,
        end: end ? toNyIso(end) : null,
        allDay,
        address,
        locationName,
        contactName: cleanText(typeof organizer === 'string' ? organizer : organizer.name || ''),
        contactEmail: cleanText(organizer.email || '').replace(/^mailto:/i, ''),
        contactPhone: cleanText(organizer.telephone || ''),
        signupUrl: cleanText(node.url || ''),
        sourceUrl: source.url,
        availability: /SoldOut/i.test(JSON.stringify(node.offers || '')) ? 'full' : 'unknown',
        typeHint: '',
        relevance: null,
        price: priceOf(node.offers),
        notes: '',
      });
    }
  });
  return out;
}

export async function extract(source, ctx = {}) {
  const http = ctx.http || createHttp();
  const html = await http.crawl(source.url);
  return parseJsonLd(html, source);
}
