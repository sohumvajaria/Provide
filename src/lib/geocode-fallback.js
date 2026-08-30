/**
 * Nominatim fallback for addresses the Census batch geocoder can't match.
 *
 * The Census geocoder misses roughly 10-20% of institutional addresses —
 * suite numbers, PO-box-style lines, and rural routes are the usual causes.
 * For a dataset of 100 hospitals or 99 health departments, that is 10-20
 * counties silently missing from the map, so the misses are worth a second
 * pass rather than a footnote.
 *
 * Nominatim's usage policy caps this at one request per second and requires a
 * descriptive User-Agent; both are enforced here.
 */

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const MIN_INTERVAL_MS = 1100;

/** North Carolina bounding box, used to reject out-of-state matches. */
const NC_BOUNDS = { minLat: 33.7, maxLat: 36.6, minLng: -84.4, maxLng: -75.4 };

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * @param {number} lat
 * @param {number} lng
 * @returns {boolean}
 */
function inNorthCarolina(lat, lng) {
  return (
    lat >= NC_BOUNDS.minLat &&
    lat <= NC_BOUNDS.maxLat &&
    lng >= NC_BOUNDS.minLng &&
    lng <= NC_BOUNDS.maxLng
  );
}

/**
 * Geocode one address. Returns null when Nominatim has no NC match.
 *
 * @param {string} address
 * @param {{ userAgent: string }} options
 * @returns {Promise<{ lat: number, lng: number } | null>}
 */
export async function geocodeOne(address, options) {
  const url =
    `${NOMINATIM_URL}?format=json&limit=1&countrycodes=us&q=` +
    encodeURIComponent(address);

  const res = await fetch(url, {
    headers: { 'User-Agent': options.userAgent, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);

  const data = await res.json();
  if (!Array.isArray(data) || !data.length) return null;

  const lat = Number(data[0].lat);
  const lng = Number(data[0].lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (!inNorthCarolina(lat, lng)) return null;

  return { lat, lng };
}

/**
 * Geocode a list of addresses one at a time, respecting the rate limit.
 * Failures resolve to null rather than throwing, so one bad row can't sink
 * a whole refresh.
 *
 * @param {{ id: string, address: string }[]} rows
 * @param {{ userAgent: string, label?: string }} options
 * @returns {Promise<Map<string, { lat: number, lng: number }>>}
 */
export async function geocodeWithNominatim(rows, options) {
  /** @type {Map<string, { lat: number, lng: number }>} */
  const out = new Map();
  const label = options.label || 'address';

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    process.stdout.write(`  ${label} fallback ${i + 1}/${rows.length}\r`);
    try {
      const hit = await geocodeOne(row.address, options);
      if (hit) out.set(row.id, hit);
    } catch (err) {
      console.warn(
        `\n  ${label} fallback failed for "${row.address}": ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
    if (i < rows.length - 1) await sleep(MIN_INTERVAL_MS);
  }
  if (rows.length) process.stdout.write('\n');
  return out;
}
