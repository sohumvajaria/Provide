#!/usr/bin/env node
/**
 * Per-county coverage audit for NC food resources.
 * Usage: node scripts/coverage-audit.mjs
 *
 * Read-only for existing site caches. May create data/nc-counties.geojson
 * and writes data/coverage-audit.json (including population / area density).
 *
 * Population: Census ACS 5-year B01003 via CENSUS_API_KEY, else Census Reporter.
 * Land area: computed from data/nc-counties.geojson geometry.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';

import { isCurrentlyAvailable, isInSeason } from '../src/lib/schedule.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const COUNTIES_PATH = join(DATA, 'nc-counties.geojson');
const OUT_PATH = join(DATA, 'coverage-audit.json');
const CEP_PATH = join(DATA, 'cep-schools-nc.json');
const SUMMER_PATH = join(DATA, 'summer-meals-nc.json');

const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map; contact via GitHub issues)';

const TIGERWEB_COUNTIES_QUERY =
  'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query';

/** ACS 5-year total population via Census Reporter (no API key required). */
const CENSUS_REPORTER_POP_URL =
  'https://api.censusreporter.org/1.0/data/show/latest?table_ids=B01003&geo_ids=050%7C04000US37';

const SQ_METERS_PER_SQ_MILE = 2589988.110336;
const EARTH_RADIUS_M = 6378137;
const THIN_LIST_SIZE = 15;

const LAYERS = [
  {
    file: 'nc211-food-pantries.json',
    layer: 'pantry',
    nameField: 'name',
    latField: 'lat',
    lngField: 'lng',
  },
  {
    file: 'nc211-soup-kitchens.json',
    layer: 'meals',
    nameField: 'name',
    latField: 'lat',
    lngField: 'lng',
  },
  {
    file: 'wic-nc.json',
    layer: 'wic',
    nameField: 'name',
    latField: 'lat',
    lngField: 'lng',
  },
  {
    file: 'foodbankcenc-locations.json',
    layer: 'cenc',
    nameField: 'name',
    latField: 'lat',
    lngField: 'lng',
  },
  {
    file: 'vivery/manna.json',
    layer: 'vivery',
    nameField: 'name',
    latField: 'lat',
    lngField: 'lng',
    wrappedSites: true,
  },
  {
    file: 'vivery/albemarle.json',
    layer: 'vivery',
    nameField: 'name',
    latField: 'lat',
    lngField: 'lng',
    wrappedSites: true,
  },
  {
    file: 'metrolina.json',
    layer: 'metrolina',
    nameField: 'name',
    latField: 'lat',
    lngField: 'lng',
    wrappedSites: true,
  },
  {
    file: 'nwnc.json',
    layer: 'nwnc',
    nameField: 'name',
    latField: 'lat',
    lngField: 'lng',
    wrappedSites: true,
  },
  {
    file: 'senc.json',
    layer: 'senc',
    nameField: 'name',
    latField: 'lat',
    lngField: 'lng',
    wrappedSites: true,
  },
];

