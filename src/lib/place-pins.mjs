/**
 * Saved OpenStreetMap positions for Healthcare and Water pins
 * (data/place-osm-pins.json, written by scripts/refine-place-pins.mjs).
 *
 * The fetch scripts call applyPlacePins() before writing their file, so a
 * refresh from the source keeps the corrected positions.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLACE_PINS_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'place-osm-pins.json');

/** Stable key for one row: name and street address, case-insensitive. */
export function placeKey(row) {
  const norm = (v) => String(v || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return `${norm(row.name)}|${norm(row.address)}`;
}

export function loadPlacePins(path = PLACE_PINS_PATH) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Move rows of one data file onto their saved positions. Each pin is
 * [lat, lng, sourceLat, sourceLng, osmId]; it is only used while the source
 * still gives the same position (or still gives none), so a row the source
 * has since moved or fixed is left alone.
 * @returns {number} rows moved
 */
export function applyPlacePins(file, rows, pins = loadPlacePins()) {
  const saved = pins[file] || {};
  let moved = 0;
  for (const row of rows) {
    const pin = saved[placeKey(row)];
    if (!pin) continue;
    const [lat, lng, srcLat, srcLng] = pin;
    const same =
      srcLat == null ? !Number.isFinite(row.lat) : Math.abs(row.lat - srcLat) < 1e-5 && Math.abs(row.lng - srcLng) < 1e-5;
    if (!same) continue;
    row.lat = lat;
    row.lng = lng;
    moved += 1;
  }
  return moved;
}
