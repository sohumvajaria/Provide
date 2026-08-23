#!/usr/bin/env node
/**
 * Build data/rest-areas-nc.json: NCDOT highway rest areas and welcome
 * centers published on DriveNC (NCDOT 511).
 *
 * Sources:
 *   List: POST https://www.drivenc.gov/List/GetData/RestAreaVisitorCenter
 *   Coords: https://www.drivenc.gov/map/mapIcons/RestAreas
 *           https://www.drivenc.gov/map/mapIcons/WelcomeCenter
 *   Context page: https://www.ncdot.gov/travel-maps/traffic-travel/rest-areas/Pages/default.aspx
 *
 * Includes DriveNC types "Rest Area" and "Welcome Center" only (not
 * downtown / visitor-center POIs). Coordinates come from the map icon
 * feed; no Census geocode step.
 *
 * waterResourceType fixture, venueType rest_area, verified false —
 * NCDOT publishes locations, not fountain inventories.
 *
 * Usage: node scripts/fetch-rest-areas.mjs
 *    or: npm run fetch-rest-areas
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'rest-areas-nc.json');
const LIST_CACHE_PATH = join(CACHE, 'drivenc-rest-getdata.json');
const REST_ICONS_CACHE_PATH = join(CACHE, 'drivenc-icons-RestAreas.json');
const WELCOME_ICONS_CACHE_PATH = join(CACHE, 'drivenc-icons-WelcomeCenter.json');

const LIST_URL = 'https://www.drivenc.gov/List/GetData/RestAreaVisitorCenter';
const REST_ICONS_URL = 'https://www.drivenc.gov/map/mapIcons/RestAreas';
const WELCOME_ICONS_URL = 'https://www.drivenc.gov/map/mapIcons/WelcomeCenter';
const SOURCE_PAGE_URL =
  'https://www.ncdot.gov/travel-maps/traffic-travel/rest-areas/Pages/default.aspx';

const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC rest areas)';

const INCLUDE_TYPES = new Set(['Rest Area', 'Welcome Center']);

/**
 * @param {string} name
 * @returns {string | null}
 */
function directionFromName(name) {
  if (!name) return null;
  const m = String(name).match(
    /\b(Northbound|Southbound|Eastbound|Westbound)\b/i
  );
  return m ? m[1].replace(/^\w/, (c) => c.toUpperCase()) : null;
}

/**
 * @returns {object}
 */
function buildListPayload() {
  const columnNames = [
    'filterAndOrderProperty8',
    'filterAndOrderProperty1',
    'description',
    'filterAndOrderProperty6',
    'filterAndOrderProperty7',
    'filterAndOrderProperty4',
    'accommodations',
    'vehicleParking',
    'carTrailerParking',
    'truckParking',
    'additionalInformation',
    'phone',
  ];
  return {
    draw: 1,
    columns: columnNames.map((name) => ({
      data: name,
      name,
      searchable: name === 'filterAndOrderProperty1' || name === 'description',
      orderable: name === 'filterAndOrderProperty1' || name === 'filterAndOrderProperty7',
      search: { value: '', regex: false },
    })),
    order: [{ column: 4, dir: 'asc' }],
    start: 0,
    length: 100,
    search: { value: '', regex: false },
  };
}

/**
 * @param {string} url
 * @param {RequestInit} init
 * @returns {Promise<object>}
 */
async function fetchJson(url, init) {
  const res = await fetch(url, {
    ...init,
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    throw new Error(`Unreachable: HTTP ${res.status} (${url})`);
  }
  return res.json();
}

/**
 * @param {object} iconsPayload
 * @returns {Map<string, { lat: number, lng: number }>}
 */
function coordsFromIcons(iconsPayload) {
  /** @type {Map<string, { lat: number, lng: number }>} */
  const map = new Map();
  for (const item of iconsPayload.item2 || []) {
    const id = String(item.itemId);
    const loc = item.location;
    if (!Array.isArray(loc) || loc.length < 2) continue;
    const lat = Number(loc[0]);
    const lng = Number(loc[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    map.set(id, { lat, lng });
  }
  return map;
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  console.log(`Fetching DriveNC list: ${LIST_URL}`);
  const listJson = await fetchJson(LIST_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildListPayload()),
  });
  writeFileSync(LIST_CACHE_PATH, `${JSON.stringify(listJson, null, 2)}\n`);

  console.log(`Fetching rest area icons: ${REST_ICONS_URL}`);
  const restIcons = await fetchJson(REST_ICONS_URL, { method: 'GET' });
  writeFileSync(REST_ICONS_CACHE_PATH, `${JSON.stringify(restIcons)}\n`);

  console.log(`Fetching welcome center icons: ${WELCOME_ICONS_URL}`);
  const welcomeIcons = await fetchJson(WELCOME_ICONS_URL, { method: 'GET' });
  writeFileSync(WELCOME_ICONS_CACHE_PATH, `${JSON.stringify(welcomeIcons)}\n`);

  const coords = new Map([
    ...coordsFromIcons(restIcons),
    ...coordsFromIcons(welcomeIcons),
  ]);

  const rows = (listJson.data || []).filter((row) =>
    INCLUDE_TYPES.has(row.filterAndOrderProperty8 || row.type)
  );

  let missingCoords = 0;
  /** @type {object[]} */
  const sites = rows.map((row) => {
    const id = String(row.DT_RowId);
    const point = coords.get(id) || null;
    if (!point) missingCoords += 1;

    const name = row.name || row.filterAndOrderProperty1 || null;
    const county = row.filterAndOrderProperty6 || null;
    const route = row.highway || row.filterAndOrderProperty7 || null;

    return normalizeWaterResource({
      name,
      route,
      direction: directionFromName(name),
      county,
      lat: point ? point.lat : null,
      lng: point ? point.lng : null,
      category: 'water',
      waterResourceType: WATER_RESOURCE_TYPES.fixture,
      venueType: WATER_VENUE_TYPES.rest_area,
      verified: false,
      source: 'NCDOT DriveNC Rest Areas / Welcome Centers',
      drivencId: id,
      drivencType: row.filterAndOrderProperty8 || row.type || null,
    });
  });

  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  const mappable = sites.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)
  ).length;

  console.log(`Wrote ${OUT_PATH}`);
  console.log(`  rows: ${sites.length}`);
  console.log(`  mappable: ${mappable}`);
  console.log(`  geocode failures: ${missingCoords} (coords from DriveNC icons; no Census geocode)`);
  console.log(`  source URL: ${LIST_URL}`);
  console.log(`  context page: ${SOURCE_PAGE_URL}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
