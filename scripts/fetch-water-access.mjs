#!/usr/bin/env node
/**
 * Fetch NC public drinking water fixtures from OpenStreetMap Overpass and write
 * data/water-access-nc.json (waterResourceType: fixture).
 *
 * Explicit drinking_water=yes (and classic fountain/tap tags) -> verified true.
 * Bare highway=rest_area with no drinking_water tag -> verified false.
 *
 * Proximity-dedupes against curated water datasets (libraries, optional Prompt 9
 * files) and NCDOT rest-area geometry before write. Does not use mergeSites()
 * from dedupe.js (food-provider name/address rules); uses haversineMeters only.
 *
 * Usage: node scripts/fetch-water-access.mjs
 *    or: npm run fetch-water-access
 *
 * Raw Overpass JSON is cached under data/.cache/ for cheap reruns.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { haversineMeters } from '../src/lib/dedupe.js';
import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'water-access-nc.json');
const CACHE_PATH = join(CACHE, 'overpass-water-access-nc-v3.json');
const NCDOT_REST_CACHE = join(CACHE, 'ncdot-rest-area-centroids.json');
const PREVIOUS_FIXTURE_COUNT = 623;
const DEDUPE_METERS = 150;

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map)';

const NCDOT_ROADS_QUERY =
  'https://gis11.services.ncdot.gov/arcgis/rest/services/NCDOT_StateMaintainedRoadsQtr/MapServer/0/query';

/** Optional curated layers from Prompts 9/10 (load if present). */
const CURATED_DEDUPE_FILES = [
  { path: join(DATA, 'libraries-nc.json'), label: 'libraries' },
  { path: join(DATA, 'rest-areas-nc.json'), label: 'rest_areas' },
  { path: join(DATA, 'parks-water-nc.json'), label: 'parks' },
  { path: join(DATA, 'extension-offices-nc.json'), label: 'extension_offices' },
  { path: join(DATA, 'testing-labs-nc.json'), label: 'testing_labs' },
];

const OVERPASS_QUERY = `
[out:json][timeout:240];
area["ISO3166-2"="US-NC"][admin_level=4]->.nc;
(
  node["amenity"="drinking_water"](area.nc);
  way["amenity"="drinking_water"](area.nc);
  node["drinking_water"="yes"](area.nc);
  way["drinking_water"="yes"](area.nc);
  node["amenity"="water_point"](area.nc);
  way["amenity"="water_point"](area.nc);
  node["man_made"="water_tap"](area.nc);
  way["man_made"="water_tap"](area.nc);
  node["fountain"="drinking"](area.nc);
  way["fountain"="drinking"](area.nc);
  node["drinking_water:refill"="yes"](area.nc);
  way["drinking_water:refill"="yes"](area.nc);
  node["highway"="rest_area"](area.nc);
  way["highway"="rest_area"](area.nc);
  node["tourism"="camp_site"]["drinking_water"="yes"](area.nc);
  way["tourism"="camp_site"]["drinking_water"="yes"](area.nc);
  node["amenity"="toilets"]["drinking_water"="yes"](area.nc);
  way["amenity"="toilets"]["drinking_water"="yes"](area.nc);
  node["leisure"="park"]["drinking_water"="yes"](area.nc);
  way["leisure"="park"]["drinking_water"="yes"](area.nc);
  node["amenity"="shelter"]["drinking_water"="yes"](area.nc);
  way["amenity"="shelter"]["drinking_water"="yes"](area.nc);
  node["man_made"="water_well"]["drinking_water"="yes"](area.nc);
  way["man_made"="water_well"]["drinking_water"="yes"](area.nc);
);
out center tags;
`.trim();

/**
 * @param {Record<string, string> | undefined} tags
 * @returns {boolean}
 */
function shouldExclude(tags) {
  if (!tags) return false;
  if (tags.drinking_water === 'no') return true;
  if (tags.access === 'private') return true;
  return false;
}

/**
 * Prefer the most specific new-query tag for reporting; else classic fixture tags.
 * @param {Record<string, string>} tags
 * @returns {string}
 */
