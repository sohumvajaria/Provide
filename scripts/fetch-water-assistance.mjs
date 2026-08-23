#!/usr/bin/env node
/**
 * Build data/water-assistance-nc.json: confirmed water/sewer bill assistance
 * programs in North Carolina (waterResourceType: bill_help).
 *
 * IMPORTANT:
 * - Federal LIHWAP ended; do not list it as active.
 * - NC Crisis Intervention Program (CIP) funds heating/cooling only and
 *   explicitly cannot pay water/sewer (NC DHHS EP-400). Do not map CIP as
 *   water bill help.
 * - Emit ONLY programs whose current pages confirm water/sewer assistance.
 *   A partial honest layer beats a complete invented one.
 *
 * Usage: node scripts/fetch-water-assistance.mjs
 *    or: npm run fetch-water-assistance
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const OUT_PATH = join(DATA, 'water-assistance-nc.json');
const NOMINATIM_DELAY_MS = 2000;
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC water bill help)';

/**
 * Curated, verified (as of script authoring) water/sewer bill assistance.
 * Fields left null when not published on the program page.
 * @type {object[]}
 */
const CONFIRMED_PROGRAMS = [
  {
    name: 'City of Raleigh Utility Customer Assistance Program (UCAP)',
    address: '220 Swinburne St, Raleigh, NC 27640',
    phone: null,
    county: 'Wake',
    programUrl:
      'https://raleighnc.gov/water-and-sewer/services/payment-assistance-utility-customers',
    administers: 'Wake County Human Services (eligibility screening)',
    notes:
      'Up to $275 per fiscal year for eligible Raleigh water/sewer customers until funds are exhausted. Apply via Wake County Human Services.',
  },
  {
    name: 'City of Durham Water Hardship Assistance',
    address: null,
    phone: null,
    county: 'Durham',
    programUrl: 'https://www.durhamnc.gov/5464/Utility-Bill-Assistance',
    administers: 'City of Durham Water Management',
    notes:
      'Monthly credits for qualifying customers and situational hardship assistance for city water/sewer accounts. Apply via City of Durham forms.',
  },
  {
    name: 'CFPUA Assist (Cape Fear Public Utility Authority)',
    address: '1650 Greenfield St, Wilmington, NC 28401',
    phone: '910-798-3500',
    county: 'New Hanover',
    programUrl: 'https://cfpua.org/818/Financial-Assistance',
    administers: 'New Hanover County Department of Social Services',
    notes:
      'Emergency financial assistance for CFPUA water and sewer bills administered with New Hanover County DSS.',
  },
];

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * @param {string} address
 * @returns {Promise<{ lat: number, lng: number } | null>}
 */
async function geocodeViaCensus(address) {
  const url = new URL(
    'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress'
  );
  url.searchParams.set('address', address);
  url.searchParams.set('benchmark', 'Public_AR_Current');
  url.searchParams.set('format', 'json');
  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok) throw new Error(`Census geocoder ${res.status}`);
  const data = await res.json();
  const match = data.result?.addressMatches?.[0];
  const lat = parseFloat(match?.coordinates?.y);
  const lng = parseFloat(match?.coordinates?.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

/**
 * @param {string} address
 * @returns {Promise<{ lat: number, lng: number } | null>}
 */
async function geocodeViaNominatim(address) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '1');
  url.searchParams.set('q', `${address}, USA`);
  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (res.status === 429) return null;
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const data = await res.json();
  const lat = parseFloat(data[0]?.lat);
  const lng = parseFloat(data[0]?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

/**
 * @param {string | null} address
 * @returns {Promise<{ lat: number, lng: number } | null>}
 */
async function geocodeAddress(address) {
  if (!address) return null;
  try {
    const census = await geocodeViaCensus(address);
    if (census) return census;
  } catch {
    // fall through
  }
  await sleep(1500);
  return geocodeViaNominatim(address);
}

async function main() {
  mkdirSync(DATA, { recursive: true });

  console.log('Water bill assistance curation notes:');
  console.log(
    '  - LIHWAP: federal funding ended; not listed as active.'
  );
  console.log(
    '  - NC CIP (Crisis Intervention Program): heating/cooling only; EP-400 says CIP cannot pay water/sewer.'
  );
  console.log(
    `  - Emitting ${CONFIRMED_PROGRAMS.length} confirmed municipal/county water-bill programs only.`
  );

  /** @type {object[]} */
  const sites = [];
  let missingPhone = 0;
  let missingUrl = 0;
  let missingCoords = 0;

  for (const program of CONFIRMED_PROGRAMS) {
    let lat = null;
    let lng = null;
    if (program.address) {
      const coords = await geocodeAddress(program.address);
      await sleep(NOMINATIM_DELAY_MS);
      if (coords) {
        lat = coords.lat;
        lng = coords.lng;
      }
    }

    if (!program.phone) missingPhone += 1;
    if (!program.programUrl) missingUrl += 1;
    if (lat == null || lng == null) missingCoords += 1;

    sites.push(
      normalizeWaterResource({
        name: program.name,
        address: program.address,
        phone: program.phone,
        county: program.county,
        lat,
        lng,
        programUrl: program.programUrl,
        administers: program.administers || null,
        notes: program.notes || null,
        category: 'water',
        waterResourceType: WATER_RESOURCE_TYPES.bill_help,
        venueType: WATER_VENUE_TYPES.utility_program,
        verified: true,
        source: 'Local utility / county DSS (curated)',
      })
    );
  }

  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  console.log(`✓ Wrote ${OUT_PATH}`);
  console.log(`Confirmed bill_help records: ${sites.length}`);
  console.log(
    `Counties covered: ${[...new Set(sites.map((s) => s.county))].join(', ')}`
  );
  console.log(
    `Missing phone: ${missingPhone}; missing URL: ${missingUrl}; missing coordinates: ${missingCoords}`
  );
  console.log(
    'Coverage: 3 of 100 NC counties have a confirmed water/sewer bill assistance program in this layer.'
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
