/**
 * NC summer meals (SUN Meals / SFSP / SSO).
 * DPI primary (family site finder) + USDA 2026 in-window fill.
 *
 * Usage:
 *   node src/providers/states/nc/summer-meals.js
 *   node scripts/fetch-summer-meals.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalizeName } from '../../../lib/dedupe.js';
import {
  isWithinServingWindow,
  nyDateKey,
  toNyDateKey,
} from '../../../lib/schedule.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const DATA = join(ROOT, 'data');
const OUT_PATH = join(DATA, 'summer-meals-nc.json');

const DPI_URL =
  'https://services.arcgis.com/jBUMuPL1Irp5kPy3/arcgis/rest/services/t_ncdpi_open_summer_meal_sites/FeatureServer/0';
const USDA_URL =
  'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/Summer_Meals_Site_Finder_2026_(Testing)/FeatureServer/0';

const USER_AGENT =
  'ProvideNC FoodMap/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC summer meals)';

const PAGE = 1000;
/** Stop and warn if USDA fill after name+city dedupe is wildly above ~58. */
const USDA_FILL_WARN_MAX = 150;

/**
 * @typedef {{
 *   externalId: string,
 *   name: string | null,
 *   address: string | null,
 *   city: string | null,
 *   state: 'NC',
 *   zip: string | null,
 *   lat: number | null,
 *   lng: number | null,
 *   countyFips: string | null,
 *   county: string | null,
 *   phone: string | null,
 *   website: string | null,
 *   hours: string | null,
 *   schedule: null,
 *   mobile: boolean,
 *   season: 'summer',
 *   windowStart: string | null,
 *   windowEnd: string | null,
 *   breakfast: boolean | null,
 *   lunch: boolean | null,
 *   programType: string | null,
 *   category: 'free_meals_under_18',
 *   needsGeocode: boolean,
 *   services: { name: string, source: string }[],
 *   sources: { id: string, name: string, url: string, fetchedAt: string }[],
 * }} RawSite
 */

/**
 * @param {string} base
 * @param {Record<string, string>} params
 * @returns {Promise<object>}
 */
