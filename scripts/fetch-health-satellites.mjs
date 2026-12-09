#!/usr/bin/env node
/**
 * Build data/health-satellites-nc.json: county health department satellite /
 * branch clinic locations beyond the 100 main offices in well-testing-nc.json.
 *
 * There is no statewide satellite directory. This script:
 *   1) Parses the DPH LHD page for counties that list a second clinic address
 *   2) Scrapes a curated set of large-county HHS "locations" pages that publish
 *      multiple sites
 * and dedupes against well-testing-nc.json by normalized address.
 *
 * waterResourceType testing, venueType health_dept, verified true.
 *
 * Usage: node scripts/fetch-health-satellites.mjs
 *    or: npm run fetch-health-satellites
 */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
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
const OUT_PATH = join(DATA, 'health-satellites-nc.json');
const WELL_TESTING_PATH = join(DATA, 'well-testing-nc.json');
const LHD_URL = 'https://www.dph.ncdhhs.gov/contact/LHD';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC health satellites)';

/**
 * Curated large-county location directories (authoritative county sites only).
 * Counties not listed here are reported as skipped; no statewide satellite list.
 * @type {{ county: string, operator: string, url: string }[]}
 */
const COUNTY_LOCATION_PAGES = [
  {
    county: 'Wake',
    operator: 'Wake County Health & Human Services',
    url: 'https://www.wake.gov/departments-government/health-human-services/health-human-services-locations',
  },
  {
    county: 'Mecklenburg',
    operator: 'Mecklenburg County Public Health',
    url: 'https://www.mecknc.gov/HealthDepartment/Pages/Locations.aspx',
  },
  {
    county: 'Guilford',
    operator: 'Guilford County Public Health',
    url: 'https://www.guilfordcountync.gov/our-county/human-services/public-health/locations',
  },
  {
    county: 'Durham',
    operator: 'Durham County Public Health',
    url: 'https://www.dconc.gov/county-departments/departments-a-e/public-health/locations',
  },
  {
    county: 'Forsyth',
    operator: 'Forsyth County Department of Public Health',
    url: 'https://www.forsyth.cc/PublicHealth/locations.aspx',
  },
];

/**
 * @param {string} address
 * @returns {string}
 */
function normalizeAddressKey(address) {
  return String(address || '')
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/,/g, ' ')
    .replace(/\bstreet\b/g, 'st')
    .replace(/\broad\b/g, 'rd')
    .replace(/\bavenue\b/g, 'ave')
    .replace(/\bdrive\b/g, 'dr')
    .replace(/\bboulevard\b/g, 'blvd')
    .replace(/\blane\b/g, 'ln')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} html
 * @returns {{ county: string, addresses: string[], phone: string | null }[]}
 */
function parseLhdSecondaryAddresses(html) {
  /** @type {{ county: string, addresses: string[], phone: string | null }[]} */
  const out = [];
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(
      (m) =>
        m[1]
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
    );
    if (cells.length < 2) continue;
    const county = cells[0];
    if (!county || /^county$/i.test(county)) continue;
    const addressCell = cells[1] || '';
    // Secondary clinic hints often appear in parentheses on the LHD table.
    const paren = [
      ...addressCell.matchAll(/\(([^)]*\d{5}[^)]*)\)/g),
    ].map((m) => m[1].trim());
    const phone = cells[2] || null;
    if (paren.length) {
      out.push({
        county,
        addresses: paren.map((a) =>
          /NC/i.test(a) ? a : `${a.replace(/,\s*$/, '')}`
        ),
        phone,
      });
    }
  }
  return out;
}

/**
 * Very conservative extraction of "Name + street address" blocks from HHS pages.
 * @param {string} html
 * @param {string} county
 * @param {string} operator
 * @returns {object[]}
 */
