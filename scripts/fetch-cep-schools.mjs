#!/usr/bin/env node
/**
 * Fetch NC DPI CEP (Community Eligibility Provision) schools for SY 2025-2026,
 * join to NCES CCD directory (address) + EDGE geocodes, Census-geocode leftovers,
 * PIP to NC counties, write data/cep-schools-nc.json.
 *
 * Usage: node scripts/fetch-cep-schools.mjs
 *
 * CEP is category free_meals_under_18 with season school_year.
 * Do NOT merge with pantry feeds.
 */
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';
import { parse } from 'csv-parse';
import XLSX from 'xlsx';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'cep-schools-nc.json');
const COUNTIES_PATH = join(DATA, 'nc-counties.geojson');
const NC_SITES_PATH = join(DATA, 'nc-sites.json');

const CEP_URL =
  'https://www.dpi.nc.gov/documents/schoolnutrition/2026-annual-notification-schools-eligibility-report/download?attachment';
const CEP_FILENAME = '2026-Annual-Notification-of-Schools-Eligibility-Report.xlsx';
const CCD_URL =
  'https://nces.ed.gov/ccd/Data/zip/ccd_sch_029_2324_w_1a_073124.zip';
const EDGE_URL =
  'https://nces.ed.gov/programs/edge/data/EDGE_GEOCODE_PUBLICSCH_2324.zip';

const SCHOOL_YEAR = '2025-2026';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC food access map)';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {string} url
 * @param {string} dest
 */