async function arcgisQuery(base, params) {
  const url = `${base}/query?${new URLSearchParams({ f: 'json', ...params })}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) {
    throw new Error(`${url} -> ${JSON.stringify(data.error)}`);
  }
  return data;
}

/**
 * @param {string} base
 * @param {string} where
 * @param {string} outFields
 * @param {string} orderByFields
 * @returns {Promise<object[]>}
 */
async function fetchAllFeatures(base, where, outFields, orderByFields) {
  const features = [];
  let offset = 0;
  for (;;) {
    const data = await arcgisQuery(base, {
      where,
      outFields,
      returnGeometry: 'true',
      outSR: '4326',
      resultRecordCount: String(PAGE),
      resultOffset: String(offset),
      orderByFields,
    });
    const batch = data.features || [];
    features.push(...batch);
    if (!data.exceededTransferLimit && batch.length < PAGE) break;
    if (batch.length === 0) break;
    offset += batch.length;
    if (offset > 50000) throw new Error(`pagination runaway on ${base}`);
  }
  return features;
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function trimOrNull(value) {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t || null;
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function toCoord(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const n = Number.parseFloat(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * @param {unknown} raw
 * @returns {string | null}
 */
function normalizePhone(raw) {
  const text = trimOrNull(raw == null ? null : String(raw));
  if (!text) return null;
  const digits = text.replace(/\D/g, '');
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return text;
}

/**
 * @param {unknown} epochMs
 * @returns {string | null} YYYY-MM-DD
 */
function epochToDateKey(epochMs) {
  return toNyDateKey(epochMs);
}

/**
 * @param {string | null | undefined} name
 * @param {string | null | undefined} city
 * @returns {string}
 */
export function nameCityKey(name, city) {
  const n = normalizeName(name);
  const c = String(city || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!n) return '';
  return `${n}|${c}`;
}

/**
 * @param {string | null} breakfastTime
 * @param {string | null} lunchTime
 * @param {string | null} days
 * @returns {string | null}
 */
function formatHours(breakfastTime, lunchTime, days) {
  const parts = [];
  if (days) parts.push(`Days: ${days}`);
  if (breakfastTime) parts.push(`Breakfast: ${breakfastTime}`);
  if (lunchTime) parts.push(`Lunch: ${lunchTime}`);
  return parts.length ? parts.join(' · ') : null;
}

/**
 * @param {object} attrs
 * @param {object | null} geometry
 * @param {string} fetchedAt
 * @returns {RawSite | null}
 */
function mapDpiFeature(attrs, geometry, fetchedAt) {
  const lat = toCoord(geometry?.y);
  const lng = toCoord(geometry?.x);
  const id = attrs.ObjectID ?? attrs.OBJECTID ?? attrs.FID;
  if (id == null) return null;
  const name = trimOrNull(attrs.Site_Name);
  const mealTypes = String(attrs.Meal_Types_Served || '');
  const breakfast =
    mealTypes.includes('B') || Boolean(trimOrNull(attrs.Breakfast_Time));
  const lunch =
    mealTypes.includes('L') || Boolean(trimOrNull(attrs.Lunch_Time));
  const days =
    trimOrNull(attrs.Breakfast_Days_Served) ||
    trimOrNull(attrs.Lunch_Days_Served) ||
    null;
  const hours = formatHours(
    trimOrNull(attrs.Breakfast_Time),
    trimOrNull(attrs.Lunch_Time),
    days
  );
  const mobile = /mobile|ncm |delivery|to-go|togo|home deliver/i.test(
    `${name || ''} ${attrs.Site_County || ''}`
  );

  return {
    externalId: `dpi_summer:${id}`,
    name,
    address: trimOrNull(attrs.Site_Address1),
    city: trimOrNull(attrs.Site_City),
    state: 'NC',
    zip: trimOrNull(attrs.Site_Zip) || trimOrNull(String(attrs.Site_Zip || '')),
    lat,
    lng,
    countyFips: null,
    county: trimOrNull(attrs.Site_County),
    phone: normalizePhone(attrs.Site_Supervisor_Phone),
    website: null,
    hours,
    schedule: null,
    mobile,
    season: 'summer',
    windowStart: epochToDateKey(attrs.Site_Start_Date),
    windowEnd: epochToDateKey(attrs.Site_End_Date),
    breakfast: breakfast || null,
    lunch: lunch || null,
    programType: trimOrNull(attrs.Program_Type),
    category: 'free_meals_under_18',
    needsGeocode: !(lat != null && lng != null),
    services: [{ name: 'summer_meals', source: 'dpi_summer' }],
    sources: [
      {
        id: 'dpi_summer',
        name: 'NC DPI Summer Meal Sites',
        url: DPI_URL,
        fetchedAt,
      },
    ],
  };
}

/**
 * @param {object} attrs
 * @param {object | null} geometry
 * @param {string} fetchedAt
 * @returns {RawSite | null}
 */
function mapUsdaFeature(attrs, geometry, fetchedAt) {
  const lat = toCoord(geometry?.y);
  const lng = toCoord(geometry?.x);
  const id = attrs.FID ?? attrs.ObjectID ?? attrs.OBJECTID;
  if (id == null) return null;
  const name = trimOrNull(attrs.Site_Name);
  const breakfast = Boolean(trimOrNull(attrs.Breakfast_Time2));
  const lunch = Boolean(trimOrNull(attrs.Lunch_Time2));
  const hours = formatHours(
    trimOrNull(attrs.Breakfast_Time2),
    trimOrNull(attrs.Lunch_Time2),
    trimOrNull(attrs.Days_of_operation)
  );

  return {
    externalId: `usda_summer:${id}`,
    name,
    address: trimOrNull(attrs.Site_Address1),
    city: trimOrNull(attrs.Site_City),
    state: 'NC',
    zip: trimOrNull(attrs.Site_Zip),
    lat,
    lng,
    countyFips: null,
    county: trimOrNull(attrs.County),
    phone: normalizePhone(attrs.Site_Phone),
    website: null,
    hours,
    schedule: null,
    mobile: false,
    season: 'summer',
    windowStart: epochToDateKey(attrs.Start_date),
    windowEnd: epochToDateKey(attrs.End_date),
    breakfast: breakfast || null,
    lunch: lunch || null,
    programType: trimOrNull(attrs.Site_Program),
    category: 'free_meals_under_18',
    needsGeocode: !(lat != null && lng != null),
    services: [{ name: 'summer_meals', source: 'usda_summer' }],
    sources: [
      {
        id: 'usda_summer',
        name: 'USDA Summer Meals Site Finder 2026',
        url: USDA_URL,
        fetchedAt,
      },
    ],
  };
}

/**
 * @param {Date} today
 * @returns {Promise<{ sites: RawSite[], raw: number, afterFilter: number }>}
 */
export async function fetchUsdaFill(today) {
  const fetchedAt = new Date().toISOString();
  const features = await fetchAllFeatures(
    USDA_URL,
    "Site_State='NC'",
    [
      'FID',
      'Site_Name',
      'Site_Address1',
      'Site_City',
      'Site_State',
      'Site_Zip',
      'Site_Phone',
      'Site_Program',
      'Start_date',
      'End_date',
      'Days_of_operation',
      'Breakfast_Time2',
      'Lunch_Time2',
      'County',
      'Expired',
      'Dropped',
    ].join(','),
    'FID ASC'
  );
  const filtered = [];
  for (const f of features) {
    const attrs = f.attributes || {};
    if (String(attrs.Expired) === 'True') continue;
    const site = mapUsdaFeature(attrs, f.geometry, fetchedAt);
    if (!site) continue;
    if (!isWithinServingWindow(site, today)) continue;
    filtered.push(site);
  }
  return { sites: filtered, raw: features.length, afterFilter: filtered.length };
}

/**
 * @returns {Promise<RawSite[]>}
 */
export async function fetchDpiSites() {
  const fetchedAt = new Date().toISOString();
  const features = await fetchAllFeatures(
    DPI_URL,
    '1=1',
    [
      'ObjectID',
      'Site_Name',
      'Site_Address1',
      'Site_City',
      'Site_State',
      'Site_Zip',
      'Site_County',
      'Site_Supervisor_Phone',
      'Program_Type',
      'Site_Status',
      'Site_Start_Date',
      'Site_End_Date',
      'Meal_Types_Served',
      'Breakfast_Time',
      'Lunch_Time',
      'Breakfast_Days_Served',
      'Lunch_Days_Served',
    ].join(','),
    'ObjectID ASC'
  );
  return features
    .map((f) => mapDpiFeature(f.attributes || {}, f.geometry, fetchedAt))
    .filter(Boolean);
}

/**
 * USDA fill: in-window, not expired, name+city not already in DPI.
 * @param {RawSite[]} dpiSites
 * @param {RawSite[]} usdaInWindow
 * @returns {RawSite[]}
 */
export function usdaFillAgainstDpi(dpiSites, usdaInWindow) {
  const dpiKeys = new Set();
  for (const s of dpiSites) {
    const k = nameCityKey(s.name, s.city);
    if (k) dpiKeys.add(k);
  }
  const fill = [];
  const seenFill = new Set();
  for (const s of usdaInWindow) {
    const k = nameCityKey(s.name, s.city);
    if (k && dpiKeys.has(k)) continue;
    const dedupe = k || s.externalId;
    if (seenFill.has(dedupe)) continue;
    seenFill.add(dedupe);
    fill.push(s);
  }
  return fill;
}

/**
 * @typedef {{
 *   tier: 'dpi_primary_usda_fill' | 'usda_only' | 'cache' | 'empty',
 *   sites: RawSite[],
 *   counts: {
 *     dpi: number,
 *     usdaRaw: number,
 *     usdaAfterWindow: number,
 *     usdaFill: number,
 *     combined: number,
 *   },
 *   fetchedAt: string,
 *   cacheStaleNote: string | null,
 *   warning: string | null,
 * }} LoadResult
 */

/**
 * @param {{ today?: Date, cachePath?: string, writeCache?: boolean, fetchDpi?: Function, fetchUsda?: Function }} [options]
 * @returns {Promise<LoadResult>}
 */
export async function loadSummerMealsNc(options = {}) {
  const today = options.today instanceof Date ? options.today : new Date();
  const cachePath = options.cachePath || OUT_PATH;
  const fetchedAt = new Date().toISOString();

  /** @type {RawSite[] | null} */
  let dpiSites = null;
  /** @type {Error | null} */
  let dpiError = null;
  const fetchDpi = options.fetchDpi || fetchDpiSites;
  try {
    dpiSites = await fetchDpi();
  } catch (err) {
    dpiError = err instanceof Error ? err : new Error(String(err));
  }

  let usdaRaw = 0;
  let usdaAfterWindow = 0;
  /** @type {RawSite[]} */
  let usdaInWindow = [];
  /** @type {Error | null} */
  let usdaError = null;
  const fetchUsda =
    options.fetchUsda || (() => fetchUsdaFill(today));
  try {
    const usda = await fetchUsda();
    usdaRaw = usda.raw;
    usdaAfterWindow = usda.afterFilter;
    usdaInWindow = usda.sites;
  } catch (err) {
    usdaError = err instanceof Error ? err : new Error(String(err));
  }

  if (dpiSites && dpiSites.length) {
    const fill = usdaError ? [] : usdaFillAgainstDpi(dpiSites, usdaInWindow);
    let warning = null;
    if (fill.length > USDA_FILL_WARN_MAX) {
      warning = `USDA fill ${fill.length} exceeds ${USDA_FILL_WARN_MAX}; name+city dedupe may be too strict. STOP before trusting this cache.`;
      console.warn(`[summer-meals] ${warning}`);
    }
    const sites = [...dpiSites, ...fill];
    const result = {
      tier: /** @type {const} */ ('dpi_primary_usda_fill'),
      sites,
      counts: {
        dpi: dpiSites.length,
        usdaRaw,
        usdaAfterWindow,
        usdaFill: fill.length,
        combined: sites.length,
      },
      fetchedAt,
      cacheStaleNote: null,
      warning,
    };
    console.log(
      `[summer-meals] tier=${result.tier} DPI=${result.counts.dpi} USDA_raw=${result.counts.usdaRaw} USDA_after_window=${result.counts.usdaAfterWindow} USDA_fill=${result.counts.usdaFill} combined=${result.counts.combined}`
    );
    return result;
  }

  if (usdaInWindow.length) {
    const sites = usdaInWindow;
    const result = {
      tier: /** @type {const} */ ('usda_only'),
      sites,
      counts: {
        dpi: 0,
        usdaRaw,
        usdaAfterWindow,
        usdaFill: sites.length,
        combined: sites.length,
      },
      fetchedAt,
      cacheStaleNote: null,
      warning: dpiError
        ? `DPI failed: ${dpiError.message}; serving USDA in-window only`
        : 'DPI returned 0; serving USDA in-window only',
    };
    console.log(
      `[summer-meals] tier=${result.tier} USDA_in_window=${sites.length} (DPI down)`
    );
    return result;
  }

  const cached = readSummerCache(cachePath);
  if (cached && Array.isArray(cached.sites) && cached.sites.length) {
    const result = {
      tier: /** @type {const} */ ('cache'),
      sites: cached.sites,
      counts: {
        dpi: cached.sourceBreakdown?.dpi ?? 0,
        usdaRaw: 0,
        usdaAfterWindow: 0,
        usdaFill: cached.sourceBreakdown?.usdaFill ?? 0,
        combined: cached.sites.length,
      },
      fetchedAt: cached.fetchedAt || fetchedAt,
      cacheStaleNote: `data may be outdated, last updated ${cached.fetchedAt || 'unknown'}`,
      warning: [
        dpiError ? `DPI: ${dpiError.message}` : null,
        usdaError ? `USDA: ${usdaError.message}` : null,
      ]
        .filter(Boolean)
        .join('; '),
    };
    console.log(
      `[summer-meals] tier=${result.tier} sites=${result.counts.combined} ${result.cacheStaleNote}`
    );
    return result;
  }

  console.log(
    `[summer-meals] tier=empty DPI_err=${dpiError?.message || 'n/a'} USDA_err=${usdaError?.message || 'n/a'}`
  );
  return {
    tier: 'empty',
    sites: [],
    counts: {
      dpi: 0,
      usdaRaw,
      usdaAfterWindow,
      usdaFill: 0,
      combined: 0,
    },
    fetchedAt,
    cacheStaleNote: null,
    warning: 'All sources and cache empty',
  };
}

/**
 * @param {string} path
 * @returns {object | null}
 */
export function readSummerCache(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Map RawSite -> browser resource record.
 * @param {RawSite} site
 * @returns {object}
 */
export function toBrowserResource(site) {
  const address = [site.address, site.city, site.state, site.zip]
    .filter(Boolean)
    .join(', ');
  return {
    name: site.name,
    lat: site.lat,
    lng: site.lng,
    address: address || site.city || 'North Carolina',
    city: site.city,
    category: 'free_meals_under_18',
    season: 'summer',
    windowStart: site.windowStart,
    windowEnd: site.windowEnd,
    cepStatus: false,
    phone: site.phone || '',
    hours: site.hours || '',
    breakfast: site.breakfast,
    lunch: site.lunch,
    programType: site.programType,
    mobile: site.mobile,
    externalId: site.externalId,
    county: site.county,
    source:
      site.sources?.[0]?.id === 'usda_summer'
        ? 'USDA Summer Meals 2026'
        : 'NC DPI Summer Meal Sites',
    sources: site.sources,
  };
}

export { OUT_PATH, DPI_URL, USDA_URL, nyDateKey };

async function main() {
  console.error(
    'Providers do not write caches. Use: node scripts/fetch-summer-meals.mjs'
  );
  process.exitCode = 1;
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
