#!/usr/bin/env node
/**
 * Move Healthcare and Water pins from the geocoded street address onto the
 * building itself, using OpenStreetMap (see src/lib/place-osm-match.mjs).
 *
 * Three cases:
 *   - normal rows: look within 400 m for the same kind of place with the
 *     same name or street address;
 *   - rows stacked on one spot (a parks department listing every rec center
 *     at its head office): look for the name across the area;
 *   - rows the geocoder could not place at all: look for the name around the
 *     middle of the row's town (from the other rows in that town).
 * The wide searches only accept a name that points at a single place.
 *
 * Writes data/place-osm-pins.json (re-applied by the fetch scripts on every
 * refresh) and updates the data files. Run `node scripts/prepare-healthcare-water.mjs`
 * afterwards; it copies hospital and health-department positions.
 *
 * Usage:
 *   node scripts/refine-place-pins.mjs                 download from Overpass
 *   node scripts/refine-place-pins.mjs --osm a.json b.json   use Overpass JSON files
 *   add --dry-run to only print what would move
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RULES, buildPlaceIndex, cityWords, matchPlace, namesAgree, placeCandidate, placeTokens } from '../src/lib/place-osm-match.mjs';
import { metersBetween } from '../src/lib/snap-osm-match.mjs';
import { PLACE_PINS_PATH, loadPlacePins, placeKey } from '../src/lib/place-pins.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const DRY = process.argv.includes('--dry-run');

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const AREA = '[out:json][timeout:300];area["ISO3166-2"="US-NC"][admin_level=4]->.nc;';
// Three smaller queries: one big one times out on the public mirrors.
const QUERIES = [
  '(nwr(area.nc)["amenity"~"^(hospital|clinic|doctors|dentist|pharmacy)$"]["name"];nwr(area.nc)["healthcare"]["name"];nwr(area.nc)["building"="hospital"]["name"];nwr(area.nc)["shop"="chemist"]["name"];);out center tags qt;',
  '(nwr(area.nc)["amenity"~"^(library|community_centre|townhall|social_facility|college|university|courthouse|public_building|social_centre)$"]["name"];nwr(area.nc)["leisure"~"^(sports_centre|fitness_centre)$"]["name"];);out center tags qt;',
  '(nwr(area.nc)["office"~"^(government|association|ngo)$"]["name"];nwr(area.nc)["building"~"^(government|public|civic|college|university|office)$"]["name"];);out center tags qt;',
];

async function overpass(query) {
  for (const url of MIRRORS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: AREA + query }), signal: AbortSignal.timeout(400000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (!Array.isArray(body.elements) || body.elements.length < 1000) throw new Error(`only ${body.elements?.length ?? 0} elements`);
      return body.elements;
    } catch (err) {
      console.warn(`  ${new URL(url).host}: ${err.message}`);
    }
  }
  throw new Error('No Overpass mirror answered');
}

async function loadElements() {
  const at = process.argv.indexOf('--osm');
  if (at > 0) {
    const files = process.argv.slice(at + 1).filter((a) => !a.startsWith('--'));
    return files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).elements);
  }
  const out = [];
  for (const q of QUERIES) out.push(...(await overpass(q)));
  return out;
}

const USER_AGENT = 'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; place pins)';
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const NC = { minLat: 33.7, maxLat: 36.6, minLng: -84.4, maxLng: -75.4 };
let lastCall = 0;

async function nominatim(params) {
  const wait = lastCall + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  try {
    const url = `${NOMINATIM}?${new URLSearchParams({ format: 'jsonv2', countrycodes: 'us', limit: '5', ...params })}`;
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    return (Array.isArray(body) ? body : [])
      .map((x) => ({ ...x, lat: Number(x.lat), lng: Number(x.lon), id: `${x.osm_type}/${x.osm_id}` }))
      .filter((x) => x.lat >= NC.minLat && x.lat <= NC.maxLat && x.lng >= NC.minLng && x.lng <= NC.maxLng);
  } catch (err) {
    console.warn(`  Nominatim: ${err.message}`);
    return [];
  }
}

/** Search OSM for the row's name in its town; the result's name must agree. */
async function searchByName(row, file, near) {
  const city = cityOf(row.address);
  if (!city) return null;
  const rule = RULES[file];
  const skip = cityWords(row.address);
  const tokens = placeTokens(row.name, skip);
  if (!tokens.size) return null;
  const name = String(row.name).replace(/&nbsp;?/g, ' ').replace(/\(.*?\)/g, ' ').trim();
  const found = await nominatim({ q: `${name}, ${city}, North Carolina` });
  const ok = found.filter(
    (x) =>
      ['amenity', 'leisure', 'building', 'office', 'healthcare', 'club'].includes(x.category) &&
      namesAgree(tokens, placeTokens(x.name, skip)) &&
      (!rule.need || rule.need.test(x.name)) &&
      (!rule.avoid || !rule.avoid.test(x.name)) &&
      (!near || metersBetween(near.lat, near.lng, x.lat, x.lng) <= 25000),
  );
  return ok.length ? { lat: ok[0].lat, lng: ok[0].lng, id: ok[0].id, name: ok[0].name } : null;
}

