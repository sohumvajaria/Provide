/**
 * Shared client for the CMS NPPES NPI Registry.
 *
 * NPPES is the federal provider registry — authoritative, free, and no API
 * key — but a single query returns at most 200 rows with a skip ceiling of
 * 1000, i.e. 1200 rows per query. Statewide pulls therefore have to be
 * partitioned. Partitioning by 3-digit ZIP prefix keeps each partition well
 * under the ceiling for NC, and any partition that does hit it is reported
 * rather than silently truncated.
 */

const NPI_URL = 'https://npiregistry.cms.hhs.gov/api/';
const PAGE_SIZE = 200;
const SKIP_CEILING = 1000;

/** North Carolina ZIP codes run 27006-28909. */
export const NC_ZIP_PREFIXES = Array.from({ length: 20 }, (_, i) =>
  String(270 + i)
);

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Pull every provider in a state matching a taxonomy, partitioned by ZIP.
 *
 * @param {object} opts
 * @param {string} opts.taxonomy taxonomy_description, e.g. 'Pharmacy'
 * @param {string} opts.state two-letter state code
 * @param {string[]} [opts.zipPrefixes]
 * @param {string} opts.userAgent
 * @returns {Promise<{ rows: object[], saturated: string[] }>}
 */
export async function fetchNpiByTaxonomy({
  taxonomy,
  state,
  zipPrefixes = NC_ZIP_PREFIXES,
  userAgent,
}) {
  /** @type {Map<string, object>} */
  const byNpi = new Map();
  /** @type {string[]} */
  const saturated = [];

  for (const prefix of zipPrefixes) {
    let fetched = 0;
    for (let skip = 0; skip <= SKIP_CEILING; skip += PAGE_SIZE) {
      const url =
        `${NPI_URL}?version=2.1&state=${encodeURIComponent(state)}` +
        `&taxonomy_description=${encodeURIComponent(taxonomy)}` +
        `&postal_code=${prefix}*&limit=${PAGE_SIZE}&skip=${skip}`;

      let page;
      try {
        const res = await fetch(url, { headers: { 'User-Agent': userAgent } });
        if (!res.ok) throw new Error(`NPPES HTTP ${res.status}`);
        const data = await res.json();
        page = Array.isArray(data?.results) ? data.results : [];
      } catch (err) {
        console.warn(
          `  ${prefix}*: ${err instanceof Error ? err.message : String(err)}`
        );
        break;
      }

      for (const row of page) {
        const npi = String(row.number || '');
        if (npi && !byNpi.has(npi)) byNpi.set(npi, row);
      }
      fetched += page.length;

      if (page.length < PAGE_SIZE) break;
      if (skip === SKIP_CEILING) saturated.push(prefix);
      await sleep(250);
    }
    console.log(`  ${prefix}*: ${fetched}`);
  }

  return { rows: [...byNpi.values()], saturated };
}

/**
 * The practice location address, as opposed to the mailing address.
 * @param {object} row
 * @returns {object | null}
 */
export function npiLocationAddress(row) {
  const addrs = Array.isArray(row?.addresses) ? row.addresses : [];
  return addrs.find((a) => a.address_purpose === 'LOCATION') || null;
}

/**
 * @param {string} value
 * @returns {string}
 */
export function titleCase(value) {
  return (value || '')
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Of|And|At|The|For)\b/g, (m) => m.toLowerCase())
    .replace(/^([a-z])/, (m) => m.toUpperCase());
}

/**
 * Collapse rows that geocode to the same point.
 *
 * NPPES issues one NPI per billing entity, not per building, so a single
 * address routinely carries several registrations — a hospital's retail,
 * inpatient, and specialty pharmacies, or an urgent care that also bills as a
 * physician group. Plotted as-is these become pins stacked exactly on top of
 * one another, which reads on the map as more coverage than exists.
 *
 * Keeps the highest-scoring row per coordinate and reports how many were
 * folded in, so the collapse shows up in the run summary instead of silently
 * shrinking the output.
 *
 * @param {object[]} rows
 * @param {(row: object, index: number) => ({ lat: number, lng: number } | null)} coordOf
 * @param {(row: object) => number} scoreOf higher wins
 * @returns {{ keep: Set<number>, countAt: Map<string, number>, collapsed: number }}
 */
export function collapseByCoordinate(rows, coordOf, scoreOf) {
  /** @type {Map<string, number>} */
  const best = new Map();
  /** @type {Map<string, number>} */
  const countAt = new Map();

  for (let i = 0; i < rows.length; i++) {
    const c = coordOf(rows[i], i);
    if (!c) continue;
    const key = `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;
    countAt.set(key, (countAt.get(key) || 0) + 1);

    const incumbent = best.get(key);
    if (incumbent == null || scoreOf(rows[i]) > scoreOf(rows[incumbent])) {
      best.set(key, i);
    }
  }

  const collapsed = [...countAt.values()].reduce((sum, n) => sum + (n - 1), 0);
  return { keep: new Set(best.values()), countAt, collapsed };
}
