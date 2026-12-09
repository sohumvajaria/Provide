#!/usr/bin/env node
/**
 * Build data/hospitals-nc.json: Medicare-certified North Carolina hospitals
 * from the CMS Hospital General Information dataset.
 *
 * CMS is preferred over OpenStreetMap here because it is authoritative, it
 * carries the emergency-services flag, and it records ownership; which is the
 * difference between a hospital that runs a charity care program and one that
 * does not. Emergency departments must screen and stabilize anyone regardless
 * of ability to pay (EMTALA), so an ER is a real option for someone with no
 * insurance and no other door open; that is why the flag is surfaced.
 *
 * CMS ships addresses but no coordinates, so rows are geocoded through the
 * Census batch geocoder, the same path the rec-center and library scripts use.
 *
 * Source: CMS Provider Data Catalog — Hospital General Information (xubh-q36u)
 *   https://data.cms.gov/provider-data/dataset/xubh-q36u
 *
 * Usage: node scripts/fetch-hospitals.mjs
 *    or: npm run fetch-hospitals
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
const OUT_PATH = join(DATA, 'hospitals-nc.json');
const RAW_CACHE = join(CACHE, 'cms-hospitals-nc.json');

const CMS_BASE =
  'https://data.cms.gov/provider-data/api/1/datastore/query/xubh-q36u/0';
const PAGE_SIZE = 500;
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC hospitals)';

/**
 * @returns {Promise<object[]>}
 */
async function loadCmsHospitals() {
  if (existsSync(RAW_CACHE)) {
    console.log('Using cached CMS hospital rows.');
    return JSON.parse(readFileSync(RAW_CACHE, 'utf8'));
  }

  /** @type {object[]} */
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const url =
      `${CMS_BASE}?limit=${PAGE_SIZE}&offset=${offset}` +
      '&conditions[0][property]=state&conditions[0][value]=NC&conditions[0][operator]==';
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) throw new Error(`CMS HTTP ${res.status}`);
    const data = await res.json();
    const page = Array.isArray(data?.results) ? data.results : [];
    rows.push(...page);
    console.log(`  fetched ${rows.length} NC rows...`);
    if (page.length < PAGE_SIZE) break;
  }

  writeFileSync(RAW_CACHE, `${JSON.stringify(rows)}\n`);
  return rows;
}

/**
 * @param {string} value
 * @returns {string}
 */
function titleCase(value) {
  return (value || '')
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Of|And|At|The|For)\b/g, (m) => m.toLowerCase())
    .replace(/^([a-z])/, (m) => m.toUpperCase());
}

/**
 * @param {string} value
 * @returns {string | null}
 */
function clean(value) {
  const out = (value || '').trim();
  return out.length ? out : null;
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const raw = await loadCmsHospitals();
  console.log(`CMS NC hospital rows: ${raw.length}`);

  // One row per facility_id; CMS repeats facilities across measure rows.
  /** @type {Map<string, object>} */
  const byId = new Map();
  for (const row of raw) {
    const id = clean(row.facility_id);
    if (!id || byId.has(id)) continue;
    byId.set(id, row);
  }
  const unique = [...byId.values()];
  console.log(`Unique facilities: ${unique.length}`);

  const batchRows = unique.map((row, i) => ({
    id: String(i + 1),
    street: clean(row.address) || '',
    city: clean(row.citytown) || '',
    zip: clean(row.zip_code) || '',
  }));

  console.log(`Geocoding ${batchRows.length} hospital addresses...`);
  const coords = await geocodeCensusBatch(buildCensusBatchCsv(batchRows), {
    userAgent: USER_AGENT,
    cachePath: join(CACHE, 'hospitals-census-batch-out.csv'),
  });

  const missed = unique
    .map((row, i) => ({ row, i }))
    .filter(({ i }) => !coords.get(String(i + 1)))
    .map(({ row, i }) => ({
      id: String(i + 1),
      address: `${row.address}, ${row.citytown}, NC ${row.zip_code}`,
    }));
  if (missed.length) {
    console.log(`Census missed ${missed.length}; retrying via Nominatim...`);
    const recovered = await geocodeWithNominatim(missed, {
      userAgent: USER_AGENT,
      label: 'hospital',
    });
    for (const [id, hit] of recovered) coords.set(id, hit);
    console.log(`Recovered ${recovered.size} of ${missed.length}.`);
  }

  /** @type {object[]} */
  const sites = [];
  let geocodeFailed = 0;
  let withEr = 0;

  for (let i = 0; i < unique.length; i++) {
    const row = unique[i];
    const c = coords.get(String(i + 1));
    if (!c) {
      geocodeFailed += 1;
      continue;
    }

    const hasEr = (row.emergency_services || '').trim().toUpperCase() === 'YES';
    if (hasEr) withEr += 1;

    const type = clean(row.hospital_type);
    const ownership = clean(row.hospital_ownership);
    const street = titleCase(clean(row.address) || '');
    const city = titleCase(clean(row.citytown) || '');
    const zip = clean(row.zip_code);
    const address = [street, [city, zip ? `NC ${zip}` : 'NC'].filter(Boolean).join(', ')]
      .filter(Boolean)
      .join(', ');

    const erLine = hasEr
      ? 'Has an emergency department. An ER must screen and stabilize you regardless of ability to pay or insurance status (EMTALA).'
      : 'No emergency department listed at this location.';
    const charityLine =
      ' Nonprofit hospitals are required to run a financial assistance (charity care) program; ask for it by name before you leave.';

    sites.push(
      normalizeHealthResource({
        name: titleCase(clean(row.facility_name) || 'Hospital'),
        address,
        phone: clean(row.telephone_number),
        county: clean(row.countyparish)
          ? titleCase(row.countyparish)
          : null,
        lat: c.lat,
        lng: c.lng,
        healthResourceType: HEALTH_RESOURCE_TYPES.hospital,
        venueType: HEALTH_VENUE_TYPES.hospital,
        verified: true,
        hospitalType: type,
        ownership,
        emergencyServices: hasEr,
        serviceNote:
          erLine + (/non-?profit|voluntary/i.test(ownership || '') ? charityLine : ''),
        source: 'CMS Hospital General Information',
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('hospitals-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`Hospitals: ${sites.length}`);
  console.log(`  with emergency department: ${withEr}`);
  console.log(`Geocode failures: ${geocodeFailed}`);

  /** @type {Record<string, number>} */
  const byType = {};
  for (const s of sites) {
    const k = s.hospitalType || 'Unspecified';
    byType[k] = (byType[k] || 0) + 1;
  }
  console.log('\nBy hospital type:');
  for (const [k, v] of Object.entries(byType).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(v).padStart(4)}  ${k}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