async function downloadFile(url, dest) {
  if (existsSync(dest)) {
    console.log(`  cache hit: ${dest}`);
    return;
  }
  console.log(`  downloading ${url}`);
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: '*/*' },
  });
  if (!res.ok) throw new Error(`Download failed ${res.status}: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(dest, buf);
  console.log(`  wrote ${dest} (${buf.length} bytes)`);
}

/**
 * Extract one file from a zip via unzip CLI (adm-zip available but unzip is fine).
 * @param {string} zipPath
 * @param {string} memberSuffix
 * @param {string} outPath
 */
async function extractZipMember(zipPath, memberSuffix, outPath) {
  if (existsSync(outPath)) {
    console.log(`  cache hit: ${outPath}`);
    return;
  }
  const { execFileSync } = await import('node:child_process');
  const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' });
  const member = listing
    .split('\n')
    .map((s) => s.trim())
    .find((s) => s.endsWith(memberSuffix));
  if (!member) {
    throw new Error(`No member ending in ${memberSuffix} in ${zipPath}`);
  }
  mkdirSync(dirname(outPath), { recursive: true });
  const data = execFileSync('unzip', ['-p', zipPath, member]);
  writeFileSync(outPath, data);
  console.log(`  extracted ${member} -> ${outPath}`);
}

/**
 * @param {string} value
 * @returns {string | null}
 */
function trimOrNull(value) {
  if (value == null) return null;
  const t = String(value).trim();
  return t ? t : null;
}

/**
 * @param {string} lea
 * @param {string | number} schoolId
 * @returns {string}
 */
function padSchoolId(schoolId) {
  return String(schoolId).trim().padStart(3, '0');
}

/**
 * @param {string} lea
 * @param {string} sch
 * @returns {string}
 */
function stSchId(lea, sch) {
  return `NC-${String(lea).trim()}-${padSchoolId(sch)}`;
}

/**
 * @param {Buffer} buf
 * @returns {object[]}
 */
function parseCepParticipating(buf) {
  const wb = XLSX.read(buf, { type: 'buffer' });
  const sheet = wb.Sheets['School Notification Report'];
  if (!sheet) {
    throw new Error(
      `CEP workbook missing "School Notification Report". Sheets: ${wb.SheetNames.join(', ')}`
    );
  }
  const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null });
  /** @type {object[]} */
  const out = [];
  for (let i = 5; i < raw.length; i += 1) {
    const row = raw[i];
    if (!row || row[2] == null || row[2] === '') continue;
    const currently = String(row[8] ?? '').trim();
    if (currently !== 'X') continue;
    const lea = String(row[0]).trim();
    const schoolId = padSchoolId(row[2]);
    out.push({
      leaId: lea,
      leaName: trimOrNull(row[1]),
      schoolId,
      schoolName: trimOrNull(row[3]),
      schoolCode: `${lea}-${schoolId}`,
      stSchId: stSchId(lea, schoolId),
    });
  }
  return out;
}

/**
 * @param {string} csvPath
 * @returns {Promise<Map<string, object>>}
 */
async function loadCcdNcByStSchId(csvPath) {
  /** @type {Map<string, object>} */
  const map = new Map();
  const parser = createReadStream(csvPath).pipe(
    parse({ columns: true, relax_column_count: true, bom: true })
  );
  for await (const row of parser) {
    if (row.ST !== 'NC') continue;
    const id = trimOrNull(row.ST_SCHID);
    if (!id) continue;
    map.set(id, {
      stSchId: id,
      ncessch: trimOrNull(row.NCESSCH),
      name: trimOrNull(row.SCH_NAME),
      leaName: trimOrNull(row.LEA_NAME),
      address: trimOrNull(row.LSTREET1) || trimOrNull(row.MSTREET1),
      city: trimOrNull(row.LCITY) || trimOrNull(row.MCITY),
      zip: trimOrNull(row.LZIP) || trimOrNull(row.MZIP),
      state: trimOrNull(row.LSTATE) || trimOrNull(row.MSTATE) || 'NC',
    });
  }
  return map;
}

/**
 * @param {string} xlsxPath
 * @returns {Map<string, { lat: number, lng: number }>}
 */
function loadEdgeByNcessch(xlsxPath) {
  const wb = XLSX.readFile(xlsxPath, { cellDates: false });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: null });
  /** @type {Map<string, { lat: number, lng: number }>} */
  const map = new Map();
  for (const row of rows) {
    if (String(row.STATE || '').trim() !== 'NC') continue;
    const id = trimOrNull(row.NCESSCH);
    const lat = Number(row.LAT);
    const lng = Number(row.LON);
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    map.set(id, { lat, lng });
  }
  return map;
}

/**
 * @param {string} address
 * @returns {Promise<{ lat: number, lng: number } | null>}
 */
async function geocodeViaCensus(address) {
  const url = new URL(
    'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress'
  );
  url.searchParams.set('address', address);
  url.searchParams.set('benchmark', 'Public_AR_Current');
  url.searchParams.set('format', 'json');
  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Census geocoder ${res.status}`);
  const data = await res.json();
  const match = data?.result?.addressMatches?.[0];
  const lat = Number(match?.coordinates?.y);
  const lng = Number(match?.coordinates?.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

/**
 * @param {object} countiesGeo
 * @param {number} lat
 * @param {number} lng
 * @returns {{ countyFips: string, countyName: string } | null}
 */
function countyForPoint(countiesGeo, lat, lng) {
  const pt = point([lng, lat]);
  for (const feature of countiesGeo.features || []) {
    if (!booleanPointInPolygon(pt, feature)) continue;
    const geoid = feature.properties?.GEOID;
    if (typeof geoid !== 'string' || !geoid.trim()) return null;
    const props = feature.properties || {};
    let countyName = null;
    if (typeof props.BASENAME === 'string' && props.BASENAME.trim()) {
      countyName = props.BASENAME.trim();
    } else if (typeof props.NAME === 'string' && props.NAME.trim()) {
      countyName = props.NAME.replace(/\s+County$/i, '').trim();
    }
    return { countyFips: geoid.trim(), countyName };
  }
  return null;
}

/**
 * @param {Map<string, object>} ccd
 * @param {object} cep
 * @returns {object | null}
 */
function lookupCcd(ccd, cep) {
  const primary = ccd.get(cep.stSchId);
  if (primary) return primary;
  // NC charters often use school id 000 in CCD when CEP lists 001.
  if (cep.schoolId === '001') {
    const alt = ccd.get(stSchId(cep.leaId, '000'));
    if (alt) return alt;
  }
  return null;
}

/**
 * @param {string} addr
 * @returns {string}
 */
function normalizeAddressKey(addr) {
  return String(addr || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Haversine meters.
 * @param {number} lat1
 * @param {number} lng1
 * @param {number} lat2
 * @param {number} lng2
 * @returns {number}
 */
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

async function main() {
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(DATA, { recursive: true });

  if (!existsSync(COUNTIES_PATH)) {
    throw new Error(`Missing ${COUNTIES_PATH}`);
  }
  const countiesGeo = JSON.parse(readFileSync(COUNTIES_PATH, 'utf8'));

  console.log('=== STEP 1: NC DPI CEP source ===');
  console.log(`URL: ${CEP_URL}`);
  console.log(`Format: XLSX (${CEP_FILENAME})`);
  console.log('Sheet used: School Notification Report (Currently Participating = X)');

  const cepPath = join(CACHE, CEP_FILENAME);
  await downloadFile(CEP_URL, cepPath);
  const cepBuf = readFileSync(cepPath);
  const participating = parseCepParticipating(cepBuf);
  console.log(`CEP currently participating schools: ${participating.length}`);

  console.log('\n=== STEP 2: NCES CCD directory join ===');
  const ccdZip = join(CACHE, 'ccd_sch_029_2324_w_1a_073124.zip');
  const ccdCsv = join(CACHE, 'ccd_sch_029_2324_w_1a_073124.csv');
  await downloadFile(CCD_URL, ccdZip);
  await extractZipMember(ccdZip, '.csv', ccdCsv);
  const ccd = await loadCcdNcByStSchId(ccdCsv);
  console.log(`NC CCD schools indexed: ${ccd.size}`);

  let matchedDir = 0;
  let unmatchedDir = 0;
  /** @type {object[]} */
  const unmatchedSamples = [];
  for (const cep of participating) {
    const hit = lookupCcd(ccd, cep);
    if (hit) matchedDir += 1;
    else {
      unmatchedDir += 1;
      if (unmatchedSamples.length < 8) unmatchedSamples.push(cep);
    }
  }
  console.log(`Matched to directory address: ${matchedDir}`);
  console.log(`Unmatched (no fabricated address): ${unmatchedDir}`);
  if (unmatchedSamples.length) {
    console.log('Unmatched samples:');
    for (const s of unmatchedSamples) {
      console.log(`  ${s.schoolCode} ${s.schoolName} (${s.leaName})`);
    }
  }

  console.log('\n=== STEP 3: EDGE coords + Census geocode + NC PIP ===');
  const edgeZip = join(CACHE, 'EDGE_GEOCODE_PUBLICSCH_2324.zip');
  const edgeXlsx = join(CACHE, 'EDGE_GEOCODE_PUBLICSCH_2324.xlsx');
  await downloadFile(EDGE_URL, edgeZip);
  await extractZipMember(
    edgeZip,
    'EDGE_GEOCODE_PUBLICSCH_2324.xlsx',
    edgeXlsx
  );
  const edge = loadEdgeByNcessch(edgeXlsx);
  console.log(`EDGE NC school points: ${edge.size}`);

  const fetchedAt = new Date().toISOString();
  /** @type {object[]} */
  const sites = [];
  let fromEdge = 0;
  let fromCensus = 0;
  let geocodeFailed = 0;
  let outsideNc = 0;
  let needsGeocode = 0;

  for (const cep of participating) {
    const dir = lookupCcd(ccd, cep);
    const address = dir?.address ?? null;
    const city = dir?.city ?? null;
    const zip = dir?.zip ?? null;
    let lat = null;
    let lng = null;
    let countyFips = null;
    let county = null;
    let needsGeo = false;

    if (!dir || !address) {
      needsGeo = true;
      needsGeocode += 1;
    } else {
      const edgePt = dir.ncessch ? edge.get(dir.ncessch) : null;
      if (edgePt) {
        lat = edgePt.lat;
        lng = edgePt.lng;
        fromEdge += 1;
      } else {
        const line = [address, city, 'NC', zip].filter(Boolean).join(', ');
        try {
          const coords = await geocodeViaCensus(line);
          await sleep(120);
          if (coords) {
            lat = coords.lat;
            lng = coords.lng;
            fromCensus += 1;
          } else {
            geocodeFailed += 1;
            needsGeo = true;
            needsGeocode += 1;
          }
        } catch {
          geocodeFailed += 1;
          needsGeo = true;
          needsGeocode += 1;
        }
      }
    }

    if (lat != null && lng != null) {
      const hit = countyForPoint(countiesGeo, lat, lng);
      if (!hit) {
        outsideNc += 1;
        // Keep record but strip coords so it is not mapped as NC.
        lat = null;
        lng = null;
        needsGeo = true;
        needsGeocode += 1;
      } else {
        countyFips = hit.countyFips;
        county = hit.countyName;
      }
    }

    sites.push({
      externalId: `cep:${cep.schoolCode}`,
      name: cep.schoolName,
      category: 'free_meals_under_18',
      address,
      city,
      zip,
      lat,
      lng,
      county,
      countyFips,
      season: 'school_year',
      cepStatus: true,
      servesBreakfast: null,
      servesLunch: null,
      schoolYear: SCHOOL_YEAR,
      lea: cep.leaName,
      schoolCode: cep.schoolCode,
      needsGeocode: needsGeo || lat == null || lng == null,
      sources: [
        {
          id: 'nc_dpi_cep',
          name: 'NC DPI School Nutrition Services',
          url: CEP_URL,
          fetchedAt,
        },
      ],
    });
  }

  const mapped = sites.filter(
    (s) =>
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lng) &&
      s.countyFips &&
      !s.needsGeocode
  );
  const mappedOrCoords = sites.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng) && s.countyFips
  );

  // Treat needsGeocode false only when we have NC coords.
  for (const s of sites) {
    s.needsGeocode = !(
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lng) &&
      s.countyFips
    );
  }

  const inNc = sites.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng) && s.countyFips
  ).length;

  const needsGeocodeCount = sites.filter((s) => s.needsGeocode).length;
  const mappedCount = sites.filter(
    (s) =>
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lng) &&
      s.countyFips &&
      !s.needsGeocode
  ).length;

  writeFileSync(
    OUT_PATH,
    `${JSON.stringify(
      {
        fetchedAt,
        schoolYear: SCHOOL_YEAR,
        sourceUrl: CEP_URL,
        // Headline / provenance: placeable pins only.
        count: mappedCount,
        mappedCount,
        participatingCount: sites.length,
        needsGeocodeCount,
        sites,
      },
      null,
      2
    )}\n`
  );

  console.log(`Geocoded via EDGE: ${fromEdge}`);
  console.log(`Geocoded via Census: ${fromCensus}`);
  console.log(`Geocode failed (kept needsGeocode): ${geocodeFailed}`);
  console.log(`Fell outside NC PIP (coords cleared): ${outsideNc}`);
  console.log(`In NC with coords (headline count): ${mappedCount}`);
  console.log(
    `Cached: ${OUT_PATH} (participating=${sites.length}, mapped=${mappedCount}, needsGeocode=${needsGeocodeCount})`
  );

  // County coverage
  const counties = new Set(
    sites
      .filter((s) => s.countyFips)
      .map((s) => s.countyFips)
  );
  console.log(`NC counties with >= 1 CEP school: ${counties.size}`);

  // Kids-meals layer before/after
  let beforeKids = 0;
  if (existsSync(NC_SITES_PATH)) {
    const ncSites = JSON.parse(readFileSync(NC_SITES_PATH, 'utf8'));
    const list = Array.isArray(ncSites.sites) ? ncSites.sites : [];
    beforeKids = list.filter((s) => s.category === 'free_meals_under_18').length;
  }
  console.log(
    `Kids-meals layer (free_meals_under_18): before=${beforeKids} after(with CEP mapped)=${beforeKids + inNc} (CEP not merged into nc-sites.json)`
  );

  // Co-location with existing free-meals sites
  console.log('\n=== Co-location check (print only, no merge) ===');
  /** @type {object[]} */
  const colocations = [];
  if (existsSync(NC_SITES_PATH)) {
    const ncSites = JSON.parse(readFileSync(NC_SITES_PATH, 'utf8'));
    const meals = (Array.isArray(ncSites.sites) ? ncSites.sites : []).filter(
      (s) =>
        s.category === 'free_meals_under_18' ||
        s.category === 'free_meals_all_ages'
    );
    for (const cep of sites) {
      if (!Number.isFinite(cep.lat) || !Number.isFinite(cep.lng)) continue;
      const cepAddr = normalizeAddressKey(cep.address);
      for (const meal of meals) {
        let hit = false;
        let reason = '';
        if (
          Number.isFinite(meal.lat) &&
          Number.isFinite(meal.lng) &&
          haversineMeters(cep.lat, cep.lng, meal.lat, meal.lng) <= 50
        ) {
          hit = true;
          reason = 'within 50m';
        } else if (
          cepAddr &&
          meal.address &&
          normalizeAddressKey(meal.address) === cepAddr
        ) {
          hit = true;
          reason = 'same normalized address';
        }
        if (hit) {
          colocations.push({
            cep: cep.name,
            cepCode: cep.schoolCode,
            meal: meal.name,
            mealCategory: meal.category,
            reason,
          });
        }
      }
    }
  }
  console.log(`CEP co-located with existing free-meals site: ${colocations.length}`);
  for (const c of colocations.slice(0, 25)) {
    console.log(
      `  ${c.cep} (${c.cepCode}) <-> ${c.meal} [${c.mealCategory}] (${c.reason})`
    );
  }
  if (colocations.length > 25) {
    console.log(`  ... and ${colocations.length - 25} more`);
  }

  console.log('\n=== SUMMARY ===');
  console.log(
    JSON.stringify(
      {
        foundParticipating: participating.length,
        matchedToAddress: matchedDir,
        unmatchedNoAddress: unmatchedDir,
        geocodedEdge: fromEdge,
        geocodedCensus: fromCensus,
        geocodeFailed,
        outsideNc,
        inNc,
        cached: sites.length,
        countiesWithCep: counties.size,
        kidsMealsBefore: beforeKids,
        kidsMealsAfterWithCep: beforeKids + inNc,
        colocations: colocations.length,
      },
      null,
      2
    )
  );

  void mapped;
  void mappedOrCoords;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
