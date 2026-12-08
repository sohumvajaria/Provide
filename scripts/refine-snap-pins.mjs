#!/usr/bin/env node
/**
 * Move SNAP retailer pins from the USDA street-address point onto the store
 * itself, using OpenStreetMap shops (see src/lib/snap-osm-match.mjs).
 *
 * Writes data/snap-osm-pins.json (the saved positions, re-applied by
 * fetch-snap-nc.mjs on every USDA refresh) and rebuilds the SNAP files.
 *
 * Usage:
 *   node scripts/refine-snap-pins.mjs              download NC shops from Overpass
 *   node scripts/refine-snap-pins.mjs --osm f.json use an Overpass JSON file
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, matchRetailer, osmCandidate } from '../src/lib/snap-osm-match.mjs';
import { PINS_FILE, pinKey, writeSnapOutputs } from './snap-shards.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const QUERY =
  '[out:json][timeout:180];area["ISO3166-2"="US-NC"][admin_level=4]->.nc;' +
  '(nwr(area.nc)["shop"]["name"];nwr(area.nc)["amenity"~"^(pharmacy|fuel|marketplace)$"]["name"];);out center tags qt;';

async function downloadShops() {
  for (const url of MIRRORS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: QUERY }), signal: AbortSignal.timeout(240000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (!Array.isArray(body.elements) || body.elements.length < 10000) throw new Error(`only ${body.elements?.length ?? 0} elements`);
      console.log(`OpenStreetMap: ${body.elements.length} named shops from ${new URL(url).host}`);
      return body.elements;
    } catch (err) {
      console.warn(`  ${new URL(url).host}: ${err.message}`);
    }
  }
  throw new Error('No Overpass mirror answered');
}

async function main() {
  const at = process.argv.indexOf('--osm');
  const elements = at > 0 ? JSON.parse(readFileSync(process.argv[at + 1], 'utf8')).elements : await downloadShops();
  const index = buildIndex(elements.map(osmCandidate).filter(Boolean));

  // Match against the original USDA position, not one moved by an earlier run.
  const rows = JSON.parse(readFileSync(join(DATA, 'snap-nc.json'), 'utf8'));
  let previous = {};
  try {
    previous = JSON.parse(readFileSync(join(DATA, PINS_FILE), 'utf8'));
  } catch {
    /* first run */
  }
  const pins = {};
  let byAddress = 0;
  for (const row of rows) {
    const key = pinKey(row);
    const usda = previous[key] ? { ...row, lat: previous[key][2], lng: previous[key][3] } : row;
    const m = matchRetailer(usda, index);
    if (!m) {
      row.lat = usda.lat;
      row.lng = usda.lng;
      continue;
    }
    if (m.sameAddress) byAddress += 1;
    const lat = Math.round(m.candidate.lat * 1e6) / 1e6;
    const lng = Math.round(m.candidate.lng * 1e6) / 1e6;
    // [lat, lng, usdaLat, usdaLng, osm id]
    pins[key] = [lat, lng, usda.lat, usda.lng, m.candidate.id];
    row.lat = lat;
    row.lng = lng;
  }

  const sorted = Object.fromEntries(Object.entries(pins).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(join(DATA, PINS_FILE), `${JSON.stringify(sorted, null, 0).replace(/\],"/g, '],\n"')}\n`);
  const { sortedHashes } = writeSnapOutputs(rows, DATA);
  console.log(`Moved ${Object.keys(pins).length} of ${rows.length} pins (${byAddress} by street address); ${sortedHashes.length} shards`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
