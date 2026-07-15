#!/usr/bin/env node
/**
 * Run cross-provider mergeSites across current NC food feeds and report.
 * Usage: node scripts/merge-all-sites.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';

import {
  evaluateMerge,
  mergeSites,
  normalizeName,
  sourceFamily,
} from '../src/lib/dedupe.js';
import { applyOverrides } from '../src/lib/overrides.js';
import { extractTefap } from '../src/lib/tefap.js';
import {
  loadNc211Meals,
  loadNc211Pantries,
} from '../src/providers/states/nc/nc211.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const COUNTIES_PATH = join(DATA, 'nc-counties.geojson');
const OUT_PATH = join(DATA, 'nc-sites.json');
const OVERRIDES_PATH = join(DATA, 'overrides.json');

const FEEDS = [
  {
    key: 'nc211-pantry',
    file: 'nc211-food-pantries.json',
    sourceId: 'nc211',
    sourceName: 'NC 211 Food Pantries',
    wrapped: false,
    category: 'food_bank',
  },
  {
    key: 'nc211-meals',
    file: 'nc211-soup-kitchens.json',
    sourceId: 'nc211',
    sourceName: 'NC 211 Soup Kitchens',
    wrapped: false,
    category: 'free_meals_all_ages',
  },
  {
    key: 'cenc',
    file: 'foodbankcenc-locations.json',
    sourceId: 'cenc',
    sourceName: 'Food Bank of Central & Eastern NC',
    wrapped: false,
    category: 'food_bank',
  },
  {
    key: 'vivery:manna',
    file: 'vivery/manna.json',
    sourceId: 'vivery:manna',
    sourceName: 'Vivery MANNA',
    wrapped: true,
  },
  {
    key: 'vivery:albemarle',
    file: 'vivery/albemarle.json',
    sourceId: 'vivery:albemarle',
    sourceName: 'Vivery Albemarle',
    wrapped: true,
  },
  {
    key: 'metrolina',
    file: 'metrolina.json',
    sourceId: 'metrolina',
    sourceName: 'Second Harvest Metrolina',
    wrapped: true,
  },
  {
    key: 'nwnc',
    file: 'nwnc.json',
    sourceId: 'nwnc',
    sourceName: 'Second Harvest Northwest NC',
    wrapped: true,
  },
  {
    key: 'senc',
    file: 'senc.json',
    sourceId: 'senc',
    sourceName: 'Second Harvest Southeast NC',
    wrapped: true,
  },
  {
    key: 'interfaith',
    file: 'interfaith.json',
    sourceId: 'interfaith',
    sourceName: 'Inter-Faith Food Shuttle',
    wrapped: true,
    category: 'food_bank',
  },
  {
    key: 'manna_mobile',
    file: 'manna-mobile.json',
    sourceId: 'manna_mobile',
    sourceName: 'MANNA FoodBank Mobile Markets',
    wrapped: true,
    category: 'food_bank',
  },
  {
    key: 'albemarle_mobile',
    file: 'albemarle-mobile.json',
    sourceId: 'albemarle_mobile',
    sourceName: 'Food Bank of the Albemarle Mobile Pantries',
    wrapped: true,
    category: 'food_bank',
  },
];

function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function isFiniteCoord(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function trimOrNull(value) {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t ? t : null;
}

function synthesizeExternalId(prefix, row, index) {
  if (typeof row.externalId === 'string' && row.externalId) return row.externalId;
  if (typeof row.nc211LocationId === 'string' && row.nc211LocationId) {
    return `nc211:${row.nc211LocationId}`;
  }
  const basis = `${row.name || ''}|${row.lat}|${row.lng}|${row.address || ''}|${index}`;
  const hash = createHash('sha256').update(basis).digest('hex').slice(0, 12);
  return `${prefix}:${hash}`;
}

function normalizeFeedRow(row, feed, index, fetchedAt) {
  if (!isFiniteCoord(row.lat) || !isFiniteCoord(row.lng)) return null;

  const sources =
    Array.isArray(row.sources) && row.sources.length
      ? row.sources.map((s) => ({ ...s }))
      : [
          {
            id: feed.sourceId,
            name: feed.sourceName,
            url: null,
            fetchedAt,
          },
        ];

  const { name, tefap } = extractTefap(row.name);
  return {
    externalId: synthesizeExternalId(feed.sourceId.split(':')[0], row, index),
    name,
    category: trimOrNull(row.category) || feed.category || null,
    lat: row.lat,
    lng: row.lng,
    address: trimOrNull(row.address),
    city: trimOrNull(row.city),
    state: trimOrNull(row.state),
    zip: trimOrNull(row.zip),
    county: trimOrNull(row.county),
    countyFips: trimOrNull(row.countyFips),
    phone: trimOrNull(row.phone),
    hours: row.hours == null || row.hours === '' ? null : row.hours,
    website: trimOrNull(row.website),
    eligibility: row.eligibility ?? null,
    languages: row.languages ?? null,
    wheelchair: row.wheelchair ?? null,
    mobile: row.mobile === true,
    season: row.season === 'summer' || row.season === 'school_year' ? row.season : null,
    schedule:
      row.schedule && typeof row.schedule === 'object' ? { ...row.schedule } : null,
    services: Array.isArray(row.services)
      ? row.services.map((s) => ({ ...s }))
      : undefined,
    programType: trimOrNull(row.programType),
    tefap: tefap || row.tefap === true,
    lastUpdated: trimOrNull(row.lastUpdated),
    sources,
    _feedId: feed.sourceId,
    _feedKey: feed.key,
  };
}

/**
 * @param {object} feed
 * @returns {{ sites: object[], rawCount: number, fetchedAt: string | null, excluded?: number }}
 */
