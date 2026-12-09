#!/usr/bin/env node
/**
 * Build data/pharmacies-nc.json: North Carolina pharmacies from the CMS
 * NPPES NPI Registry.
 *
 * Pharmacies matter to this map for two reasons beyond filling prescriptions:
 * they are the main walk-in vaccination channel outside a doctor's office, and
 * "pharmacy deserts" track closely with the food deserts already on the food
 * dashboard; the same disinvestment closes the grocery store and the drugstore.
 *
 * NPPES is authoritative (it's the federal provider registry) and needs no API
 * key, but it caps a query at 200 results with a skip ceiling of 1000. Queries
 * are therefore partitioned by 3-digit ZIP prefix across the NC range, and the
 * run reports any partition that hits the ceiling rather than silently
 * truncating.
 *
 * Source: NPPES NPI Registry API
 *   https://npiregistry.cms.hhs.gov/api/
 *
 * Usage: node scripts/fetch-pharmacies.mjs
 *    or: npm run fetch-pharmacies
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
import {
  collapseByCoordinate,
  fetchNpiByTaxonomy,
  npiLocationAddress,
  titleCase,
} from '../src/lib/nppes.js';
import { applyPlacePins } from '../src/lib/place-pins.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'pharmacies-nc.json');
const RAW_CACHE = join(CACHE, 'nppes-pharmacies-nc.json');

const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC pharmacies)';

const SERVICE_NOTE =
  'Pharmacy. Most fill prescriptions on manufacturer and state discount programs, and many give flu, COVID, and routine vaccinations without an appointment. Ask about generic pricing and the cash price; it is sometimes lower than an insurance copay.';

/**
 * @returns {Promise<object[]>}
 */
async function loadRawPharmacies() {
  if (existsSync(RAW_CACHE)) {
    console.log('Using cached NPPES pharmacy rows.');
    return JSON.parse(readFileSync(RAW_CACHE, 'utf8'));
  }

  const { rows, saturated } = await fetchNpiByTaxonomy({
    taxonomy: 'Pharmacy',
    state: 'NC',
    userAgent: USER_AGENT,
  });
  if (saturated.length) {
    console.warn(
      `\n  NOTE: ZIP prefixes at the API skip ceiling (possible truncation): ${saturated.join(', ')}`
    );
  }

  writeFileSync(RAW_CACHE, `${JSON.stringify(rows)}\n`);
  return rows;
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  console.log('Querying NPPES by NC ZIP prefix:');
  const raw = await loadRawPharmacies();
  console.log(`\nUnique NPIs: ${raw.length}`);

  /** @type {{ row: object, name: string, street: string, city: string, zip: string, phone: string | null }[]} */
  const parsed = [];
  let noAddress = 0;
  const seen = new Set();

  for (const row of raw) {
    const addr = npiLocationAddress(row);
    if (!addr || !addr.address_1 || !addr.city) {
      noAddress += 1;
      continue;
    }
    // NPPES ships ZIP+4 unseparated; the map only needs the 5.
    const zip = String(addr.postal_code || '').slice(0, 5);
    if (!/^\d{5}$/.test(zip)) {
      noAddress += 1;
      continue;
    }
    const basic = row.basic || {};
    const name = titleCase(
      basic.organization_name || basic.name || 'Pharmacy'
    );
    const street = titleCase(addr.address_1);
    const city = titleCase(addr.city);

    const key = `${name.toLowerCase()}|${street.toLowerCase()}|${zip}`;
    if (seen.has(key)) continue;
    seen.add(key);

    parsed.push({
      row,
      name,
      street,
      city,
      zip,
      phone: addr.telephone_number || null,
      npi: String(row.number || ''),
    });
  }

  console.log(`Placeable rows: ${parsed.length} (dropped ${noAddress} without a usable address)`);

  const batchRows = parsed.map((p, i) => ({
    id: String(i + 1),
    street: p.street,
    city: p.city,
    zip: p.zip,
  }));

  console.log(`Geocoding ${batchRows.length} pharmacy addresses...`);
  // The Census batch endpoint takes ~10k rows comfortably; chunk to stay safe.
  /** @type {Map<string, { lat: number, lng: number }>} */
  const coords = new Map();
  const CHUNK = 2000;
  for (let start = 0; start < batchRows.length; start += CHUNK) {
    const chunk = batchRows.slice(start, start + CHUNK);
    const part = await geocodeCensusBatch(buildCensusBatchCsv(chunk), {
      userAgent: USER_AGENT,
      cachePath: join(CACHE, `pharmacies-census-batch-${start}.csv`),
    });
    for (const [id, hit] of part) coords.set(id, hit);
    console.log(`  geocoded ${Math.min(start + CHUNK, batchRows.length)}/${batchRows.length}`);
  }

  // Only retry a bounded number through Nominatim; at ~1/sec, retrying
  // hundreds would take longer than the whole rest of the refresh.
  const MAX_FALLBACK = 60;
  const missed = batchRows
    .filter((r) => !coords.has(r.id))
    .slice(0, MAX_FALLBACK)
    .map((r) => ({ id: r.id, address: `${r.street}, ${r.city}, NC ${r.zip}` }));
  const totalMissed = batchRows.filter((r) => !coords.has(r.id)).length;
  if (missed.length) {
    console.log(
      `Census missed ${totalMissed}; retrying the first ${missed.length} via Nominatim...`
    );
    const recovered = await geocodeWithNominatim(missed, {
      userAgent: USER_AGENT,
      label: 'pharmacy',
    });
    for (const [id, hit] of recovered) coords.set(id, hit);
    console.log(`Recovered ${recovered.size} of ${missed.length}.`);
    if (totalMissed > MAX_FALLBACK) {
      console.warn(
        `  ${totalMissed - MAX_FALLBACK} addresses left ungeocoded (fallback cap ${MAX_FALLBACK}).`
      );
    }
  }

  /** @type {object[]} */
  const sites = [];
  let geocodeFailed = 0;

  const isGeneric = (name) => /^pharmacy$/i.test((name || '').trim());
  const { keep: keptIndices, countAt: npisAtCoord, collapsed } =
    collapseByCoordinate(
      parsed,
      (_row, i) => coords.get(String(i + 1)) || null,
      (row) => (isGeneric(row.name) ? 0 : 2) + (row.phone ? 1 : 0)
    );

  for (let i = 0; i < parsed.length; i++) {
    const p = parsed[i];
    const c = coords.get(String(i + 1));
    if (!c) {
      geocodeFailed += 1;
      continue;
    }
    if (!keptIndices.has(i)) continue;
    const coordKey = `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;
    sites.push(
      normalizeHealthResource({
        name: p.name,
        address: `${p.street}, ${p.city}, NC ${p.zip}`,
        phone: p.phone,
        lat: c.lat,
        lng: c.lng,
        npi: p.npi,
        npiRegistrationsAtAddress: npisAtCoord.get(coordKey) || 1,
        healthResourceType: HEALTH_RESOURCE_TYPES.pharmacy,
        venueType: HEALTH_VENUE_TYPES.retail,
        verified: true,
        serviceNote: SERVICE_NOTE,
        source: 'CMS NPPES NPI Registry',
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('pharmacies-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`Pharmacy locations: ${sites.length}`);
  console.log(`Collapsed as extra NPIs at an address already mapped: ${collapsed}`);
  console.log(`Geocode failures: ${geocodeFailed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
