/**
 * NC Vivery / AccessFood food bank locator provider.
 *
 * Loads MANNA and Food Bank of the Albemarle partner sites, point-in-polygon
 * filters to North Carolina, and normalizes to RawSite records.
 *
 * Usage:
 *   node src/providers/states/nc/foodbanks/vivery.js
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';

import { mergeSites } from '../../../../lib/dedupe.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../../../../..');
const COUNTIES_PATH = join(ROOT, 'data/nc-counties.geojson');

const API_BASE = 'https://api.accessfood.org/api/MapInformation';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map; contact via GitHub issues)';
const REQUEST_GAP_MS = 1000;
const SEARCH_RADIUS_MILES = 200;
/** Keep LocationIds query strings under typical URL length limits. */
const ID_BATCH_SIZE = 40;

export const meta = {
  id: 'vivery',
  name: 'Vivery AccessFood',
  category: 'food_bank',
};

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   token: string,
 *   regionId: number,
 *   regionMapId: number,
 *   url: string,
 * }} ViveryRegion
 */

/** @type {ViveryRegion[]} */
export const NC_REGIONS = [
  {
    id: 'manna',
    name: 'MANNA FoodBank',
    token: '306b4f8e-a976-4d7c-8a0a-8e38ed1d3e3f',
    regionId: 35,
    regionMapId: 55,
    url: 'https://mannafoodbank.org/find-food/',
  },
  {
    id: 'albemarle',
    name: 'Food Bank of the Albemarle',
    token: '7159beae-413c-4180-8f67-1c9210c22cbc',
    regionId: 128,
    regionMapId: 191,
    url: 'https://afoodbank.org/get-help/food-locator/',
  },
];

/**
 * @typedef {{
 *   externalId: string,
 *   name: string | null,
 *   address: string | null,
 *   city: string | null,
 *   state: string | null,
 *   zip: string | null,
 *   lat: number | null,
 *   lng: number | null,
 *   countyFips: string | null,
 *   phone: string | null,
 *   website: string | null,
 *   notes: string | null,
 *   hours: object[] | null,
 *   languages: string[] | null,
 *   foodOfferings: string[] | null,
 *   dietRestrictions: string[] | null,
 *   foodServiceTypes: string[] | null,
 *   locationFeatures: string[] | null,
 *   wheelchair: boolean | null,
 *   programs: object[] | null,
 *   sources: { id: string, name: string, url: string, fetchedAt: string }[],
 * }} RawSite
 */

let lastRequestAt = 0;
/** @type {{ features: object[] } | null} */
let countiesGeo = null;

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {string} url
 * @returns {Promise<any>}
 */
