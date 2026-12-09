#!/usr/bin/env node
/**
 * Build data/extension-offices-nc.json: NC Cooperative Extension county
 * centers (100 counties + Eastern Band of Cherokee Indians).
 *
 * Source: NC State Extension "Our County Centers"
 *   https://www.ces.ncsu.edu/local-county-center/
 *
 * waterResourceType testing, venueType extension_office, verified true.
 * Services note: private well testing kits and well owner education.
 *
 * Usage: node scripts/fetch-extension-offices.mjs
 *    or: npm run fetch-extension-offices
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildCensusBatchCsv,
  geocodeCensusBatch,
  splitNcAddress,
} from '../src/lib/census-batch.js';
import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';
import { applyPlacePins } from '../src/lib/place-pins.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'extension-offices-nc.json');
const HTML_CACHE_PATH = join(CACHE, 'extension-county-centers.html');
const BATCH_IN_PATH = join(CACHE, 'extension-offices-census-batch-in.csv');
const BATCH_OUT_PATH = join(CACHE, 'extension-offices-census-batch-out.csv');

const DIRECTORY_URL = 'https://www.ces.ncsu.edu/local-county-center/';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC extension offices)';

const SERVICES =
  'Private well water testing kits and well owner education through NC Cooperative Extension.';

/**
 * @param {string} text
 * @returns {string}
 */
function decodeEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

/**
 * @param {string} phone
 * @returns {string | null}
 */
function normalizePhone(phone) {
  if (!phone) return null;
  const digits = String(phone).replace(/[^\d]/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    return `${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  const trimmed = String(phone).trim();
  return trimmed || null;
}

/**
 * @param {string} name
 * @returns {string | null}
 */
function countyFromCenterName(name) {
  if (!name) return null;
  if (/^EBCI\b/i.test(name) || /Eastern Band/i.test(name)) {
    return 'Eastern Band of Cherokee Indians';
  }
  return name
    .replace(/\s+County\s+Center\s*$/i, '')
    .replace(/\s+Center\s*$/i, '')
    .trim() || null;
}

/**
 * @param {string} html
 * @returns {object[]}
 */
function parseCountyCentersHtml(html) {
  const tableMatch = html.match(/<table[\s\S]*?<\/table>/i);
  if (!tableMatch) {
    throw new Error('Extension county centers HTML has no <table>');
  }

  /** @type {object[]} */
  const out = [];
  for (const tr of tableMatch[0].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(
      (m) => {
        const raw = m[1];
        const hrefMatch = raw.match(/href="([^"]+)"/i);
        return {
          text: decodeEntities(raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')),
          href: hrefMatch ? decodeEntities(hrefMatch[1]) : null,
        };
      }
    );
    if (cells.length < 4) continue;
    if (/^county$/i.test(cells[0].text)) continue;

    const name = cells[0].text;
    if (!name || !/Center/i.test(name)) continue;

    const phone =
      normalizePhone(cells[2].text) ||
      (cells[2].href && cells[2].href.startsWith('tel:')
        ? normalizePhone(cells[2].href.replace(/^tel:/i, ''))
        : null);

    const address = cells[3].text || null;
    const url =
      cells[0].href && !cells[0].href.startsWith('tel:')
        ? cells[0].href
        : null;

    out.push({
      name,
      address,
      phone,
      county: countyFromCenterName(name),
      url,
      services: SERVICES,
    });
  }
  return out;
}

/**
 * @param {object[]} parsed
 * @returns {{ batchRows: object[], idToIndex: Map<string, number> }}
 */
function buildGeocodeInputs(parsed) {
  /** @type {object[]} */
  const batchRows = [];
  /** @type {Map<string, number>} */
  const idToIndex = new Map();

  parsed.forEach((row, index) => {
    const parts = splitNcAddress(row.address || '');
    if (!parts) return;
    const id = String(index + 1);
    batchRows.push({
      id,
      street: parts.street,
      city: parts.city,
      state: 'NC',
      zip: parts.zip,
    });
    idToIndex.set(id, index);
  });

  return { batchRows, idToIndex };
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  let html;
  if (existsSync(HTML_CACHE_PATH)) {
    console.log(`  cache hit: ${HTML_CACHE_PATH}`);
    html = readFileSync(HTML_CACHE_PATH, 'utf8');
  } else {
    console.log(`Fetching Extension county centers: ${DIRECTORY_URL}`);
    const res = await fetch(DIRECTORY_URL, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    });
    if (!res.ok) {
      throw new Error(
        `Extension directory unreachable: HTTP ${res.status} (${DIRECTORY_URL})`
      );
    }
    html = await res.text();
    writeFileSync(HTML_CACHE_PATH, html);
    console.log(`  wrote ${HTML_CACHE_PATH}`);
  }

  const parsed = parseCountyCentersHtml(html);
  console.log(`Parsed ${parsed.length} Extension centers from ${DIRECTORY_URL}`);

  const { batchRows, idToIndex } = buildGeocodeInputs(parsed);
  console.log(`Geocoding ${batchRows.length} addresses via Census addressbatch`);

  const csvBody = buildCensusBatchCsv(batchRows);
  writeFileSync(BATCH_IN_PATH, csvBody);

  const geoMap = await geocodeCensusBatch(csvBody, {
    userAgent: USER_AGENT,
    cachePath: BATCH_OUT_PATH,
  });

  let geocodeFailures = 0;
  /** @type {object[]} */
  const sites = parsed.map((row, index) => {
    const id = String(index + 1);
    const coords = geoMap.get(id) || null;
    if (!coords) geocodeFailures += 1;
    return normalizeWaterResource({
      name: row.name,
      address: row.address,
      phone: row.phone,
      county: row.county,
      url: row.url,
      services: row.services,
      lat: coords ? coords.lat : null,
      lng: coords ? coords.lng : null,
      category: 'water',
      waterResourceType: WATER_RESOURCE_TYPES.testing,
      venueType: WATER_VENUE_TYPES.extension_office,
      verified: true,
      source: 'NC State Extension county centers directory',
    });
  });

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('extension-offices-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  const mappable = sites.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)
  ).length;

  console.log(`Wrote ${OUT_PATH}`);
  console.log(`  rows: ${sites.length}`);
  console.log(`  mappable: ${mappable}`);
  console.log(`  geocode failures: ${geocodeFailures}`);
  console.log(`  source URL: ${DIRECTORY_URL}`);
  console.log(`  batch ids prepared: ${idToIndex.size}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
