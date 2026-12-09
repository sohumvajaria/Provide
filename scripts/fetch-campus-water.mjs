#!/usr/bin/env node
/**
 * Build data/campus-water-nc.json from UNC System (17) and NC Community College
 * System (~58) campuses.
 *
 * Sources:
 *   - https://www.northcarolina.edu/institutions/
 *   - https://www.nccommunitycolleges.edu/ (colleges CPT / Next.js collegeDetails)
 *
 * Where a campus publishes a bottle-refill-station map, individual stations are
 * emitted (verified true). Otherwise one campus-level record at the published
 * main address (verified false) with a note that station locations were not
 * published. Restricted campuses are excluded.
 *
 * Usage: node scripts/fetch-campus-water.mjs
 *    or: npm run fetch-campus-water
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';
import { applyPlacePins } from '../src/lib/place-pins.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'campus-water-nc.json');
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC campus water)';

const UNC_INSTITUTIONS_URL = 'https://www.northcarolina.edu/institutions/';
const NCCCS_COLLEGES_API =
  'https://wordpress.nccommunitycolleges.edu/wp-json/wp/v2/colleges?per_page=100';

/** NCSSM is a selective residential high school; exclude (restricted access). */
const EXCLUDE_SLUGS = new Set([
  'north-carolina-school-of-science-and-mathematics',
  'ncssm',
]);

/**
 * Optional refill-station map URLs keyed by campus name substring.
 * Only used when the URL is reachable and yields station coordinates.
 * @type {{ match: RegExp, url: string }[]}
 */
const REFILL_MAP_CANDIDATES = [
  {
    match: /chapel hill/i,
    url: 'https://sustainability.unc.edu/resources/water-bottle-refill-stations/',
  },
];

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * @param {string} html
 * @returns {object | null}
 */
function parseNextData(html) {
  const m = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
  );
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/**
 * @param {object} next
 * @returns {{ name: string, address: string | null, lat: number | null, lng: number | null, phone: string | null, url: string | null } | null}
 */
function extractNcccsCollege(next) {
  const college =
    next?.props?.pageProps?.__TEMPLATE_QUERY_DATA__?.college || null;
  if (!college) return null;
  const details = college.collegeDetails || {};
  const map = details.map || {};
  const name =
    college.title ||
    college.name ||
    next?.props?.pageProps?.__TEMPLATE_QUERY_DATA__?.title ||
    null;
  const street = map.streetName || map.streetAddress || null;
  const city = map.city || null;
  const zip = map.postCode || null;
  const state = map.stateShort || 'NC';
  let address = null;
  if (street && city) {
    address = `${street}, ${city}, ${state}${zip ? ` ${zip}` : ''}`;
  } else if (map.streetAddress) {
    address = map.streetAddress;
  }
  const lat = Number(map.latitude);
  const lng = Number(map.longitude);
  return {
    name: typeof name === 'string' ? name : name?.rendered || null,
    address,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    phone: details.phone || null,
    url: college.link || details.website || null,
  };
}

/**
 * @returns {Promise<object[]>}
 */