function isNumericCoord(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

async function ensureCountiesGeojson() {
  if (existsSync(COUNTIES_PATH)) {
    const existing = loadJson(COUNTIES_PATH);
    const n = Array.isArray(existing.features) ? existing.features.length : 0;
    console.log(`Using existing ${COUNTIES_PATH} (${n} features)`);
    return existing;
  }

  console.log('data/nc-counties.geojson missing. Downloading NC counties from TIGERweb...');
  const params = new URLSearchParams({
    where: "STATE='37'",
    outFields: 'GEOID,NAME,BASENAME,STATE,COUNTY',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
    resultRecordCount: '200',
  });
  const url = `${TIGERWEB_COUNTIES_QUERY}?${params.toString()}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`TIGERweb download failed: HTTP ${res.status}`);
  }
  const geojson = await res.json();
  if (geojson.error) {
    throw new Error(`TIGERweb error: ${JSON.stringify(geojson.error)}`);
  }
  const n = Array.isArray(geojson.features) ? geojson.features.length : 0;
  console.log(`Downloaded county feature count: ${n}`);
  if (n !== 100) {
    console.warn(`Expected 100 NC counties, got ${n}`);
  }
  mkdirSync(DATA, { recursive: true });
  writeFileSync(COUNTIES_PATH, `${JSON.stringify(geojson)}\n`, 'utf8');
  console.log(`Wrote ${COUNTIES_PATH}`);
  return geojson;
}

function normalizeSites() {
  const sites = [];
  const ungeocoded = {
    pantry: 0,
    meals: 0,
    wic: 0,
    cenc: 0,
    vivery: 0,
    metrolina: 0,
    nwnc: 0,
    senc: 0,
  };
  const seenViveryIds = new Set();
  const seenMetrolinaIds = new Set();
  const seenNwncIds = new Set();
  const seenSencIds = new Set();

  for (const spec of LAYERS) {
    const path = join(DATA, spec.file);
    if (!existsSync(path)) {
      console.warn(`Skipping missing layer file: ${spec.file}`);
      continue;
    }
    const raw = loadJson(path);
    const rows = spec.wrappedSites
      ? Array.isArray(raw?.sites)
        ? raw.sites
        : null
      : raw;
    if (!Array.isArray(rows)) {
      throw new Error(`${spec.file} is not a JSON array of sites`);
    }

    for (const row of rows) {
      if (spec.layer === 'vivery') {
        const externalId = row.externalId;
        if (typeof externalId === 'string') {
          if (seenViveryIds.has(externalId)) continue;
          seenViveryIds.add(externalId);
        }
      }
      if (spec.layer === 'metrolina') {
        const externalId = row.externalId;
        if (typeof externalId === 'string') {
          if (seenMetrolinaIds.has(externalId)) continue;
          seenMetrolinaIds.add(externalId);
        }
      }
      if (spec.layer === 'nwnc') {
        const externalId = row.externalId;
        if (typeof externalId === 'string') {
          if (seenNwncIds.has(externalId)) continue;
          seenNwncIds.add(externalId);
        }
      }
      if (spec.layer === 'senc') {
        const externalId = row.externalId;
        if (typeof externalId === 'string') {
          if (seenSencIds.has(externalId)) continue;
          seenSencIds.add(externalId);
        }
      }
      const name = row[spec.nameField];
      const lat = row[spec.latField];
      const lng = row[spec.lngField];
      if (!isNumericCoord(lat) || !isNumericCoord(lng)) {
        ungeocoded[spec.layer] += 1;
        continue;
      }
      sites.push({
        name: typeof name === 'string' ? name : null,
        lat,
        lng,
        layer: spec.layer,
      });
    }
  }

  return { sites, ungeocoded };
}

/**
 * Placeable CEP only. Never enter food_assistance_now; always cep_school_year.
 * needsGeocode / non-finite coords are dropped (same rule as the map loader).
 * @returns {{ placeable: object[], droppedNeedsGeocode: number }}
 */
function loadCepSites() {
  if (!existsSync(CEP_PATH)) {
    console.warn('Skipping missing CEP file: cep-schools-nc.json');
    return { placeable: [], droppedNeedsGeocode: 0 };
  }
  const raw = loadJson(CEP_PATH);
  const rows = Array.isArray(raw?.sites) ? raw.sites : [];
  let droppedNeedsGeocode = 0;
  const placeable = [];
  for (const row of rows) {
    if (
      !row ||
      !isNumericCoord(row.lat) ||
      !isNumericCoord(row.lng) ||
      row.needsGeocode === true
    ) {
      droppedNeedsGeocode += 1;
      continue;
    }
    placeable.push({
      name: typeof row.name === 'string' ? row.name : null,
      lat: row.lat,
      lng: row.lng,
      countyFips:
        typeof row.countyFips === 'string' ? row.countyFips : null,
      season: 'school_year',
      layer: 'cep',
    });
  }
  return { placeable, droppedNeedsGeocode };
}

/**
 * Summer meals: only currently-available (season + window) count toward
 * food_assistance_now / summer_meals_now.
 * @param {Date} today
 * @returns {{ active: object[], inactive: number, total: number }}
 */
function loadSummerMealsActive(today) {
  if (!existsSync(SUMMER_PATH)) {
    console.warn('Skipping missing summer meals file: summer-meals-nc.json');
    return { active: [], inactive: 0, total: 0 };
  }
  const raw = loadJson(SUMMER_PATH);
  const rows = Array.isArray(raw?.sites) ? raw.sites : [];
  const active = [];
  let inactive = 0;
  for (const row of rows) {
    if (!row || !isNumericCoord(row.lat) || !isNumericCoord(row.lng)) {
      inactive += 1;
      continue;
    }
    const site = {
      name: typeof row.name === 'string' ? row.name : null,
      lat: row.lat,
      lng: row.lng,
      county: typeof row.county === 'string' ? row.county : null,
      season: 'summer',
      windowStart: row.windowStart ?? null,
      windowEnd: row.windowEnd ?? null,
      layer: 'summer_meals',
    };
    if (!isCurrentlyAvailable(site, today)) {
      inactive += 1;
      continue;
    }
    active.push(site);
  }
  return { active, inactive, total: rows.length };
}

function countyLabel(feature) {
  const props = feature.properties || {};
  if (typeof props.BASENAME === 'string' && props.BASENAME.trim()) {
    return props.BASENAME.trim();
  }
  if (typeof props.NAME === 'string' && props.NAME.trim()) {
    return props.NAME.replace(/\s+County$/i, '').trim();
  }
  return props.GEOID || 'Unknown';
}

function assignSitesToCounties(sites, counties) {
  const features = counties.features || [];
  const byCounty = new Map();
  for (const feature of features) {
    const name = countyLabel(feature);
    byCounty.set(name, {
      county: name,
      geoid: feature.properties?.GEOID ?? null,
      pantry: 0,
      meals: 0,
      wic: 0,
      cenc: 0,
      vivery: 0,
      metrolina: 0,
      nwnc: 0,
      senc: 0,
      cep: 0,
      summer_meals: 0,
      /** Pantries + partner pantries + all-ages meals + active summer meals. Never includes CEP. */
      food_assistance_now: 0,
      /** Alias kept for density views / prior consumers. */
      foodSites: 0,
      /** Placeable CEP schools (school-year layer), always separate. */
      cep_school_year: 0,
      total: 0,
    });
  }

  const noCounty = [];

  for (const site of sites) {
    const pt = point([site.lng, site.lat]);
    let matched = null;
    for (const feature of features) {
      if (booleanPointInPolygon(pt, feature)) {
        matched = countyLabel(feature);
        break;
      }
    }

    if (!matched) {
      noCounty.push(site);
      continue;
    }

    const row = byCounty.get(matched);
    row[site.layer] += 1;
    row.total += 1;
    if (
      site.layer === 'pantry' ||
      site.layer === 'meals' ||
      site.layer === 'cenc' ||
      site.layer === 'vivery' ||
      site.layer === 'metrolina' ||
      site.layer === 'nwnc' ||
      site.layer === 'senc'
    ) {
      row.food_assistance_now += 1;
      row.foodSites += 1;
    }
  }

  return {
    counties: [...byCounty.values()],
    noCounty,
  };
}

/**
 * Assign placeable CEP to counties. Counts go ONLY to cep / cep_school_year.
 * @param {object[]} cepSites
 * @param {object[]} countiesRows  mutates in place
 * @param {object} countiesGeo
 * @returns {{ noCounty: object[], inSeasonToday: number, outOfSeasonToday: number }}
 */
function assignCepToCounties(cepSites, countiesRows, countiesGeo) {
  const features = countiesGeo.features || [];
  const byGeoid = new Map(countiesRows.map((c) => [c.geoid, c]));
  const byName = new Map(countiesRows.map((c) => [c.county, c]));
  const noCounty = [];
  const auditToday = new Date();
  let inSeasonToday = 0;
  let outOfSeasonToday = 0;

  for (const site of cepSites) {
    if (isInSeason(site, auditToday)) inSeasonToday += 1;
    else outOfSeasonToday += 1;

    let matched = null;
    if (site.countyFips && byGeoid.has(site.countyFips)) {
      matched = byGeoid.get(site.countyFips);
    } else {
      const pt = point([site.lng, site.lat]);
      for (const feature of features) {
        if (booleanPointInPolygon(pt, feature)) {
          matched = byName.get(countyLabel(feature));
          break;
        }
      }
    }
    if (!matched) {
      noCounty.push(site);
      continue;
    }
    matched.cep += 1;
    matched.cep_school_year += 1;
    matched.total += 1;
  }

  return { noCounty, inSeasonToday, outOfSeasonToday };
}

/**
 * Assign active summer meals into food_assistance_now + summer_meals.
 * @param {object[]} summerSites
 * @param {object[]} countiesRows
 * @param {object} countiesGeo
 * @returns {{ noCounty: object[] }}
 */
function assignSummerToCounties(summerSites, countiesRows, countiesGeo) {
  const features = countiesGeo.features || [];
  const byName = new Map(countiesRows.map((c) => [c.county, c]));
  const noCounty = [];

  for (const site of summerSites) {
    let matched = null;
    if (typeof site.county === 'string' && site.county.trim()) {
      const bare = site.county.replace(/\s+County$/i, '').trim();
      if (byName.has(bare)) matched = byName.get(bare);
    }
    if (!matched) {
      const pt = point([site.lng, site.lat]);
      for (const feature of features) {
        if (booleanPointInPolygon(pt, feature)) {
          matched = byName.get(countyLabel(feature));
          break;
        }
      }
    }
    if (!matched) {
      noCounty.push(site);
      continue;
    }
    matched.summer_meals += 1;
    matched.food_assistance_now += 1;
    matched.foodSites += 1;
    matched.total += 1;
  }

  return { noCounty };
}

/**
 * Geodesic ring area in square meters (WGS84 sphere approximation).
 * @param {number[][]} ring
 * @returns {number}
 */
function ringAreaSqMeters(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let total = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [lon1, lat1] = ring[i];
    const [lon2, lat2] = ring[i + 1];
    total +=
      (((lon2 - lon1) * Math.PI) / 180) *
      (2 +
        Math.sin((lat1 * Math.PI) / 180) +
        Math.sin((lat2 * Math.PI) / 180));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

/**
 * Land area in square miles from county GeoJSON geometry.
 * @param {object} geometry
 * @returns {number}
 */
function landAreaSqMiles(geometry) {
  if (!geometry || !geometry.type || !geometry.coordinates) return 0;
  let sqMeters = 0;
  if (geometry.type === 'Polygon') {
    const [outer, ...holes] = geometry.coordinates;
    sqMeters += ringAreaSqMeters(outer);
    for (const hole of holes) sqMeters -= ringAreaSqMeters(hole);
  } else if (geometry.type === 'MultiPolygon') {
    for (const polygon of geometry.coordinates) {
      const [outer, ...holes] = polygon;
      sqMeters += ringAreaSqMeters(outer);
      for (const hole of holes) sqMeters -= ringAreaSqMeters(hole);
    }
  } else {
    throw new Error(`Unsupported geometry type for area: ${geometry.type}`);
  }
  return sqMeters / SQ_METERS_PER_SQ_MILE;
}

/**
 * @param {object} countiesGeo
 * @returns {Map<string, number>} geoid -> sq miles
 */
function landAreaByGeoid(countiesGeo) {
  /** @type {Map<string, number>} */
  const map = new Map();
  for (const feature of countiesGeo.features || []) {
    const geoid = feature.properties?.GEOID;
    if (typeof geoid !== 'string') continue;
    map.set(geoid, landAreaSqMiles(feature.geometry));
  }
  return map;
}

/**
 * Pull ACS 5-year total population for all NC counties.
 * Prefers Census ACS API when CENSUS_API_KEY is set; otherwise Census Reporter.
 * @returns {Promise<{ byGeoid: Map<string, number>, source: string, release: string | null }>}
 */
async function fetchCountyPopulations() {
  const key = process.env.CENSUS_API_KEY;
  if (key) {
    const url =
      'https://api.census.gov/data/2023/acs/acs5?get=NAME,B01003_001E&for=county:*&in=state:37&key=' +
      encodeURIComponent(key);
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) {
      throw new Error(`Census ACS HTTP ${res.status}`);
    }
    const rows = await res.json();
    /** @type {Map<string, number>} */
    const byGeoid = new Map();
    for (let i = 1; i < rows.length; i += 1) {
      const [name, pop, state, county] = rows[i];
      const geoid = `${state}${county}`;
      const n = Number(pop);
      if (!Number.isFinite(n)) {
        throw new Error(`Bad population for ${name}: ${pop}`);
      }
      byGeoid.set(geoid, n);
    }
    return {
      byGeoid,
      source: 'census.gov ACS 2023 5-year B01003_001E',
      release: 'acs5/2023',
    };
  }

  console.log(
    'CENSUS_API_KEY not set; using Census Reporter ACS 5-year B01003 for NC counties'
  );
  const res = await fetch(CENSUS_REPORTER_POP_URL, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Census Reporter HTTP ${res.status}`);
  }
  const payload = await res.json();
  const data = payload.data || {};
  /** @type {Map<string, number>} */
  const byGeoid = new Map();
  for (const [fullId, tables] of Object.entries(data)) {
    // 05000US37001 -> 37001
    const geoid = fullId.replace(/^05000US/, '');
    const estimate = tables?.B01003?.estimate?.B01003001;
    const n = Number(estimate);
    if (!Number.isFinite(n)) {
      throw new Error(`Bad Census Reporter population for ${fullId}: ${estimate}`);
    }
    byGeoid.set(geoid, n);
  }
  if (byGeoid.size !== 100) {
    console.warn(`Expected 100 county populations, got ${byGeoid.size}`);
  }
  return {
    byGeoid,
    source: 'censusreporter.org ACS 5-year B01003',
    release: payload.release?.id || payload.release?.name || null,
  };
}

