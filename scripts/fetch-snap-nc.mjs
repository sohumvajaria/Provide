#!/usr/bin/env node
/**
 * Fetch all NC SNAP retailers from USDA FNS ArcGIS and write:
 *   data/snap-nc.json
 *   data/snap/geohash-{4char}.json
 *   data/snap/index.json
 *
 * Usage: node scripts/fetch-snap-nc.mjs
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';
import ngeohash from 'ngeohash';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const SNAP_DIR = join(DATA, 'snap');
const COUNTIES_PATH = join(DATA, 'nc-counties.geojson');
const FULL_OUT = join(DATA, 'snap-nc.json');
const INDEX_OUT = join(SNAP_DIR, 'index.json');

const ARCGIS_URL =
  'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0/query';

const PAGE_SIZE = 1000;
const EXPECTED_COUNT = 8969;
const COUNT_TOLERANCE = 0.05;

/**
 * @param {Record<string, string | number | boolean>} params
 * @returns {Promise<object>}
 */
async function queryPage(params) {
  const url = new URL(ARCGIS_URL);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value));
  }
  const res = await fetch(url.toString());
  if (!res.ok) {
    throw new Error(`ArcGIS query failed: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  if (data.error) {
    throw new Error(data.error.message || 'ArcGIS error');
  }
  return data;
}

/**
 * @param {object | null | undefined} attrs
 * @returns {{ name: string, address: string | null, city: string | null, zip: string | null, lat: number | null, lng: number | null, storeType: string | null }}
 */
function stripRecord(attrs) {
  const lat = parseFloat(attrs?.Latitude);
  const lng = parseFloat(attrs?.Longitude);
  const name =
    typeof attrs?.Store_Name === 'string' && attrs.Store_Name.trim()
      ? attrs.Store_Name.trim()
      : null;
  const address =
    typeof attrs?.Store_Street_Address === 'string' &&
    attrs.Store_Street_Address.trim()
      ? attrs.Store_Street_Address.trim()
      : null;
  const city =
    typeof attrs?.City === 'string' && attrs.City.trim()
      ? attrs.City.trim()
      : null;
  const zipRaw = attrs?.Zip_Code;
  const zip =
    zipRaw === null || zipRaw === undefined || zipRaw === ''
      ? null
      : String(zipRaw).trim() || null;
  const storeType =
    typeof attrs?.Store_Type === 'string' && attrs.Store_Type.trim()
      ? attrs.Store_Type.trim()
      : null;

  return {
    name: name ?? 'SNAP Retailer',
    address,
    city,
    zip,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    storeType,
  };
}

/**
 * @param {object} countiesGeo
 * @param {number} lat
 * @param {number} lng
 * @returns {string | null}
 */
function countyFipsForPoint(countiesGeo, lat, lng) {
  const pt = point([lng, lat]);
  for (const feature of countiesGeo.features || []) {
    if (booleanPointInPolygon(pt, feature)) {
      const geoid = feature.properties?.GEOID;
      return typeof geoid === 'string' && geoid ? geoid : null;
    }
  }
  return null;
}

async function main() {
  if (!existsSync(COUNTIES_PATH)) {
    throw new Error(`Missing ${COUNTIES_PATH}`);
  }

  const countiesGeo = JSON.parse(readFileSync(COUNTIES_PATH, 'utf8'));
  if (!Array.isArray(countiesGeo.features) || countiesGeo.features.length !== 100) {
    throw new Error(
      `Expected 100 features in data/nc-counties.geojson, got ${countiesGeo.features?.length}`
    );
  }

  /** @type {ReturnType<typeof stripRecord>[]} */
  const raw = [];
  let offset = 0;
  let page = 0;

  console.log("Querying USDA SNAP ArcGIS where State='NC'...");
  while (true) {
    page += 1;
    const data = await queryPage({
      where: "State='NC'",
      outFields:
        'Store_Name,Store_Street_Address,City,State,Zip_Code,Store_Type,Latitude,Longitude',
      orderByFields: 'ObjectId',
      returnGeometry: false,
      f: 'json',
      resultRecordCount: PAGE_SIZE,
      resultOffset: offset,
    });

    const features = data.features || [];
    for (const feature of features) {
      raw.push(stripRecord(feature.attributes));
    }

    const exceeded = data.exceededTransferLimit === true;
    console.log(
      `  page ${page}: +${features.length} (running total ${raw.length}) exceededTransferLimit=${exceeded}`
    );

    // Continue while a full page returns or ArcGIS says more remain.
    if (!exceeded && features.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  const withCoords = [];
  let droppedNullCoords = 0;
  for (const row of raw) {
    if (row.lat === null || row.lng === null) {
      droppedNullCoords += 1;
      continue;
    }
    withCoords.push(row);
  }
  console.log(`Dropped ${droppedNullCoords} records with null lat or lng`);

  /** @type {Array<ReturnType<typeof stripRecord> & { countyFips: string }>} */
  const insideNc = [];
  let outsideNc = 0;
  for (const row of withCoords) {
    const countyFips = countyFipsForPoint(countiesGeo, row.lat, row.lng);
    if (!countyFips) {
      outsideNc += 1;
      continue;
    }
    insideNc.push({ ...row, countyFips });
  }
  console.log(`NC PIP: ${outsideNc} fell outside NC counties`);

  mkdirSync(SNAP_DIR, { recursive: true });

  /** @type {Map<string, typeof insideNc>} */
  const byHash = new Map();
  for (const row of insideNc) {
    const hash = ngeohash.encode(row.lat, row.lng, 4);
    if (!byHash.has(hash)) byHash.set(hash, []);
    byHash.get(hash).push(row);
  }

  /** @type {Record<string, number>} */
  const index = {};
  let largestShardBytes = 0;
  let largestShardHash = '';

  const sortedHashes = [...byHash.keys()].sort();
  for (const hash of sortedHashes) {
    const shard = byHash.get(hash);
    const shardPath = join(SNAP_DIR, `geohash-${hash}.json`);
    const body = JSON.stringify(shard);
    writeFileSync(shardPath, body);
    index[hash] = shard.length;
    const bytes = Buffer.byteLength(body);
    if (bytes > largestShardBytes) {
      largestShardBytes = bytes;
      largestShardHash = hash;
    }
  }

  writeFileSync(INDEX_OUT, JSON.stringify(index));
  writeFileSync(FULL_OUT, JSON.stringify(insideNc));

  const fullBytes = statSync(FULL_OUT).size;
  const finalCount = insideNc.length;
  const low = Math.floor(EXPECTED_COUNT * (1 - COUNT_TOLERANCE));
  const high = Math.ceil(EXPECTED_COUNT * (1 + COUNT_TOLERANCE));

  console.log(`Final count: ${finalCount}`);
  console.log(`Full file bytes: ${fullBytes} (${FULL_OUT})`);
  console.log(
    `Largest shard: ${largestShardBytes} bytes (geohash-${largestShardHash}.json, n=${index[largestShardHash]})`
  );
  console.log(`Shards written: ${sortedHashes.length}`);

  if (finalCount < low || finalCount > high) {
    console.error(
      `\n*** WARN: SNAP NC count ${finalCount} is NOT within 5% of ${EXPECTED_COUNT} (expected ${low}-${high}) ***\n`
    );
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