/** Last resort for a row with no position: the street address itself. */
async function searchByAddress(row, town) {
  // A street name can exist in several towns: stay within 20 km of this one.
  const inTown = (p) => !town || metersBetween(town.lat, town.lng, p.lat, p.lng) <= 20000;
  const parts = String(row.address || '').replace(/&nbsp;?/g, ' ').split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3 || !/^\d/.test(parts[0])) return null;
  const street = parts[0].replace(/\b(suite|ste|unit)\b.*$/i, '').trim();
  const city = parts[parts.length - 2];
  const zip = (parts[parts.length - 1].match(/\d{5}/) || [])[0];
  // The Census one-line geocoder sometimes places what its batch run missed.
  try {
    const q = new URLSearchParams({ address: `${street}, ${city}, NC${zip ? ` ${zip}` : ''}`, benchmark: 'Public_AR_Current', format: 'json' });
    const res = await fetch(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${q}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(30000),
    });
    const m = (await res.json()).result?.addressMatches?.[0];
    if (m && inTown({ lat: m.coordinates.y, lng: m.coordinates.x })) return { lat: m.coordinates.y, lng: m.coordinates.x, id: 'census' };
  } catch (err) {
    console.warn(`  Census geocoder: ${err.message}`);
  }
  const found = await nominatim({ street, city, state: 'North Carolina', ...(zip ? { postalcode: zip } : {}) });
  const hit = found.find((x) => ['building', 'place', 'amenity', 'shop', 'office'].includes(x.category) && x.type !== 'postcode' && inTown(x));
  return hit ? { lat: hit.lat, lng: hit.lng, id: hit.id } : null;
}

const readRows = (file) => JSON.parse(readFileSync(join(DATA, `${file}.json`), 'utf8'));
const cityOf = (address) => {
  const parts = String(address || '').split(',').map((p) => p.trim());
  return parts.length >= 3 ? parts[parts.length - 2].toLowerCase() : null;
};
const round6 = (v) => Math.round(v * 1e6) / 1e6;

/** Town -> rough middle, from every placed row in every file. */
function townCentres(files) {
  const seen = new Map();
  for (const rows of files) {
    for (const r of rows) {
      const city = cityOf(r.address);
      if (!city || !Number.isFinite(r.lat)) continue;
      if (!seen.has(city)) seen.set(city, []);
      seen.get(city).push(r);
    }
  }
  const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];
  const out = new Map();
  for (const [city, rows] of seen) out.set(city, { lat: median(rows.map((r) => r.lat)), lng: median(rows.map((r) => r.lng)) });
  return out;
}