/**
 * @param {object[]} counties
 * @param {Map<string, number>} popByGeoid
 * @param {Map<string, number>} areaByGeoid
 * @returns {object[]}
 */
function enrichDensity(counties, popByGeoid, areaByGeoid) {
  return counties.map((c) => {
    const population = popByGeoid.get(c.geoid) ?? null;
    const landAreaSqMi = areaByGeoid.get(c.geoid) ?? null;
    const sitesPer10k =
      population && population > 0
        ? (c.foodSites / population) * 10000
        : null;
    const sitesPer100SqMi =
      landAreaSqMi && landAreaSqMi > 0
        ? (c.foodSites / landAreaSqMi) * 100
        : null;
    return {
      ...c,
      population,
      landAreaSqMi:
        landAreaSqMi == null ? null : Math.round(landAreaSqMi * 100) / 100,
      sitesPer10k:
        sitesPer10k == null ? null : Math.round(sitesPer10k * 1000) / 1000,
      sitesPer100SqMi:
        sitesPer100SqMi == null
          ? null
          : Math.round(sitesPer100SqMi * 1000) / 1000,
    };
  });
}

/**
 * @param {object[]} counties
 */
function printDensityViews(counties) {
  const byPop = [...counties].sort((a, b) => {
    const ap = a.sitesPer10k ?? Infinity;
    const bp = b.sitesPer10k ?? Infinity;
    if (ap !== bp) return ap - bp;
    return a.county.localeCompare(b.county);
  });

  console.log(
    '\n=== Density: county | food sites | population | sites per 10k (ASC) ==='
  );
  console.table(
    byPop.map((c) => ({
      county: c.county,
      foodSites: c.foodSites,
      population: c.population,
      sitesPer10k: c.sitesPer10k,
    }))
  );

  console.log(
    '\n=== Density: county | food sites | land sq mi | sites per 100 sq mi (ASC by sites/100sqmi) ==='
  );
  const byArea = [...counties].sort((a, b) => {
    const aa = a.sitesPer100SqMi ?? Infinity;
    const ba = b.sitesPer100SqMi ?? Infinity;
    if (aa !== ba) return aa - ba;
    return a.county.localeCompare(b.county);
  });
  console.table(
    byArea.map((c) => ({
      county: c.county,
      foodSites: c.foodSites,
      landAreaSqMi: c.landAreaSqMi,
      sitesPer100SqMi: c.sitesPer100SqMi,
    }))
  );

  const thinPop = byPop.slice(0, THIN_LIST_SIZE);
  const thinArea = byArea.slice(0, THIN_LIST_SIZE);
  const thinPopNames = new Set(thinPop.map((c) => c.county));
  const both = thinArea.filter((c) => thinPopNames.has(c.county));

  console.log('\n=== THIN BY POPULATION (15 lowest sites per 10k) ===');
  for (const c of thinPop) {
    console.log(
      `  ${c.county}: ${c.sitesPer10k} per 10k (${c.foodSites} sites / pop ${c.population})`
    );
  }

  console.log('\n=== THIN BY AREA (15 lowest sites per 100 sq mi) ===');
  for (const c of thinArea) {
    console.log(
      `  ${c.county}: ${c.sitesPer100SqMi} per 100 sq mi (${c.foodSites} sites / ${c.landAreaSqMi} sq mi)`
    );
  }

  console.log('\n=== ON BOTH LISTS (real holes) ===');
  console.log(`count: ${both.length}`);
  if (!both.length) {
    console.log('(none)');
  } else {
    for (const c of both.sort((a, b) => a.county.localeCompare(b.county))) {
      console.log(
        `  ${c.county}: ${c.sitesPer10k} /10k, ${c.sitesPer100SqMi} /100sqmi, ${c.foodSites} sites, pop ${c.population}, ${c.landAreaSqMi} sq mi`
      );
    }
  }

  return { thinByPopulation: thinPop, thinByArea: thinArea, onBothLists: both };
}

