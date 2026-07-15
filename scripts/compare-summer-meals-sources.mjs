#!/usr/bin/env node
/**
 * Read-only: explain USDA 2026 vs NC DPI summer-meal gap.
 * Usage: node scripts/compare-summer-meals-sources.mjs
 */
import { siteKey } from '../src/lib/dedupe.js';

const USDA_URL =
  'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/Summer_Meals_Site_Finder_2026_(Testing)/FeatureServer/0';
const DPI_URL =
  'https://services.arcgis.com/jBUMuPL1Irp5kPy3/arcgis/rest/services/t_ncdpi_open_summer_meal_sites/FeatureServer/0';

const TODAY = new Date('2026-07-14T12:00:00-04:00');
const PAGE = 1000;
const UA = 'ProvideNC-FoodMap/1.0 (summer-meals gap analysis)';

/**
 * @param {string} base
 * @param {Record<string, string>} params
 * @returns {Promise<object>}
 */
async function query(base, params) {
  const url = `${base}/query?${new URLSearchParams({ f: 'json', ...params })}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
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
async function fetchAll(base, where, outFields, orderByFields) {
  const features = [];
  let offset = 0;
  for (;;) {
    const data = await query(base, {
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
    if (offset > 50000) throw new Error('pagination runaway');
  }
  return features;
}

/**
 * ArcGIS epoch ms or null.
 * @param {unknown} value
 * @returns {Date | null}
 */
function asDate(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Calendar YMD in America/New_York.
 * @param {Date} date
 * @returns {string} YYYY-MM-DD
 */
function nyYmd(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

/**
 * @param {Date | null} start
 * @param {Date | null} end
 * @param {Date} today
 * @returns {'in_window' | 'not_started' | 'ended' | 'missing_dates'}
 */
function windowStatus(start, end, today) {
  if (!start && !end) return 'missing_dates';
  const t = nyYmd(today);
  const s = start ? nyYmd(start) : null;
  const e = end ? nyYmd(end) : null;
  if (s && t < s) return 'not_started';
  if (e && t > e) return 'ended';
  if (s && e) {
    if (t >= s && t <= e) return 'in_window';
  }
  if (s && !e && t >= s) return 'in_window';
  if (e && !s && t <= e) return 'in_window';
  return 'missing_dates';
}

/**
 * @param {object} attrs
 * @param {object | null} geometry
 */
function mapUsda(attrs, geometry) {
  const lat = geometry?.y;
  const lng = geometry?.x;
  const start = asDate(attrs.Start_date);
  const end = asDate(attrs.End_date);
  return {
    source: 'usda',
    name: attrs.Site_Name || null,
    city: attrs.Site_City || null,
    program: attrs.Site_Program || null,
    start,
    end,
    window: windowStatus(start, end, TODAY),
    expired: attrs.Expired,
    dropped: attrs.Dropped,
    season: attrs.Season || null,
    lat: typeof lat === 'number' ? lat : null,
    lng: typeof lng === 'number' ? lng : null,
    rawStart: attrs.Start_date ?? null,
    rawEnd: attrs.End_date ?? null,
  };
}

/**
 * @param {object} attrs
 * @param {object | null} geometry
 */
function mapDpi(attrs, geometry) {
  const lat = geometry?.y;
  const lng = geometry?.x;
  const start = asDate(attrs.Site_Start_Date);
  const end = asDate(attrs.Site_End_Date);
  return {
    source: 'dpi',
    name: attrs.Site_Name || null,
    city: attrs.Site_City || null,
    program: attrs.Program_Type || null,
    status: attrs.Site_Status || null,
    start,
    end,
    window: windowStatus(start, end, TODAY),
    lastUpdate: attrs.Last_Update ?? null,
    lat: typeof lat === 'number' ? lat : null,
    lng: typeof lng === 'number' ? lng : null,
    rawStart: attrs.Site_Start_Date ?? null,
    rawEnd: attrs.Site_End_Date ?? null,
  };
}

/**
 * @param {object} site
 * @returns {string}
 */
function keyFor(site) {
  return siteKey({
    name: site.name,
    lat: site.lat,
    lng: site.lng,
    externalId: `${site.source}:${site.name}:${site.lat}:${site.lng}`,
  });
}

function fmtDate(d) {
  if (!d) return null;
  return d.toISOString().slice(0, 10);
}

async function main() {
  console.log('=== Summer meals gap: USDA 2026 Testing vs NC DPI open sites ===');
  console.log(`Today for window check: ${TODAY.toISOString()} (2026-07-14 ET noon)`);

  const usdaFeatures = await fetchAll(
    USDA_URL,
    "Site_State='NC'",
    'Site_Name,Site_City,Site_State,Site_Program,Start_date,End_date,Season,Expired,Dropped,FID',
    'FID ASC'
  );
  const dpiFeatures = await fetchAll(
    DPI_URL,
    '1=1',
    'Site_Name,Site_City,Site_State,Program_Type,Site_Status,Site_Start_Date,Site_End_Date,Last_Update,ObjectID',
    'ObjectID ASC'
  );

  const usda = usdaFeatures.map((f) => mapUsda(f.attributes || {}, f.geometry));
  const dpi = dpiFeatures.map((f) => mapDpi(f.attributes || {}, f.geometry));

  console.log(`\nPulled USDA NC: ${usda.length}`);
  console.log(`Pulled DPI:     ${dpi.length}`);

  /** @type {Map<string, object[]>} */
  const usdaByKey = new Map();
  for (const s of usda) {
    const k = keyFor(s);
    if (!usdaByKey.has(k)) usdaByKey.set(k, []);
    usdaByKey.get(k).push(s);
  }
  /** @type {Map<string, object[]>} */
  const dpiByKey = new Map();
  for (const s of dpi) {
    const k = keyFor(s);
    if (!dpiByKey.has(k)) dpiByKey.set(k, []);
    dpiByKey.get(k).push(s);
  }

  const usdaKeys = new Set(usdaByKey.keys());
  const dpiKeys = new Set(dpiByKey.keys());
  const bothKeys = [...usdaKeys].filter((k) => dpiKeys.has(k));
  const usdaOnlyKeys = [...usdaKeys].filter((k) => !dpiKeys.has(k));
  const dpiOnlyKeys = [...dpiKeys].filter((k) => !usdaKeys.has(k));

  // Count unique keys (siteKey groups); also report raw site totals if duplicates
  const usdaOnlySites = usdaOnlyKeys.flatMap((k) => usdaByKey.get(k) || []);
  const dpiOnlySites = dpiOnlyKeys.flatMap((k) => dpiByKey.get(k) || []);
  const bothUsdaSites = bothKeys.flatMap((k) => usdaByKey.get(k) || []);

  console.log('\n=== Match on normalizeName + geohash-6 (siteKey) ===');
  console.log(`BOTH (matched keys): ${bothKeys.length}`);
  console.log(`USDA-only keys:      ${usdaOnlyKeys.length} (sites ${usdaOnlySites.length})`);
  console.log(`DPI-only keys:       ${dpiOnlyKeys.length} (sites ${dpiOnlySites.length})`);
  console.log(
    `Check: USDA keys ${usdaKeys.size} + DPI-only ${dpiOnlyKeys.length} = union keys ${usdaKeys.size + dpiOnlyKeys.length}`
  );
  console.log(
    `Arithmetic gap USDA-DPI raw counts: ${usda.length - dpi.length} (expected ~466)`
  );

  // USDA-only window breakdown
  const usdaOnlyWindow = { in_window: 0, not_started: 0, ended: 0, missing_dates: 0 };
  for (const s of usdaOnlySites) usdaOnlyWindow[s.window] += 1;
  console.log('\n=== USDA-only date windows vs 2026-07-14 ===');
  console.table([usdaOnlyWindow]);

  // All USDA vs all DPI window breakdown
  const allUsdaWindow = { in_window: 0, not_started: 0, ended: 0, missing_dates: 0 };
  for (const s of usda) allUsdaWindow[s.window] += 1;
  const allDpiWindow = { in_window: 0, not_started: 0, ended: 0, missing_dates: 0 };
  for (const s of dpi) allDpiWindow[s.window] += 1;
  console.log('All USDA window breakdown:');
  console.table([allUsdaWindow]);
  console.log('All DPI window breakdown:');
  console.table([allDpiWindow]);

  // Expired/Dropped among USDA-only
  const usdaOnlyExpired = usdaOnlySites.filter((s) => String(s.expired) === 'True').length;
  const usdaOnlyDropped = usdaOnlySites.filter((s) => String(s.dropped) === 'True').length;
  console.log(
    `USDA-only Expired=True: ${usdaOnlyExpired}; Dropped=True: ${usdaOnlyDropped}`
  );

  // Hypothesis: of USDA in_window, how many are DPI-matched?
  const usdaInWindow = usda.filter((s) => s.window === 'in_window');
  const usdaInWindowOnly = usdaOnlySites.filter((s) => s.window === 'in_window');
  console.log(
    `\nUSDA in-window total: ${usdaInWindow.length}; of those USDA-only (not in DPI): ${usdaInWindowOnly.length}`
  );
  console.log(
    `DPI count ${dpi.length} vs USDA in-window ${usdaInWindow.length} (diff ${usdaInWindow.length - dpi.length})`
  );

  console.log('\n=== 20 USDA-only samples ===');
  const usdaSample = [...usdaOnlySites]
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .slice(0, 20);
  console.table(
    usdaSample.map((s) => ({
      name: s.name,
      city: s.city,
      program: s.program,
      start_date: fmtDate(s.start),
      end_date: fmtDate(s.end),
      includes_today: s.window === 'in_window',
      window: s.window,
      expired: s.expired,
    }))
  );

  // Also show mix: 10 ended + 10 in_window if available
  const endedSample = usdaOnlySites.filter((s) => s.window === 'ended').slice(0, 5);
  const inWinSample = usdaOnlySites.filter((s) => s.window === 'in_window').slice(0, 5);
  const notStartSample = usdaOnlySites.filter((s) => s.window === 'not_started').slice(0, 5);
  console.log('\nUSDA-only by window (5 each if present):');
  console.table(
    [...endedSample, ...notStartSample, ...inWinSample].map((s) => ({
      name: s.name,
      city: s.city,
      program: s.program,
      start_date: fmtDate(s.start),
      end_date: fmtDate(s.end),
      window: s.window,
    }))
  );

  console.log('\n=== 10 DPI-only samples (would lose with USDA alone) ===');
  const dpiSample = [...dpiOnlySites]
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .slice(0, 10);
  console.table(
    dpiSample.map((s) => ({
      name: s.name,
      city: s.city,
      program: s.program,
      status: s.status,
      start_date: fmtDate(s.start),
      end_date: fmtDate(s.end),
      includes_today: s.window === 'in_window',
      window: s.window,
    }))
  );

  // DPI date field analysis
  const dpiWithBothDates = dpi.filter((s) => s.start && s.end).length;
  const dpiMissingDates = dpi.filter((s) => !s.start || !s.end).length;
  const dpiOutOfWindow = dpi.filter((s) => s.window !== 'in_window').length;
  console.log('\n=== DPI date fields ===');
  console.log(
    'Layer carries per-site Site_Start_Date and Site_End_Date (not date-less).'
  );
  console.log(
    `DPI with both start+end: ${dpiWithBothDates}; missing either: ${dpiMissingDates}`
  );
  console.log(
    `DPI rows out-of-window on 2026-07-14: ${dpiOutOfWindow} (if 0, likely pre-filtered to open now OR all windows cover today)`
  );
  console.log(
    `DPI Site_Status values: ${[...new Set(dpi.map((s) => s.status))].join(', ')}`
  );

  // program mix USDA-only
  const prog = {};
  for (const s of usdaOnlySites) {
    const p = s.program || '(null)';
    prog[p] = (prog[p] || 0) + 1;
  }
  console.log('\nUSDA-only program mix:');
  console.table(Object.entries(prog).map(([program, n]) => ({ program, n })));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