async function fetchNcccsCampuses() {
  console.log('Fetching NCCCS colleges list...');
  const listRes = await fetch(NCCCS_COLLEGES_API, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!listRes.ok) {
    throw new Error(`NCCCS colleges API HTTP ${listRes.status}`);
  }
  const list = await listRes.json();
  if (!Array.isArray(list) || list.length < 50) {
    throw new Error(
      `Expected ~58 NCCCS colleges from API; got ${list?.length ?? 0}`
    );
  }

  /** @type {object[]} */
  const out = [];
  /** @type {string[]} */
  const skipped = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const slug = item.slug || '';
    const title = item.title?.rendered || slug;
    if (/system-office/i.test(slug) || /system office/i.test(title)) {
      skipped.push(`${title}: system office (not a campus)`);
      continue;
    }
    const pageUrl =
      item.link ||
      `https://www.nccommunitycolleges.edu/students/what-we-offer/colleges/${slug}/`;
    process.stdout.write(`  NCCCS ${i + 1}/${list.length}: ${title}\r`);
    try {
      const res = await fetch(pageUrl, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
      });
      if (!res.ok) {
        skipped.push(`${title}: college page HTTP ${res.status}`);
        continue;
      }
      const html = await res.text();
      const next = parseNextData(html);
      const extracted = next ? extractNcccsCollege(next) : null;
      if (!extracted?.name || extracted.lat == null || extracted.lng == null) {
        skipped.push(`${title}: no map coordinates in NCCCS collegeDetails`);
        continue;
      }
      out.push({
        ...extracted,
        system: 'NC Community College System',
        publicAccess: true,
        sourceUrl: pageUrl,
      });
    } catch (err) {
      skipped.push(
        `${title}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    await sleep(200);
  }
  process.stdout.write('\n');
  return { campuses: out, skipped };
}

/**
 * UNC System institutions from the official institutions page + profile fetch.
 * @returns {Promise<{ campuses: object[], skipped: string[], excluded: string[] }>}
 */
async function fetchUncCampuses() {
  console.log(`Fetching UNC institutions: ${UNC_INSTITUTIONS_URL}`);
  const res = await fetch(UNC_INSTITUTIONS_URL, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
  });
  if (!res.ok) {
    throw new Error(`UNC institutions page HTTP ${res.status}`);
  }
  const html = await res.text();

  // Official 17 names as listed by the UNC System (decode entities).
  const known = [
    'Appalachian State University',
    'East Carolina University',
    'Elizabeth City State University',
    'Fayetteville State University',
    'North Carolina A&T State University',
    'North Carolina Central University',
    'NC State University',
    'University of North Carolina Asheville',
    'University of North Carolina at Chapel Hill',
    'University of North Carolina at Charlotte',
    'University of North Carolina at Greensboro',
    'University of North Carolina at Pembroke',
    'University of North Carolina School of the Arts',
    'University of North Carolina Wilmington',
    'Western Carolina University',
    'Winston-Salem State University',
    'North Carolina School of Science and Mathematics',
  ];

  /** @type {object[]} */
  const campuses = [];
  /** @type {string[]} */
  const skipped = [];
  /** @type {string[]} */
  const excluded = [];

  // Profile links on the institutions page
  const links = [
    ...html.matchAll(/href="(https:\/\/www\.northcarolina\.edu\/institution\/[^"]+\/)"/gi),
  ].map((m) => m[1]);
  const uniqueLinks = [...new Set(links)];

  for (const name of known) {
    if (/science and mathematics/i.test(name)) {
      excluded.push(
        `${name}: selective residential high school; restricted access, excluded`
      );
      continue;
    }

    const slugGuess = uniqueLinks.find((u) => {
      const s = u.toLowerCase();
      const key = name
        .toLowerCase()
        .replace(/university of north carolina/g, 'unc')
        .replace(/north carolina/g, 'nc')
        .replace(/[^a-z0-9]+/g, '-');
      return key.split('-').filter((p) => p.length > 3).some((p) => s.includes(p));
    });

    let address = null;
    let lat = null;
    let lng = null;
    let phone = null;
    let url = null;
    let profileUrl = slugGuess || null;

    if (profileUrl) {
      try {
        const pr = await fetch(profileUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
        });
        if (pr.ok) {
          const phtml = await pr.text();
          const addrMatch = phtml.match(
            /(\d{1,5}\s+[A-Za-z0-9 .#'-]+(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Drive|Dr\.?|Blvd\.?|Boulevard|Lane|Ln\.?|Way|Highway|Hwy\.?)[^<\n,]{0,40},\s*[A-Za-z .'-]+,\s*NC\s*\d{5})/i
          );
          if (addrMatch) address = addrMatch[1].replace(/\s+/g, ' ').trim();
          const phoneMatch = phtml.match(
            /(?:tel:|Phone[:\s]*)(\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})/i
          );
          if (phoneMatch) phone = phoneMatch[1];
          const siteMatch = phtml.match(
            /href="(https?:\/\/(?:www\.)?(?:[a-z0-9-]+\.)*(?:edu)[^"]*)"/i
          );
          if (siteMatch) url = siteMatch[1];
        } else {
          skipped.push(`${name}: profile HTTP ${pr.status}`);
        }
      } catch (err) {
        skipped.push(
          `${name}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      await sleep(250);
    } else {
      skipped.push(`${name}: no UNC System institution profile URL matched`);
    }

    // Without coordinates, Census-geocode when we have an address (batch later).
    campuses.push({
      name,
      address,
      lat,
      lng,
      phone,
      url: url || profileUrl,
      system: 'UNC System',
      publicAccess: true,
      sourceUrl: profileUrl || UNC_INSTITUTIONS_URL,
      needsGeocode: address != null && (lat == null || lng == null),
    });
  }

  return { campuses, skipped, excluded, expected: known.length };
}

/**
 * Try optional refill map; return stations or empty (never invent).
 * @param {object} campus
 * @returns {Promise<object[]>}
 */
