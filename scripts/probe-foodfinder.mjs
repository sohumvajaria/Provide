#!/usr/bin/env node
/**
 * Read-only probe: can CENC FoodFinder cover the 17 zero-food counties?
 * Usage: node scripts/probe-foodfinder.mjs
 *
 * Writes NO data files. Prints results only.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COUNTIES_PATH = join(ROOT, 'data', 'nc-counties.geojson');

/** Same endpoint used by scripts/refresh-food-sources.mjs and data-sources.js */
const FOOD_FINDER_LOCATIONS_URL =
  'https://foodfinder.foodbankcenc.org/api/v1/locations';

const BANK_PROBES = [
  {
    label: 'MANNA FoodBank',
    counties: [
      'Cherokee',
      'Clay',
      'Graham',
      'Swain',
      'Jackson',
      'Macon',
      'Yancey',
      'Polk',
    ],
  },
  {
    label: 'Food Bank of the Albemarle',
    counties: [
      'Bertie',
      'Gates',
      'Hertford',
      'Hyde',
      'Tyrrell',
      'Washington',
      'Dare',
    ],
  },
  {
    label: 'Second Harvest NWNC',
    counties: ['Alleghany'],
  },
  {
    label: 'Second Harvest Metrolina',
    counties: ['Anson'],
  },
  {
    label: 'CONTROL Food Bank CENC (Wake County)',
    counties: ['Wake'],
  },
];

function countyBasename(feature) {
  const props = feature.properties || {};
  if (typeof props.BASENAME === 'string' && props.BASENAME.trim()) {
    return props.BASENAME.trim();
  }
  if (typeof props.NAME === 'string' && props.NAME.trim()) {
    return props.NAME.replace(/\s+County$/i, '').trim();
  }
  return null;
}

function walkCoords(geom, visit) {
  if (!geom) return;
  const type = geom.type;
  const coords = geom.coordinates;
  if (type === 'Polygon') {
    for (const ring of coords) {
      for (const pair of ring) visit(pair);
    }
  } else if (type === 'MultiPolygon') {
    for (const poly of coords) {
      for (const ring of poly) {
        for (const pair of ring) visit(pair);
      }
    }
  } else {
    throw new Error(`Unsupported geometry type: ${type}`);
  }
}

function bboxFromCountyNames(features, names) {
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  const matched = [];
  for (const feature of features) {
    const base = countyBasename(feature);
    if (base && wanted.has(base.toLowerCase())) matched.push(feature);
  }

  const missing = names.filter(
    (n) => !matched.some((f) => countyBasename(f)?.toLowerCase() === n.toLowerCase())
  );
  if (missing.length) {
    throw new Error(`County polygons not found: ${missing.join(', ')}`);
  }

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  for (const feature of matched) {
    walkCoords(feature.geometry, ([lng, lat]) => {
      if (lng < minLng) minLng = lng;
      if (lat < minLat) minLat = lat;
      if (lng > maxLng) maxLng = lng;
      if (lat > maxLat) maxLat = lat;
    });
  }

  return {
    minLng,
    minLat,
    maxLng,
    maxLat,
    matchedCounties: matched.map((f) => countyBasename(f)),
  };
}

function pointInBbox(lat, lng, bbox) {
  return (
    lat >= bbox.minLat &&
    lat <= bbox.maxLat &&
    lng >= bbox.minLng &&
    lng <= bbox.maxLng
  );
}

function printKnownEndpoint() {
  console.log('=== CENC FoodFinder fetch as used in this repo ===');
  console.log('Files:');
  console.log('  scripts/refresh-food-sources.mjs');
  console.log('  data-sources.js (FOOD_FINDER_API / loadFoodFinderLocations)');
  console.log('Endpoint:');
  console.log(`  GET ${FOOD_FINDER_LOCATIONS_URL}`);
  console.log('Query params:');
  console.log('  (none)');
  console.log('Headers:');
  console.log("  Accept: 'application/json'");
  console.log('Auth:');
  console.log('  (none)');
  console.log('');
}

async function fetchFoodFinder(bbox) {
  // Attach bbox-style params for the probe. The repo's production fetch uses
  // no query params; include these so we can see whether the server filters.
  const url = new URL(FOOD_FINDER_LOCATIONS_URL);
  url.searchParams.set('minLat', String(bbox.minLat));
  url.searchParams.set('minLng', String(bbox.minLng));
  url.searchParams.set('maxLat', String(bbox.maxLat));
  url.searchParams.set('maxLng', String(bbox.maxLng));
  url.searchParams.set('bbox', `${bbox.minLng},${bbox.minLat},${bbox.maxLng},${bbox.maxLat}`);

  const res = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
  });

  let body = null;
  let parseError = null;
  try {
    body = await res.json();
  } catch (err) {
    parseError = err instanceof Error ? err.message : String(err);
  }

  const locations = Array.isArray(body?.locations) ? body.locations : [];
  return {
    status: res.status,
    requestUrl: url.toString(),
    parseError,
    meta: body?.meta ?? null,
    locations,
  };
}

async function main() {
  printKnownEndpoint();

  const counties = JSON.parse(readFileSync(COUNTIES_PATH, 'utf8'));
  if (!Array.isArray(counties.features) || counties.features.length !== 100) {
    throw new Error(
      `Expected 100 features in data/nc-counties.geojson, got ${counties.features?.length}`
    );
  }

  for (const probe of BANK_PROBES) {
    const bbox = bboxFromCountyNames(counties.features, probe.counties);
    console.log('='.repeat(72));
    console.log(probe.label);
    console.log(`Counties: ${bbox.matchedCounties.join(', ')}`);
    console.log(
      `BBox (from polygons): west=${bbox.minLng} south=${bbox.minLat} east=${bbox.maxLng} north=${bbox.maxLat}`
    );

    const result = await fetchFoodFinder(bbox);
    console.log(`HTTP status: ${result.status}`);
    console.log(`Request URL: ${result.requestUrl}`);
    if (result.parseError) {
      console.log(`JSON parse error: ${result.parseError}`);
      continue;
    }

    console.log(`API locations array length: ${result.locations.length}`);
    if (result.meta?.pagination) {
      console.log(
        `API meta.pagination.total_count: ${result.meta.pagination.total_count}`
      );
    }

    const inBbox = result.locations.filter((loc) => {
      const lat = Number(loc.latitude);
      const lng = Number(loc.longitude);
      return Number.isFinite(lat) && Number.isFinite(lng) && pointInBbox(lat, lng, bbox);
    });
    console.log(
      `Client-filtered locations inside county bbox: ${inBbox.length}`
    );

    const samples = (inBbox.length ? inBbox : result.locations).slice(0, 3);
    console.log(
      `Sample source: ${inBbox.length ? 'inside bbox' : 'full API response (bbox empty)'}`
    );
    console.log(`Sample count printed: ${samples.length}`);
    for (let i = 0; i < samples.length; i += 1) {
      console.log(`--- sample ${i + 1} (all fields) ---`);
      console.log(JSON.stringify(samples[i], null, 2));
    }
    console.log('');
  }

  console.log('=== Interpretation helper ===');
  console.log(
    'If CONTROL (Wake) has in-bbox records and the four bank bboxes have zero in-bbox records,'
  );
  console.log(
    'the CENC FoodFinder host is territory-scoped and we need per-bank providers.'
  );
  console.log(
    'If all five have in-bbox records from this same host, one afternoon can expand coverage.'
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
