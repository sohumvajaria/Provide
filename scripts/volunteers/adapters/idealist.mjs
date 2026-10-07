/**
 * Idealist city volunteer listings. The city pages are server-rendered HTML
 * (no __NEXT_DATA__ on the list). Each card has a title, org, and location
 * chip. A detail page is opened only when the card has no street address and
 * no schedule. List HTML is cached for 24 hours.
 */
import * as cheerio from 'cheerio';
import { cleanText, createHttp } from '../lib.mjs';
import { addressFromHtml, dayRangeShifts } from './html-llm.mjs';
import { cacheRead, cacheWrite } from '../verify-org.mjs';
import { missionBlock } from '../validate.mjs';

export const IDEALIST_CITIES = [
  'charlotte-nc',
  'raleigh-nc',
  'durham-nc',
  'greensboro-nc',
  'winston-salem-nc',
  'fayetteville-nc',
  'wilmington-nc',
  'asheville-nc',
  'cary-nc',
  'chapel-hill-nc',
  'high-point-nc',
  'concord-nc',
  'gastonia-nc',
  'greenville-nc',
  'hickory-nc',
  'boone-nc',
];

export const MAX_PAGES_PER_CITY = 2;
export const MAX_DETAILS = 10;
const LIST_TTL_MS = 86400000;

export function cityUrl(slug, page = 1) {
  const url = new URL(`https://www.idealist.org/en/volunteer-in-${slug}`);
  if (page > 1) url.searchParams.set('page', String(page));
  return url.href;
}

/** Cards on one city page. */
export function parseIdealistList(html, pageUrl) {
  const $ = cheerio.load(html);
  const cards = [];
  $('a[href*="/volunteer-opportunity/"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (!/\/volunteer-opportunity\/[a-z0-9-]{8,}/i.test(href)) return;
    const title = cleanText($(el).find('[data-qa-id="search-result-link"]').first().text());
    const orgName = cleanText($(el).find('h4').first().text());
    if (!title || !orgName) return;
    const chips = $(el)
      .find('span')
      .toArray()
      .map((s) => cleanText($(s).text()))
      .filter((t) => t && t !== title && t !== orgName);
    let url;
    try {
      url = new URL(href, pageUrl).href;
    } catch {
      return;
    }
    cards.push({
      title,
      orgName,
      url,
      chips,
      remote: chips.some((c) => /^remote$/i.test(c)),
      location: chips.find((c) => /,?\s*(NC|North Carolina)\b/i.test(c) || /,\s*[A-Z]{2}$/.test(c)) || '',
      summary: cleanText($(el).find('[data-qa-id="ai-summary"]').text()),
    });
  });
  const seen = new Set();
  return cards.filter((c) => (seen.has(c.url) ? false : seen.add(c.url)));
}

/** Detail page: title, first NC address, and any weekday time line. */
export function parseIdealistDetail(html, pageUrl) {
  const $ = cheerio.load(html);
  const title = cleanText($('h1').first().text());
  const text = cleanText($('body').text());
  const address = addressFromHtml(html);
  const when = text.match(/\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b.{0,80}?\d{1,2}(?::\d{2})?\s*(?:a\.m\.|p\.m\.|am|pm)\s+to\s+\d{1,2}(?::\d{2})?\s*(?:a\.m\.|p\.m\.|am|pm)/i);
  return { title, address, schedule: when ? cleanText(when[0]) : '', url: pageUrl, text: text.slice(0, 1500) };
}

function listingItem(card, extra = {}) {
  const place = extra.address || '';
  return {
    adapter: 'idealist',
    title: card.title,
    description: card.summary || card.title,
    start: null,
    end: null,
    allDay: false,
    ongoing: !extra.schedule,
    address: place,
    locationName: card.location,
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    signupUrl: extra.website || card.url,
    sourceUrl: card.url,
    orgName: card.orgName,
    availability: 'unknown',
    typeHint: '',
    relevance: null,
    price: null,
    notes: [card.location, extra.schedule].filter(Boolean).join('. '),
    orgCity: (card.location.match(/([A-Za-z .'-]+),\s*NC\b/i) || [])[1] || '',
  };
}

export async function extract(source, ctx = {}) {
  const http = ctx.http || createHttp({ log: ctx.log });
  const log = ctx.log || (() => {});
  const now = ctx.now || new Date();
  const cacheDir = ctx.cacheDir;
  const cities = source.cities || IDEALIST_CITIES;
  const cards = [];
  for (const slug of cities) {
    for (let page = 1; page <= (source.maxPages || MAX_PAGES_PER_CITY); page += 1) {
      const url = cityUrl(slug, page);
      let html = cacheDir ? cacheRead(cacheDir, `idealist:${url}`, now, LIST_TTL_MS) : null;
      if (!html) {
        try {
          html = await http.crawl(url);
        } catch (err) {
          log(`  ${url}: ${err.message}`);
          break;
        }
        if (cacheDir) cacheWrite(cacheDir, `idealist:${url}`, html, now);
      }
      const found = parseIdealistList(html, url);
      if (!found.length) break;
      cards.push(...found);
    }
  }
  const seen = new Set();
  const unique = cards.filter((c) => (seen.has(c.url) ? false : seen.add(c.url)));
  log(`  ${unique.length} Idealist card(s)`);
  const out = [];
  let details = 0;
  for (const card of unique) {
    const block = missionBlock(`${card.title} ${card.orgName} ${card.summary} ${card.chips.join(' ')}`);
    if (card.remote || block) {
      ctx.onDropped?.({ title: card.title, reason: card.remote ? 'remote or virtual role' : block });
      continue;
    }
    if (!/,\s*NC\b|North Carolina/i.test(`${card.location} ${card.title}`)) {
      ctx.onDropped?.({ title: card.title, reason: 'not an NC listing' });
      continue;
    }
    const listedStreet = card.chips.find((c) => /^\d{1,6}\s+\S/.test(c) && /\bNC\b|North Carolina/i.test(c)) || '';
    const listedSchedule = card.chips.find((c) => /\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.test(c) && /\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)/i.test(c)) || '';
    let address = listedStreet;
    let schedule = listedSchedule;
    let website = '';
    if ((!address || !schedule) && details < (source.maxDetails || MAX_DETAILS)) {
      details += 1;
      try {
        const detail = parseIdealistDetail(await http.crawl(card.url), card.url);
        address = address || detail.address;
        schedule = schedule || detail.schedule;
      } catch (err) {
        ctx.onDropped?.({ title: card.title, reason: `detail GET failed: ${err.message}` });
        continue;
      }
    }
    if (schedule) {
      const expanded = dayRangeShifts(
        [card.title, card.summary, schedule].filter(Boolean).join('\n'),
        { orgName: card.orgName, url: card.url, defaultType: source.defaultType || '' },
        now
      );
      if (expanded.length) {
        for (const row of expanded) {
          row.adapter = 'idealist';
          row.orgName = card.orgName;
          row.sourceUrl = card.url;
          row.signupUrl = website || card.url;
          if (address) row.address = address;
          out.push(row);
        }
        continue;
      }
    }
    out.push(listingItem(card, { address, schedule, website }));
  }
  return out;
}
