#!/usr/bin/env node
/**
 * Build data/nc-water-systems.geojson for the Explorer Water Quality Tracker.
 *
 * Primary geometry: EPA Community Water System service area boundaries
 * (EPA ORD / SimpleLab national SAB), filtered to NC and joined to SDWIS on
 * PWSID. County polygons from data/nc-counties.geojson are emitted only as a
 * fallback when a county has no SAB coverage or SAB covers < 50% of that
 * county's community water systems.
 *
 * Sources (no API key):
 *   EPA ArcGIS FeatureServer Water_System_Boundaries (Primacy_Agency=NC)
 *     https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Water_System_Boundaries/FeatureServer/0
 *   https://data.epa.gov/efservice/WATER_SYSTEM/... (+ GEOGRAPHIC_AREA for counties)
 *   https://data.epa.gov/efservice/VIOLATION/...
 *   data/nc-counties.geojson
 *
 * riskScore formulas (printed again in the run summary):
 *   service_area: null if healthViolations === 0; else min(1, healthViolations / 5)
 *   county:       null if systemCount === 0; else systemsInViolation / systemCount
 *
 * Usage: node scripts/prepare-water-quality.mjs
 *    or: npm run prepare-water-quality
 *
 * Raw API pages / SAB GeoJSON are cached under data/.cache/water-quality/.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import simplify from '@turf/simplify';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache', 'water-quality');
const COUNTIES_PATH = join(DATA, 'nc-counties.geojson');
const OUT_PATH = join(DATA, 'nc-water-systems.geojson');
const SAB_CACHE_PATH = join(CACHE, 'epa-sab-nc.geojson');

const EF_BASE = 'https://data.epa.gov/efservice';
const SAB_LAYER_URL =
  'https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Water_System_Boundaries/FeatureServer/0';
const PAGE_SIZE = 10000;
const SIMPLIFY_TOLERANCE = 0.001;
const COORD_DECIMALS = 5;
/** Saturating curve for per-system violation intensity: min(1, n / VIOLATION_SATURATION). */
const VIOLATION_SATURATION = 5;
const COUNTY_COVERAGE_THRESHOLD = 0.5;
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map)';

/**
 * @param {Date} d
 * @returns {string} YYYY-MM-DD (UTC)
 */
function toUtcYmd(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * @returns {string} YYYY-MM-DD three years before today
 */
function threeYearsAgoIsoDate() {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - 3);
  return toUtcYmd(d);
}

/**
 * Envirofacts date filter only supports >; use the day before the inclusive cutoff.
 * @param {string} isoYmd
 * @returns {string}
 */
function dayBeforeIso(isoYmd) {
  const d = new Date(`${isoYmd}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return toUtcYmd(d);
}

/**
 * @param {string} url
 * @param {string} label
 * @returns {Promise<unknown>}
 */
async function fetchJsonOnce(url, label) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`${label} HTTP ${res.status}: ${url}`);
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${label} malformed JSON: ${msg}`);
  }
}

/**
 * @param {string} url
 * @param {string} label
 * @returns {Promise<unknown>}
 */
async function fetchJsonWithRetry(url, label) {
  try {
    return await fetchJsonOnce(url, label);
  } catch (firstErr) {
    console.log(`  retry once: ${label}`);
    try {
      return await fetchJsonOnce(url, label);
    } catch (secondErr) {
      const detail =
        secondErr instanceof Error ? secondErr.message : String(secondErr);
      throw new Error(
        `Request failed after retry (${label}): ${detail}`
      );
    }
  }
}

/**
 * @param {string} pathAndFilters
 * @param {string} cachePrefix
 * @param {string} label
 * @returns {Promise<object[]>}
 */
async function fetchAllPages(pathAndFilters, cachePrefix, label) {
  /** @type {object[]} */
  const all = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const end = start + PAGE_SIZE - 1;
    const cachePath = join(CACHE, `${cachePrefix}_${start}_${end}.json`);
    /** @type {unknown} */
    let page;
    if (existsSync(cachePath)) {
      console.log(`  cache hit: ${cachePath}`);
      page = JSON.parse(readFileSync(cachePath, 'utf8'));
    } else {
      const url = `${EF_BASE}/${pathAndFilters}/ROWS/${start}:${end}/JSON`;
      console.log(`  downloading rows ${start}:${end}`);
      page = await fetchJsonWithRetry(url, `${label} ${start}:${end}`);
      writeFileSync(cachePath, `${JSON.stringify(page)}\n`);
      console.log(`  wrote ${cachePath}`);
    }
    if (!Array.isArray(page)) {
      throw new Error(
        `${label} page ${start}:${end} is not a JSON array (got ${typeof page})`
      );
    }
    if (page.length === 0) break;
    all.push(...page);
    console.log(`  ${label}: ${all.length} rows so far`);
    if (page.length < PAGE_SIZE) break;
  }
  return all;
}