function printSummaries(counties, ungeocoded, noCounty, cepMeta) {
  const zeroFood = counties
    .filter((c) => c.food_assistance_now === 0)
    .map((c) => c.county)
    .sort((a, b) => a.localeCompare(b));
  const zeroWic = counties
    .filter((c) => c.wic === 0)
    .map((c) => c.county)
    .sort((a, b) => a.localeCompare(b));
  const zeroIfCepInflated = counties
    .filter((c) => c.food_assistance_now + c.cep_school_year === 0)
    .map((c) => c.county)
    .sort((a, b) => a.localeCompare(b));

  console.log(
    '\n=== Counties with ZERO food_assistance_now (pantries + in-layer meals; CEP excluded) ==='
  );
  console.log(`count: ${zeroFood.length}`);
  console.log(zeroFood.length ? zeroFood.join(', ') : '(none)');
  console.log(
    `Counterfactual zero counties if out-of-season CEP were wrongly added to access: ${zeroIfCepInflated.length}`
  );
  if (cepMeta) {
    console.log(
      `CEP season today (America/New_York via isInSeason): inSeason=${cepMeta.inSeasonToday} outOfSeason=${cepMeta.outOfSeasonToday} placeable=${cepMeta.placeable} droppedNeedsGeocode=${cepMeta.droppedNeedsGeocode}`
    );
    console.log(
      'Confirm: food_assistance_now zeros are NOT propped up by CEP (cep_school_year is a separate column).'
    );
  }

  console.log('\n=== Counties with ZERO wic ===');
  console.log(
    'Note: every NC county should have WIC access; zeros here likely mean geocode or directory gaps.'
  );
  console.log(`count: ${zeroWic.length}`);
  console.log(zeroWic.length ? zeroWic.join(', ') : '(none)');

  console.log('\n=== Ungeocoded records per layer ===');
  console.table([
    { layer: 'pantry', ungeocoded: ungeocoded.pantry },
    { layer: 'meals', ungeocoded: ungeocoded.meals },
    { layer: 'wic', ungeocoded: ungeocoded.wic },
    { layer: 'cenc', ungeocoded: ungeocoded.cenc },
    { layer: 'vivery', ungeocoded: ungeocoded.vivery },
    { layer: 'metrolina', ungeocoded: ungeocoded.metrolina },
    { layer: 'nwnc', ungeocoded: ungeocoded.nwnc },
    { layer: 'senc', ungeocoded: ungeocoded.senc },
    {
      layer: 'cep (needsGeocode dropped)',
      ungeocoded: cepMeta?.droppedNeedsGeocode ?? 0,
    },
  ]);

  console.log('\n=== Sites that fell in NO county (bad coordinates) ===');
  console.log(`count: ${noCounty.length}`);
  if (noCounty.length) {
    console.table(
      noCounty.slice(0, 50).map((s) => ({
        layer: s.layer,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
      }))
    );
    if (noCounty.length > 50) {
      console.log(`(showing first 50 of ${noCounty.length})`);
    }
  }
}