function loadFeed(feed) {
  // NC 211 goes through the provider so exclusions apply at load time.
  if (feed.key === 'nc211-pantry') {
    const loaded = loadNc211Pantries();
    const sites = [];
    for (let i = 0; i < loaded.sites.length; i += 1) {
      const site = normalizeFeedRow(loaded.sites[i], feed, i, null);
      if (site) sites.push(site);
    }
    console.log(
      `${feed.key}: ${loaded.rawCount} rows -> ${sites.length} geocoded (excluded ${loaded.excluded.length} non-food)`
    );
    return {
      sites,
      rawCount: loaded.rawCount,
      fetchedAt: null,
      excluded: loaded.excluded.length,
    };
  }
  if (feed.key === 'nc211-meals') {
    const loaded = loadNc211Meals();
    const sites = [];
    for (let i = 0; i < loaded.sites.length; i += 1) {
      const site = normalizeFeedRow(loaded.sites[i], feed, i, null);
      if (site) sites.push(site);
    }
    console.log(
      `${feed.key}: ${loaded.rawCount} rows -> ${sites.length} geocoded (excluded ${loaded.excluded.length} non-food)`
    );
    return {
      sites,
      rawCount: loaded.rawCount,
      fetchedAt: null,
      excluded: loaded.excluded.length,
    };
  }

  const path = join(DATA, feed.file);
  if (!existsSync(path)) {
    console.warn(`Missing feed file: ${feed.file}`);
    return { sites: [], rawCount: 0, fetchedAt: null };
  }
  const raw = loadJson(path);
  const rows = feed.wrapped
    ? Array.isArray(raw?.sites)
      ? raw.sites
      : []
    : Array.isArray(raw)
      ? raw
      : [];
  const fetchedAt =
    (typeof raw?.fetchedAt === 'string' && raw.fetchedAt) || null;

  /** @type {object[]} */
  const sites = [];
  for (let i = 0; i < rows.length; i += 1) {
    const site = normalizeFeedRow(rows[i], feed, i, fetchedAt);
    if (site) sites.push(site);
  }
  console.log(`${feed.key}: ${rows.length} rows -> ${sites.length} geocoded`);
  return { sites, rawCount: rows.length, fetchedAt };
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

function countByCounty(sites, countiesGeo) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const feature of countiesGeo.features || []) {
    counts.set(countyLabel(feature), 0);
  }
  /** @type {object[]} */
  const noCounty = [];

  for (const site of sites) {
    if (!isFiniteCoord(site.lat) || !isFiniteCoord(site.lng)) continue;
    const pt = point([site.lng, site.lat]);
    let matched = null;
    for (const feature of countiesGeo.features || []) {
      if (booleanPointInPolygon(pt, feature)) {
        matched = countyLabel(feature);
        break;
      }
    }
    if (!matched) {
      noCounty.push(site);
      continue;
    }
    counts.set(matched, (counts.get(matched) || 0) + 1);
  }
  return { counts, noCounty };
}

