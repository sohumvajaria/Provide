#!/usr/bin/env node
/**
 * Build data/health-departments-nc.json: North Carolina local health
 * departments, from the NC DHHS Division of Public Health directory.
 *
 * Local health departments are the public safety net most people don't know
 * they can use: immunizations, communicable disease and STI testing, TB
 * services, family planning, and maternal and child health, usually on a
 * sliding scale or free. Several are also WIC agencies, which already appear
 * on the food dashboard; the same building serving two different needs.
 *
 * The directory is a plain HTML table (County | Address | Phone), which is
 * parsed directly rather than pattern-matched out of prose. Addresses are
 * geocoded through the Census batch geocoder.
 *
 * Source: NC DHHS Division of Public Health — Find Your Local Health Department
 *   https://www.dph.ncdhhs.gov/contact/LHD
 *
 * Usage: node scripts/fetch-health-departments.mjs
 *    or: npm run fetch-health-departments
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
  HEALTH_RESOURCE_TYPES,
  HEALTH_VENUE_TYPES,
  normalizeHealthResource,
} from '../src/lib/health-resources.js';
import { applyPlacePins } from '../src/lib/place-pins.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'health-departments-nc.json');
const HTML_CACHE = join(CACHE, 'ncdhhs-local-health-departments.html');

const DIRECTORY_URL = 'https://www.dph.ncdhhs.gov/contact/LHD';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC health departments)';

const SERVICE_NOTE =
  'Local health department. Immunizations, communicable disease and STI testing, family planning, and maternal and child health are typically offered on a sliding scale or at no cost, whether or not you have insurance. Call for current clinic hours.';

/**
 * @returns {Promise<string>}
 */
async function loadDirectoryHtml() {
  if (existsSync(HTML_CACHE)) {
    console.log('Using cached NC DHHS directory HTML.');
    return readFileSync(HTML_CACHE, 'utf8');
  }
  console.log(`Fetching ${DIRECTORY_URL} ...`);
  const res = await fetch(DIRECTORY_URL, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`Directory HTTP ${res.status}`);
  const html = await res.text();
  writeFileSync(HTML_CACHE, html);
  return html;
}

/**
 * @param {string} value
 * @returns {string}
 */
function stripTags(value) {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parse the County | Address | Phone table.
 * @param {string} html
 * @returns {{ county: string, url: string | null, address: string, phone: string | null }[]}
 */
function parseDirectory(html) {
  /** @type {{ county: string, url: string | null, address: string, phone: string | null }[]} */
  const rows = [];
  const rowRe = /<tr>\s*<td>(.*?)<\/td>\s*<td>(.*?)<\/td>\s*<td>(.*?)<\/td>\s*<\/tr>/gis;
  let m;
  while ((m = rowRe.exec(html)) !== null) {
    const countyCell = m[1];
    const county = stripTags(countyCell);
    if (!county || /^county$/i.test(county)) continue;

    const address = stripTags(m[2]);
    // Require a real NC street address; the table has no partial rows, but a
    // layout change shouldn't silently produce junk coordinates.
    if (!/,\s*NC\s*\d{5}/i.test(address)) continue;

    const urlMatch = countyCell.match(/href="([^"]+)"/i);
    const phone = stripTags(m[3]) || null;

    rows.push({
      county,
      url: urlMatch ? urlMatch[1] : null,
      address,
      phone,
    });
  }
  return rows;
}

/**
 * "319 N. Graham-Hopedale Road, Burlington, NC 27217" -> parts
 * @param {string} address
 * @returns {{ street: string, city: string, zip: string } | null}
 */
function splitAddress(address) {
  const m = address.match(/^(.+?),\s*([A-Za-z .'-]+),\s*NC\s*(\d{5})/i);
  if (!m) return null;
  return { street: m[1].trim(), city: m[2].trim(), zip: m[3] };
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const rows = parseDirectory(await loadDirectoryHtml());
  console.log(`Parsed ${rows.length} local health department rows.`);
  if (!rows.length) {
    throw new Error(
      'Directory parsed to zero rows; the NC DHHS page layout likely changed.'
    );
  }

  const batchRows = [];
  const parsedIdx = [];
  let unparsedAddress = 0;
  for (let i = 0; i < rows.length; i++) {
    const parts = splitAddress(rows[i].address);
    if (!parts) {
      unparsedAddress += 1;
      continue;
    }
    batchRows.push({ id: String(i + 1), ...parts });
    parsedIdx.push(i);
  }

  console.log(`Geocoding ${batchRows.length} addresses...`);
  const coords = await geocodeCensusBatch(buildCensusBatchCsv(batchRows), {
    userAgent: USER_AGENT,
    cachePath: join(CACHE, 'health-departments-census-batch-out.csv'),
  });

  // Census misses ~10% of these; a county with no pin reads as a county with
  // no health department, so the misses get a second pass.
  const missed = parsedIdx
    .filter((i) => !coords.get(String(i + 1)))
    .map((i) => ({ id: String(i + 1), address: rows[i].address }));
  if (missed.length) {
    console.log(`Census missed ${missed.length}; retrying via Nominatim...`);
    const recovered = await geocodeWithNominatim(missed, {
      userAgent: USER_AGENT,
      label: 'health dept',
    });
    for (const [id, hit] of recovered) coords.set(id, hit);
    console.log(`Recovered ${recovered.size} of ${missed.length}.`);
  }

  /** @type {object[]} */
  const sites = [];
  let geocodeFailed = 0;

  for (const i of parsedIdx) {
    const row = rows[i];
    const c = coords.get(String(i + 1));
    if (!c) {
      geocodeFailed += 1;
      continue;
    }
    sites.push(
      normalizeHealthResource({
        name: `${row.county} County Health Department`,
        address: row.address,
        phone: row.phone,
        url: row.url,
        county: `${row.county} County`,
        lat: c.lat,
        lng: c.lng,
        healthResourceType: HEALTH_RESOURCE_TYPES.health_dept,
        venueType: HEALTH_VENUE_TYPES.government,
        verified: true,
        serviceNote: SERVICE_NOTE,
        source: 'NC DHHS Division of Public Health local health department directory',
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('health-departments-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`Health departments: ${sites.length}`);
  console.log(`Address unparsed:   ${unparsedAddress}`);
  console.log(`Geocode failures:   ${geocodeFailed}`);
  const counties = new Set(sites.map((s) => s.county));
  console.log(`Counties covered:   ${counties.size}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
