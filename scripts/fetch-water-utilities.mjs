#!/usr/bin/env node
/**
 * Build two files from EPA SDWIS community water system records:
 *
 *   data/water-utility-offices-nc.json; utility offices as map points
 *   data/water-utility-contacts-nc.json; pwsid -> phone/contact lookup
 *
 * The Water Quality Tracker can already tell someone their water system logged
 * health-based violations, and then leaves them there. The obvious next
 * question; who do I call about this? — had no answer anywhere in the app.
 * The contacts lookup fills that in on the service-area popup for every system
 * that publishes a phone number, which is most of them.
 *
 * The office points are a stricter subset. A PO box is not somewhere you can
 * walk in, and a 60-person subdivision system administered from a management
 * company's office in another county is not a utility counter. So points are
 * limited to:
 *   - locally owned systems (towns, counties) with a street address, and
 *   - larger systems of any ownership serving 1,000+ people with a street address.
 * Several small systems often share one management office; those are collapsed
 * to a single point that names the systems it covers.
 *
 * Source: EPA Envirofacts SDWIS WATER_SYSTEM
 *   https://data.epa.gov/efservice/WATER_SYSTEM/PRIMACY_AGENCY_CODE/NC/...
 *
 * Usage: node scripts/fetch-water-utilities.mjs
 *    or: npm run fetch-water-utilities
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildCensusBatchCsv,
  geocodeCensusBatch,
} from '../src/lib/census-batch.js';
import { geocodeWithNominatim } from '../src/lib/geocode-fallback.js';
import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';
import { applyPlacePins } from '../src/lib/place-pins.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OFFICES_PATH = join(DATA, 'water-utility-offices-nc.json');
const CONTACTS_PATH = join(DATA, 'water-utility-contacts-nc.json');
const RAW_CACHE = join(CACHE, 'sdwis-nc-water-systems.json');

const SDWIS_URL =
  'https://data.epa.gov/efservice/WATER_SYSTEM/PRIMACY_AGENCY_CODE/NC/PWS_TYPE_CODE/CWS/PWS_ACTIVITY_CODE/A/JSON';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC water utilities)';

/** Systems below this population only get a point if locally owned. */
const LARGE_SYSTEM_POPULATION = 1000;

const PO_BOX_RE = /^\s*(P\.?\s*O\.?\s*BOX|POST\s*OFFICE\s*BOX|PO\s*BX)/i;

const OWNER_LABELS = {
  L: 'Local government',
  P: 'Private',
  S: 'State government',
  F: 'Federal government',
  M: 'Public/private mixed',
};

const SERVICE_NOTE =
  'Community water system office. This is who to contact about a water bill, a shutoff, a boil-water advisory, low pressure, or a taste, odor, or quality complaint on the water piped to your home. Systems are required to notify customers of health-based violations; ask for the most recent Consumer Confidence Report.';

/**
 * @returns {Promise<object[]>}
 */