async function main() {
  const countiesGeo = await ensureCountiesGeojson();
  const featureCount = Array.isArray(countiesGeo.features)
    ? countiesGeo.features.length
    : 0;
  console.log(`County polygons loaded: ${featureCount}`);

  // Confirm no population on the polygons; density will join ACS separately.
  const sampleProps = countiesGeo.features?.[0]?.properties || {};
  const popKeys = Object.keys(sampleProps).filter((k) =>
    /pop|POP|B01003|P001/i.test(k)
  );
  console.log(
    popKeys.length
      ? `Population-like fields on nc-counties.geojson: ${popKeys.join(', ')}`
      : 'nc-counties.geojson has no population field; fetching ACS 5-year B01003'
  );

  const { sites, ungeocoded } = normalizeSites();
  console.log(
    `Geocoded sites loaded: ${sites.length} (pantry/meals/wic/cenc/vivery/metrolina/nwnc/senc)`
  );

  const { placeable: cepSites, droppedNeedsGeocode } = loadCepSites();
  console.log(
    `CEP placeable loaded: ${cepSites.length} (dropped needsGeocode/non-finite: ${droppedNeedsGeocode})`
  );

  const auditToday = new Date();
  const summerLoaded = loadSummerMealsActive(auditToday);
  console.log(
    `Summer meals: total=${summerLoaded.total} active_today=${summerLoaded.active.length} inactive_or_ungeocoded=${summerLoaded.inactive}`
  );

  const { counties, noCounty } = assignSitesToCounties(sites, countiesGeo);
  const baselineFoodNow = counties.map((c) => ({
    county: c.county,
    food_assistance_now: c.food_assistance_now,
  }));
  const cepAssign = assignCepToCounties(cepSites, counties, countiesGeo);
  const summerAssign = assignSummerToCounties(
    summerLoaded.active,
    counties,
    countiesGeo
  );
  const allNoCounty = [
    ...noCounty,
    ...cepAssign.noCounty,
    ...summerAssign.noCounty,
  ];

  const cepMeta = {
    placeable: cepSites.length,
    droppedNeedsGeocode,
    inSeasonToday: cepAssign.inSeasonToday,
    outOfSeasonToday: cepAssign.outOfSeasonToday,
  };

  console.log(
    `\n=== Season gate (audit TODAY=${auditToday.toISOString().slice(0, 10)}) ===`
  );
  console.log(
    `CEP school_year: ${cepMeta.inSeasonToday} in season / ${cepMeta.outOfSeasonToday} out of season`
  );
  console.log(
    `Summer meals counted in food_assistance_now: ${summerLoaded.active.length} (CEP excluded)`
  );

  let droppedCounties = 0;
  for (const b of baselineFoodNow) {
    const now = counties.find((c) => c.county === b.county);
    if (now && now.food_assistance_now < b.food_assistance_now) {
      droppedCounties += 1;
    }
  }
  console.log(
    `Counties whose food_assistance_now dropped vs pantry-only baseline: ${droppedCounties} (expected 0)`
  );

  const { byGeoid: popByGeoid, source: popSource, release: popRelease } =
    await fetchCountyPopulations();
  console.log(
    `Population source: ${popSource}${popRelease ? ` (${popRelease})` : ''}; counties=${popByGeoid.size}`
  );

  const areaByGeoid = landAreaByGeoid(countiesGeo);
  console.log(`Land area computed from county geometry for ${areaByGeoid.size} counties`);

  const withDensity = enrichDensity(counties, popByGeoid, areaByGeoid);

  const missingPop = withDensity.filter((c) => c.population == null);
  if (missingPop.length) {
    throw new Error(
      `Missing population for ${missingPop.length} counties: ${missingPop.map((c) => c.county).join(', ')}`
    );
  }

  const sortedBySites = [...withDensity].sort((a, b) => {
    if (a.food_assistance_now !== b.food_assistance_now) {
      return a.food_assistance_now - b.food_assistance_now;
    }
    return a.county.localeCompare(b.county);
  });

  console.log(
    '\n=== Per-county coverage (food_assistance_now vs cep_school_year vs summer_meals) ==='
  );
  console.table(
    sortedBySites.map((c) => ({
      county: c.county,
      food_assistance_now: c.food_assistance_now,
      summer_meals: c.summer_meals,
      cep_school_year: c.cep_school_year,
      pantry: c.pantry,
      meals: c.meals,
      cenc: c.cenc,
      vivery: c.vivery,
      metrolina: c.metrolina,
      nwnc: c.nwnc,
      senc: c.senc,
      wic: c.wic,
    }))
  );

  const zeroSummer = sortedBySites
    .filter((c) => c.summer_meals === 0)
    .map((c) => c.county)
    .sort((a, b) => a.localeCompare(b));
  console.log(
    '\n=== Counties with ZERO active summer meals today (real kids-meals gap) ==='
  );
  console.log(`count: ${zeroSummer.length}`);
  console.log(zeroSummer.length ? zeroSummer.join(', ') : '(none)');

  printSummaries(sortedBySites, ungeocoded, allNoCounty, cepMeta);

  const densityLists = printDensityViews(withDensity);

  const zeroFood = sortedBySites
    .filter((c) => c.food_assistance_now === 0)
    .map((c) => c.county);
  const generatedAt = new Date().toISOString();

  const sortedForWrite = [...withDensity].sort((a, b) => {
    if (a.food_assistance_now !== b.food_assistance_now) {
      return a.food_assistance_now - b.food_assistance_now;
    }
    return a.county.localeCompare(b.county);
  });

  const payload = {
    generatedAt,
    countyFeatureCount: featureCount,
    populationSource: popSource,
    populationRelease: popRelease,
    landAreaSource: 'computed from data/nc-counties.geojson geometry (WGS84 sphere)',
    seasonGate: {
      note: 'food_assistance_now never includes CEP; cep_school_year is separate',
      auditDate: generatedAt.slice(0, 10),
      cep: cepMeta,
    },
    ungeocoded: {
      ...ungeocoded,
      cep: droppedNeedsGeocode,
    },
    noCountyCount: allNoCounty.length,
    noCounty: allNoCounty,
    zeroFoodCounties: zeroFood,
    zeroWicCounties: sortedForWrite
      .filter((c) => c.wic === 0)
      .map((c) => c.county),
    thinByPopulation: densityLists.thinByPopulation.map((c) => c.county),
    thinByArea: densityLists.thinByArea.map((c) => c.county),
    onBothThinLists: densityLists.onBothLists.map((c) => c.county),
    counties: sortedForWrite,
  };

  writeFileSync(OUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`\nWrote ${OUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