function classifyMatchTag(tags) {
  if (tags.highway === 'rest_area') return 'highway=rest_area';
  if (tags.tourism === 'camp_site' && tags.drinking_water === 'yes') {
    return 'tourism=camp_site+drinking_water=yes';
  }
  if (tags.amenity === 'toilets' && tags.drinking_water === 'yes') {
    return 'amenity=toilets+drinking_water=yes';
  }
  if (tags.leisure === 'park' && tags.drinking_water === 'yes') {
    return 'leisure=park+drinking_water=yes';
  }
  if (tags.amenity === 'shelter' && tags.drinking_water === 'yes') {
    return 'amenity=shelter+drinking_water=yes';
  }
  if (tags.man_made === 'water_well' && tags.drinking_water === 'yes') {
    return 'man_made=water_well+drinking_water=yes';
  }
  if (tags.amenity === 'drinking_water') return 'amenity=drinking_water';
  if (tags.fountain === 'drinking') return 'fountain=drinking';
  if (tags['drinking_water:refill'] === 'yes') {
    return 'drinking_water:refill=yes';
  }
  if (tags.amenity === 'water_point') return 'amenity=water_point';
  if (tags.man_made === 'water_tap') return 'man_made=water_tap';
  if (tags.drinking_water === 'yes') return 'drinking_water=yes';
  return 'other';
}

/**
 * @param {Record<string, string>} tags
 * @returns {boolean}
 */
function hasExplicitDrinkingWaterYes(tags) {
  return tags.drinking_water === 'yes';
}

/**
 * @param {Record<string, string>} tags
 * @returns {boolean}
 */
function isClassicWaterFixture(tags) {
  return (
    tags.amenity === 'drinking_water' ||
    tags.amenity === 'water_point' ||
    tags.man_made === 'water_tap' ||
    tags.fountain === 'drinking' ||
    tags['drinking_water:refill'] === 'yes'
  );
}

/**
 * @param {Record<string, string>} tags
 * @returns {string}
 */
function venueTypeFromTags(tags) {
  if (tags.highway === 'rest_area') return WATER_VENUE_TYPES.rest_area;
  if (tags.leisure === 'park') return WATER_VENUE_TYPES.park;
  return WATER_VENUE_TYPES.mapped_fixture;
}

/**
 * @param {Record<string, string>} tags
 * @returns {boolean}
 */
function verifiedFromTags(tags) {
  if (hasExplicitDrinkingWaterYes(tags) || isClassicWaterFixture(tags)) {
    return true;
  }
  // Bare rest_area: NCDOT/OSM assert the place, not a fountain.
  if (tags.highway === 'rest_area') return false;
  return true;
}

/**
 * @param {Record<string, string> | undefined} tags
 * @returns {string | null}
 */
function addressFromTags(tags) {
  if (!tags) return null;
  const line = [
    [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' '),
    tags['addr:city'],
    tags['addr:state'],
    tags['addr:postcode'],
  ]
    .map((part) => (part ? String(part).trim() : ''))
    .filter(Boolean)
    .join(', ');
  return line || null;
}

/**
 * @param {Record<string, string> | undefined} tags
 * @returns {string}
 */
function accessTypeFromTags(tags) {
  if (!tags) return 'Public drinking water';
  if (tags.highway === 'rest_area') {
    if (tags.drinking_water === 'yes') return 'Rest area (drinking water tagged)';
    return 'Rest area (water not individually tagged)';
  }
  if (
    tags['drinking_water:refill'] === 'yes' ||
    tags.fountain === 'bottle_refill' ||
    tags.bottle === 'yes'
  ) {
    return 'Bottle refill station';
  }
  if (tags.amenity === 'water_point') return 'Water point';
  if (tags.man_made === 'water_tap') return 'Water tap';
  if (tags.man_made === 'water_well') return 'Water well';
  if (tags.amenity === 'toilets' && tags.drinking_water === 'yes') {
    return 'Toilets with drinking water';
  }
  if (tags.amenity === 'shelter' && tags.drinking_water === 'yes') {
    return 'Shelter with drinking water';
  }
  if (tags.tourism === 'camp_site' && tags.drinking_water === 'yes') {
    return 'Camp site with drinking water';
  }
  if (tags.leisure === 'park' && tags.drinking_water === 'yes') {
    return 'Park with drinking water';
  }
  if (tags.amenity === 'drinking_water' || tags.fountain === 'drinking') {
    return 'Drinking fountain';
  }
  if (tags.drinking_water === 'yes') return 'Drinking water';
  return 'Public drinking water';
}

