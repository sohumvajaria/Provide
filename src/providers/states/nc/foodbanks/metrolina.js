/**
 * Second Harvest Food Bank of Metrolina locator provider.
 *
 * Locations are embedded as inline JSON in the find-food page HTML and passed
 * to initMap([...]). map.js only renders; it does not hold the data array.
 *
 * Usage:
 *   node src/providers/states/nc/foodbanks/metrolina.js
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../../../../..');
const COUNTIES_PATH = join(ROOT, 'data/nc-counties.geojson');

const PAGE_URL =
  'https://www.secondharvestmetrolina.org/need-food/find-food-near-you';
const MAP_JS_URL = 'https://www.secondharvestmetrolina.org/js/map.js';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map; contact via GitHub issues)';

export const meta = {
  id: 'metrolina',
  name: 'Second Harvest Food Bank of Metrolina',
  url: PAGE_URL,
  category: 'food_bank',
};


/**
 * @param {RawSite[]} sites
 */
function printAnsonCoverage(sites) {
  const anson = sites.filter((s) => {
    if (s.county && s.county.toLowerCase() === 'anson') return true;
    // FIPS 37007 = Anson County, NC
    return s.countyFips === '37007';
  });
  console.log(`\nAnson County sites: ${anson.length}`);
  for (const s of anson) {
    console.log(
      `  - ${s.name} | ${s.city || '?'} | ${s.phone || 'no phone'} | ${s.hours || 'no hours'}`
    );
  }
}

async function main() {
  console.error(
    'Providers do not write caches. Use: node scripts/refresh-nc-feed.mjs metrolina'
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
