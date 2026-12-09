#!/usr/bin/env node
/**
 * Build data/dss-offices-nc.json: all 100 county Departments of Social
 * Services, as the water-bill-help tier.
 *
 * Why this exists: the curated water bill help list has three rows statewide.
 * Three. For 97 of 100 counties the app's answer to "my water is about to be
 * shut off" was nothing at all, which is worse than an imperfect answer.
 *
 * County DSS is the real institutional front door for utility crisis
 * assistance in North Carolina. It is deliberately marked verified:false —
 * these rows render hollow; because the office is confirmed but the *water*
 * program is not. The federal water-specific program (LIHWAP) ended when its
 * funding lapsed in 2023. What remains varies by county and by funding year:
 * the Crisis Intervention Program is energy-focused, while county emergency
 * assistance funds often can cover water and sewer. That uncertainty belongs
 * in the popup copy, not hidden behind a confident pin.
 *
 * Source: NC DHHS local DSS directory (embedded JSON on the page)
 *   https://www.ncdhhs.gov/divisions/social-services/local-dss-directory
 *
 * Usage: node scripts/fetch-dss-offices.mjs
 *    or: npm run fetch-dss-offices
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildCensusBatchCsv,
  geocodeCensusBatch,
} from '../src/lib/census-batch.js';
import { geocodeWithNominatim } from '../src/lib/geocode-fallback.js';
import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';
import { applyPlacePins } from '../src/lib/place-pins.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'dss-offices-nc.json');
const HTML_CACHE = join(CACHE, 'ncdhhs-dss-directory.html');

const DIRECTORY_URL =
  'https://www.ncdhhs.gov/divisions/social-services/local-dss-directory';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC DSS offices)';

const SERVICE_NOTE =
  "County social services office. Ask about crisis or emergency assistance for a water or sewer bill; many counties can help, but what is funded changes by county and by year, and the federal water-specific program (LIHWAP) ended in 2023. Bring a shutoff notice if you have one. If this office can't help, call 2-1-1 for other options in your county.";

/**
 * @returns {Promise<string>}
 */
async function loadDirectoryHtml() {
  if (existsSync(HTML_CACHE)) {
    console.log('Using cached NC DHHS DSS directory HTML.');
    return readFileSync(HTML_CACHE, 'utf8');
  }
  console.log(`Fetching ${DIRECTORY_URL} ...`);
  const res = await fetch(DIRECTORY_URL, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`DSS directory HTTP ${res.status}`);
  const html = await res.text();
  writeFileSync(HTML_CACHE, html);
  return html;
}

/**
 * The page ships the directory as an HTML-escaped JSON array in an attribute.
 * @param {string} value
 * @returns {string}
 */
function unescapeHtml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/**
 * @param {string} value
 * @returns {string}
 */
function stripTags(value) {
  return unescapeHtml(value.replace(/<[^>]*>/g, '\n'))
    .replace(/\t/g, ' ')
    .replace(/[ ]{2,}/g, ' ');
}

/**
 * @param {string} html
 * @returns {{ county: string, url: string | null, address: string | null, phone: string | null }[]}
 */
