/**
 * NC SNAP retailer loader: geohash-4 shards primary, ArcGIS envelope fallback.
 * Used by scripts/verify-snap-loader.mjs and mirrored in data-sources.js.
 */

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

/**
 * @param {string} hash
 * @returns {[number, number, number, number]} [minLat, minLng, maxLat, maxLng]
 */
export function geohashDecodeBbox(hash) {
  let isLng = true;
  let minLat = -90;
  let maxLat = 90;
  let minLng = -180;
  let maxLng = 180;

  for (let i = 0; i < hash.length; i += 1) {
    const code = BASE32.indexOf(hash[i]);
    if (code < 0) {
      throw new Error(`Invalid geohash character: ${hash[i]}`);
    }
    for (let bit = 4; bit >= 0; bit -= 1) {
      const bitVal = (code >> bit) & 1;
      if (isLng) {
        const mid = (minLng + maxLng) / 2;
        if (bitVal) minLng = mid;
        else maxLng = mid;
      } else {
        const mid = (minLat + maxLat) / 2;
        if (bitVal) minLat = mid;
        else maxLat = mid;
      }
      isLng = !isLng;
    }
  }

  return [minLat, minLng, maxLat, maxLng];
}

/**
 * @param {{ xmin: number, ymin: number, xmax: number, ymax: number }} a
 * @param {{ xmin: number, ymin: number, xmax: number, ymax: number }} b
 * @returns {boolean}
 */
export function envelopesIntersect(a, b) {
  return (
    a.xmin <= b.xmax &&
    a.xmax >= b.xmin &&
    a.ymin <= b.ymax &&
    a.ymax >= b.ymin
  );
}

/**
 * @param {Record<string, number>} index
 * @param {{ xmin: number, ymin: number, xmax: number, ymax: number }} env
 * @returns {string[]}
 */
export function geohashesForEnvelope(index, env) {
  return Object.keys(index).filter((hash) => {
    const [minLat, minLng, maxLat, maxLng] = geohashDecodeBbox(hash);
    return envelopesIntersect(env, {
      xmin: minLng,
      ymin: minLat,
      xmax: maxLng,
      ymax: maxLat,
    });
  });
}

/**
 * @param {object} row
 * @returns {object | null}
 */
export function mapSnapCacheRow(row) {
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    name: row.name || 'SNAP Retailer',
    lat,
    lng,
    address: [row.address, row.city, 'NC', row.zip].filter(Boolean).join(', '),
    city: row.city || null,
    zip: row.zip || null,
    countyFips: row.countyFips || null,
    category: 'snap',
    storeType: row.storeType ? String(row.storeType).trim() : '',
    source: 'USDA SNAP',
  };
}

/**
 * @param {number} centerLat
 * @param {number} centerLng
 * @param {number} radiusMiles
 * @returns {{ xmin: number, ymin: number, xmax: number, ymax: number }}
 */
export function milesToEnvelope(centerLat, centerLng, radiusMiles) {
  const latDelta = radiusMiles / 69;
  const lngDelta = radiusMiles / (69 * Math.cos((centerLat * Math.PI) / 180));
  const pad = 1.12;
  return {
    xmin: centerLng - lngDelta * pad,
    ymin: centerLat - latDelta * pad,
    xmax: centerLng + lngDelta * pad,
    ymax: centerLat + latDelta * pad,
  };
}

/**
 * @param {number} centerLat
 * @param {number} centerLng
 * @param {number} pointLat
 * @param {number} pointLng
 * @param {number} radiusMiles
 * @returns {boolean}
 */
