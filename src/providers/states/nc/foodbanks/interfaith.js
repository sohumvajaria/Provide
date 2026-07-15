/**
 * Inter-Faith Food Shuttle (foodshuttle.org) provider.
 *
 * Source: Google My Maps KML exports (Pantries + Mobile Markets).
 *   GET https://www.google.com/maps/d/kml?mid=<mid>&forcekml=1
 *
 * Usage:
 *   node src/providers/states/nc/foodbanks/interfaith.js
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';
import { XMLParser } from 'fast-xml-parser';

import { parseSchedule } from '../../../../lib/schedule.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../../../../..');
const COUNTIES_PATH = join(ROOT, 'data/nc-counties.geojson');

const FIND_FOOD_URL = 'https://foodshuttle.org/findfood/';
const KML_BASE = 'https://www.google.com/maps/d/kml';
const GEOCODE_GAP_MS = 250;
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map; contact via GitHub issues)';

const MAPS = [
  {
    key: 'pantries',
    label: 'Pantries - 2025',
    mid: '1ufqSw9bSrfF9HltumRDL6biGzmvgWFc',
    mobile: false,
  },
  {
    key: 'mobile',
    label: 'Mobile Markets - 2025',
    mid: '1LfiDuwTWnjx1D9Aa9vudVYhcvxIEb0g',
    mobile: true,
  },
];

export const meta = {
  id: 'interfaith',
  name: 'Inter-Faith Food Shuttle',
  url: FIND_FOOD_URL,
  category: 'food_bank',
};


async function main() {
  console.error(
    'Providers do not write caches. Use: node scripts/refresh-nc-feed.mjs interfaith'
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