async function main() {
  const elements = await loadElements();
  const index = buildPlaceIndex(elements.map(placeCandidate).filter(Boolean));
  console.log(`OpenStreetMap: ${elements.length} named places`);

  const previous = loadPlacePins();
  const files = Object.keys(RULES);
  const data = Object.fromEntries(files.map((f) => [f, readRows(f)]));

  // Put every row back on its source position before matching, so a second
  // run gives the same answer as the first.
  for (const file of files) {
    for (const row of data[file]) {
      const pin = previous[file]?.[placeKey(row)];
      if (!pin || !Number.isFinite(row.lat)) continue;
      if (Math.abs(row.lat - pin[0]) < 1e-6 && Math.abs(row.lng - pin[1]) < 1e-6) {
        row.lat = pin[2];
        row.lng = pin[3];
      }
    }
  }
  const towns = townCentres(Object.values(data));

  const pins = {};
  for (const file of files) {
    const rows = data[file];
    const spot = (r) => `${r.lat.toFixed(5)},${r.lng.toFixed(5)}`;
    const stack = new Map();
    for (const r of rows) if (Number.isFinite(r.lat)) stack.set(spot(r), (stack.get(spot(r)) || 0) + 1);
    const tally = { near: 0, stacked: 0, placed: 0, meters: [] };
    pins[file] = {};
    const save = (row, lat, lng, id, note) => {
      const placed = Number.isFinite(row.lat) && Number.isFinite(row.lng);
      lat = round6(lat);
      lng = round6(lng);
      pins[file][placeKey(row)] = [lat, lng, placed ? row.lat : null, placed ? row.lng : null, id];
      if (DRY && note) console.log(`    ${file}: ${row.name} -> ${note}`);
      row.lat = lat;
      row.lng = lng;
    };
    for (const row of rows) {
      const placed = Number.isFinite(row.lat) && Number.isFinite(row.lng);
      // A parks department that lists every rec center at its head office.
      const stacked = placed && RULES[file].wide && stack.get(spot(row)) >= 3;
      const town = towns.get(cityOf(row.address));
      let m = null;
      if (!placed) {
        if (town) m = matchPlace({ ...row, ...town }, file, index, { wide: true, meters: 15000 });
      } else {
        m = matchPlace(row, file, index, stacked ? { wide: true, meters: 25000 } : {});
      }
      if (!m && (!placed || stacked)) {
        // OpenStreetMap's own search also knows unnamed-type buildings.
        const hit = await searchByName(row, file, placed ? row : town);
        if (hit) m = { candidate: hit, meters: placed ? metersBetween(row.lat, row.lng, hit.lat, hit.lng) : 0 };
      }
      if (!m && !placed) {
        const hit = await searchByAddress(row, town);
        if (hit) {
          tally.placed += 1;
          // From the street address, step onto the building if it is mapped.
          const onto = matchPlace({ ...row, lat: hit.lat, lng: hit.lng }, file, index);
          if (onto) save(row, onto.candidate.lat, onto.candidate.lng, onto.candidate.id, `${onto.candidate.name} via its street address (had no position)`);
          else save(row, hit.lat, hit.lng, hit.id, `street address ${hit.lat}, ${hit.lng} (had no position)`);
        }
        continue;
      }
      if (!m) continue;
      if (!placed) tally.placed += 1;
      else if (stacked) tally.stacked += 1;
      else {
        tally.near += 1;
        tally.meters.push(m.meters);
      }
      const note = !placed ? `${m.candidate.name} (had no position)` : stacked ? `${m.candidate.name} (${Math.round(m.meters)} m off a shared spot)` : '';
      save(row, m.candidate.lat, m.candidate.lng, m.candidate.id, note);
    }
    tally.meters.sort((a, b) => a - b);
    const med = tally.meters.length ? Math.round(tally.meters[tally.meters.length >> 1]) : 0;
    const left = rows.filter((r) => !Number.isFinite(r.lat)).length;
    console.log(
      `${file}: ${Object.keys(pins[file]).length} of ${rows.length} moved ` +
        `(${tally.near} nearby, median ${med} m; ${tally.stacked} off a shared spot; ${tally.placed} that had no position` +
        `${left ? `; ${left} still without one` : ''})`,
    );
    if (!DRY) writeFileSync(join(DATA, `${file}.json`), `${JSON.stringify(rows, null, 2)}
`);
  }

  if (DRY) return;
  const sorted = {};
  for (const file of files) {
    sorted[file] = Object.fromEntries(Object.entries(pins[file]).sort(([a], [b]) => a.localeCompare(b)));
  }
  writeFileSync(PLACE_PINS_PATH, `${JSON.stringify(sorted, null, 1)}\n`);
  console.log(`Wrote ${PLACE_PINS_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
