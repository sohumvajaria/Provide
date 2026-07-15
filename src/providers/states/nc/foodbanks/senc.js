/**
 * Second Harvest Food Bank of Southeast NC (hungercantwait.org) provider.
 *
 * Source: Store Locator Plus WordPress REST API (full set, not admin-ajax).
 *   GET /wp-json/store-locator-plus/v2/locations          -> {sl_id} stubs
 *   GET /wp-json/store-locator-plus/v2/locations/{id}     -> full record
 *
 * Usage:
 *   node src/providers/states/nc/foodbanks/senc.js
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';

import { mergeSites } from '../../../../lib/dedupe.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../../../../..');
const COUNTIES_PATH = join(ROOT, 'data/nc-counties.geojson');

const PAGE_URL = 'https://hungercantwait.org/find-help/find-food/';
const API_BASE =
  'https://hungercantwait.org/wp-json/store-locator-plus/v2/locations';
const EXPECTED_STUB_COUNT = 128;
const REQUEST_GAP_MS = 1000;
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map; contact via GitHub issues)';


/** PIP county FIPS for SE NC coverage printout. */
const TARGET_COUNTY_FIPS = {
  Bladen: '37017',
  Robeson: '37155',
  Cumberland: '37051',
  Hoke: '37093',
  Harnett: '37085',
  Sampson: '37163',
  Scotland: '37165',
};

/**
 * @param {RawSite[]} sites
 */
function printTargetCountyCoverage(sites) {
  console.log(
    '\n=== SE NC target county site counts (this provider, by PIP FIPS) ==='
  );
  for (const [name, fips] of Object.entries(TARGET_COUNTY_FIPS)) {
    const list = sites.filter((s) => s.countyFips === fips);
    console.log(`${name}: ${list.length}`);
  }
}

async function main() {
  console.error(
    'Providers do not write caches. Use: node scripts/refresh-nc-feed.mjs senc'
  );
  process.exitCode = 1;
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
