#!/usr/bin/env node
/**
 * Build data/parks-water-nc.json: NC state parks / state recreation areas
 * plus federal developed sites with documented potable water (Blue Ridge
 * Parkway picnic areas in NC, Great Smoky Mountains NP campgrounds in NC,
 * and USFS / BLRI campgrounds confirmed via Recreation.gov descriptions).
 *
 * Sources:
 *   NC DNCR points:
 *     https://services6.arcgis.com/nRIB86xC7kq6wavB/arcgis/rest/services/NC_State_Parks_Points/FeatureServer/0/query
 *   BLRI picnic schedule:
 *     https://www.nps.gov/blri/planyourvisit/picnicking.htm
 *   GSMNP frontcountry water note:
 *     https://www.nps.gov/grsm/planyourvisit/frontcountry-camping.htm
 *   Recreation.gov campground search + detail API:
 *     https://www.recreation.gov/api/search
 *     https://www.recreation.gov/api/camps/campgrounds/{id}
 *   OSM Overpass (picnic / campground coordinates for BLRI + GRSM names):
 *     https://overpass-api.de/api/interpreter
 *
 * waterResourceType fixture, venueType park, verified false.
 * seasonalNote set when the source indicates seasonal shutoff / Helene closure.
 *
 * Usage: node scripts/fetch-parks-water.mjs
 *    or: npm run fetch-parks-water
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const OUT_PATH = join(DATA, 'parks-water-nc.json');

const NC_PARKS_URL =
  'https://services6.arcgis.com/nRIB86xC7kq6wavB/arcgis/rest/services/NC_State_Parks_Points/FeatureServer/0/query?where=1%3D1&outFields=*&returnGeometry=true&outSR=4326&f=json';
const BLRI_PICNIC_URL = 'https://www.nps.gov/blri/planyourvisit/picnicking.htm';
const GRSM_CAMP_URL =
  'https://www.nps.gov/grsm/planyourvisit/frontcountry-camping.htm';
const RECGOV_SEARCH_URL = 'https://www.recreation.gov/api/search';
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

const NC_PARKS_CACHE = join(CACHE, 'nc-state-parks-points.json');
const BLRI_CACHE = join(CACHE, 'blri-picnicking.html');
const GRSM_CACHE = join(CACHE, 'grsm-frontcountry.html');
const OSM_CACHE = join(CACHE, 'osm-federal-parks-water.json');
const RECGOV_CACHE = join(CACHE, 'recgov-federal-water-sites.json');

const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC parks water)';

/** NC starts on the Parkway near milepost 216.9; keep picnic areas at 217+. */
const BLRI_NC_MILEPOST_MIN = 217;

/** Recreation.gov searches for federal sites that may document drinking water. */
const RECGOV_QUERIES = [
  'Standing Indian Campground',
  'Cheoah Point Campground',
  'North Mills River Campground',
  'Curtis Creek Campground',
  'Smokemont Campground',
  'Deep Creek Campground Great Smoky',
  'Cataloochee Campground',
  'Balsam Mountain Campground',
  'Mount Pisgah Campground',
  'Mortimer Campground',
  'Kuykendall Group Camp',
  'Cove Creek Upper Group Camp',
  'Rocky Bluff Campground',
  'Sunburst Campground',
  'Van Hook Glade',
  'Carolina Hemlocks Rec Area',
  'Briar Bottom Group Campground',
];

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * @param {string} text
 * @returns {string}
 */
function decodeEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

/**
 * @param {string} url
 * @param {RequestInit} init
 * @returns {Promise<Response>}
 */
