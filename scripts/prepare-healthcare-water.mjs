#!/usr/bin/env node
/**
 * Build data/healthcare-water-nc.json: hospitals and county health departments
 * re-expressed as inferred drinking water venues.
 *
 * No new fetching; this derives from data/hospitals-nc.json and
 * data/health-departments-nc.json, which are already verified against CMS and
 * NC DHHS. The same building answers two different needs, which the app
 * already acknowledges elsewhere (health departments are frequently WIC
 * agencies, and nine Wake County health satellites have shipped as water
 * venues since before the healthcare dashboard existed).
 *
 * Hospitals are the strongest entry here. A hospital lobby is open around the
 * clock, has public restrooms and water fountains, and nobody is asked why
 * they are there; which makes it one of the most dependable water sources in
 * a city for someone with nowhere else to go.
 *
 * Everything is written verified:false and renders hollow. A lobby fountain is
 * inferred from the building type, not confirmed.
 *
 * Usage: node scripts/prepare-healthcare-water.mjs
 *    or: npm run prepare-healthcare-water
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const OUT_PATH = join(DATA, 'healthcare-water-nc.json');

/** Water caches to dedupe against, so this stays additive. */
const EXISTING_WATER_FILES = [
  'water-access-nc.json',
  'libraries-nc.json',
  'rec-centers-nc.json',
  'campus-water-nc.json',
  'parks-water-nc.json',
  'rest-areas-nc.json',
  'health-satellites-nc.json',
  'extension-offices-nc.json',
  'testing-labs-nc.json',
  'public-venues-water-nc.json',
];

const HOSPITAL_NOTE =
  "Hospital lobby. Public entrances, restrooms, and water fountains are generally open around the clock and nobody is asked to explain why they're there. Isn't individually verified, and the emergency entrance is not the right door for water alone.";

const HEALTH_DEPT_NOTE =
  "County health department. A public building with drinking water typically available during business hours. Isn't individually verified.";

const SOURCES = [
  {
    file: 'hospitals-nc.json',
    label: 'hospitals',
    venueType: WATER_VENUE_TYPES.health_dept,
    note: HOSPITAL_NOTE,
    accessType: 'Hospital lobby',
    source: 'Derived from CMS Hospital General Information',
  },
  {
    file: 'health-departments-nc.json',
    label: 'health departments',
    venueType: WATER_VENUE_TYPES.health_dept,
    note: HEALTH_DEPT_NOTE,
    accessType: 'County health department',
    source: 'Derived from NC DHHS local health department directory',
  },
];

/**
 * @returns {Set<string>}
 */
function loadExistingCoords() {
  const coords = new Set();
  for (const file of EXISTING_WATER_FILES) {
    const path = join(DATA, file);
    if (!existsSync(path)) continue;
    try {
      const rows = JSON.parse(readFileSync(path, 'utf8'));
      for (const row of Array.isArray(rows) ? rows : []) {
        if (typeof row?.lat === 'number' && typeof row?.lng === 'number') {
          coords.add(`${row.lat.toFixed(4)},${row.lng.toFixed(4)}`);
        }
      }
    } catch {
      // unreadable cache; ignore
    }
  }
  return coords;
}

function main() {
  mkdirSync(DATA, { recursive: true });

  const existing = loadExistingCoords();
  console.log(
    `Existing water coordinates to dedupe against: ${existing.size}\n`
  );

  /** @type {object[]} */
  const sites = [];
  const seen = new Set();

  for (const src of SOURCES) {
    const path = join(DATA, src.file);
    if (!existsSync(path)) {
      console.warn(`  ${src.label}: SKIPPED — ${src.file} not built yet`);
      continue;
    }

    const rows = JSON.parse(readFileSync(path, 'utf8'));
    let kept = 0;
    let dropped = 0;

    for (const row of Array.isArray(rows) ? rows : []) {
      if (!Number.isFinite(row?.lat) || !Number.isFinite(row?.lng)) {
        dropped += 1;
        continue;
      }
      const coordKey = `${row.lat.toFixed(4)},${row.lng.toFixed(4)}`;
      if (existing.has(coordKey) || seen.has(coordKey)) {
        dropped += 1;
        continue;
      }
      seen.add(coordKey);

      sites.push(
        normalizeWaterResource({
          name: row.name,
          address: row.address || null,
          phone: row.phone || null,
          url: row.url || null,
          county: row.county || null,
          lat: row.lat,
          lng: row.lng,
          category: 'water',
          waterResourceType: WATER_RESOURCE_TYPES.fixture,
          venueType: src.venueType,
          verified: false,
          accessType: src.accessType,
          inferenceNote: src.note,
          source: src.source,
        })
      );
      kept += 1;
    }
    console.log(`  ${src.label}: ${kept} kept, ${dropped} dropped as duplicate`);
  }

  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`Healthcare buildings as inferred water venues: ${sites.length}`);
}

main();