/**
 * @param {Record<string, string> | undefined} tags
 * @returns {boolean | null}
 */
function indoorFromTags(tags) {
  if (!tags || tags.indoor == null || tags.indoor === '') return null;
  if (tags.indoor === 'yes') return true;
  if (tags.indoor === 'no') return false;
  return null;
}

/**
 * @param {object} el Overpass element
 * @returns {object | null}
 */
function mapOverpassElement(el) {
  if (!el || (el.type !== 'node' && el.type !== 'way')) return null;

  let lat = null;
  let lng = null;
  if (el.type === 'node') {
    lat = Number(el.lat);
    lng = Number(el.lon);
  } else if (el.center) {
    lat = Number(el.center.lat);
    lng = Number(el.center.lon);
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const tags = el.tags || {};
  if (shouldExclude(tags)) return null;
  if (tags.man_made === 'water_tap' && tags.drinking_water === 'no') {
    return null;
  }

  const matchTag = classifyMatchTag(tags);
  const name =
    typeof tags.name === 'string' && tags.name.trim()
      ? tags.name.trim()
      : matchTag === 'highway=rest_area'
        ? 'Highway rest area'
        : 'Public drinking water';

  return normalizeWaterResource({
    name,
    lat,
    lng,
    address: addressFromTags(tags),
    category: 'water',
    waterResourceType: WATER_RESOURCE_TYPES.fixture,
    venueType: venueTypeFromTags(tags),
    verified: verifiedFromTags(tags),
    accessType: accessTypeFromTags(tags),
    indoor: indoorFromTags(tags),
    wheelchair: tags.wheelchair || null,
    operator: tags.operator || null,
    osmId: `${el.type}/${el.id}`,
    matchTag,
    source: 'OpenStreetMap',
  });
}

/**
 * @returns {Promise<object>}
 */
async function fetchOverpass() {
  if (existsSync(CACHE_PATH)) {
    console.log(`  cache hit: ${CACHE_PATH}`);
    return JSON.parse(readFileSync(CACHE_PATH, 'utf8'));
  }

  console.log('  querying Overpass for NC drinking water fixtures...');
  const res = await fetch(OVERPASS_URL, {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: `data=${encodeURIComponent(OVERPASS_QUERY)}`,
  });
  if (!res.ok) {
    throw new Error(`Overpass HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data || !Array.isArray(data.elements)) {
    throw new Error('Overpass response missing elements array');
  }
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(CACHE_PATH, `${JSON.stringify(data)}\n`);
  console.log(`  wrote ${CACHE_PATH} (${data.elements.length} elements)`);
  return data;
}

/**
 * @param {unknown} payload
 * @returns {object[]}
 */
function rowsFromFile(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.sites)) return payload.sites;
  if (payload && Array.isArray(payload.locations)) return payload.locations;
  return [];
}

/**
 * @returns {{ label: string, points: { lat: number, lng: number }[] }[]}
 */
function loadCuratedDedupeLayers() {
  /** @type {{ label: string, points: { lat: number, lng: number }[] }[]} */
  const layers = [];
  for (const file of CURATED_DEDUPE_FILES) {
    if (!existsSync(file.path)) {
      console.log(`  curated skip (missing): ${file.label}`);
      continue;
    }
    const rows = rowsFromFile(JSON.parse(readFileSync(file.path, 'utf8')));
    const points = rows
      .map((r) => ({ lat: Number(r.lat), lng: Number(r.lng) }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    console.log(`  curated ${file.label}: ${points.length} points`);
    layers.push({ label: file.label, points });
  }
  return layers;
}

/**
 * Centroid of a GeoJSON LineString / MultiLineString in WGS84.
 * @param {object} geometry
 * @returns {{ lat: number, lng: number } | null}
 */
function geometryCentroid(geometry) {
  if (!geometry) return null;
  /** @type {number[][]} */
  let coords = [];
  if (geometry.type === 'LineString') {
    coords = geometry.coordinates || [];
  } else if (geometry.type === 'MultiLineString') {
    for (const line of geometry.coordinates || []) {
      coords.push(...line);
    }
  } else if (geometry.type === 'Point') {
    const [lng, lat] = geometry.coordinates || [];
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    return null;
  }
  if (!coords.length) return null;
  let sumLat = 0;
  let sumLng = 0;
  let n = 0;
  for (const c of coords) {
    const lng = Number(c[0]);
    const lat = Number(c[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    sumLat += lat;
    sumLng += lng;
    n += 1;
  }
  if (!n) return null;
  return { lat: sumLat / n, lng: sumLng / n };
}

/**
 * NCDOT rest-area road segments (RouteClass 81) as centroids for proximity dedupe.
 * @returns {Promise<{ lat: number, lng: number }[]>}
 */
async function loadNcdotRestAreaPoints() {
  if (existsSync(NCDOT_REST_CACHE)) {
    console.log(`  cache hit: ${NCDOT_REST_CACHE}`);
    return JSON.parse(readFileSync(NCDOT_REST_CACHE, 'utf8'));
  }

  console.log('  fetching NCDOT RouteClass=81 rest-area geometry for dedupe...');
  /** @type {{ lat: number, lng: number }[]} */
  const points = [];
  let offset = 0;
  const pageSize = 1000;
  for (;;) {
    const url = new URL(NCDOT_ROADS_QUERY);
    url.searchParams.set('where', "RouteClass='81'");
    url.searchParams.set('outFields', 'OBJECTID,RouteName,RouteID');
    url.searchParams.set('returnGeometry', 'true');
    url.searchParams.set('outSR', '4326');
    url.searchParams.set('resultOffset', String(offset));
    url.searchParams.set('resultRecordCount', String(pageSize));
    url.searchParams.set('f', 'geojson');

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`NCDOT rest-area query HTTP ${res.status}`);
    }
    const geo = await res.json();
    if (geo.error) {
      throw new Error(
        `NCDOT rest-area query error: ${JSON.stringify(geo.error)}`
      );
    }
    const features = geo.features || [];
    for (const f of features) {
      const c = geometryCentroid(f.geometry);
      if (c) points.push(c);
    }
    if (features.length < pageSize) break;
    offset += features.length;
  }

  writeFileSync(NCDOT_REST_CACHE, `${JSON.stringify(points)}\n`);
  console.log(`  wrote ${NCDOT_REST_CACHE} (${points.length} centroids)`);
  return points;
}

/**
 * @param {{ lat: number, lng: number }} point
 * @param {{ lat: number, lng: number }[]} others
 * @param {number} meters
 * @returns {boolean}
 */
function withinMetersOfAny(point, others, meters) {
  for (const o of others) {
    if (haversineMeters(point.lat, point.lng, o.lat, o.lng) <= meters) {
      return true;
    }
  }
  return false;
}

/**
 * @param {object[]} sites
 * @param {{ label: string, points: { lat: number, lng: number }[] }[]} layers
 * @returns {{ kept: object[], dropped: Record<string, number> }}
 */
function proximityDedupe(sites, layers) {
  /** @type {Record<string, number>} */
  const dropped = {};
  const kept = [];

  for (const site of sites) {
    let dropLabel = null;
    for (const layer of layers) {
      if (!layer.points.length) continue;
      // Rest-area OSM nodes only against NCDOT / curated rest areas.
      if (layer.label === 'ncdot_rest_areas' || layer.label === 'rest_areas') {
        if (site.matchTag !== 'highway=rest_area') continue;
      }
      if (
        withinMetersOfAny(
          { lat: site.lat, lng: site.lng },
          layer.points,
          DEDUPE_METERS
        )
      ) {
        dropLabel = layer.label;
        break;
      }
    }
    if (dropLabel) {
      dropped[dropLabel] = (dropped[dropLabel] || 0) + 1;
      continue;
    }
    kept.push(site);
  }

  return { kept, dropped };
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  console.log(
    'Note: src/lib/dedupe.js mergeSites()/evaluateMerge() are food-provider name+address rules; this script reuses haversineMeters only for a flat 150m proximity gate.'
  );

  const data = await fetchOverpass();
  /** @type {Map<string, object>} */
  const byId = new Map();
  for (const el of data.elements) {
    const site = mapOverpassElement(el);
    if (!site) continue;
    byId.set(site.osmId, site);
  }

  const beforeDedupe = [...byId.values()];
  /** @type {Record<string, number>} */
  const tagCountsBefore = {};
  for (const s of beforeDedupe) {
    const key = s.matchTag || 'other';
    tagCountsBefore[key] = (tagCountsBefore[key] || 0) + 1;
  }

  const curated = loadCuratedDedupeLayers();
  const ncdotPoints = await loadNcdotRestAreaPoints();
  const hasCuratedRestAreas = curated.some((l) => l.label === 'rest_areas');
  // Only drop OSM rest_areas against NCDOT when the curated NCDOT-derived
  // rest-areas file exists (and will be merged elsewhere). Otherwise dropping
  // here removes the only map dots for those places.
  const dedupeLayers = [...curated];
  if (hasCuratedRestAreas) {
    dedupeLayers.push({ label: 'ncdot_rest_areas', points: ncdotPoints });
  } else {
    console.log(
      `  NCDOT rest-area centroids loaded (${ncdotPoints.length}) for overlap stats only; not dropping OSM rest_areas until data/rest-areas-nc.json exists`
    );
    let overlap = 0;
    for (const s of beforeDedupe) {
      if (s.matchTag !== 'highway=rest_area') continue;
      if (
        withinMetersOfAny(
          { lat: s.lat, lng: s.lng },
          ncdotPoints,
          DEDUPE_METERS
        )
      ) {
        overlap += 1;
      }
    }
    console.log(
      `  OSM highway=rest_area within 150m of NCDOT geometry: ${overlap}`
    );
  }

  const { kept, dropped } = proximityDedupe(beforeDedupe, dedupeLayers);

  // Strip internal matchTag from published JSON? Keep for transparency in data
  // file is fine for debugging; user didn't forbid it. Keep it.
  const sites = kept.sort((a, b) => a.osmId.localeCompare(b.osmId));

  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  /** @type {Record<string, number>} */
  const tagCountsAfter = {};
  for (const s of sites) {
    const key = s.matchTag || 'other';
    tagCountsAfter[key] = (tagCountsAfter[key] || 0) + 1;
  }

  const delta = sites.length - PREVIOUS_FIXTURE_COUNT;
  console.log(`✓ Wrote ${OUT_PATH}`);
  console.log(`Total fixture points: ${sites.length}`);
  console.log(
    `Delta from previous ${PREVIOUS_FIXTURE_COUNT}: ${delta >= 0 ? '+' : ''}${delta}`
  );
  console.log('By matchTag (after proximity dedupe):');
  for (const key of Object.keys(tagCountsAfter).sort()) {
    console.log(`  ${key}: ${tagCountsAfter[key]}`);
  }
  console.log('Proximity drops (within 150m of curated / NCDOT):');
  if (!Object.keys(dropped).length) {
    console.log('  (none)');
  } else {
    for (const key of Object.keys(dropped).sort()) {
      console.log(`  vs ${key}: ${dropped[key]}`);
    }
  }
  console.log(
    `Verified true: ${sites.filter((s) => s.verified).length}; verified false: ${sites.filter((s) => !s.verified).length}`
  );

  if (sites.length < 100) {
    console.log(
      `WARNING: only ${sites.length} sites (expected >= 100); Overpass query or NC area filter may have failed`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