export function withinRadius(
  centerLat,
  centerLng,
  pointLat,
  pointLng,
  radiusMiles
) {
  const R = 3958.8;
  const dLat = ((pointLat - centerLat) * Math.PI) / 180;
  const dLng = ((pointLng - centerLng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((centerLat * Math.PI) / 180) *
      Math.cos((pointLat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) <= radiusMiles;
}

/**
 * @param {object[]} resources
 * @param {number} centerLat
 * @param {number} centerLng
 * @param {number} radiusMiles
 * @returns {object[]}
 */
export function filterByRadius(resources, centerLat, centerLng, radiusMiles) {
  return resources.filter((r) =>
    withinRadius(centerLat, centerLng, r.lat, r.lng, radiusMiles)
  );
}

/**
 * @param {{
 *   fetchJson: (path: string) => Promise<object>,
 *   fetchArcgisEnvelope: (lat: number, lng: number, radiusMiles: number) => Promise<object[]>,
 *   snapIndexPath?: string,
 *   snapShardPrefix?: string,
 *   snapNcPath?: string,
 * }} options
 */
export function createSnapLoader(options) {
  const fetchJson = options.fetchJson;
  const fetchArcgisEnvelope = options.fetchArcgisEnvelope;
  const snapIndexPath = options.snapIndexPath || 'data/snap/index.json';
  const snapShardPrefix = options.snapShardPrefix || 'data/snap/geohash-';
  const snapNcPath = options.snapNcPath || 'data/snap-nc.json';

  /** @type {Record<string, number> | null} */
  let snapIndexCache = null;
  /** @type {Map<string, object[]>} */
  const snapShardCache = new Map();
  /** @type {object[] | null} */
  let snapNorthCarolinaCache = null;
  /** @type {string[]} */
  let lastShardHashes = [];
  let arcgisFallbackInvoked = false;

  async function loadSnapIndex() {
    if (snapIndexCache) return snapIndexCache;
    const data = await fetchJson(snapIndexPath);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('SNAP index is not an object');
    }
    snapIndexCache = data;
    return snapIndexCache;
  }

  async function loadSnapShard(hash) {
    if (snapShardCache.has(hash)) return snapShardCache.get(hash);
    const rows = await fetchJson(`${snapShardPrefix}${hash}.json`);
    if (!Array.isArray(rows)) {
      throw new Error(`SNAP shard ${hash} is not an array`);
    }
    const mapped = rows.map(mapSnapCacheRow).filter(Boolean);
    snapShardCache.set(hash, mapped);
    return mapped;
  }

  async function fetchSnapFromShards(centerLat, centerLng, radiusMiles) {
    const index = await loadSnapIndex();
    const env = milesToEnvelope(centerLat, centerLng, Math.max(radiusMiles, 1));
    const hashes = geohashesForEnvelope(index, env);
    lastShardHashes = hashes.slice();

    if (hashes.length === 0) {
      throw new Error('No SNAP shards intersect viewport');
    }

    const shards = await Promise.all(hashes.map((h) => loadSnapShard(h)));
    const collected = [];
    for (const shard of shards) {
      collected.push(...shard);
    }
    return filterByRadius(collected, centerLat, centerLng, radiusMiles);
  }

  /**
   * Primary: geohash shards. Fallback: live ArcGIS on any throw.
   * @param {number} centerLat
   * @param {number} centerLng
   * @param {number} radiusMiles
   * @returns {Promise<object[]>}
   */
  async function fetchSnapNear(centerLat, centerLng, radiusMiles) {
    try {
      const rows = await fetchSnapFromShards(
        centerLat,
        centerLng,
        radiusMiles
      );
      return rows;
    } catch {
      arcgisFallbackInvoked = true;
      return await fetchArcgisEnvelope(centerLat, centerLng, radiusMiles);
    }
  }

  /**
   * Full statewide cache from data/snap-nc.json.
   * @returns {Promise<object[]>}
   */
  async function loadSnapNorthCarolina() {
    if (snapNorthCarolinaCache) return snapNorthCarolinaCache;
    const rows = await fetchJson(snapNcPath);
    if (!Array.isArray(rows)) {
      throw new Error('SNAP NC cache is not an array');
    }
    snapNorthCarolinaCache = rows.map(mapSnapCacheRow).filter(Boolean);
    return snapNorthCarolinaCache;
  }

  function getLastShardHashes() {
    return lastShardHashes.slice();
  }

  function wasArcgisFallbackInvoked() {
    return arcgisFallbackInvoked;
  }

  function resetFallbackFlag() {
    arcgisFallbackInvoked = false;
  }

  return {
    loadSnapIndex,
    loadSnapShard,
    fetchSnapFromShards,
    fetchSnapNear,
    loadSnapNorthCarolina,
    getLastShardHashes,
    wasArcgisFallbackInvoked,
    resetFallbackFlag,
  };
}
