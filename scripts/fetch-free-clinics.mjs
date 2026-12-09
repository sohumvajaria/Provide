#!/usr/bin/env node
/**
 * Build data/free-clinics-nc.json: member clinics of the North Carolina
 * Association of Free & Charitable Clinics.
 *
 * Free and charitable clinics sit in the gap between an FQHC and nothing:
 * they charge no fee or a small nominal one, run largely on volunteer
 * clinicians, and are often the only option for someone who is uninsured and
 * ineligible for Medicaid. There is no federal registry of them; the state
 * association's member directory is the authoritative list; so this is the
 * one healthcare layer that depends on a membership roll rather than a
 * government program file. Clinics that aren't association members won't
 * appear.
 *
 * The directory's map API returns coordinates directly, so no geocoding pass
 * is needed.
 *
 * Source: NC Association of Free & Charitable Clinics member map
 *   https://ncafcc.org/our-clinics/
 *
 * Usage: node scripts/fetch-free-clinics.mjs
 *    or: npm run fetch-free-clinics
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  HEALTH_RESOURCE_TYPES,
  HEALTH_VENUE_TYPES,
  normalizeHealthResource,
} from '../src/lib/health-resources.js';
import { applyPlacePins } from '../src/lib/place-pins.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'free-clinics-nc.json');
const RAW_CACHE = join(CACHE, 'ncafcc-clinic-markers.json');

const MARKERS_URL = 'https://ncafcc.org/wp-json/wpgmza/v1/markers';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC free clinics)';

/** North Carolina bounding box, to reject stray or default-placed markers. */
const NC_BOUNDS = { minLat: 33.7, maxLat: 36.6, minLng: -84.4, maxLng: -75.4 };

const SERVICE_NOTE =
  'Free or charitable clinic. Care is provided at no charge or for a small nominal fee, largely by volunteer clinicians. Eligibility rules (income, insurance status, county of residence) and clinic hours vary a lot between sites; call before going.';

/**
 * @returns {Promise<object[]>}
 */
async function loadMarkers() {
  if (existsSync(RAW_CACHE)) {
    console.log('Using cached NCAFCC marker data.');
    return JSON.parse(readFileSync(RAW_CACHE, 'utf8'));
  }
  console.log(`Fetching ${MARKERS_URL} ...`);
  const res = await fetch(MARKERS_URL, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`NCAFCC markers HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('NCAFCC markers response not an array');
  writeFileSync(RAW_CACHE, `${JSON.stringify(data)}\n`);
  return data;
}

/**
 * The directory writes addresses as "1845 Brevard Rd. Arden, NC 28704" —
 * no comma before the city. Normalize to the app's usual shape.
 * @param {string} raw
 * @returns {string | null}
 */
function normalizeAddress(raw) {
  const cleaned = (raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (/,\s*[A-Za-z .'-]+,\s*NC/i.test(cleaned)) return cleaned;

  const m = cleaned.match(/^(.*?)\s+([A-Z][A-Za-z .'-]*),\s*NC\s*(\d{5})/);
  if (!m) return cleaned;
  return `${m[1].trim()}, ${m[2].trim()}, NC ${m[3]}`;
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const markers = await loadMarkers();
  console.log(`Markers returned: ${markers.length}`);

  /** @type {object[]} */
  const sites = [];
  let droppedNoCoords = 0;
  let droppedOutOfState = 0;
  const seen = new Set();

  for (const m of markers) {
    const lat = Number(m.lat);
    const lng = Number(m.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      droppedNoCoords += 1;
      continue;
    }
    if (
      lat < NC_BOUNDS.minLat ||
      lat > NC_BOUNDS.maxLat ||
      lng < NC_BOUNDS.minLng ||
      lng > NC_BOUNDS.maxLng
    ) {
      droppedOutOfState += 1;
      continue;
    }

    const name = (m.title || '').trim();
    if (!name) continue;

    const key = `${name.toLowerCase()}|${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    sites.push(
      normalizeHealthResource({
        name,
        address: normalizeAddress(m.address),
        url: (m.link || '').trim() || null,
        lat,
        lng,
        healthResourceType: HEALTH_RESOURCE_TYPES.free_clinic,
        venueType: HEALTH_VENUE_TYPES.clinic,
        verified: true,
        slidingScale: true,
        acceptsUninsured: true,
        serviceNote: SERVICE_NOTE,
        source: 'NC Association of Free & Charitable Clinics member directory',
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('free-clinics-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`Free & charitable clinics: ${sites.length}`);
  console.log(`Dropped; no coordinates:  ${droppedNoCoords}`);
  console.log(`Dropped; outside NC:      ${droppedOutOfState}`);
  console.log(
    '\nCoverage note: this is the association membership roll, not a registry.'
  );
  console.log('Non-member free clinics exist and will not appear here.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