/**
 * Verify the EPA SAB FeatureServer responds, then download NC polygons.
 * @returns {Promise<object>} GeoJSON FeatureCollection
 */
async function loadNcServiceAreaBoundaries() {
  console.log('\n=== EPA CWS service area boundaries ===');
  console.log(`  endpoint: ${SAB_LAYER_URL}`);

  const info = await fetchJsonWithRetry(`${SAB_LAYER_URL}?f=json`, 'SAB layer info');
  if (!info || typeof info !== 'object' || !('geometryType' in info)) {
    throw new Error(
      'EPA Water_System_Boundaries FeatureServer/0 did not return layer metadata; refusing to proceed'
    );
  }
  console.log(
    `  verified: geometryType=${info.geometryType} maxRecordCount=${info.maxRecordCount}`
  );

  if (existsSync(SAB_CACHE_PATH)) {
    console.log(`  cache hit: ${SAB_CACHE_PATH}`);
    return JSON.parse(readFileSync(SAB_CACHE_PATH, 'utf8'));
  }

  const url =
    `${SAB_LAYER_URL}/query?` +
    new URLSearchParams({
      where: "Primacy_Agency='NC'",
      outFields: 'PWSID,PWS_Name,Population_Served_Count',
      outSR: '4326',
      f: 'geojson',
      resultRecordCount: '2000',
    }).toString();

  console.log('  downloading NC service areas (GeoJSON)...');
  const geojson = await fetchJsonWithRetry(url, 'SAB NC GeoJSON');
  if (
    !geojson ||
    geojson.type !== 'FeatureCollection' ||
    !Array.isArray(geojson.features)
  ) {
    throw new Error('EPA SAB response is not a FeatureCollection');
  }
  if (geojson.features.length === 0) {
    throw new Error('EPA SAB returned 0 NC features');
  }

  writeFileSync(SAB_CACHE_PATH, `${JSON.stringify(geojson)}\n`);
  const mb = statSync(SAB_CACHE_PATH).size / 1024 / 1024;
  console.log(
    `  wrote ${SAB_CACHE_PATH} (${geojson.features.length} features, ${mb.toFixed(2)} MB)`
  );
  return geojson;
}

/**
 * @param {string} raw
 * @returns {string}
 */
function normalizeCountyName(raw) {
  return String(raw || '')
    .replace(/\s+County$/i, '')
    .trim();
}

/**
 * @param {string | null | undefined} countyServed
 * @returns {string[]}
 */
