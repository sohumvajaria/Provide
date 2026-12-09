#!/usr/bin/env node
/**
 * Build data/health-centers-nc.json: HRSA-funded community health centers
 * (FQHCs) and look-alikes with a service delivery site in North Carolina.
 *
 * These are the healthcare analogue of a food pantry: federally required to
 * serve patients regardless of ability to pay, on a sliding fee scale, and to
 * accept the uninsured. For someone using this map, an FQHC is usually the
 * correct first stop; which is why it ships as its own filter rather than
 * being folded into a generic "clinic" pile.
 *
 * Rows arrive already geocoded by HRSA, so no geocoding pass is needed.
 * Administrative-only records are dropped; they aren't places a patient goes.
 *
 * Source: HRSA Data Warehouse — Health Center Service Delivery and LookAlike Sites
 *   https://data.hrsa.gov/DataDownload/DD_Files/Health_Center_Service_Delivery_and_LookAlike_Sites.csv
 *
 * Usage: node scripts/fetch-health-centers.mjs
 *    or: npm run fetch-health-centers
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
const OUT_PATH = join(DATA, 'health-centers-nc.json');
const CSV_CACHE = join(CACHE, 'hrsa-health-center-sites.csv');

const HRSA_CSV_URL =
  'https://data.hrsa.gov/DataDownload/DD_Files/Health_Center_Service_Delivery_and_LookAlike_Sites.csv';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC health centers)';

/** Sliding-scale promise, shown on every FQHC popup. */
const SLIDING_SCALE_NOTE =
  'Federally funded health center: required to see patients regardless of ability to pay, with fees on a sliding scale based on income. Uninsured patients are accepted. Call to ask about the sliding fee discount.';

/**
 * Minimal RFC 4180 CSV parser — HRSA quotes fields containing commas.
 * @param {string} text
 * @returns {string[][]}
 */
function parseCsv(text) {
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * @returns {Promise<string>}
 */
async function loadCsv() {
  if (existsSync(CSV_CACHE)) {
    console.log('Using cached HRSA CSV.');
    return readFileSync(CSV_CACHE, 'utf8');
  }
  console.log('Downloading HRSA health center site file...');
  const res = await fetch(HRSA_CSV_URL, {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok) throw new Error(`HRSA CSV HTTP ${res.status}`);
  const text = await res.text();
  writeFileSync(CSV_CACHE, text);
  return text;
}

/**
 * @param {string} value
 * @returns {string | null}
 */
function clean(value) {
  const out = (value || '').trim();
  return out.length ? out : null;
}

/**
 * HRSA ZIPs arrive as either 27928 or 27870-9436.
 * @param {string} zip
 * @returns {string | null}
 */
function shortZip(zip) {
  const m = (zip || '').trim().match(/^(\d{5})/);
  return m ? m[1] : null;
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const rows = parseCsv(await loadCsv());
  if (!rows.length) throw new Error('HRSA CSV parsed to zero rows');

  const header = rows[0].map((h) => h.replace(/^﻿/, '').trim());
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));

  const need = [
    'Site Name',
    'Site Address',
    'Site City',
    'Site State Abbreviation',
    'Site Postal Code',
    'Site Telephone Number',
    'Site Status Description',
    'Health Center Type Description',
    'Geocoding Artifact Address Primary X Coordinate',
    'Geocoding Artifact Address Primary Y Coordinate',
  ];
  for (const col of need) {
    if (idx[col] == null) throw new Error(`HRSA CSV missing column: ${col}`);
  }
  const maxNeededIdx = Math.max(...need.map((col) => idx[col]));

  let ncTotal = 0;
  let droppedInactive = 0;
  let droppedAdmin = 0;
  let droppedNoCoords = 0;
  let schoolBased = 0;
  const seen = new Set();
  /** @type {object[]} */
  const sites = [];

  for (const row of rows.slice(1)) {
    if (row.length <= maxNeededIdx) continue;
    if ((row[idx['Site State Abbreviation']] || '').trim() !== 'NC') continue;
    ncTotal += 1;

    if ((row[idx['Site Status Description']] || '').trim() !== 'Active') {
      droppedInactive += 1;
      continue;
    }

    // Administrative offices aren't places a patient can be seen.
    const typeDesc = (row[idx['Health Center Type Description']] || '').trim();
    if (typeDesc === 'Administrative') {
      droppedAdmin += 1;
      continue;
    }

    const lat = Number(row[idx['Geocoding Artifact Address Primary Y Coordinate']]);
    const lng = Number(row[idx['Geocoding Artifact Address Primary X Coordinate']]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      droppedNoCoords += 1;
      continue;
    }

    const name = clean(row[idx['Site Name']]);
    if (!name) continue;

    const street = clean(row[idx['Site Address']]);
    const city = clean(row[idx['Site City']]);
    const zip = shortZip(row[idx['Site Postal Code']]);
    const address = [street, [city, zip ? `NC ${zip}` : 'NC'].filter(Boolean).join(', ')]
      .filter(Boolean)
      .join(', ');

    const key = `${name.toLowerCase()}|${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const setting = (
      row[idx['Health Center Service Delivery Site Location Setting Description']] || ''
    ).trim();
    const isSchool = setting === 'School';
    if (isSchool) schoolBased += 1;

    const hoursPerWeek = Number(row[idx['Operating Hours per Week']]);

    sites.push(
      normalizeHealthResource({
        name,
        address: address || null,
        phone: clean(row[idx['Site Telephone Number']]),
        url: clean(row[idx['Site Web Address']]),
        county: clean(row[idx['Complete County Name']]),
        operator: clean(row[idx['Health Center Name']]),
        lat,
        lng,
        healthResourceType: HEALTH_RESOURCE_TYPES.health_center,
        venueType: isSchool
          ? HEALTH_VENUE_TYPES.school_based
          : HEALTH_VENUE_TYPES.clinic,
        verified: true,
        hoursPerWeek: Number.isFinite(hoursPerWeek) ? hoursPerWeek : null,
        slidingScale: true,
        acceptsUninsured: true,
        serviceNote: isSchool
          ? `School-based health center. ${SLIDING_SCALE_NOTE} Enrollment at the school may be required.`
          : SLIDING_SCALE_NOTE,
        source: 'HRSA Health Center Service Delivery and LookAlike Sites',
      })
    );
  }

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('health-centers-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`NC rows in file:        ${ncTotal}`);
  console.log(`Health center sites:    ${sites.length}`);
  console.log(`  school-based:         ${schoolBased}`);
  console.log(`  clinic settings:      ${sites.length - schoolBased}`);
  console.log(`Dropped; inactive:     ${droppedInactive}`);
  console.log(`Dropped; admin only:   ${droppedAdmin}`);
  console.log(`Dropped; no coords:    ${droppedNoCoords}`);

  const counties = new Set(sites.map((s) => s.county).filter(Boolean));
  console.log(`Counties represented:   ${counties.size} of 100`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