function extractLocationCards(html, county, operator) {
  /** @type {object[]} */
  const found = [];
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\u003C\/?span\u003E/gi, ' ')
    .replace(/\\u003C[^]*?\\u003E/g, ' ');

  const addrRe =
    /(\d{1,5}\s+[A-Za-z0-9 .#'-]+(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Drive|Dr\.?|Blvd\.?|Boulevard|Lane|Ln\.?|Way|Parkway|Pkwy\.?)[^,\n]{0,40}),?\s*([A-Za-z .'-]+),\s*NC\s*(\d{5})/gi;
  const seen = new Set();
  let m;
  while ((m = addrRe.exec(text)) !== null) {
    const address = `${m[1].trim()}, ${m[2].trim()}, NC ${m[3]}`;
    const key = normalizeAddressKey(address);
    if (seen.has(key)) continue;
    seen.add(key);
    // Look backward for a nearby name-ish line
    const before = text.slice(Math.max(0, m.index - 200), m.index);
    const nameLine = before
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .pop();
    const name =
      nameLine && nameLine.length < 80 && !/^\d/.test(nameLine)
        ? nameLine
        : `${county} County Health satellite`;
    found.push({
      name,
      address,
      phone: null,
      county,
      operator,
      url: null,
    });
  }
  return found;
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  if (!existsSync(WELL_TESTING_PATH)) {
    throw new Error(`Missing ${WELL_TESTING_PATH} — run fetch-well-testing first`);
  }
  const mains = JSON.parse(readFileSync(WELL_TESTING_PATH, 'utf8'));
  const mainKeys = new Set(
    mains.map((r) => normalizeAddressKey(r.address)).filter(Boolean)
  );
  console.log(`Main well-testing offices: ${mains.length}`);

  /** @type {object[]} */
  const candidates = [];
  /** @type {string[]} */
  const coverage = [];
  /** @type {string[]} */
  const skipped = [];

  // --- Source 1: DPH LHD secondary parenthetical addresses ---
  console.log(`Fetching LHD directory: ${LHD_URL}`);
  const lhdRes = await fetch(LHD_URL, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
  });
  if (!lhdRes.ok) {
    throw new Error(`LHD directory HTTP ${lhdRes.status}`);
  }
  const lhdHtml = await lhdRes.text();
  writeFileSync(join(CACHE, 'lhd-directory.html'), lhdHtml);
  const secondary = parseLhdSecondaryAddresses(lhdHtml);
  coverage.push(
    `DPH LHD page: ${secondary.length} counties with parenthetical secondary address text`
  );
  for (const row of secondary) {
    for (const address of row.addresses) {
      candidates.push({
        name: `${row.county} County Health Department (clinic)`,
        address: /NC/i.test(address)
          ? address
          : `${address}, NC`,
        phone: row.phone,
        county: row.county,
        operator: `${row.county} County Health Department`,
        url: LHD_URL,
        sourceDetail: 'DPH LHD secondary address',
      });
    }
  }

  // --- Source 2: curated large-county location pages ---
  for (const page of COUNTY_LOCATION_PAGES) {
    process.stdout.write(`  ${page.county} locations page...\r`);
    try {
      const res = await fetch(page.url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
      });
      if (!res.ok) {
        skipped.push(
          `${page.county}: locations page HTTP ${res.status} (${page.url})`
        );
        continue;
      }
      const html = await res.text();
      const cards = extractLocationCards(html, page.county, page.operator);
      if (!cards.length) {
        skipped.push(
          `${page.county}: page reachable but no street+city+ZIP patterns parsed (${page.url})`
        );
        continue;
      }
      coverage.push(
        `${page.county}: parsed ${cards.length} address hits from ${page.url}`
      );
      for (const card of cards) {
        candidates.push({
          ...card,
          url: page.url,
          sourceDetail: 'county HHS locations page',
        });
      }
    } catch (err) {
      skipped.push(
        `${page.county}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  process.stdout.write('\n');

  // Remaining counties: no statewide satellite directory
  const coveredCounties = new Set([
    ...secondary.map((s) => s.county),
    ...COUNTY_LOCATION_PAGES.map((p) => p.county),
  ]);
  for (const main of mains) {
    const c = main.county;
    if (!c || coveredCounties.has(c)) continue;
    skipped.push(
      `${c}: no curated satellite directory URL (statewide satellite list does not exist)`
    );
  }

  // Dedupe vs mains + self
  /** @type {object[]} */
  const unique = [];
  const seen = new Set();
  for (const c of candidates) {
    const key = normalizeAddressKey(c.address);
    if (!key) continue;
    if (mainKeys.has(key)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(c);
  }

  // Geocode
  const batchRows = [];
  for (let i = 0; i < unique.length; i++) {
    const parts = splitNcAddress(unique[i].address);
    if (!parts) {
      // try appending city from county seat — DO NOT guess; leave ungeocoded
      skipped.push(
        `${unique[i].name}: address not Census-batch parseable (${unique[i].address})`
      );
      continue;
    }
    batchRows.push({ id: String(i + 1), ...parts, _idx: i });
  }

  let coords = new Map();
  if (batchRows.length) {
    console.log(`Geocoding ${batchRows.length} satellite addresses...`);
    coords = await geocodeCensusBatch(buildCensusBatchCsv(batchRows), {
      userAgent: USER_AGENT,
      cachePath: join(CACHE, 'health-satellites-census-batch-out.csv'),
    });
  }

  /** @type {object[]} */
  const sites = [];
  let geocodeFailed = 0;
  for (let i = 0; i < unique.length; i++) {
    const row = unique[i];
    const c = coords.get(String(i + 1));
    if (!c) {
      geocodeFailed += 1;
      continue;
    }
    sites.push(
      normalizeWaterResource({
        name: row.name,
        address: row.address,
        phone: row.phone,
        county: row.county,
        operator: row.operator,
        url: row.url,
        lat: c.lat,
        lng: c.lng,
        category: 'water',
        waterResourceType: WATER_RESOURCE_TYPES.testing,
        venueType: WATER_VENUE_TYPES.health_dept,
        verified: true,
        source: `NC county health department satellite (${row.sourceDetail})`,
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('health-satellites-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  console.log(`✓ Wrote ${OUT_PATH}`);
  console.log(`Satellite records written: ${sites.length}`);
  console.log(`Geocode failures (dropped): ${geocodeFailed}`);
  console.log('Coverage:');
  for (const line of coverage) console.log(`  - ${line}`);
  console.log(`Skipped (${skipped.length}):`);
  for (const line of skipped.slice(0, 40)) console.log(`  - ${line}`);
  if (skipped.length > 40) {
    console.log(`  ... and ${skipped.length - 40} more`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