async function loadSystems() {
  if (existsSync(RAW_CACHE)) {
    console.log('Using cached SDWIS rows.');
    return JSON.parse(readFileSync(RAW_CACHE, 'utf8'));
  }
  console.log('Fetching EPA SDWIS NC community water systems...');
  const res = await fetch(SDWIS_URL, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`SDWIS HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('SDWIS response not an array');
  writeFileSync(RAW_CACHE, `${JSON.stringify(data)}\n`);
  return data;
}

/**
 * @param {string} value
 * @returns {string}
 */
function titleCase(value) {
  return (value || '')
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Of|And|At|The|For)\b/g, (m) => m.toLowerCase())
    .replace(/^([a-z])/, (m) => m.toUpperCase());
}

/**
 * SDWIS writes municipal systems as "BURNSVILLE, TOWN OF". Read it forward.
 * @param {string} raw
 * @returns {string}
 */
function readableSystemName(raw) {
  const cleaned = (raw || '').trim();
  const m = cleaned.match(/^(.*),\s*(TOWN|CITY|VILLAGE|COUNTY)\s+OF$/i);
  if (m) return `${titleCase(m[2])} of ${titleCase(m[1])}`;
  return titleCase(cleaned);
}

/**
 * @param {object} row
 * @returns {boolean}
 */
function hasStreetAddress(row) {
  const addr = (row.address_line1 || '').trim();
  return Boolean(addr) && !PO_BOX_RE.test(addr);
}

/**
 * @param {object} row
 * @returns {boolean}
 */
function deservesPoint(row) {
  if (!hasStreetAddress(row)) return false;
  if (row.owner_type_code === 'L') return true;
  return (Number(row.population_served_count) || 0) >= LARGE_SYSTEM_POPULATION;
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const systems = await loadSystems();
  console.log(`Active NC community water systems: ${systems.length}`);

  // ── Contacts lookup: every system that publishes a phone ──────────────────
  /** @type {Record<string, object>} */
  const contacts = {};
  for (const row of systems) {
    const phone = (row.phone_number || '').trim();
    const pwsid = (row.pwsid || '').trim();
    if (!pwsid || !phone) continue;
    contacts[pwsid] = {
      name: readableSystemName(row.pws_name),
      phone,
      ownerType: OWNER_LABELS[row.owner_type_code] || null,
      city: row.city_name ? titleCase(row.city_name) : null,
    };
  }
  writeFileSync(CONTACTS_PATH, `${JSON.stringify(contacts, null, 2)}\n`);
  console.log(
    `✓ Wrote ${CONTACTS_PATH} — ${Object.keys(contacts).length} systems with a phone number`
  );

  // ── Office points: collapse systems sharing one office ────────────────────
  const eligible = systems.filter(deservesPoint);
  console.log(`\nSystems eligible for a map point: ${eligible.length}`);

  /** @type {Map<string, { rows: object[], street: string, city: string, zip: string }>} */
  const byOffice = new Map();
  for (const row of eligible) {
    const street = (row.address_line1 || '').trim();
    const city = (row.city_name || '').trim();
    const zip = String(row.zip_code || '').slice(0, 5);
    if (!/^\d{5}$/.test(zip)) continue;
    const key = `${street.toUpperCase()}|${city.toUpperCase()}|${zip}`;
    if (!byOffice.has(key)) byOffice.set(key, { rows: [], street, city, zip });
    byOffice.get(key).rows.push(row);
  }

  const offices = [...byOffice.values()];
  console.log(`Unique office addresses: ${offices.length}`);
  const shared = offices.filter((o) => o.rows.length > 1).length;
  console.log(`Offices administering more than one system: ${shared}`);

  const batchRows = offices.map((o, i) => ({
    id: String(i + 1),
    street: o.street,
    city: o.city,
    zip: o.zip,
  }));

  console.log(`\nGeocoding ${batchRows.length} office addresses...`);
  const coords = await geocodeCensusBatch(buildCensusBatchCsv(batchRows), {
    userAgent: USER_AGENT,
    cachePath: join(CACHE, 'water-utilities-census-batch-out.csv'),
  });

  const missed = batchRows
    .filter((r) => !coords.has(r.id))
    .map((r) => ({ id: r.id, address: `${r.street}, ${r.city}, NC ${r.zip}` }));
  if (missed.length) {
    console.log(`Census missed ${missed.length}; retrying via Nominatim...`);
    const recovered = await geocodeWithNominatim(missed, {
      userAgent: USER_AGENT,
      label: 'utility office',
    });
    for (const [id, hit] of recovered) coords.set(id, hit);
    console.log(`Recovered ${recovered.size} of ${missed.length}.`);
  }

  /** @type {object[]} */
  const sites = [];
  let geocodeFailed = 0;

  for (let i = 0; i < offices.length; i++) {
    const office = offices[i];
    const c = coords.get(String(i + 1));
    if (!c) {
      geocodeFailed += 1;
      continue;
    }

    // Name the point after the system serving the most people at this office.
    const rows = [...office.rows].sort(
      (a, b) =>
        (Number(b.population_served_count) || 0) -
        (Number(a.population_served_count) || 0)
    );
    const primary = rows[0];
    const totalPop = rows.reduce(
      (sum, r) => sum + (Number(r.population_served_count) || 0),
      0
    );
    const alsoServes = rows.slice(1).map((r) => readableSystemName(r.pws_name));

    sites.push(
      normalizeWaterResource({
        name: readableSystemName(primary.pws_name),
        address: `${titleCase(office.street)}, ${titleCase(office.city)}, NC ${office.zip}`,
        phone: (primary.phone_number || '').trim() || null,
        lat: c.lat,
        lng: c.lng,
        pwsid: primary.pwsid,
        populationServed: totalPop,
        ownerType: OWNER_LABELS[primary.owner_type_code] || null,
        systemsAtOffice: rows.length,
        alsoServes: alsoServes.length ? alsoServes : null,
        category: 'water',
        waterResourceType: WATER_RESOURCE_TYPES.utility,
        venueType: WATER_VENUE_TYPES.utility_program,
        verified: true,
        accessType: 'Water utility office',
        serviceNote: SERVICE_NOTE,
        source: 'EPA SDWIS community water system records',
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('water-utility-offices-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OFFICES_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  console.log(`\n✓ Wrote ${OFFICES_PATH}`);
  console.log(`Utility office points: ${sites.length}`);
  console.log(`Geocode failures: ${geocodeFailed}`);
  console.log(
    `Population served by mapped offices: ${sites
      .reduce((s, x) => s + (x.populationServed || 0), 0)
      .toLocaleString()}`
  );
  console.log(
    '\nExcluded by design: PO-box-only addresses (nowhere to walk in) and small'
  );
  console.log(
    `private systems under ${LARGE_SYSTEM_POPULATION} people (administered offsite, not a public counter).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
