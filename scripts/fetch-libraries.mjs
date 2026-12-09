#!/usr/bin/env node
/**
 * Fetch NC public library branches from the State Library of North Carolina
 * directory and write data/libraries-nc.json.
 *
 * Source: https://library.nc.gov/nc-libraries/library-directory
 * (State Library of North Carolina / NCDCR)
 *
 * Honesty: the directory asserts branches exist and are public. It does NOT
 * assert drinking fountains. Every record sets verified false and carries
 * inferenceNote for Explorer popup copy.
 *
 * Usage: node scripts/fetch-libraries.mjs
 *    or: npm run fetch-libraries
 *
 * Raw HTML is cached under data/.cache/ for cheap reruns. Geocode via Census
 * locations/addressbatch.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';
import { applyPlacePins } from '../src/lib/place-pins.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'libraries-nc.json');
const HTML_CACHE_PATH = join(CACHE, 'state-library-directory.html');
const BATCH_IN_PATH = join(CACHE, 'libraries-census-batch-in.csv');
const BATCH_OUT_PATH = join(CACHE, 'libraries-census-batch-out.csv');

const DIRECTORY_URL = 'https://library.nc.gov/nc-libraries/library-directory';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC libraries)';

/** Exact string required for Explorer popup honesty (Prompt 13). */
const INFERENCE_NOTE =
  "Public building - drinking water typically available during open hours. Isn't individually verified.";

const CENSUS_BATCH_URL =
  'https://geocoding.geo.census.gov/geocoder/locations/addressbatch';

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
 * @param {string} html
 * @returns {object[]}
 */
function parseDirectoryHtml(html) {
  const tableMatch = html.match(/<table[\s\S]*?<\/table>/i);
  if (!tableMatch) {
    throw new Error('Library directory HTML has no <table>');
  }
  const table = tableMatch[0];
  /** @type {object[]} */
  const out = [];

  for (const tr of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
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
    if (cells.length < 8) continue;
    if (/^branch name$/i.test(cells[0].text)) continue;

    const libraryType = cells[2].text;
    if (!/^Public$/i.test(libraryType)) continue;

    const name = cells[0].text;
    if (!name) continue;
    // Bookmobiles / mobile libraries are not buildings; inferenceNote assumes
    // a public building with typical indoor water access.
    if (/bookmobile|mobile library/i.test(name)) continue;

    const street = cells[4].text || null;
    const city = cells[5].text || null;
    const zip = cells[6].text || null;
    const addressParts = [street, city, zip ? `NC ${zip}` : 'NC'].filter(
      Boolean
    );
    const address = addressParts.length ? addressParts.join(', ') : null;

    out.push({
      name,
      system: cells[1].text || null,
      address,
      street,
      city,
      zip,
      phone: cells[7].text || null,
      county: cells[3].text || null,
      url: cells[1].href || null,
      hoursUrl: null,
    });
  }

  return out;
}

/**
 * @param {object[]} rows
 * @returns {string}
 */