function countiesFromServed(countyServed) {
  if (countyServed == null) return [];
  return String(countyServed)
    .split(',')
    .map((part) => normalizeCountyName(part))
    .filter(Boolean);
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function toIsoDate(value) {
  if (value == null || value === '') return null;
  const s = String(value).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/**
 * @param {object} row
 * @returns {string | null}
 */
function contaminantLabel(row) {
  const code = row.contaminant_code ?? row.CONTAMINANT_CODE;
  if (code == null || code === '') return null;
  return String(code).trim();
}

/**
 * Per-system violation intensity (service_area features).
 * null when there are no health-based violations in the window.
 * Otherwise min(1, healthViolations / VIOLATION_SATURATION).
 * @param {number} healthViolations
 * @returns {number | null}
 */
function serviceAreaRiskScore(healthViolations) {
  if (!Number.isFinite(healthViolations) || healthViolations <= 0) return null;
  return Math.min(1, healthViolations / VIOLATION_SATURATION);
}

/**
 * @param {unknown} coords
 * @param {number} decimals
 * @returns {unknown}
 */
function roundCoordTree(coords, decimals) {
  const factor = 10 ** decimals;
  if (typeof coords[0] === 'number') {
    return [
      Math.round(coords[0] * factor) / factor,
      Math.round(coords[1] * factor) / factor,
    ];
  }
  return coords.map((c) => roundCoordTree(c, decimals));
}

/**
 * @param {object} geometry
 * @returns {object | null}
 */
function simplifyAndRoundGeometry(geometry) {
  if (!geometry || !geometry.type || !geometry.coordinates) return null;
  try {
    const simplified = simplify(
      { type: 'Feature', properties: {}, geometry },
      { tolerance: SIMPLIFY_TOLERANCE, highQuality: false, mutate: false }
    );
    if (!simplified?.geometry) return null;
    return {
      type: simplified.geometry.type,
      coordinates: roundCoordTree(
        simplified.geometry.coordinates,
        COORD_DECIMALS
      ),
    };
  } catch (err) {
    console.warn(
      '  simplify failed for one geometry:',
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

/**
 * @param {object[]} features
 * @returns {object[]}
 */
function simplifyFeatureCollection(features) {
  /** @type {object[]} */
  const out = [];
  for (const feature of features) {
    const geometry = simplifyAndRoundGeometry(feature.geometry);
    if (!geometry) continue;
    out.push({
      type: 'Feature',
      geometry,
      properties: feature.properties,
    });
  }
  return out;
}

async function main() {
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(DATA, { recursive: true });

  if (!existsSync(COUNTIES_PATH)) {
    throw new Error(`Missing ${COUNTIES_PATH}`);
  }

  console.log('riskScore formulas:');
  console.log(
    `  service_area: null if healthViolations===0; else min(1, healthViolations/${VIOLATION_SATURATION})`
  );
  console.log(
    '  county:       null if systemCount===0; else systemsInViolation/systemCount'
  );

  const cutoff = threeYearsAgoIsoDate();
  const apiDateAfter = dayBeforeIso(cutoff);
  console.log(`\nHealth-violation window: COMPL_PER_BEGIN_DATE >= ${cutoff}`);

  console.log('\n=== WATER_SYSTEM + GEOGRAPHIC_AREA (NC CWS) ===');
  const systems = await fetchAllPages(
    'WATER_SYSTEM/PRIMACY_AGENCY_CODE/NC/PWS_TYPE_CODE/CWS/GEOGRAPHIC_AREA',
    'water_system_geo',
    'WATER_SYSTEM'
  );
  console.log(`Community water systems (joined rows): ${systems.length}`);

  console.log('\n=== VIOLATION (NC CWS, health-based, last 3 years) ===');
  const violationsRaw = await fetchAllPages(
    `VIOLATION/PRIMACY_AGENCY_CODE/NC/PWS_TYPE_CODE/CWS/IS_HEALTH_BASED_IND/Y/COMPL_PER_BEGIN_DATE/>/${apiDateAfter}`,
    `violation_hb_${cutoff}`,
    'VIOLATION'
  );
  const violations = violationsRaw.filter((row) => {
    const d = toIsoDate(row.compl_per_begin_date ?? row.COMPL_PER_BEGIN_DATE);
    return d != null && d >= cutoff;
  });
  console.log(
    `Health-based violations in window: ${violations.length} (raw pages ${violationsRaw.length})`
  );

  /** @type {Map<string, { pwsid: string, name: string, population: number, counties: string[] }>} */
  const systemById = new Map();
  for (const row of systems) {
    const pwsid = String(row.pwsid ?? row.PWSID ?? '').trim();
    if (!pwsid) continue;
    const counties = countiesFromServed(
      row.county_served ?? row.COUNTY_SERVED ?? row.counties_served
    );
    const popRaw = row.population_served_count ?? row.POPULATION_SERVED_COUNT;
    const population = Number(popRaw);
    const pop = Number.isFinite(population) ? population : 0;
    const nameRaw = row.pws_name ?? row.PWS_NAME ?? row.PWS_Name;
    const name =
      typeof nameRaw === 'string' && nameRaw.trim()
        ? nameRaw.trim()
        : pwsid;

    const existing = systemById.get(pwsid);
    if (existing) {
      for (const c of counties) {
        if (!existing.counties.includes(c)) existing.counties.push(c);
      }
      if (pop > existing.population) existing.population = pop;
      if (name && existing.name === existing.pwsid) existing.name = name;
    } else {
      systemById.set(pwsid, {
        pwsid,
        name,
        population: pop,
        counties: [...counties],
      });
    }
  }
  console.log(`Distinct PWSIDs: ${systemById.size}`);

  /** @type {Map<string, object[]>} */
  const violationsByPws = new Map();
  for (const row of violations) {
    const pwsid = String(row.pwsid ?? row.PWSID ?? '').trim();
    if (!pwsid || !systemById.has(pwsid)) continue;
    if (!violationsByPws.has(pwsid)) violationsByPws.set(pwsid, []);
    violationsByPws.get(pwsid).push(row);
  }

  /**
   * @param {string} pwsid
   * @returns {{ healthViolations: number, contaminants: string[], lastViolationDate: string | null, hasViolation: boolean }}
   */
  function violationStats(pwsid) {
    const rows = violationsByPws.get(pwsid) || [];
    /** @type {Set<string>} */
    const contaminants = new Set();
    let lastViolationDate = null;
    for (const row of rows) {
      const label = contaminantLabel(row);
      if (label) contaminants.add(label);
      const d = toIsoDate(
        row.compl_per_begin_date ?? row.COMPL_PER_BEGIN_DATE
      );
      if (d && (!lastViolationDate || d > lastViolationDate)) {
        lastViolationDate = d;
      }
    }
    return {
      healthViolations: rows.length,
      contaminants: [...contaminants].sort((a, b) => a.localeCompare(b)),
      lastViolationDate,
      hasViolation: rows.length > 0,
    };
  }

  const sabGeo = await loadNcServiceAreaBoundaries();
  /** @type {Map<string, object>} */
  const sabByPwsid = new Map();
  for (const feature of sabGeo.features) {
    const pwsid = String(feature.properties?.PWSID || '').trim();
    if (!pwsid || !systemById.has(pwsid)) continue;
    if (!feature.geometry) continue;
    sabByPwsid.set(pwsid, feature);
  }
  console.log(
    `SAB polygons joined to NC CWS PWSIDs: ${sabByPwsid.size} / ${systemById.size}`
  );

  /** @type {Map<string, {
   *   systemIds: Set<string>,
   *   withBoundary: Set<string>,
   *   populationServed: number,
   *   healthViolations: number,
   *   systemsInViolation: Set<string>,
   *   contaminants: Set<string>,
   *   lastViolationDate: string | null
   * }>} */
  const byCounty = new Map();

  function ensureCounty(name) {
    if (!byCounty.has(name)) {
      byCounty.set(name, {
        systemIds: new Set(),
        withBoundary: new Set(),
        populationServed: 0,
        healthViolations: 0,
        systemsInViolation: new Set(),
        contaminants: new Set(),
        lastViolationDate: null,
      });
    }
    return byCounty.get(name);
  }

  for (const sys of systemById.values()) {
    for (const county of sys.counties) {
      const agg = ensureCounty(county);
      if (!agg.systemIds.has(sys.pwsid)) {
        agg.systemIds.add(sys.pwsid);
        agg.populationServed += sys.population;
      }
      if (sabByPwsid.has(sys.pwsid)) {
        agg.withBoundary.add(sys.pwsid);
      }
    }
  }

  for (const [pwsid, rows] of violationsByPws) {
    const sys = systemById.get(pwsid);
    if (!sys) continue;
    for (const county of sys.counties) {
      const agg = ensureCounty(county);
      agg.systemsInViolation.add(pwsid);
      agg.healthViolations += rows.length;
      for (const row of rows) {
        const label = contaminantLabel(row);
        if (label) agg.contaminants.add(label);
        const d = toIsoDate(
          row.compl_per_begin_date ?? row.COMPL_PER_BEGIN_DATE
        );
        if (d && (!agg.lastViolationDate || d > agg.lastViolationDate)) {
          agg.lastViolationDate = d;
        }
      }
    }
  }

  /** @type {object[]} */
  const rawFeatures = [];

  for (const [pwsid, sabFeature] of sabByPwsid) {
    const sys = systemById.get(pwsid);
    if (!sys) continue;
    const stats = violationStats(pwsid);
    const sabName = sabFeature.properties?.PWS_Name;
    const name =
      sys.name && sys.name !== pwsid
        ? sys.name
        : typeof sabName === 'string' && sabName.trim()
          ? sabName.trim()
          : pwsid;
    const sabPop = Number(sabFeature.properties?.Population_Served_Count);
    const populationServed =
      sys.population > 0
        ? sys.population
        : Number.isFinite(sabPop)
          ? sabPop
          : 0;

    rawFeatures.push({
      type: 'Feature',
      geometry: sabFeature.geometry,
      properties: {
        pwsid,
        name,
        populationServed,
        healthViolations: stats.healthViolations,
        contaminants: stats.contaminants,
        lastViolationDate: stats.lastViolationDate,
        counties: [...sys.counties].sort((a, b) => a.localeCompare(b)),
        hasViolation: stats.hasViolation,
        riskScore: serviceAreaRiskScore(stats.healthViolations),
        geometryLevel: 'service_area',
      },
    });
  }

  const countiesGeo = JSON.parse(readFileSync(COUNTIES_PATH, 'utf8'));
  if (!Array.isArray(countiesGeo.features)) {
    throw new Error(`${COUNTIES_PATH} has no features array`);
  }

  /** @type {string[]} */
  const fallbackCounties = [];

  for (const feature of countiesGeo.features) {
    const props = feature.properties || {};
    let countyName = null;
    if (typeof props.BASENAME === 'string' && props.BASENAME.trim()) {
      countyName = props.BASENAME.trim();
    } else if (typeof props.NAME === 'string' && props.NAME.trim()) {
      countyName = normalizeCountyName(props.NAME);
    }
    const countyFips =
      typeof props.GEOID === 'string' ? props.GEOID.trim() : null;
    if (!countyName || !countyFips) {
      throw new Error(
        `County feature missing BASENAME/NAME or GEOID: ${JSON.stringify(props)}`
      );
    }

    const agg = byCounty.get(countyName);
    const systemCount = agg ? agg.systemIds.size : 0;
    const withBoundary = agg ? agg.withBoundary.size : 0;
    const coverage = systemCount === 0 ? 0 : withBoundary / systemCount;
    const needsFallback =
      systemCount === 0 || coverage < COUNTY_COVERAGE_THRESHOLD;

    if (!needsFallback) continue;

    fallbackCounties.push(countyName);
    const systemsInViolation = agg ? agg.systemsInViolation.size : 0;
    const healthViolations = agg ? agg.healthViolations : 0;
    const populationServed = agg ? agg.populationServed : 0;
    const contaminants = agg
      ? [...agg.contaminants].sort((a, b) => a.localeCompare(b))
      : [];
    const lastViolationDate = agg ? agg.lastViolationDate : null;
    const riskScore =
      systemCount === 0 ? null : systemsInViolation / systemCount;

    rawFeatures.push({
      type: 'Feature',
      geometry: feature.geometry,
      properties: {
        county: countyName,
        countyFips,
        systemCount,
        populationServed,
        healthViolations,
        systemsInViolation,
        contaminants,
        lastViolationDate,
        riskScore,
        geometryLevel: 'county',
      },
    });
  }

  const beforeBytes = Buffer.byteLength(JSON.stringify({
    type: 'FeatureCollection',
    features: rawFeatures,
  }));

  console.log('\n=== Simplify geometries ===');
  console.log(
    `  tolerance=${SIMPLIFY_TOLERANCE} highQuality=false; round ${COORD_DECIMALS} decimals`
  );
  const features = simplifyFeatureCollection(rawFeatures);
  const out = { type: 'FeatureCollection', features };
  const afterJson = `${JSON.stringify(out)}\n`;
  writeFileSync(OUT_PATH, afterJson);
  const afterBytes = Buffer.byteLength(afterJson);

  const serviceAreaCount = features.filter(
    (f) => f.properties.geometryLevel === 'service_area'
  ).length;
  const countyCount = features.filter(
    (f) => f.properties.geometryLevel === 'county'
  ).length;

  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log('\n=== SUMMARY ===');
  console.log(
    `riskScore service_area: null if healthViolations===0; else min(1, healthViolations/${VIOLATION_SATURATION})`
  );
  console.log(
    'riskScore county: null if systemCount===0; else systemsInViolation/systemCount'
  );
  console.log(`features service_area: ${serviceAreaCount}`);
  console.log(`features county (fallback): ${countyCount}`);
  console.log(`features total: ${features.length}`);
  console.log(
    `fallback counties (${fallbackCounties.length}): ${fallbackCounties
      .sort((a, b) => a.localeCompare(b))
      .join(', ')}`
  );
  console.log(
    `file size before simplify: ${(beforeBytes / 1024 / 1024).toFixed(2)} MB (${beforeBytes} bytes)`
  );
  console.log(
    `file size after simplify:  ${(afterBytes / 1024 / 1024).toFixed(2)} MB (${afterBytes} bytes)`
  );

  if (afterBytes > 4 * 1024 * 1024) {
    console.log(
      `WARNING: output is still over 4 MB (${(afterBytes / 1024 / 1024).toFixed(2)} MB) after simplification; too large for a comfortable static-site fetch`
    );
  } else if (afterBytes > 2 * 1024 * 1024) {
    console.log(
      `NOTE: output is ${(afterBytes / 1024 / 1024).toFixed(2)} MB (target was under 2 MB)`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
