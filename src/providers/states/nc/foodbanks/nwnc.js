/**
 * Second Harvest Food Bank of Northwest NC foodfinder provider.
 *
 * Data comes from a NetSuite Suitelet URL embedded on
 * https://foodfinder.secondharvestnwnc.org (not Vivery, not inline JSON).
 *
 * Usage:
 *   node src/providers/states/nc/foodbanks/nwnc.js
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

const PAGE_URL = 'https://foodfinder.secondharvestnwnc.org';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map; contact via GitHub issues)';


/**
 * @param {RawSite[]} sites
 */
function printAlleghanyCoverage(sites) {
  // FIPS 37005 = Alleghany County, NC
  const alleghany = sites.filter((s) => s.countyFips === '37005');
  console.log(`\nAlleghany County sites: ${alleghany.length}`);
  for (const s of alleghany) {
    console.log(
      `  - ${s.name} | ${s.city || '?'} | ${s.programType || '?'} | ${s.phone || 'no phone'} | ${s.hours || 'no hours'}`
    );
  }
}

async function main() {
  console.error(
    'Providers do not write caches. Use: node scripts/refresh-nc-feed.mjs nwnc'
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