function pairKey(a, b) {
  return a < b ? `${a} + ${b}` : `${b} + ${a}`;
}

function feedIdOf(site) {
  return site._feedId || sourceFamily(site.sources?.[0]?.id) || 'unknown';
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function locateCounty(lat, lng, countiesGeo) {
  const hit = locateCountyFeature(lat, lng, countiesGeo);
  return hit ? hit.countyName : null;
}

/**
 * @param {number} lat
 * @param {number} lng
 * @param {object} countiesGeo
 * @returns {{ countyFips: string, countyName: string } | null}
 */
function locateCountyFeature(lat, lng, countiesGeo) {
  const pt = point([lng, lat]);
  for (const feature of countiesGeo.features || []) {
    if (!booleanPointInPolygon(pt, feature)) continue;
    const geoid = feature.properties?.GEOID;
    const countyFips =
      typeof geoid === 'string' && geoid.trim() ? geoid.trim() : null;
    const countyName = countyLabel(feature);
    if (!countyFips) return null;
    return { countyFips, countyName };
  }
  return null;
}

/**
 * Feeds like nc211 / cenc never write countyFips. After merge, PIP any site
 * that still lacks it (coords imply a county for in-NC points).
 * @param {object[]} sites
 * @param {object} countiesGeo
 * @returns {{ filled: number, stillNull: number, noCoords: number }}
 */
function backfillMissingCountyFips(sites, countiesGeo) {
  let filled = 0;
  let stillNull = 0;
  let noCoords = 0;

  for (const site of sites) {
    const hasFips =
      typeof site.countyFips === 'string' && site.countyFips.trim() !== '';
    if (hasFips) continue;

    if (!isFiniteCoord(site.lat) || !isFiniteCoord(site.lng)) {
      noCoords += 1;
      stillNull += 1;
      continue;
    }

    const hit = locateCountyFeature(site.lat, site.lng, countiesGeo);
    if (!hit) {
      stillNull += 1;
      continue;
    }

    site.countyFips = hit.countyFips;
    if (!(typeof site.county === 'string' && site.county.trim())) {
      site.county = hit.countyName;
    }
    if (!site.fieldSources || typeof site.fieldSources !== 'object') {
      site.fieldSources = {};
    }
    site.fieldSources.countyFips = 'nc_counties_geojson';
    if (!site.fieldSources.county) {
      site.fieldSources.county = 'nc_counties_geojson';
    }
    filled += 1;
  }

  return { filled, stillNull, noCoords };
}

function countiesWithMobile(sites, countiesGeo) {
  /** @type {Set<string>} */
  const set = new Set();
  for (const site of sites) {
    if (site.mobile !== true) continue;
    if (!isFiniteCoord(site.lat) || !isFiniteCoord(site.lng)) continue;
    const county = locateCounty(site.lat, site.lng, countiesGeo);
    if (county) set.add(county);
  }
  return set;
}

function countyHasMobile(sites, countiesGeo, countyName) {
  for (const site of sites) {
    if (site.mobile !== true) continue;
    if (!isFiniteCoord(site.lat) || !isFiniteCoord(site.lng)) continue;
    if (locateCounty(site.lat, site.lng, countiesGeo) === countyName) {
      return true;
    }
  }
  return false;
}

function main() {
  const loadedFeeds = FEEDS.map((feed) => {
    const result = loadFeed(feed);
    return { feed, ...result };
  });
  const feedArrays = loadedFeeds.map((f) => f.sites);
  const allSites = feedArrays.flat();
  const beforeTotal = allSites.length;
  console.log(`\nTotal sites before merge: ${beforeTotal}`);

  const { sites: mergedRaw } = mergeSites(feedArrays, { trackRules: true });
  let merged = mergedRaw;
  const afterTotal = merged.length;
  const collapsed = beforeTotal - afterTotal;
  console.log(`Total sites after merge: ${afterTotal}`);
  console.log(`Sites collapsed: ${collapsed}`);

  const tefapCount = merged.filter((s) => s.tefap === true).length;
  console.log(`TEFAP provider sites: ${tefapCount}`);

  const mergedExtToSite = new Map();
  for (const site of merged) {
    for (const id of site.externalIds || []) mergedExtToSite.set(id, site);
  }

  if (!existsSync(COUNTIES_PATH)) {
    throw new Error(`Missing ${COUNTIES_PATH}`);
  }
  const countiesGeo = loadJson(COUNTIES_PATH);

  // Inter-Faith stats (raw cache includes ungeocoded; merge only uses geocoded).
  const interfaithFeed = loadedFeeds.find((f) => f.feed.key === 'interfaith');
  const interfaithPath = join(DATA, 'interfaith.json');
  let interfaithRawCache = null;
  if (existsSync(interfaithPath)) {
    interfaithRawCache = loadJson(interfaithPath);
  }
  const interfaithCached = Array.isArray(interfaithRawCache?.sites)
    ? interfaithRawCache.sites
    : [];
  const interfaithInMerge = interfaithFeed?.sites || [];
  let interfaithGeocoded = 0;
  let interfaithFailedGeocode = 0;
  for (const s of interfaithCached) {
    if (isFiniteCoord(s.lat) && isFiniteCoord(s.lng)) interfaithGeocoded += 1;
    else interfaithFailedGeocode += 1;
  }
  let interfaithMergedIntoExisting = 0;
  /** @type {Map<string, number>} */
  const interfaithCollapseAgainst = new Map();
  for (const s of interfaithInMerge) {
    const m = mergedExtToSite.get(s.externalId);
    if (!m) continue;
    const families = new Set(
      (m.sources || []).map((src) => sourceFamily(src.id)).filter(Boolean)
    );
    const others = [...families].filter((f) => f !== 'interfaith');
    if (others.length) {
      interfaithMergedIntoExisting += 1;
      for (const f of others) {
        interfaithCollapseAgainst.set(
          f,
          (interfaithCollapseAgainst.get(f) || 0) + 1
        );
      }
    }
  }
  console.log('\n=== Inter-Faith Food Shuttle ===');
  console.log(`Inter-Faith raw (cache): ${interfaithCached.length}`);
  console.log(`Inter-Faith geocoded: ${interfaithGeocoded}`);
  console.log(`Inter-Faith failed geocode: ${interfaithFailedGeocode}`);
  console.log(`Inter-Faith in NC (merge input): ${interfaithInMerge.length}`);
  console.log(
    `Inter-Faith merged into existing: ${interfaithMergedIntoExisting}`
  );
  if (interfaithCollapseAgainst.size) {
    const parts = [...interfaithCollapseAgainst.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([k, v]) => `${k}:${v}`);
    console.log(`Inter-Faith collapsed against: ${parts.join(', ')}`);
  }

  const mobileBefore = allSites.filter((s) => s.mobile === true).length;
  const mobileAfter = merged.filter((s) => s.mobile === true).length;
  const scheduleParsed = merged.filter(
    (s) => s.schedule && typeof s.schedule.rrule === 'string'
  ).length;
  const scheduleRawOnly = merged.filter(
    (s) =>
      s.mobile === true &&
      !(s.schedule && typeof s.schedule.rrule === 'string') &&
      s.hours
  ).length;
  // MANNA mobile markets
  const mannaFeed = loadedFeeds.find((f) => f.feed.key === 'manna_mobile');
  const mannaPath = join(DATA, 'manna-mobile.json');
  let mannaRawCache = null;
  if (existsSync(mannaPath)) mannaRawCache = loadJson(mannaPath);
  const mannaCached = Array.isArray(mannaRawCache?.sites)
    ? mannaRawCache.sites
    : [];
  const mannaInMerge = mannaFeed?.sites || [];
  let mannaGeocoded = 0;
  let mannaFailedGeocode = 0;
  for (const s of mannaCached) {
    if (isFiniteCoord(s.lat) && isFiniteCoord(s.lng)) mannaGeocoded += 1;
    else mannaFailedGeocode += 1;
  }
  let mannaMergedIntoExisting = 0;
  /** @type {Map<string, number>} */
  const mannaCollapseAgainst = new Map();
  let bothHoursAndSchedule = 0;
  for (const s of mannaInMerge) {
    const m = mergedExtToSite.get(s.externalId);
    if (!m) continue;
    const families = new Set(
      (m.sources || []).map((src) => sourceFamily(src.id)).filter(Boolean)
    );
    const others = [...families].filter((f) => f !== 'manna_mobile');
    if (others.length) {
      mannaMergedIntoExisting += 1;
      for (const f of others) {
        mannaCollapseAgainst.set(f, (mannaCollapseAgainst.get(f) || 0) + 1);
      }
    }
    const hasHours = m.hours != null && m.hours !== '';
    const hasSchedule = m.schedule && typeof m.schedule === 'object';
    if (hasHours && hasSchedule) bothHoursAndSchedule += 1;
  }
  console.log('\n=== MANNA Mobile Markets ===');
  console.log(`MANNA mobile raw (cache): ${mannaCached.length}`);
  console.log(`MANNA mobile geocoded: ${mannaGeocoded}`);
  console.log(`MANNA mobile failed geocode: ${mannaFailedGeocode}`);
  console.log(`MANNA mobile in NC (merge input): ${mannaInMerge.length}`);
  console.log(`MANNA mobile merged into existing: ${mannaMergedIntoExisting}`);
  console.log(
    `MANNA mobile merges keeping BOTH hours + schedule: ${bothHoursAndSchedule}`
  );
  if (mannaCollapseAgainst.size) {
    const parts = [...mannaCollapseAgainst.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([k, v]) => `${k}:${v}`);
    console.log(`MANNA mobile collapsed against: ${parts.join(', ')}`);
  }

  // Albemarle mobile pantries
  const albFeed = loadedFeeds.find((f) => f.feed.key === 'albemarle_mobile');
  const albPath = join(DATA, 'albemarle-mobile.json');
  let albRawCache = null;
  if (existsSync(albPath)) albRawCache = loadJson(albPath);
  const albCached = Array.isArray(albRawCache?.sites) ? albRawCache.sites : [];
  const albInMerge = albFeed?.sites || [];
  let albGeocoded = 0;
  let albFailedGeocode = 0;
  for (const s of albCached) {
    if (isFiniteCoord(s.lat) && isFiniteCoord(s.lng)) albGeocoded += 1;
    else albFailedGeocode += 1;
  }
  let albMergedIntoExisting = 0;
  /** @type {Map<string, number>} */
  const albCollapseAgainst = new Map();
  let albBothHoursSchedule = 0;
  for (const s of albInMerge) {
    const m = mergedExtToSite.get(s.externalId);
    if (!m) continue;
    const families = new Set(
      (m.sources || []).map((src) => sourceFamily(src.id)).filter(Boolean)
    );
    const others = [...families].filter((f) => f !== 'albemarle_mobile');
    if (others.length) {
      albMergedIntoExisting += 1;
      for (const f of others) {
        albCollapseAgainst.set(f, (albCollapseAgainst.get(f) || 0) + 1);
      }
    }
    const hasHours = m.hours != null && m.hours !== '';
    const hasSchedule = m.schedule && typeof m.schedule === 'object';
    if (hasHours && hasSchedule) albBothHoursSchedule += 1;
  }
  console.log('\n=== Albemarle Mobile Pantries ===');
  console.log(`Albemarle mobile raw (cache): ${albCached.length}`);
  console.log(`Albemarle mobile geocoded: ${albGeocoded}`);
  console.log(`Albemarle mobile failed geocode: ${albFailedGeocode}`);
  console.log(`Albemarle mobile in NC (merge input): ${albInMerge.length}`);
  console.log(
    `Albemarle mobile merged into existing: ${albMergedIntoExisting}`
  );
  console.log(
    `Albemarle mobile merges keeping BOTH hours + schedule: ${albBothHoursSchedule}`
  );
  if (albCollapseAgainst.size) {
    const parts = [...albCollapseAgainst.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([k, v]) => `${k}:${v}`);
    console.log(`Albemarle mobile collapsed against: ${parts.join(', ')}`);
  }

  console.log('\n=== Mobile / schedule ===');
  console.log(`Sites with mobile: true (before merge): ${mobileBefore}`);
  console.log(`Sites with mobile: true (after merge): ${mobileAfter}`);
  console.log(`Schedules parsed (merged sites with rrule): ${scheduleParsed}`);
  console.log(
    `Mobile sites raw-only hours (no parsed schedule): ${scheduleRawOnly}`
  );

  // Counties that had no mobile before Albemarle mobile was added.
  const beforeAlbMobile = allSites.filter(
    (s) => s._feedKey !== 'albemarle_mobile'
  );
  const mobileCountiesBefore = countiesWithMobile(beforeAlbMobile, countiesGeo);
  const mobileCountiesAfter = countiesWithMobile(merged, countiesGeo);
  const gainedMobile = [...mobileCountiesAfter]
    .filter((c) => !mobileCountiesBefore.has(c))
    .sort((a, b) => a.localeCompare(b));
  console.log(
    `NE/other counties gaining a mobile distribution from Albemarle mobile (had none before): ${gainedMobile.length}`
  );
  for (const name of gainedMobile) {
    console.log(`  + ${name}`);
  }

  const beforeCounty = countByCounty(allSites, countiesGeo);
  const afterCounty = countByCounty(merged, countiesGeo);

  const alleghanyMobile = countyHasMobile(merged, countiesGeo, 'Alleghany');
  const grahamMobile = countyHasMobile(merged, countiesGeo, 'Graham');
  console.log('\n=== Alleghany / Graham (explicit) ===');
  console.log(
    `Alleghany: site count after merge=${afterCounty.counts.get('Alleghany') || 0}; has mobile=${alleghanyMobile}`
  );
  console.log(
    `Graham: site count after merge=${afterCounty.counts.get('Graham') || 0}; has mobile=${grahamMobile}`
  );
  if (!alleghanyMobile) {
    console.log('Alleghany: MANNA mobile did NOT add a mobile option.');
  }
  if (!grahamMobile) {
    console.log('Graham: MANNA mobile did NOT add a mobile option.');
  }

  console.log('\n=== Per-county totals (before -> after) ===');
  const countyNames = [...beforeCounty.counts.keys()].sort((a, b) =>
    a.localeCompare(b)
  );

  /** @type {string[]} */
  const droppedBelowOne = [];
  for (const name of countyNames) {
    const before = beforeCounty.counts.get(name) || 0;
    const after = afterCounty.counts.get(name) || 0;
    const delta = after - before;
    const flag = before >= 1 && after < 1 ? ' ** DROP BELOW 1 **' : '';
    if (before >= 1 && after < 1) droppedBelowOne.push(name);
    console.log(
      `  ${name}: ${before} -> ${after} (${delta >= 0 ? '+' : ''}${delta})${flag}`
    );
  }

  const allNc211 = [
    ...(feedArrays[0] || []),
    ...(feedArrays[1] || []),
  ];
  let unmatchedNc211 = 0;
  let matchedNc211 = 0;
  for (const s of allNc211) {
    const m = mergedExtToSite.get(s.externalId);
    if (!m) {
      unmatchedNc211 += 1;
      continue;
    }
    const families = new Set(
      (m.sources || []).map((src) => sourceFamily(src.id))
    );
    const hasOther = [...families].some((f) => f && f !== 'nc211');
    if (hasOther) matchedNc211 += 1;
    else unmatchedNc211 += 1;
  }
  console.log('\n=== NC211 match rates ===');
  console.log(`NC211 total: ${allNc211.length}`);
  console.log(`NC211 matched to a food-bank feed: ${matchedNc211}`);
  console.log(`NC211 still unmatched: ${unmatchedNc211}`);

  if (droppedBelowOne.length) {
    console.error('\n!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!');
    console.error('STOP: county food-site count dropped below 1 after dedupe.');
    console.error(`Counties: ${droppedBelowOne.join(', ')}`);
    console.error('!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!');
    for (const name of droppedBelowOne) {
      const beforeSites = allSites.filter((site) => {
        return locateCounty(site.lat, site.lng, countiesGeo) === name;
      });
      console.error(`\nRecords that were in ${name} before merge:`);
      for (const site of beforeSites) {
        console.error(
          JSON.stringify(
            {
              name: site.name,
              lat: site.lat,
              lng: site.lng,
              externalId: site.externalId,
              sources: (site.sources || []).map((s) => s.id),
            },
            null,
            2
          )
        );
      }
    }
    process.exitCode = 1;
    return;
  }

  console.log('\nNo county dropped below 1 site.');

  const pipBackfill = backfillMissingCountyFips(merged, countiesGeo);
  console.log('\n=== County FIPS PIP backfill ===');
  console.log(`Filled countyFips via nc-counties PIP: ${pipBackfill.filled}`);
  console.log(`Still null countyFips: ${pipBackfill.stillNull}`);
  console.log(`Of those, null coords (needsGeocode): ${pipBackfill.noCoords}`);

  let overrides = [];
  if (existsSync(OVERRIDES_PATH)) {
    const raw = loadJson(OVERRIDES_PATH);
    overrides = Array.isArray(raw) ? raw : [];
  } else {
    console.warn(`No ${OVERRIDES_PATH}; treating as []`);
  }
  const overrideResult = applyOverrides(merged, overrides);
  merged = overrideResult.sites;
  const mapped = merged.filter((s) => s.active !== false);
  console.log('\n=== Overrides ===');
  console.log(`Loaded: ${overrides.length}`);
  console.log(`Applied (site touches): ${overrideResult.applied}`);
  console.log(`Matched nothing (stale): ${overrideResult.matchedNothing}`);
  console.log(`Hidden (active:false): ${overrideResult.hidden}`);
  console.log(
    `Mapped set (active !== false): ${mapped.length} (file keeps ${merged.length})`
  );

  // Warn-and-proceed: a closed sole pantry must stay hideable, but never silently.
  if (overrideResult.hidden > 0) {
    const activeByCounty = countByCounty(mapped, countiesGeo);
    const reopened = [];
    for (const [county, before] of afterCounty.counts) {
      const afterHide = activeByCounty.counts.get(county) || 0;
      if (before >= 1 && afterHide < 1) reopened.push(county);
    }
    for (const county of reopened) {
      console.warn(
        `[overrides] WARNING: hiding site(s) reopens zero-food county ${county} (hide still applied)`
      );
    }
    if (reopened.length) {
      console.warn(
        `[overrides] ${reopened.length} county(ies) now have zero active food sites after hide. Map should show the gap; do not keep a closed pantry visible.`
      );
    }
  }

  const generatedAt = new Date().toISOString();
  const provenance = loadedFeeds.map(({ feed, sites, rawCount, fetchedAt, excluded }) => ({
    id: feed.sourceId,
    key: feed.key,
    file: feed.file,
    name: feed.sourceName,
    rawCount,
    geocodedCount: sites.length,
    excludedNonFood: excluded ?? 0,
    fetchedAt,
  }));

  const payload = {
    generatedAt,
    count: merged.length,
    tefapCount,
    overridesApplied: overrideResult.applied,
    overridesUnmatched: overrideResult.matchedNothing,
    provenance,
    sites: merged,
  };

  mkdirSync(DATA, { recursive: true });
  writeFileSync(OUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`\nWrote ${OUT_PATH} (${merged.length} sites, generatedAt=${generatedAt})`);

  // Keep helpers referenced for near-miss tooling when needed.
  void evaluateMerge;
  void normalizeName;
  void pairKey;
  void feedIdOf;
  void haversineMeters;
}

main();