async function rateLimitedGet(url) {
  const wait = Math.max(0, REQUEST_GAP_MS - (Date.now() - lastRequestAt));
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();

  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`HTTP ${res.status} for ${url}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

function loadCounties() {
  if (countiesGeo) return countiesGeo;
  countiesGeo = JSON.parse(readFileSync(COUNTIES_PATH, 'utf8'));
  return countiesGeo;
}

/**
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
function trimOrNull(value) {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t ? t : null;
}

/**
 * @param {string | null | undefined} value
 * @returns {string}
 */
function decodeHtmlEntities(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/**
 * @param {string | null | undefined} raw
 * @returns {string[] | null}
 */
function splitCommaList(raw) {
  if (typeof raw !== 'string') return null;
  const parts = raw
    .split(',')
    .map((p) => decodeHtmlEntities(p).trim())
    .filter(Boolean);
  return parts.length ? parts : null;
}

/**
 * @param {string | null | undefined} raw
 * @returns {string[] | null}
 */
function parseLocationFeatures(raw) {
  if (typeof raw !== 'string') return null;
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.replace(/\|[0-9a-fA-F-]+\.svg$/i, '').trim())
    .filter(Boolean);
  return parts.length ? parts : null;
}

/**
 * Normalize to (XXX) XXX-XXXX when 10 US digits are present; else trimmed raw or null.
 * @param {string | null | undefined} raw
 * @returns {string | null}
 */
function normalizePhone(raw) {
  const text = trimOrNull(raw);
  if (!text) return null;
  const digits = text.replace(/\D/g, '');
  const ten =
    digits.length === 11 && digits.startsWith('1')
      ? digits.slice(1)
      : digits.length === 10
        ? digits
        : null;
  if (!ten) return text;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

/**
 * @param {unknown} lat
 * @param {unknown} lng
 * @returns {{ countyFips: string | null, inNc: boolean }}
 */
function locateInNc(lat, lng) {
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return { countyFips: null, inNc: false };
  }

  const geo = loadCounties();
  const pt = point([lng, lat]);
  for (const feature of geo.features || []) {
    if (booleanPointInPolygon(pt, feature)) {
      const geoid = feature.properties?.GEOID;
      return {
        countyFips: typeof geoid === 'string' ? geoid : null,
        inNc: true,
      };
    }
  }
  return { countyFips: null, inNc: false };
}

/**
 * @param {ViveryRegion} region
 * @param {number} lat
 * @param {number} lng
 * @param {number} page
 */
function buildSearchUrl(region, lat, lng, page) {
  const params = new URLSearchParams({
    radius: String(SEARCH_RADIUS_MILES),
    lat: String(lat),
    lng: String(lng),
    dayAv: '',
    foodProgramAv: '',
    serviceTypeAv: '',
    foodOfferingAv: '',
    dietRestrictionAv: '',
    locationFeatureAv: '',
    languagesAv: '',
    serviceCategoriesAv: '',
    regionId: String(region.regionId),
    regionMapId: String(region.regionMapId),
    page: String(page),
    includeLocationOperatingHours: 'true',
    isMapV2: 'true',
  });
  return `${API_BASE}/LocationSearch?${params}`;
}

/**
 * @param {ViveryRegion} region
 * @param {number} lat
 * @param {number} lng
 */
async function paginateLocationSearch(region, lat, lng) {
  const page0 = await rateLimitedGet(buildSearchUrl(region, lat, lng, 0));
  const item5 = Number(page0.item5);
  const rows = [...(page0.item1 || [])];
  const page0Count = rows.length;

  let page = 1;
  const pageSize = Math.max(page0Count, 1);
  const maxPages = Math.ceil((Number.isFinite(item5) ? item5 : 0) / pageSize) + 5;

  while (rows.length < item5 && page < maxPages) {
    const data = await rateLimitedGet(buildSearchUrl(region, lat, lng, page));
    const batch = data.item1 || [];
    if (!batch.length) break;
    rows.push(...batch);
    page += 1;
  }

  if (rows.length !== item5) {
    console.warn('!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!');
    console.warn(
      `WARN LOUDLY: ${region.id} collected rows (${rows.length}) !== item5 (${item5})`
    );
    console.warn('!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!');
  } else {
    console.log(`${region.id}: collected ${rows.length} rows === item5`);
  }

  return { item5, rows };
}

/**
 * @template T
 * @param {T[]} items
 * @param {number} size
 * @returns {T[][]}
 */
function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/**
 * @param {number[]} locationIds
 * @returns {Promise<Map<number, object[]>>}
 */
async function fetchSchedulesBatched(locationIds) {
  /** @type {Map<number, object[]>} */
  const byId = new Map();
  for (const batch of chunk(locationIds, ID_BATCH_SIZE)) {
    const url = `${API_BASE}/LocationSchedules?LocationIds=${batch.join(',')}`;
    const data = await rateLimitedGet(url);
    const rows = Array.isArray(data) ? data : [];
    for (const row of rows) {
      const id = row.locationId;
      if (typeof id !== 'number') continue;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(row);
    }
  }
  return byId;
}

/**
 * @param {ViveryRegion} region
 * @param {{ locationId: number }[]} locations
 * @returns {Promise<Map<number, object[]>>}
 */
async function fetchServicesBatched(region, locations) {
  /** @type {Map<number, object[]>} */
  const byId = new Map();
  const pairs = locations.map((loc) => `${loc.locationId}|${region.regionId}`);
  for (const batch of chunk(pairs, ID_BATCH_SIZE)) {
    const params = new URLSearchParams({
      LocationIds: batch.join(','),
      PreviewMode: 'false',
      MapRegionId: String(region.regionId),
    });
    const url = `${API_BASE}/LocationServices?${params}`;
    const data = await rateLimitedGet(url);
    const rows = Array.isArray(data) ? data : [];
    for (const row of rows) {
      const id = row.locationId;
      if (typeof id !== 'number') continue;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(row);
    }
  }
  return byId;
}

/**
 * @param {object[]} scheduleRows
 * @returns {object[] | null}
 */
function normalizeHours(scheduleRows) {
  if (!Array.isArray(scheduleRows) || scheduleRows.length === 0) return null;
  return scheduleRows.map((row) => ({
    day: trimOrNull(row.weekDayDescr),
    open: trimOrNull(row.startTimeDescr),
    close: trimOrNull(row.endTimeDescr),
    notes: trimOrNull(row.notes),
    weeksOfMonth: trimOrNull(row.weeksOfMonth),
    daysOfMonth: trimOrNull(row.daysOfMonth),
    everyOtherWeekInd:
      typeof row.everyOtherWeekInd === 'boolean' ? row.everyOtherWeekInd : null,
    contactForHoursMessage:
      typeof row.contactForHoursMessage === 'boolean'
        ? row.contactForHoursMessage
        : row.contactForHoursMessage == null
          ? null
          : Boolean(row.contactForHoursMessage),
  }));
}

/**
 * @param {object[]} serviceRows
 * @returns {object[] | null}
 */
function normalizePrograms(serviceRows) {
  if (!Array.isArray(serviceRows) || serviceRows.length === 0) return null;
  return serviceRows.map((row) => ({
    name: trimOrNull(row.serviceName),
    category: trimOrNull(row.serviceCategoryDescription),
    foodProgramType: trimOrNull(row.foodProgramTypeDescription),
    overview: trimOrNull(row.overview),
    qualifications: trimOrNull(row.qualifications),
    notes: trimOrNull(row.notes),
  }));
}

/**
 * @param {object} loc
 * @param {ViveryRegion} region
 * @param {string} fetchedAt
 * @param {string | null} countyFips
 * @param {object[] | null} hours
 * @param {object[] | null} programs
 * @returns {RawSite}
 */
function toRawSite(loc, region, fetchedAt, countyFips, hours, programs) {
  const address1 = trimOrNull(loc.address1);
  const address2 = trimOrNull(loc.address2);
  let address = null;
  if (address1 && address2) address = `${address1} ${address2}`.trim();
  else if (address1) address = address1;
  else if (address2) address = address2;

  const features = parseLocationFeatures(loc.locationFeatures);
  const wheelchair =
    features == null
      ? null
      : features.some((f) => /wheelchair accessible/i.test(f));

  const lat =
    typeof loc.latitude === 'number' && Number.isFinite(loc.latitude)
      ? loc.latitude
      : null;
  const lng =
    typeof loc.longitude === 'number' && Number.isFinite(loc.longitude)
      ? loc.longitude
      : null;

  return {
    externalId: `vivery:${loc.locationId}`,
    name: trimOrNull(loc.locationName),
    address,
    city: trimOrNull(loc.city),
    state: trimOrNull(loc.state),
    zip: trimOrNull(loc.zipCode),
    lat,
    lng,
    countyFips,
    phone: normalizePhone(loc.phone) || normalizePhone(loc.contactPhone),
    website: trimOrNull(loc.website),
    notes: trimOrNull(loc.notes),
    hours,
    languages: splitCommaList(loc.serviceLanguages),
    foodOfferings: splitCommaList(loc.foodOfferings),
    dietRestrictions: splitCommaList(loc.dietRestrictions),
    foodServiceTypes: splitCommaList(loc.foodServiceTypes),
    locationFeatures: features,
    wheelchair,
    programs,
    sources: [
      {
        id: `vivery:${region.id}`,
        name: region.name,
        url: region.url,
        fetchedAt,
      },
    ],
  };
}

/**
 * Fetch one Vivery region, NC-filter, attach schedules/services, return RawSites.
 * @param {ViveryRegion} region
 * @returns {Promise<RawSite[]>}
 */
export async function fetchRegion(region) {
  const fetchedAt = new Date().toISOString();
  console.log(`\n=== fetchRegion ${region.id} (${region.name}) ===`);

  const regionMap = await rateLimitedGet(
    `${API_BASE}/RegionMap?securityToken=${region.token}&isMapV2=true`
  );
  const lat = regionMap.defaultLatitude;
  const lng = regionMap.defaultLongitude;
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    throw new Error(
      `${region.id}: RegionMap missing defaultLatitude/defaultLongitude`
    );
  }
  console.log(
    `${region.id}: RegionMap center lat=${lat} lng=${lng} mapName=${JSON.stringify(regionMap.mapName)}`
  );

  const { rows } = await paginateLocationSearch(region, lat, lng);
  const returned = rows.length;

  /** @type {object[]} */
  const inNc = [];
  /** @type {Map<number, string | null>} */
  const fipsById = new Map();

  for (const loc of rows) {
    const { inNc: inside, countyFips } = locateInNc(loc.latitude, loc.longitude);
    if (!inside) continue;
    inNc.push(loc);
    fipsById.set(loc.locationId, countyFips);
  }

  const dropped = returned - inNc.length;
  console.log(
    `${region.id}: ${returned} returned, ${inNc.length} in NC, ${dropped} dropped out of state`
  );

  const locationIds = inNc.map((loc) => loc.locationId);
  const schedulesById = await fetchSchedulesBatched(locationIds);
  const servicesById = await fetchServicesBatched(region, inNc);

  /** @type {RawSite[]} */
  const sites = [];
  for (const loc of inNc) {
    sites.push(
      toRawSite(
        loc,
        region,
        fetchedAt,
        fipsById.get(loc.locationId) ?? null,
        normalizeHours(schedulesById.get(loc.locationId) || []),
        normalizePrograms(servicesById.get(loc.locationId) || [])
      )
    );
  }

  return sites;
}

/**
 * Fetch all NC Vivery regions without writing. Returns sites keyed by region id.
 * @returns {Promise<Map<string, { region: object, sites: RawSite[] }>>}
 */
export async function fetchByRegion() {
  /** @type {Map<string, { region: object, sites: RawSite[] }>} */
  const map = new Map();
  for (const region of NC_REGIONS) {
    const sites = await fetchRegion(region);
    console.log(`${region.id}: NC sites gained: ${sites.length}`);
    map.set(region.id, { region, sites });
  }
  return map;
}

/**
 * Fetch all NC Vivery regions, dedupe shared locationIds.
 * Does not write cache files (refresh script owns the sink).
 * @returns {Promise<RawSite[]>}
 */
export async function fetchAll() {
  const byRegion = await fetchByRegion();
  /** @type {RawSite[]} */
  const all = [];
  for (const { sites } of byRegion.values()) all.push(...sites);

  const merged = mergeSites(all);
  console.log(
    `\nmergeSites: ${all.length} raw -> ${merged.length} unique (collapsed ${all.length - merged.length})`
  );
  return merged;
}

const ZERO_FOOD_COUNTIES = [
  'Alleghany',
  'Anson',
  'Bertie',
  'Cherokee',
  'Clay',
  'Dare',
  'Gates',
  'Graham',
  'Hertford',
  'Hyde',
  'Jackson',
  'Macon',
  'Polk',
  'Swain',
  'Tyrrell',
  'Washington',
  'Yancey',
];

/**
 * @param {string | null} countyFips
 * @returns {string | null}
 */
function countyNameFromFips(countyFips) {
  if (!countyFips) return null;
  const geo = loadCounties();
  for (const feature of geo.features || []) {
    if (feature.properties?.GEOID === countyFips) {
      const base = feature.properties?.BASENAME;
      if (typeof base === 'string' && base.trim()) return base.trim();
      const name = feature.properties?.NAME;
      if (typeof name === 'string' && name.trim()) {
        return name.replace(/\s+County$/i, '').trim();
      }
    }
  }
  return null;
}

/**
 * Coverage preview for the 17 previously zero food counties.
 * @param {RawSite[]} sites
 * @param {Map<string, number>} byRegionCounts
 */
function printCoveragePreview(sites, byRegionCounts) {
  /** @type {Map<string, number>} */
  const hits = new Map(ZERO_FOOD_COUNTIES.map((c) => [c, 0]));

  for (const site of sites) {
    const county = countyNameFromFips(site.countyFips);
    if (county && hits.has(county)) {
      hits.set(county, (hits.get(county) || 0) + 1);
    }
  }

  const covered = ZERO_FOOD_COUNTIES.filter((c) => (hits.get(c) || 0) > 0);
  const stillZero = ZERO_FOOD_COUNTIES.filter((c) => (hits.get(c) || 0) === 0);

  console.log('\n=== SUCCESS METRICS ===');
  console.log('NC sites gained, by region:');
  for (const region of NC_REGIONS) {
    console.log(`  ${region.id}: ${byRegionCounts.get(region.id) || 0}`);
  }
  console.log(`Merged unique NC sites: ${sites.length}`);
  console.log(
    `Zero counties with >= 1 site: ${covered.length} / ${ZERO_FOOD_COUNTIES.length}`
  );
  console.log(
    `STILL zero: ${stillZero.length ? stillZero.join(', ') : '(none)'}`
  );
  console.log('Per zero-county counts:');
  for (const c of ZERO_FOOD_COUNTIES) {
    console.log(`  ${c}: ${hits.get(c)}`);
  }
}

async function main() {
  console.error(
    'Providers do not write caches. Use: node scripts/refresh-nc-feed.mjs vivery'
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