async function fetchOk(url, init) {
  const res = await fetch(url, {
    ...init,
    headers: {
      'User-Agent': USER_AGENT,
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    throw new Error(`Unreachable: HTTP ${res.status} (${url})`);
  }
  return res;
}

/**
 * @returns {Promise<object[]>}
 */
async function fetchNcStateParks() {
  let json;
  if (existsSync(NC_PARKS_CACHE)) {
    console.log(`  cache hit: ${NC_PARKS_CACHE}`);
    json = JSON.parse(readFileSync(NC_PARKS_CACHE, 'utf8'));
  } else {
    console.log(`Fetching NC State Parks points: ${NC_PARKS_URL}`);
    const res = await fetchOk(NC_PARKS_URL, {
      headers: { Accept: 'application/json' },
    });
    json = await res.json();
    writeFileSync(NC_PARKS_CACHE, `${JSON.stringify(json)}\n`);
  }

  /** @type {object[]} */
  const out = [];
  for (const f of json.features || []) {
    const a = f.attributes || {};
    if (!['SPA', 'SRA'].includes(a.PK_TYPE)) continue;
    const lat = f.geometry?.y;
    const lng = f.geometry?.x;
    out.push({
      name: a.FullName || a.NAME || null,
      agency: 'NC DNCR State Parks',
      county: a.county || null,
      url: a.Website || null,
      seasonalNote: null,
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
      source: 'NC State Parks Points (ArcGIS)',
    });
  }
  return out;
}

/**
 * @param {string} html
 * @returns {{ milepost: number, name: string, status: string }[]}
 */
function parseBlriPicnicTable(html) {
  /** @type {{ milepost: number, name: string, status: string }[]} */
  const out = [];
  for (const tr of html.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
    const cells = [...tr[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(
      (m) => decodeEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))
    );
    if (cells.length < 2) continue;
    const mp = Number(String(cells[0]).replace(/[^\d.]/g, ''));
    if (!Number.isFinite(mp)) continue;
    const name = cells[1];
    if (!/Picnic Area/i.test(name)) continue;
    out.push({
      milepost: mp,
      name,
      status: cells[2] || '',
    });
  }
  return out;
}

/**
 * @returns {Promise<object[]>}
 */
async function fetchBlriPicnicAreas(osmIndex) {
  let html;
  if (existsSync(BLRI_CACHE)) {
    console.log(`  cache hit: ${BLRI_CACHE}`);
    html = readFileSync(BLRI_CACHE, 'utf8');
  } else {
    console.log(`Fetching BLRI picnic areas: ${BLRI_PICNIC_URL}`);
    const res = await fetchOk(BLRI_PICNIC_URL, {
      headers: { Accept: 'text/html' },
    });
    html = await res.text();
    writeFileSync(BLRI_CACHE, html);
  }

  const rows = parseBlriPicnicTable(html).filter(
    (r) => r.milepost >= BLRI_NC_MILEPOST_MIN
  );
  const seasonalBase =
    'Blue Ridge Parkway picnic areas are generally open mid-spring through fall, sunrise to sunset.';

  return rows.map((row) => {
    const key = row.name.toLowerCase();
    const shortKey = key.replace(/\s+picnic area\s*$/i, '').trim();
    const osm =
      osmIndex.get(key) ||
      osmIndex.get(`${shortKey} picnic area`) ||
      [...osmIndex.entries()].find(
        ([k]) => k.includes(shortKey) && /picnic/i.test(k)
      )?.[1] ||
      null;
    let seasonalNote = seasonalBase;
    if (/CLOSED/i.test(row.status)) {
      seasonalNote = `${row.status.trim()}. ${seasonalBase}`;
    }
    return {
      name: row.name,
      agency: 'NPS Blue Ridge Parkway',
      county: null,
      url: BLRI_PICNIC_URL,
      seasonalNote,
      lat: osm ? osm.lat : null,
      lng: osm ? osm.lng : null,
      source: 'NPS Blue Ridge Parkway picnicking page',
      milepost: row.milepost,
    };
  });
}

/**
 * @returns {Promise<Map<string, { lat: number, lng: number }>>}
 */
async function fetchOsmFederalCoords() {
  /** @type {Map<string, { lat: number, lng: number }>} */
  const map = new Map();

  let json;
  if (existsSync(OSM_CACHE)) {
    console.log(`  cache hit: ${OSM_CACHE}`);
    json = JSON.parse(readFileSync(OSM_CACHE, 'utf8'));
  } else {
    const query = `
[out:json][timeout:120];
(
  node["tourism"="picnic_site"]["name"~"Cumberland Knob|Doughton Park|Jeffress Park|Price Park|Linville Falls|Crabtree Falls|Craggy Gardens|Mount Pisgah",i](35.2,-83.5,36.7,-80.5);
  way["tourism"="picnic_site"]["name"~"Cumberland Knob|Doughton Park|Jeffress Park|Price Park|Linville Falls|Crabtree Falls|Craggy Gardens|Mount Pisgah",i](35.2,-83.5,36.7,-80.5);
  node["tourism"="camp_site"]["name"~"Smokemont|Deep Creek|Cataloochee|Balsam Mountain",i](35.3,-84.0,35.8,-82.8);
  way["tourism"="camp_site"]["name"~"Smokemont|Deep Creek|Cataloochee|Balsam Mountain",i](35.3,-84.0,35.8,-82.8);
);
out center tags;
`;
    console.log(`Fetching OSM picnic/camp coordinates: ${OVERPASS_URL}`);
    const res = await fetchOk(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ data: query }).toString(),
    });
    json = await res.json();
    writeFileSync(OSM_CACHE, `${JSON.stringify(json)}\n`);
  }

  for (const el of json.elements || []) {
    const name = el.tags?.name;
    if (!name) continue;
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    map.set(String(name).toLowerCase(), { lat, lng });
  }
  return map;
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function toCoord(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {object} pick
 * @param {object} detail
 * @returns {object | null}
 */
function siteFromRecgov(pick, detail) {
  const cg = detail.campground || detail;
  const descMap = cg.facility_description_map || {};
  const blob = `${Object.values(descMap).join(' ')} ${cg.facility_description || ''}`;
  if (!/drinking water|potable water|water spigot|running water|cold running water/i.test(blob)) {
    return null;
  }

  let seasonalNote = null;
  if (/year-?round/i.test(blob) && /seasonal|winter|closed/i.test(blob)) {
    const m = blob.match(/[^.]*\b(year-?round|seasonal|winter|water)[^.]*\./i);
    if (m) seasonalNote = m[0].replace(/\s+/g, ' ').trim().slice(0, 280);
  } else if (/seasonal|winter|closed for the season|water is shut/i.test(blob)) {
    const m = blob.match(/[^.]*\b(seasonal|winter|water is shut|closed)[^.]*\./i);
    if (m) seasonalNote = m[0].replace(/\s+/g, ' ').trim().slice(0, 280);
  }

  const parent = pick.parent_name || '';
  let agency = 'Federal recreation site';
  if (/Great Smoky/i.test(parent)) agency = 'NPS Great Smoky Mountains National Park';
  else if (/Blue Ridge/i.test(parent)) agency = 'NPS Blue Ridge Parkway';
  else if (/National Forests in North Carolina/i.test(parent)) {
    agency = 'USFS National Forests in North Carolina';
  }

  return {
    name: pick.name || null,
    agency,
    county: null,
    url: pick.entity_id
      ? `https://www.recreation.gov/camping/campgrounds/${pick.entity_id}`
      : 'https://www.recreation.gov/',
    seasonalNote,
    lat: toCoord(pick.latitude),
    lng: toCoord(pick.longitude),
    source: 'Recreation.gov campground detail (drinking water in facility description)',
  };
}

/**
 * @returns {Promise<object[]>}
 */
async function fetchRecgovWaterSites() {
  if (existsSync(RECGOV_CACHE)) {
    console.log(`  cache hit: ${RECGOV_CACHE}`);
    return JSON.parse(readFileSync(RECGOV_CACHE, 'utf8'));
  }

  /** @type {object[]} */
  const out = [];
  /** @type {Set<string>} */
  const seen = new Set();

  for (const q of RECGOV_QUERIES) {
    const searchUrl = `${RECGOV_SEARCH_URL}?${new URLSearchParams({
      q,
      size: '8',
    })}`;
    let searchJson;
    try {
      const res = await fetchOk(searchUrl, {
        headers: { Accept: 'application/json' },
      });
      searchJson = await res.json();
    } catch (err) {
      console.warn(`  recreation.gov search failed for "${q}": ${err.message}`);
      continue;
    }

    const pick = (searchJson.results || []).find((r) => {
      if (r.entity_type !== 'campground') return false;
      const parent = `${r.parent_name || ''} ${r.name || ''}`;
      return /National Forests in North Carolina|Blue Ridge Parkway|Great Smoky/i.test(
        parent
      );
    });
    if (!pick) {
      console.warn(`  no recreation.gov campground pick for "${q}"`);
      await sleep(200);
      continue;
    }

    const eid = String(pick.entity_id || pick.id || '');
    if (!eid || seen.has(eid)) {
      await sleep(200);
      continue;
    }

    try {
      const detailRes = await fetchOk(
        `https://www.recreation.gov/api/camps/campgrounds/${eid}`,
        { headers: { Accept: 'application/json' } }
      );
      const detail = await detailRes.json();
      const site = siteFromRecgov(pick, detail);
      if (site) {
        seen.add(eid);
        out.push(site);
        console.log(`  rec.gov water site: ${site.name}`);
      } else {
        console.log(`  rec.gov skip (no drinking-water text): ${pick.name}`);
      }
    } catch (err) {
      console.warn(`  recreation.gov detail failed for ${eid}: ${err.message}`);
    }
    await sleep(250);
  }

  writeFileSync(RECGOV_CACHE, `${JSON.stringify(out, null, 2)}\n`);
  return out;
}

/**
 * GSMNP NC campgrounds confirmed by NPS frontcountry page to have cold
 * running water, with OSM coordinates when available.
 * @param {Map<string, { lat: number, lng: number }>} osmIndex
 * @returns {Promise<object[]>}
 */
async function fetchGrsmNcCampgrounds(osmIndex) {
  if (!existsSync(GRSM_CACHE)) {
    console.log(`Fetching GSMNP frontcountry camping: ${GRSM_CAMP_URL}`);
    try {
      const res = await fetchOk(GRSM_CAMP_URL, {
        headers: { Accept: 'text/html' },
      });
      writeFileSync(GRSM_CACHE, await res.text());
    } catch (err) {
      console.warn(`  GSMNP page unreachable: ${err.message}`);
    }
  } else {
    console.log(`  cache hit: ${GRSM_CACHE}`);
  }

  const html = existsSync(GRSM_CACHE) ? readFileSync(GRSM_CACHE, 'utf8') : '';
  const hasWaterNote = /cold running water/i.test(html);
  if (!hasWaterNote) {
    console.warn(
      '  GSMNP page missing cold-running-water note; still using OSM NC campgrounds only when rec.gov already covered them'
    );
  }

  const names = [
    {
      name: 'Smokemont Campground',
      seasonalNote:
        'Cades Cove and Smokemont are open year-round; other GSMNP campgrounds are seasonal.',
      osmKeys: ['smokemont campground', 'smokemont'],
    },
    {
      name: 'Deep Creek Campground',
      seasonalNote:
        'GSMNP campgrounds other than Cades Cove and Smokemont are open on a seasonal basis.',
      osmKeys: ['deep creek campground'],
    },
    {
      name: 'Cataloochee Campground',
      seasonalNote:
        'GSMNP campgrounds other than Cades Cove and Smokemont are open on a seasonal basis.',
      osmKeys: ['cataloochee campground'],
    },
    {
      name: 'Balsam Mountain Campground',
      seasonalNote:
        'GSMNP campgrounds other than Cades Cove and Smokemont are open on a seasonal basis.',
      osmKeys: ['balsam mountain campground'],
    },
  ];

  if (!hasWaterNote) return [];

  return names.map((row) => {
    let coords = null;
    for (const key of row.osmKeys) {
      if (osmIndex.has(key)) {
        coords = osmIndex.get(key);
        break;
      }
    }
    return {
      name: row.name,
      agency: 'NPS Great Smoky Mountains National Park',
      county: null,
      url: GRSM_CAMP_URL,
      seasonalNote: row.seasonalNote,
      lat: coords ? coords.lat : null,
      lng: coords ? coords.lng : null,
      source: 'NPS GSMNP frontcountry camping (cold running water)',
    };
  });
}

/**
 * @param {object[]} sites
 * @returns {object[]}
 */
function dedupeByNameAgency(sites) {
  /** @type {Map<string, object>} */
  const map = new Map();
  for (const site of sites) {
    const key = `${String(site.name || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()}|${String(site.agency || '').toLowerCase()}`;
    if (!map.has(key)) {
      map.set(key, site);
      continue;
    }
    const prev = map.get(key);
    const prevMapped =
      Number.isFinite(prev.lat) && Number.isFinite(prev.lng);
    const nextMapped =
      Number.isFinite(site.lat) && Number.isFinite(site.lng);
    if (!prevMapped && nextMapped) map.set(key, site);
  }
  return [...map.values()];
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const osmIndex = await fetchOsmFederalCoords();
  const stateParks = await fetchNcStateParks();
  console.log(`NC state parks/recreation areas: ${stateParks.length}`);

  const blri = await fetchBlriPicnicAreas(osmIndex);
  console.log(`BLRI NC picnic areas: ${blri.length}`);

  const grsm = await fetchGrsmNcCampgrounds(osmIndex);
  console.log(`GSMNP NC campgrounds (page-confirmed water): ${grsm.length}`);

  const recgov = await fetchRecgovWaterSites();
  console.log(`Recreation.gov water-confirmed federal sites: ${recgov.length}`);

  const merged = dedupeByNameAgency([
    ...stateParks,
    ...blri,
    ...grsm,
    ...recgov,
  ]);

  let missingCoords = 0;
  /** @type {object[]} */
  const sites = merged.map((row) => {
    if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) {
      missingCoords += 1;
    }
    return normalizeWaterResource({
      name: row.name,
      agency: row.agency,
      county: row.county,
      url: row.url,
      seasonalNote: row.seasonalNote,
      lat: row.lat,
      lng: row.lng,
      category: 'water',
      waterResourceType: WATER_RESOURCE_TYPES.fixture,
      venueType: WATER_VENUE_TYPES.park,
      verified: false,
      source: row.source,
    });
  });

  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  const mappable = sites.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)
  ).length;

  console.log(`Wrote ${OUT_PATH}`);
  console.log(`  rows: ${sites.length}`);
  console.log(`  mappable: ${mappable}`);
  console.log(`  geocode failures: ${missingCoords} (coords from source GIS/OSM/Recreation.gov; no Census geocode)`);
  console.log(`  source URL (state parks): ${NC_PARKS_URL}`);
  console.log(`  source URL (BLRI picnic): ${BLRI_PICNIC_URL}`);
  console.log(`  source URL (GSMNP camping): ${GRSM_CAMP_URL}`);
  console.log(`  source URL (Recreation.gov): ${RECGOV_SEARCH_URL}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