async function tryRefillStations(campus) {
  const candidate = REFILL_MAP_CANDIDATES.find((c) => c.match.test(campus.name));
  if (!candidate) return [];
  try {
    const res = await fetch(candidate.url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
    });
    if (!res.ok) {
      console.log(
        `  refill map skip ${campus.name}: HTTP ${res.status} (${candidate.url})`
      );
      return [];
    }
    // No structured station GeoJSON on these pages today; do not invent pins.
    console.log(
      `  refill map reachable for ${campus.name} but no machine-readable station coordinates published; using campus-level record`
    );
    return [];
  } catch (err) {
    console.log(
      `  refill map unreachable for ${campus.name}: ${err instanceof Error ? err.message : String(err)}`
    );
    return [];
  }
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const ncccs = await fetchNcccsCampuses();
  const unc = await fetchUncCampuses();

  /** @type {object[]} */
  const sites = [];
  /** @type {string[]} */
  const notes = [];

  const allCampuses = [...ncccs.campuses, ...unc.campuses];

  // Geocode UNC campuses that have address but no coords (Census batch).
  const { buildCensusBatchCsv, geocodeCensusBatch, splitNcAddress } =
    await import('../src/lib/census-batch.js');
  const toGeocode = allCampuses.filter((c) => c.needsGeocode && c.address);
  if (toGeocode.length) {
    const rows = [];
    for (let i = 0; i < toGeocode.length; i++) {
      const parts = splitNcAddress(toGeocode[i].address);
      if (!parts) {
        notes.push(
          `${toGeocode[i].name}: address not parseable for Census batch`
        );
        continue;
      }
      rows.push({ id: String(i + 1), ...parts });
    }
    if (rows.length) {
      console.log(`Geocoding ${rows.length} UNC campus addresses...`);
      const csv = buildCensusBatchCsv(rows);
      const coords = await geocodeCensusBatch(csv, {
        userAgent: USER_AGENT,
        cachePath: join(CACHE, 'campus-census-batch-out.csv'),
      });
      for (let i = 0; i < toGeocode.length; i++) {
        const c = coords.get(String(i + 1));
        if (c) {
          toGeocode[i].lat = c.lat;
          toGeocode[i].lng = c.lng;
        }
      }
    }
  }

  for (const campus of allCampuses) {
    if (EXCLUDE_SLUGS.has(String(campus.name || '').toLowerCase())) continue;

    const stations = await tryRefillStations(campus);
    if (stations.length) {
      for (const st of stations) {
        sites.push(
          normalizeWaterResource({
            ...st,
            category: 'water',
            waterResourceType: WATER_RESOURCE_TYPES.fixture,
            venueType: WATER_VENUE_TYPES.campus,
            verified: true,
            publicAccess: campus.publicAccess,
            campus: campus.name,
            system: campus.system,
            source: 'Campus-published bottle refill map',
          })
        );
      }
      continue;
    }

    if (campus.lat == null || campus.lng == null) {
      notes.push(
        `${campus.name}: skipped campus-level record (no coordinates)`
      );
      continue;
    }

    sites.push(
      normalizeWaterResource({
        name: `${campus.name} (campus - stations not published)`,
        address: campus.address,
        phone: campus.phone,
        lat: campus.lat,
        lng: campus.lng,
        url: campus.url,
        category: 'water',
        waterResourceType: WATER_RESOURCE_TYPES.fixture,
        venueType: WATER_VENUE_TYPES.campus,
        verified: false,
        publicAccess: campus.publicAccess === true,
        stationNote:
          'Specific bottle-refill station locations were not published by this campus. Campus-level pin only.',
        system: campus.system,
        source:
          campus.system === 'UNC System'
            ? 'UNC System institutions directory'
            : 'NC Community College System college directory',
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('campus-water-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  const verifiedTrue = sites.filter((s) => s.verified).length;
  console.log(`✓ Wrote ${OUT_PATH}`);
  console.log(`Total campus water records: ${sites.length}`);
  console.log(`  verified true (mapped stations): ${verifiedTrue}`);
  console.log(
    `  verified false (campus-level): ${sites.length - verifiedTrue}`
  );
  console.log(`NCCCS campuses placed: ${ncccs.campuses.length}`);
  console.log(`UNC campuses placed (pre-filter): ${unc.campuses.length}`);
  console.log('Excluded:');
  for (const line of unc.excluded) console.log(`  - ${line}`);
  console.log('Skipped / partial:');
  for (const line of [...ncccs.skipped, ...unc.skipped, ...notes]) {
    console.log(`  - ${line}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
