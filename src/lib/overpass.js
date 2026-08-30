/**
 * Shared Overpass client for the statewide fetch scripts.
 *
 * Overpass returns HTTP 429 aggressively when several statewide NC queries run
 * back to back, and a 429 that isn't backed off far enough tends to be followed
 * by outright connection failures. Retries therefore start long and grow, and
 * every successful response is written to data/.cache so a partial run can be
 * resumed by simply running the script again.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access)';

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Wrap tag selectors in a statewide NC area query, expanded to node + way.
 * @param {string[]} filters raw Overpass selectors, e.g. '["amenity"="pharmacy"]'
 * @returns {string}
 */
export function buildNcQuery(filters) {
  const body = filters
    .flatMap((f) => [`  node${f}(area.nc);`, `  way${f}(area.nc);`])
    .join('\n');
  return `
[out:json][timeout:180];
area["ISO3166-2"="US-NC"][admin_level=4]->.nc;
(
${body}
);
out center tags;
`.trim();
}

/**
 * Run a query with caching, endpoint rotation, and escalating backoff.
 *
 * @param {object} opts
 * @param {string} opts.query
 * @param {string} opts.cachePath
 * @param {string} opts.label
 * @param {number} [opts.attempts]
 * @returns {Promise<object[]>} Overpass elements (empty if every attempt failed)
 */
export async function overpassQuery({
  query,
  cachePath,
  label,
  attempts = 4,
}) {
  if (existsSync(cachePath)) {
    try {
      const cached = JSON.parse(readFileSync(cachePath, 'utf8'));
      if (Array.isArray(cached?.elements)) {
        console.log(`  ${label}: ${cached.elements.length} (cache)`);
        return cached.elements;
      }
    } catch {
      // unreadable cache — refetch
    }
  }

  // PROVIDE_OVERPASS_CACHE_ONLY=1 skips the network entirely. Overpass blocks
  // an IP for hours after a burst of statewide queries; this lets a run finish
  // with whatever is already cached instead of stalling on dead retries.
  if (process.env.PROVIDE_OVERPASS_CACHE_ONLY === '1') {
    console.warn(`  ${label}: SKIPPED — cache-only mode, nothing cached`);
    return [];
  }

  let lastErr = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const endpoint =
      OVERPASS_ENDPOINTS[(attempt - 1) % OVERPASS_ENDPOINTS.length];
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (res.status === 429 || res.status === 504) {
        throw new Error(`Overpass HTTP ${res.status} (throttled)`);
      }
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data?.elements)) {
        throw new Error('Overpass response missing elements');
      }
      writeFileSync(cachePath, `${JSON.stringify(data)}\n`);
      console.log(`  ${label}: ${data.elements.length}`);
      return data.elements;
    } catch (err) {
      lastErr = err;
      const waitMs = 20000 * attempt;
      console.warn(
        `  ${label}: attempt ${attempt}/${attempts} failed (${
          err instanceof Error ? err.message : String(err)
        }) — waiting ${waitMs / 1000}s`
      );
      if (attempt < attempts) await sleep(waitMs);
    }
  }
  console.warn(
    `  ${label}: SKIPPED — ${lastErr instanceof Error ? lastErr.message : lastErr}`
  );
  return [];
}

/**
 * @param {object} el
 * @returns {{ lat: number, lng: number } | null}
 */
export function overpassCoords(el) {
  const lat = el?.lat ?? el?.center?.lat;
  const lon = el?.lon ?? el?.center?.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  return { lat, lng: lon };
}

/**
 * @param {Record<string, string> | undefined} tags
 * @returns {string | null}
 */
export function overpassAddress(tags) {
  if (!tags) return null;
  const streetLine = [tags['addr:housenumber'], tags['addr:street']]
    .filter(Boolean)
    .join(' ')
    .trim();
  const city = tags['addr:city'];
  const zip = tags['addr:postcode'];
  if (!streetLine && !city) return null;
  const tail = [city, zip ? `NC ${zip}` : 'NC'].filter(Boolean).join(', ');
  return [streetLine, tail].filter(Boolean).join(', ');
}