function buildCensusBatchCsv(rows) {
  const lines = rows.map((row, i) => {
    const id = String(i + 1);
    const street = (row.street || '').replace(/"/g, '""');
    const city = (row.city || '').replace(/"/g, '""');
    const zip = (row.zip || '').replace(/"/g, '""');
    return `${id},"${street}","${city}","NC","${zip}"`;
  });
  return `${lines.join('\n')}\n`;
}

/**
 * Parse Census addressbatch CSV. Columns:
 * id, input, match, matchType, matchedAddress, "lng,lat", tiger, side
 * @param {string} csvText
 * @returns {Map<string, { lat: number, lng: number }>}
 */
function parseCensusBatchResult(csvText) {
  /** @type {Map<string, { lat: number, lng: number }>} */
  const map = new Map();
  const lines = csvText.split(/\r?\n/).filter((line) => line.trim());
  for (const line of lines) {
    // CSV with quoted fields; split carefully
    const fields = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQ = !inQ;
        }
        continue;
      }
      if (ch === ',' && !inQ) {
        fields.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
    fields.push(cur);

    const id = fields[0];
    const matchStatus = fields[2];
    const coordField = fields[5] || '';
    if (!id || !/^Match$/i.test(matchStatus || '')) continue;
    const parts = coordField.split(',');
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    map.set(id, { lat, lng });
  }
  return map;
}

/**
 * @param {string} csvBody
 * @returns {Promise<string>}
 */
async function geocodeCensusBatch(csvBody) {
  writeFileSync(BATCH_IN_PATH, csvBody);
  const form = new FormData();
  form.append(
    'addressFile',
    new Blob([csvBody], { type: 'text/csv' }),
    'libraries-nc.csv'
  );
  form.append('benchmark', 'Public_AR_Current');

  const res = await fetch(CENSUS_BATCH_URL, {
    method: 'POST',
    headers: { 'User-Agent': USER_AGENT },
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Census addressbatch HTTP ${res.status}`);
  }
  const text = await res.text();
  writeFileSync(BATCH_OUT_PATH, text);
  return text;
}

/**
 * @param {object[]} sites
 * @param {string} field
 * @returns {number}
 */
function missingShare(sites, field) {
  if (!sites.length) return 0;
  const missing = sites.filter((s) => {
    const v = s[field];
    return v == null || v === '';
  }).length;
  return missing / sites.length;
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  let html;
  if (existsSync(HTML_CACHE_PATH)) {
    console.log(`  cache hit: ${HTML_CACHE_PATH}`);
    html = readFileSync(HTML_CACHE_PATH, 'utf8');
  } else {
    console.log(`Fetching library directory: ${DIRECTORY_URL}`);
    const res = await fetch(DIRECTORY_URL, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    });
    if (!res.ok) {
      throw new Error(
        `State Library directory unreachable: HTTP ${res.status} (${DIRECTORY_URL})`
      );
    }
    html = await res.text();
    writeFileSync(HTML_CACHE_PATH, html);
    console.log(`  wrote ${HTML_CACHE_PATH}`);
  }

  const parsed = parseDirectoryHtml(html);
  console.log(
    `Parsed ${parsed.length} public library branches (bookmobiles/mobiles excluded)`
  );
  if (parsed.length < 200) {
    throw new Error(
      `Expected ~380 public branches; got ${parsed.length}. Directory parse incomplete.`
    );
  }

  console.log('Geocoding via Census addressbatch...');
  const batchCsv = buildCensusBatchCsv(parsed);
  const batchOut = await geocodeCensusBatch(batchCsv);
  const coordsById = parseCensusBatchResult(batchOut);

  /** @type {object[]} */
  const sites = [];
  let geocodeFailed = 0;

  for (let i = 0; i < parsed.length; i++) {
    const row = parsed[i];
    const coords = coordsById.get(String(i + 1));
    let lat = null;
    let lng = null;
    if (coords) {
      lat = coords.lat;
      lng = coords.lng;
    } else {
      geocodeFailed += 1;
    }

    sites.push(
      normalizeWaterResource({
        name: row.name,
        system: row.system,
        address: row.address,
        phone: row.phone,
        county: row.county,
        url: row.url,
        hoursUrl: row.hoursUrl,
        lat,
        lng,
        category: 'water',
        waterResourceType: WATER_RESOURCE_TYPES.fixture,
        venueType: WATER_VENUE_TYPES.library,
        verified: false,
        inferenceNote: INFERENCE_NOTE,
        source: 'State Library of North Carolina public library directory',
      })
    );
  }

  // Drop geocode helper-only fields already flattened into address
  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('libraries-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  const systems = new Set(sites.map((s) => s.system).filter(Boolean));
  const counties = new Set(sites.map((s) => s.county).filter(Boolean));
  const placeable = sites.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)
  ).length;

  console.log(`✓ Wrote ${OUT_PATH}`);
  console.log(`Total branches: ${sites.length}`);
  console.log(`Systems covered: ${systems.size}`);
  console.log(`Counties covered: ${counties.size}`);
  console.log(`Placeable (with coords): ${placeable}`);
  console.log(`Geocode failures: ${geocodeFailed}`);

  if (counties.size < 90) {
    console.log(
      `FLAG: only ${counties.size} of 100 counties have at least one branch (expected >= 90). Directory pull may be incomplete.`
    );
  }

  for (const field of ['phone', 'url', 'address', 'county', 'inferenceNote']) {
    const share = missingShare(sites, field);
    if (share > 0.1) {
      console.log(
        `Missing ${field} on ${(share * 100).toFixed(1)}% of rows (${Math.round(share * sites.length)} / ${sites.length})`
      );
    }
  }

  const withoutNote = sites.filter((s) => s.inferenceNote !== INFERENCE_NOTE);
  if (withoutNote.length) {
    throw new Error(
      `${withoutNote.length} rows missing exact inferenceNote string`
    );
  }
  const verifiedTrue = sites.filter((s) => s.verified === true);
  if (verifiedTrue.length) {
    throw new Error(`${verifiedTrue.length} library rows have verified true`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
