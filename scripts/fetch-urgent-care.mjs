#!/usr/bin/env node
/**
 * Build data/urgent-care-nc.json: North Carolina urgent care centers from the
 * CMS NPPES NPI Registry.
 *
 * Urgent care sits between a clinic and an emergency room, and the price gap
 * matters: an ER visit for a non-emergency routinely costs several times an
 * urgent care visit, and unlike an ER an urgent care will usually quote a
 * self-pay price up front. For an uninsured person deciding where to go at
 * 8pm, that is the whole decision.
 *
 * Source: NPPES NPI Registry, taxonomy "Clinic/Center, Urgent Care"
 *   https://npiregistry.cms.hhs.gov/api/
 *
 * Usage: node scripts/fetch-urgent-care.mjs
 *    or: npm run fetch-urgent-care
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
const OUT_PATH = join(DATA, 'urgent-care-nc.json');
const RAW_CACHE = join(CACHE, 'nppes-urgent-care-nc.json');

const TAXONOMY = 'Urgent Care';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC urgent care)';

const SERVICE_NOTE =
  'Urgent care. For anything that is not an emergency this is usually far cheaper than an emergency room. If you are uninsured, ask for the self-pay or cash price before you are seen; most centers will quote it. For chest pain, trouble breathing, severe bleeding, or stroke symptoms, go to an ER instead.';

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  /** @type {object[]} */
  let raw;
  if (existsSync(RAW_CACHE)) {
    console.log('Using cached NPPES urgent care rows.');
    raw = JSON.parse(readFileSync(RAW_CACHE, 'utf8'));
  } else {
    console.log('Querying NPPES by NC ZIP prefix:');
    const { rows, saturated } = await fetchNpiByTaxonomy({
      taxonomy: TAXONOMY,
      state: 'NC',
      userAgent: USER_AGENT,
    });
    if (saturated.length) {
      console.warn(
        `\n  NOTE: prefixes at the API skip ceiling (possible truncation): ${saturated.join(', ')}`
      );
    }
    raw = rows;
    writeFileSync(RAW_CACHE, `${JSON.stringify(raw)}\n`);
  }

  console.log(`\nUnique NPIs: ${raw.length}`);

  /** @type {{ name: string, street: string, city: string, zip: string, phone: string | null, npi: string }[]} */
  const parsed = [];
  let noAddress = 0;
  const seen = new Set();

  for (const row of raw) {
    const addr = npiLocationAddress(row);
    if (!addr?.address_1 || !addr?.city) {
      noAddress += 1;
      continue;
    }
    const zip = String(addr.postal_code || '').slice(0, 5);
    if (!/^\d{5}$/.test(zip)) {
      noAddress += 1;
      continue;
    }
    const basic = row.basic || {};
    const name = titleCase(basic.organization_name || basic.name || 'Urgent care');
    const street = titleCase(addr.address_1);
    const city = titleCase(addr.city);

    const key = `${name.toLowerCase()}|${street.toLowerCase()}|${zip}`;
    if (seen.has(key)) continue;
    seen.add(key);

    parsed.push({
      name,
      street,
      city,
      zip,
      phone: addr.telephone_number || null,
      npi: String(row.number || ''),
    });
  }

  console.log(
    `Placeable rows: ${parsed.length} (dropped ${noAddress} without a usable address)`
  );

  const batchRows = parsed.map((p, i) => ({
    id: String(i + 1),
    street: p.street,
    city: p.city,
    zip: p.zip,
  }));

  console.log(`Geocoding ${batchRows.length} addresses...`);
  const coords = await geocodeCensusBatch(buildCensusBatchCsv(batchRows), {
    userAgent: USER_AGENT,
    cachePath: join(CACHE, 'urgent-care-census-batch-out.csv'),
  });

  const MAX_FALLBACK = 60;
  const allMissed = batchRows.filter((r) => !coords.has(r.id));
  const missed = allMissed.slice(0, MAX_FALLBACK).map((r) => ({
    id: r.id,
    address: `${r.street}, ${r.city}, NC ${r.zip}`,
  }));
  if (missed.length) {
    console.log(
      `Census missed ${allMissed.length}; retrying the first ${missed.length} via Nominatim...`
    );
    const recovered = await geocodeWithNominatim(missed, {
      userAgent: USER_AGENT,
      label: 'urgent care',
    });
    for (const [id, hit] of recovered) coords.set(id, hit);
    console.log(`Recovered ${recovered.size} of ${missed.length}.`);
    if (allMissed.length > MAX_FALLBACK) {
      console.warn(
        `  ${allMissed.length - MAX_FALLBACK} addresses left ungeocoded (fallback cap ${MAX_FALLBACK}).`
      );
    }
  }

  /** @type {object[]} */
  const sites = [];
  let geocodeFailed = 0;

  // Same NPPES artifact as pharmacies: an urgent care that also bills as a
  // physician group registers twice at one address.
  const isGeneric = (name) => /^urgent care$/i.test((name || '').trim());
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
        healthResourceType: HEALTH_RESOURCE_TYPES.urgent_care,
        venueType: HEALTH_VENUE_TYPES.clinic,
        verified: true,
        serviceNote: SERVICE_NOTE,
        source: 'CMS NPPES NPI Registry',
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('urgent-care-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`Urgent care locations: ${sites.length}`);
  console.log(`Collapsed as extra NPIs at an address already mapped: ${collapsed}`);
  console.log(`Geocode failures: ${geocodeFailed}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
