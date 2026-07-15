/**
 * MANNA FoodBank Mobile Markets provider.
 *
 * Source: WordPress The Events Calendar (tribe) REST API.
 *   GET /wp-json/tribe/events/v1/events?per_page=50&page=N
 *   GET /wp-json/tribe/events/v1/venues?per_page=50
 *
 * Events are dated occurrences. Venues are physical places. We collapse to
 * one site per venue with a schedule derived from real future event dates.
 *
 * Usage:
 *   node src/providers/states/nc/foodbanks/manna-mobile.js
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';

import { inferRruleFromDates, NC_TIMEZONE } from '../../../../lib/schedule.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../../../../..');
const COUNTIES_PATH = join(ROOT, 'data/nc-counties.geojson');

const PAGE_URL = 'https://mannafoodbank.org/mobile-markets/';
const EVENTS_URL =
  'https://mannafoodbank.org/wp-json/tribe/events/v1/events';
const VENUES_URL =
  'https://mannafoodbank.org/wp-json/tribe/events/v1/venues';
const GEOCODE_GAP_MS = 250;
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map; contact via GitHub issues)';

export const meta = {
  id: 'manna_mobile',
  name: 'MANNA FoodBank Mobile Markets',
  url: PAGE_URL,
  category: 'food_bank',
};


async function main() {
  console.error(
    'Providers do not write caches. Use: node scripts/refresh-nc-feed.mjs manna_mobile'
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