function parseDirectory(html) {
  const unescaped = unescapeHtml(html);
  const match = unescaped.match(/\[\{"0":"1","county":"[^"]+".*?\}\]/s);
  if (!match) {
    throw new Error(
      'DSS directory JSON not found; the NC DHHS page layout likely changed.'
    );
  }

  /** @type {any[]} */
  const entries = JSON.parse(match[0].replace(/\\\//g, '/'));

  return entries.map((entry) => {
    const text = stripTags(String(entry.title || ''));

    // Address formatting is inconsistent across counties: suite lines, missing
    // commas before the city, and entries with no house number at all. Find the
    // line carrying the NC ZIP rather than trying to match a whole shape.
    const addressLine = text
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .find((line) => /NC\s*\d{5}/i.test(line) && !/^P\.?\s*O\.?\s*Box/i.test(line));

    const phoneMatch = text.match(/Phone:?\s*(\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})/i);

    return {
      county: String(entry.county || '').trim(),
      url: entry.url ? `https://www.ncdhhs.gov${entry.url}` : null,
      address: addressLine || null,
      phone: phoneMatch ? phoneMatch[1].trim() : null,
    };
  });
}

/**
 * Parse from the right, which is the only stable end of these strings:
 * ZIP, then NC, then the city as the final comma group, then the street —
 * suite numbers and directional suffixes included.
 *
 * When there is no comma before the city ("110 Jasper Bazemore Ave. Windsor"),
 * the city is left empty; the Census geocoder resolves street + ZIP on its own.
 *
 * @param {string} address
 * @returns {{ street: string, city: string, zip: string } | null}
 */
function splitAddress(address) {
  const zipMatch = address.match(/(\d{5})(?:-\d{4})?\s*$/);
  if (!zipMatch) return null;
  const zip = zipMatch[1];

  let rest = address
    .slice(0, zipMatch.index)
    .replace(/,?\s*(NC|North Carolina)\s*,?\s*$/i, '')
    .replace(/[,\s]+$/, '')
    .trim();
  if (!rest) return null;

  const lastComma = rest.lastIndexOf(',');
  if (lastComma === -1) return { street: rest, city: '', zip };

  const city = rest.slice(lastComma + 1).trim();
  const street = rest.slice(0, lastComma).trim();
  if (!street) return { street: city, city: '', zip };
  return { street, city, zip };
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const rows = parseDirectory(await loadDirectoryHtml());
  console.log(`Counties in directory: ${rows.length}`);

  const withAddress = rows.filter((r) => r.address && splitAddress(r.address));
  console.log(`With a parseable street address: ${withAddress.length}`);

  const batchRows = withAddress.map((r, i) => ({
    id: String(i + 1),
    ...splitAddress(r.address),
  }));

  console.log(`Geocoding ${batchRows.length} addresses...`);
  const coords = await geocodeCensusBatch(buildCensusBatchCsv(batchRows), {
    userAgent: USER_AGENT,
    cachePath: join(CACHE, 'dss-offices-census-batch-out.csv'),
  });

  const missed = batchRows
    .filter((r) => !coords.has(r.id))
    .map((r, idx) => ({
      id: r.id,
      address: `${r.street}, ${r.city}, NC ${r.zip}`,
    }));
  if (missed.length) {
    console.log(`Census missed ${missed.length}; retrying via Nominatim...`);
    const recovered = await geocodeWithNominatim(missed, {
      userAgent: USER_AGENT,
      label: 'DSS office',
    });
    for (const [id, hit] of recovered) coords.set(id, hit);
    console.log(`Recovered ${recovered.size} of ${missed.length}.`);
  }

  /** @type {object[]} */
  const sites = [];
  let geocodeFailed = 0;

  for (let i = 0; i < withAddress.length; i++) {
    const row = withAddress[i];
    const c = coords.get(String(i + 1));
    if (!c) {
      geocodeFailed += 1;
      continue;
    }
    sites.push(
      normalizeWaterResource({
        name: `${row.county} County Department of Social Services`,
        address: row.address,
        phone: row.phone,
        url: row.url,
        county: row.county,
        lat: c.lat,
        lng: c.lng,
        category: 'water',
        waterResourceType: WATER_RESOURCE_TYPES.bill_help,
        venueType: WATER_VENUE_TYPES.utility_program,
        // The office is real; the water program is not guaranteed.
        verified: false,
        accessType: 'County social services office',
        inferenceNote: SERVICE_NOTE,
        source: 'NC DHHS local DSS directory',
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('dss-offices-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`DSS offices: ${sites.length}`);
  console.log(`No parseable address: ${rows.length - withAddress.length}`);
  console.log(`Geocode failures: ${geocodeFailed}`);
  console.log(
    '\nMarked verified:false on purpose; the office is confirmed, water bill'
  );
  console.log('coverage is not. Popup copy says so and points to 2-1-1.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
