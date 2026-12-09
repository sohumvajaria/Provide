#!/usr/bin/env node
/**
 * Build data/well-testing-nc.json: NC county health departments that handle
 * private well water testing under NC DHHS Environmental Health.
 *
 * Source: NC DPH "Find Your Local Health Department" directory
 *   https://www.dph.ncdhhs.gov/contact/LHD
 *
 * Leave phone / URL / coordinates null when missing. Never invent contacts.
 *
 * Usage: node scripts/fetch-well-testing.mjs
 *    or: npm run fetch-well-testing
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
const OUT_PATH = join(DATA, 'well-testing-nc.json');
const LHD_URL = 'https://www.dph.ncdhhs.gov/contact/LHD';
const NOMINATIM_DELAY_MS = 2000;
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC well testing)';

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * @param {string} phone
 * @returns {string | null}
 */
function normalizePhone(phone) {
  if (!phone) return null;
  const digits = String(phone).replace(/[^\d]/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    return `${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  const trimmed = String(phone).trim();
  return trimmed || null;
}

/**
 * @param {string} html
 * @returns {object[]}
 */
function parseLhdDirectory(html) {
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  /** @type {object[]} */
  const out = [];
  let match;
  while ((match = rowRe.exec(html)) !== null) {
    const rowHtml = match[1];
    const cells = [...rowHtml.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(
      (m) => m[1]
    );
    if (cells.length < 2) continue;

    const countyRaw = cells[0]
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!countyRaw || /^county$/i.test(countyRaw)) continue;

    const addressCell = cells[1] || '';
    const phoneCell = cells[2] || '';
    const hrefMatch = addressCell.match(/href="([^"]+)"/i) ||
      rowHtml.match(/href="(https?:[^"]+)"/i);
    let website = hrefMatch ? hrefMatch[1].replace(/&amp;/g, '&').trim() : null;
    if (website && website.startsWith('tel:')) website = null;

    const address = addressCell
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const phone = normalizePhone(
      phoneCell.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    );

    out.push({
      county: countyRaw.replace(/\s+County$/i, '').trim(),
      address: address || null,
      phone,
      website,
    });
  }
  return out;
}

/**
 * @param {Record<string, string>} params
 * @returns {Promise<{ lat: number, lng: number } | null>}
 */
async function nominatimSearch(params) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '1');
  Object.entries(params).forEach(([key, value]) => {
    if (value) url.searchParams.set(key, value);
  });
  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (res.status === 429) return null;
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const data = await res.json();
  const lat = parseFloat(data[0]?.lat);
  const lng = parseFloat(data[0]?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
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
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok) throw new Error(`Census geocoder ${res.status}`);
  const data = await res.json();
  const match = data.result?.addressMatches?.[0];
  const lat = parseFloat(match?.coordinates?.y);
  const lng = parseFloat(match?.coordinates?.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

/**
 * @param {object} row
 * @returns {Promise<{ lat: number, lng: number } | null>}
 */
async function geocodeRow(row) {
  if (!row.address) return null;
  const line = /,\s*NC\b/i.test(row.address)
    ? row.address
    : `${row.address}, NC`;
  try {
    const census = await geocodeViaCensus(line);
    if (census) return census;
  } catch {
    // fall through to Nominatim
  }
  await sleep(1500);
  const coords = await nominatimSearch({ q: `${line}, USA` });
  return coords;
}

async function main() {
  mkdirSync(DATA, { recursive: true });

  console.log(`Fetching LHD directory: ${LHD_URL}`);
  const res = await fetch(LHD_URL, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
  });
  if (!res.ok) throw new Error(`LHD directory HTTP ${res.status}`);
  const html = await res.text();
  const parsed = parseLhdDirectory(html);
  console.log(`Parsed ${parsed.length} county health department rows`);

  if (parsed.length < 90) {
    throw new Error(
      `Expected ~100 NC counties from LHD directory; got ${parsed.length}`
    );
  }

  /** @type {object[]} */
  const sites = [];
  let missingPhone = 0;
  let missingUrl = 0;
  let missingCoords = 0;
  let geocodeFailed = 0;

  for (let i = 0; i < parsed.length; i += 1) {
    const row = parsed[i];
    process.stdout.write(
      `  geocoding ${i + 1}/${parsed.length}: ${row.county}\r`
    );
    let lat = null;
    let lng = null;
    if (row.address) {
      try {
        const coords = await geocodeRow(row);
        if (coords) {
          lat = coords.lat;
          lng = coords.lng;
        } else {
          geocodeFailed += 1;
        }
      } catch {
        geocodeFailed += 1;
      }
      await sleep(NOMINATIM_DELAY_MS);
    }

    if (!row.phone) missingPhone += 1;
    if (!row.website) missingUrl += 1;
    if (lat == null || lng == null) missingCoords += 1;

    sites.push(
      normalizeWaterResource({
        name: `${row.county} County Health Department`,
        address: row.address,
        phone: row.phone,
        county: row.county,
        lat,
        lng,
        testingServicesUrl: row.website,
        category: 'water',
        waterResourceType: WATER_RESOURCE_TYPES.testing,
        venueType: WATER_VENUE_TYPES.health_dept,
        verified: true,
        source: 'NC DHHS / county health departments',
      })
    );
  }
  process.stdout.write('\n');

  // Saved OpenStreetMap positions (scripts/refine-place-pins.mjs).
  const pinned = applyPlacePins('well-testing-nc', sites);
  if (pinned) console.log(`Moved ${pinned} pins onto the building (data/place-osm-pins.json)`);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  console.log(`✓ Wrote ${OUT_PATH}`);
  console.log(`Total well-testing records: ${sites.length}`);
  console.log(
    `Missing phone: ${missingPhone}; missing URL: ${missingUrl}; missing coordinates: ${missingCoords} (geocode failures: ${geocodeFailed})`
  );
  console.log(
    'Note: testingServicesUrl is the county health department website from the DPH directory when listed; private-well program pages vary by county.'
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
