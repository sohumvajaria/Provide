/**
 * Food Bank of the Albemarle Mobile Pantries provider.
 *
 * Joins:
 *   HTML schedule  https://afoodbank.org/get-help/mobile-food-pantries/
 *   Google My Maps KML mid=1Fz9pUz6f1XDRrZiGdev4PKy3T3Ui3pY (mobile-named pins)
 *
 * Usage:
 *   node src/providers/states/nc/foodbanks/albemarle-mobile.js
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';
import { XMLParser } from 'fast-xml-parser';

import { NC_TIMEZONE, parseSchedule } from '../../../../lib/schedule.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../../../../..');
const COUNTIES_PATH = join(ROOT, 'data/nc-counties.geojson');

const PAGE_URL = 'https://afoodbank.org/get-help/mobile-food-pantries/';
const KML_MID = '1Fz9pUz6f1XDRrZiGdev4PKy3T3Ui3pY';
const KML_URL = `https://www.google.com/maps/d/kml?mid=${KML_MID}&forcekml=1`;
const GEOCODE_GAP_MS = 250;
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map; contact via GitHub issues)';

export const meta = {
  id: 'albemarle_mobile',
  name: 'Food Bank of the Albemarle Mobile Pantries',
  url: PAGE_URL,
  category: 'food_bank',
};


async function main() {
  console.error(
    'Providers do not write caches. Use: node scripts/refresh-nc-feed.mjs albemarle_mobile'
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
