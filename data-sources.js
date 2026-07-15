/**
 * Provide data layer — USDA SNAP, Feeding America, NC 211, Food Bank CENC, USDA Summer Meals, WIC.
 * No API keys required.
 */
(function initProvideDataSources(global) {
  const USDA_SNAP_ARCGIS =
    'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0';
  const FEEDING_AMERICA_FOOD_BANKS =
    'https://services1.arcgis.com/nCKYwcSONQTkPA4K/arcgis/rest/services/FeedingAmerica_FoodBanks_2023/FeatureServer/0';
  const FEEDING_AMERICA_FOOD_BANKS_FALLBACK =
    'https://services5.arcgis.com/0HvWfm6i99NZFHqu/arcgis/rest/services/Feeding_America_Food_Banks_17Mar2020_View1/FeatureServer/0';
  // Cached SNAP shards (serve over http:// — not file://). ArcGIS is fallback only.
  const SNAP_INDEX_JSON = 'data/snap/index.json';
  const SNAP_SHARD_PREFIX = 'data/snap/geohash-';
  const SNAP_NC_JSON = 'data/snap-nc.json';

  const NC211_SEARCH_URL =
    'https://api.211.org/search/v1/api/search/keyword';
  const NC211_API_KEY = '21ccc53661d64eddbf492cb4f0c4492c';
  const NC211_FOOD_JSON = 'data/nc211-food-pantries.json';
  const NC211_SOUP_KITCHENS_JSON = 'data/nc211-soup-kitchens.json';
  // Keep in sync with src/lib/exclusions.js NC211_NON_FOOD.
  const NC211_NON_FOOD_IDS = new Set([
    '211northca-96035569', // EMPLOYMENT AND TRAINING
    '211northca-95949070', // PATHWAYS TO EMPLOYABILITY
    '211northca-72429780', // RESOURCE COUNSELING PROGRAM
  ]);
  const FOOD_FINDER_API =
    'https://foodfinder.foodbankcenc.org/api/v1/locations';
  const FOOD_FINDER_JSON = 'data/foodbankcenc-locations.json';

  const WIC_NC_JSON = 'data/wic-nc.json';
  const GTFS_NC_ROUTES_JSON = 'data/gtfs-nc-routes.geojson';
  const CEP_SCHOOLS_NC_JSON = 'data/cep-schools-nc.json';
  const SUMMER_MEALS_NC_JSON = 'data/summer-meals-nc.json';
  const DPI_SUMMER_ARCGIS =
    'https://services.arcgis.com/jBUMuPL1Irp5kPy3/arcgis/rest/services/t_ncdpi_open_summer_meal_sites/FeatureServer/0';
  const USDA_SUMMER_2026_ARCGIS =
    'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/Summer_Meals_Site_Finder_2026_(Testing)/FeatureServer/0';

  let snapIndexCache = null;
  let snapShardCache = new Map();
  let snapNorthCarolinaCache = null;
  let wicNorthCarolinaCache = null;
  let nc211FoodCache = null;
  let nc211SoupKitchenCache = null;
  let foodFinderCache = null;
  let transitDataCache = null;
  let cepSchoolsCache = null;
  let summerMealsCache = null;
  /** Last summer-meals load metadata for UI. */
  let summerMealsMeta = {
    tier: null,
    fetchedAt: null,
    staleNote: null,
    unavailable: false,
  };
  /** @type {Date | null} Test hook for season gate (null = real now). */
  let mapClockOverride = null;

  /**
   * Summer: Jun–Aug (America/New_York month). School year: Sep–May.
   * null season: always in season. Keep in sync with src/lib/schedule.js.
   * @param {object} site
   * @param {Date} date
   * @returns {boolean}
   */
  function isInSeason(site, date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
    const season = site?.season;
    if (season == null || season === '') return true;
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      month: 'numeric',
    }).formatToParts(date);
    const month = Number(parts.find((p) => p.type === 'month')?.value);
    if (season === 'summer') return month >= 6 && month <= 8;
    if (season === 'school_year') return month >= 9 || month <= 5;
    return false;
  }

  function nyDateKey(date) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    return `${y}-${m}-${d}`;
  }

  function toNyDateKey(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
      const d = new Date(`${value.slice(0, 10)}T12:00:00-04:00`);
      if (Number.isNaN(d.getTime())) return null;
      return nyDateKey(d);
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return null;
      return nyDateKey(d);
    }
    return null;
  }

  /** Inclusive windowStart..windowEnd on America/New_York calendar days. */
  function isWithinServingWindow(site, date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
    const startKey = toNyDateKey(site?.windowStart);
    const endKey = toNyDateKey(site?.windowEnd);
    if (!startKey && !endKey) return true;
    const todayKey = nyDateKey(date);
    if (startKey && todayKey < startKey) return false;
    if (endKey && todayKey > endKey) return false;
    return true;
  }

  function getMapToday() {
    return mapClockOverride instanceof Date ? mapClockOverride : new Date();
  }

  function setMapClockOverride(dateOrNull) {
    mapClockOverride =
      dateOrNull instanceof Date && !Number.isNaN(dateOrNull.getTime())
        ? dateOrNull
        : null;
  }

  /**
   * Map availability for render + stats.
   * Out-of-season OR out-of-window sites may still be drawn greyed.
   * @param {object} site
   * @param {Date} [date]
   * @returns {{ inSeason: boolean, currentlyAvailable: boolean, markerMode: string, seasonLabel: string | null }}
   */
  function classifySiteAvailability(site, date) {
    const when = date instanceof Date ? date : getMapToday();
    const inSeason = isInSeason(site, when);
    if (!inSeason) {
      let seasonLabel = 'Not in season';
      if (site?.season === 'school_year') {
        seasonLabel = 'Free meals during the school year';
      } else if (site?.season === 'summer') {
        seasonLabel = 'Free meals during summer';
      }
      return {
        inSeason: false,
        currentlyAvailable: false,
        markerMode: 'seasonal_inactive',
        seasonLabel,
      };
    }
    if (!isWithinServingWindow(site, when)) {
      return {
        inSeason: true,
        currentlyAvailable: false,
        markerMode: 'seasonal_inactive',
        seasonLabel: 'Not serving on this date',
      };
    }
    return {
      inSeason: true,
      currentlyAvailable: true,
      markerMode: 'active',
      seasonLabel: null,
    };
  }
  function milesToEnvelope(centerLat, centerLng, radiusMiles) {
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

  function withinRadius(centerLat, centerLng, pointLat, pointLng, radiusMiles) {
    const R = 3958.8;
    const dLat = (pointLat - centerLat) * Math.PI / 180;
    const dLng = (pointLng - centerLng) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(centerLat * Math.PI / 180) * Math.cos(pointLat * Math.PI / 180) *
      Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) <= radiusMiles;
  }

  function dedupeByName(resources) {
    const seen = new Set();
    return resources.filter((r) => {
      const key = `${r.category}|${r.name.trim().toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function filterByRadius(resources, centerLat, centerLng, radiusMiles) {
    return resources.filter((r) =>
      withinRadius(centerLat, centerLng, r.lat, r.lng, radiusMiles)
    );
  }

  async function arcgisQuery(baseUrl, params) {
    const url = new URL(`${baseUrl}/query`);
    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.set(key, String(value));
    });
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`ArcGIS query failed: ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || 'ArcGIS error');
    return data;
  }

  function mapSnapAttributes(attrs) {
    const lat = parseFloat(attrs.Latitude);
    const lng = parseFloat(attrs.Longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const storeType = String(
      attrs.Store_Type ?? attrs.store_type ?? attrs.Type ?? ''
    ).trim();
    return {
      name: attrs.Store_Name || 'SNAP Retailer',
      lat,
      lng,
      address: [
        attrs.Store_Street_Address,
        attrs.City,
        attrs.State,
        attrs.Zip_Code,
      ].filter(Boolean).join(', '),
      category: 'snap',
      storeType,
      source: 'USDA SNAP',
    };
  }

  function getSnapStoreCategory(storeType) {
    const t = String(storeType || '').toLowerCase().trim();
    if (!t) return 'other';

    const conveniencePatterns = [
      'convenience store',
      'convenience',
      'gas/fuel',
      'gas station',
      'dollar store',
      'pharmacy',
      'combination grocery',
    ];
    for (const pattern of conveniencePatterns) {
      if (t.includes(pattern)) return 'convenience';
    }

    const groceryPatterns = [
      'supermarket',
      'grocery store',
      'small grocery',
      'wholesale club',
      'meat/poultry',
      'meat poultry',
      'seafood specialty',
      'farmers market',
      'farmers and markets',
      'specialty food',
      'specialty store',
      'super store',
    ];
    for (const pattern of groceryPatterns) {
      if (t.includes(pattern)) return 'grocery';
    }

    if (t.includes('grocery')) return 'grocery';

    return 'other';
  }

  const GEOHASH_BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

  function geohashDecodeBbox(hash) {
    let isLng = true;
    let minLat = -90;
    let maxLat = 90;
    let minLng = -180;
    let maxLng = 180;

    for (let i = 0; i < hash.length; i += 1) {
      const code = GEOHASH_BASE32.indexOf(hash[i]);
      if (code < 0) throw new Error(`Invalid geohash character: ${hash[i]}`);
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

  function envelopesIntersect(a, b) {
    return (
      a.xmin <= b.xmax &&
      a.xmax >= b.xmin &&
      a.ymin <= b.ymax &&
      a.ymax >= b.ymin
    );
  }

  function geohashesForEnvelope(index, env) {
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

  function mapSnapCacheRow(row) {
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

  async function loadSnapIndex() {
    if (snapIndexCache) return snapIndexCache;
    const res = await fetch(SNAP_INDEX_JSON);
    if (!res.ok) throw new Error(`SNAP index failed: ${res.status}`);
    const data = await res.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('SNAP index is not an object');
    }
    snapIndexCache = data;
    return snapIndexCache;
  }

  async function loadSnapShard(hash) {
    if (snapShardCache.has(hash)) return snapShardCache.get(hash);
    const res = await fetch(`${SNAP_SHARD_PREFIX}${hash}.json`);
    if (!res.ok) throw new Error(`SNAP shard ${hash} failed: ${res.status}`);
    const rows = await res.json();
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

  async function loadSnapNorthCarolina() {
    if (snapNorthCarolinaCache) return snapNorthCarolinaCache;
    const res = await fetch(SNAP_NC_JSON);
    if (!res.ok) throw new Error(`SNAP NC failed: ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows)) {
      throw new Error('SNAP NC cache is not an array');
    }
    snapNorthCarolinaCache = rows.map(mapSnapCacheRow).filter(Boolean);
    return snapNorthCarolinaCache;
  }

  async function fetchSnapFromArcgisEnvelope(centerLat, centerLng, radiusMiles) {
    const env = milesToEnvelope(centerLat, centerLng, Math.max(radiusMiles, 1));
    const outFields =
      'Store_Name,Store_Street_Address,City,State,Zip_Code,Store_Type,Latitude,Longitude';
    const collected = [];
    let offset = 0;
    const pageSize = 1000;

    while (true) {
      const data = await arcgisQuery(USDA_SNAP_ARCGIS, {
        where: "State='NC'",
        outFields,
        orderByFields: 'ObjectId',
        geometry: `${env.xmin},${env.ymin},${env.xmax},${env.ymax}`,
        geometryType: 'esriGeometryEnvelope',
        inSR: 4326,
        spatialRel: 'esriSpatialRelIntersects',
        returnGeometry: 'false',
        f: 'json',
        resultRecordCount: pageSize,
        resultOffset: offset,
      });

      const batch = (data.features || [])
        .map((f) => mapSnapAttributes(f.attributes))
        .filter(Boolean);
      collected.push(...batch);

      if (!data.exceededTransferLimit && batch.length < pageSize) break;
      offset += pageSize;
      if (offset >= 10000) break;
    }

    return filterByRadius(collected, centerLat, centerLng, radiusMiles);
  }

  async function fetchSnapNear(centerLat, centerLng, radiusMiles) {
    try {
      const rows = await fetchSnapFromShards(
        centerLat,
        centerLng,
        radiusMiles
      );
      return rows;
    } catch {
      return await fetchSnapFromArcgisEnvelope(
        centerLat,
        centerLng,
        radiusMiles
      );
    }
  }

  function mapFeedingAmericaFeature(feature) {
    const attrs = feature.attributes || {};
    const geom = feature.geometry;
    if (!geom) return null;

    const lat = parseFloat(geom.y ?? attrs.Latitude ?? attrs.latitude);
    const lng = parseFloat(geom.x ?? attrs.Longitude ?? attrs.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const name =
      attrs.Food_Bank_Name ||
      attrs.Name ||
      attrs.Organization ||
      attrs.ORGANIZATION ||
      'Food Pantry';

    const address = [
      attrs.Address || attrs.Street || attrs.street,
      attrs.City || attrs.city,
      attrs.State || attrs.state,
      attrs.Zip_Code || attrs.Zip || attrs.zip,
    ]
      .filter(Boolean)
      .join(', ');

    return {
      name: String(name).trim(),
      lat,
      lng,
      address: address || 'Charlotte, NC',
      category: 'food_bank',
      source: 'Feeding America',
    };
  }

  function mapNC211Document(doc, category) {
    const lat = parseFloat(doc.latitudeLocation);
    const lng = parseFloat(doc.longitudeLocation);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const address = [
      doc.address1PhysicalAddress,
      doc.cityPhysicalAddress,
      doc.statePhysicalAddress,
      doc.regionPhysicalAddress,
    ]
      .filter(Boolean)
      .join(', ');

    const defaultName =
      category === 'free_meals_all_ages' ? 'Free Meal Site' : 'Food Pantry';

    const phone =
      doc.phone ||
      doc.phoneNumber ||
      doc.phoneMain ||
      doc.phoneMainPhone ||
      '';
    const hours =
      category === 'free_meals_all_ages'
        ? doc.hours ||
          doc.hoursOfOperation ||
          doc.serviceHours ||
          doc.operationHours ||
          null
        : null;

    return {
      name: (doc.nameService || doc.nameOrganization || defaultName).trim(),
      lat,
      lng,
      address: address || 'North Carolina',
      category,
      phone: phone ? String(phone).trim() : '',
      hours: hours ? String(hours).trim() : null,
      source: 'NC 211',
    };
  }

  function isNcState(state) {
    if (!state) return false;
    const normalized = String(state).trim().toLowerCase();
    return (
      normalized === 'north carolina' ||
      normalized === 'nc' ||
      normalized === 'n.c.'
    );
  }

  async function geocodeZipCode(zip) {
    const res = await fetch(`https://api.zippopotam.us/us/${zip}`);
    if (!res.ok) return null;
    const data = await res.json();
    const place = Array.isArray(data.places) ? data.places[0] : null;
    if (!place) return null;

    const lat = parseFloat(place.latitude);
    const lng = parseFloat(place.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const state = place.state || place['state abbreviation'] || '';
    const city = place['place name'] || '';
    const displayName = [city, state, zip].filter(Boolean).join(', ');

    return {
      lat,
      lng,
      displayName: displayName || zip,
      inNC: isNcState(state) || isNcState(place['state abbreviation']),
    };
  }

  async function geocodeWithPhoton(query) {
    const url = new URL('https://photon.komoot.io/api/');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '1');
    url.searchParams.set('lang', 'en');

    const res = await fetch(url.toString());
    if (!res.ok) return null;

    const data = await res.json();
    const feature = Array.isArray(data.features) ? data.features[0] : null;
    if (!feature?.geometry?.coordinates) return null;

    const [lng, lat] = feature.geometry.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const props = feature.properties || {};
    const state = props.state || '';
    const parts = [
      props.name,
      props.housenumber && props.street
        ? `${props.housenumber} ${props.street}`
        : props.street,
      props.city,
      state,
      props.postcode,
      props.country,
    ].filter(Boolean);
    const displayName = parts.join(', ') || query;

    return {
      lat,
      lng,
      displayName,
      inNC: isNcState(state) || displayName.includes('North Carolina'),
    };
  }

  async function reverseGeocodeWithPhoton(lat, lng) {
    const url = new URL('https://photon.komoot.io/reverse');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));

    const res = await fetch(url.toString());
    if (!res.ok) return null;

    const data = await res.json();
    const feature = Array.isArray(data.features) ? data.features[0] : null;
    if (!feature) return null;

    const props = feature.properties || {};
    const state = props.state || '';
    const postcode = props.postcode ? String(props.postcode) : '';
    const zip = /^\d{5}/.test(postcode) ? postcode.slice(0, 5) : null;
    const parts = [
      props.name,
      props.housenumber && props.street
        ? `${props.housenumber} ${props.street}`
        : props.street,
      props.city,
      state,
      zip,
    ].filter(Boolean);

    return {
      zip,
      inNC: isNcState(state),
      displayName: parts.join(', '),
    };
  }

  async function resolveZipForCoords(centerLat, centerLng) {
    try {
      const reversed = await reverseGeocodeWithPhoton(centerLat, centerLng);
      return reversed?.zip || null;
    } catch {
      return null;
    }
  }

  async function geocodeAddress(query) {
    const cleaned = query.trim().replace(/\s+/g, ' ');
    if (!cleaned) return null;

    try {
      if (/^\d{5}$/.test(cleaned)) {
        const zipHit = await geocodeZipCode(cleaned);
        if (zipHit) return zipHit;
      }

      const photonHit = await geocodeWithPhoton(
        /north carolina|\bnc\b/i.test(cleaned) ? cleaned : `${cleaned}, North Carolina`
      );
      if (photonHit) return photonHit;

      return null;
    } catch {
      return null;
    }
  }

  async function loadNC211FoodCache() {
    if (nc211FoodCache) return nc211FoodCache;
    try {
      const res = await fetch(NC211_FOOD_JSON);
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length) {
          nc211FoodCache = rows
            .filter((r) => !NC211_NON_FOOD_IDS.has(r.nc211LocationId))
            .map((r) => ({
              ...r,
              phone: r.phone ? String(r.phone).trim() : '',
              hours: r.hours ? String(r.hours).trim() : null,
              source: 'NC 211',
            }));
          return nc211FoodCache;
        }
      }
    } catch {
      /* optional cache */
    }
    nc211FoodCache = [];
    return nc211FoodCache;
  }

  async function fetchNC211KeywordFromApi(
    centerLat,
    centerLng,
    radiusMiles,
    keyword,
    category
  ) {
    const zip = await resolveZipForCoords(centerLat, centerLng);
    const location =
      zip || `${centerLat.toFixed(4)},${centerLng.toFixed(4)}`;

    const url = new URL(NC211_SEARCH_URL);
    url.searchParams.set('keyword', keyword);
    url.searchParams.set('location', location);
    url.searchParams.set('distance', String(Math.max(radiusMiles, 1)));
    url.searchParams.set('skip', '0');
    url.searchParams.set('top', '100');

    const res = await fetch(url.toString(), {
      headers: { 'Api-Key': NC211_API_KEY },
    });
    if (!res.ok) throw new Error(`NC 211 search failed: ${res.status}`);
    const data = await res.json();

    return (data.results || [])
      .map((item) => mapNC211Document(item.document || item, category))
      .filter(Boolean);
  }

  async function fetchNC211FromApi(centerLat, centerLng, radiusMiles) {
    return fetchNC211KeywordFromApi(
      centerLat,
      centerLng,
      radiusMiles,
      'food pantry',
      'food_bank'
    );
  }

  async function fetchNC211(centerLat, centerLng, radiusMiles) {
    try {
      const live = await fetchNC211FromApi(centerLat, centerLng, radiusMiles);
      if (live.length) {
        return filterByRadius(live, centerLat, centerLng, radiusMiles);
      }
    } catch {
      /* CORS or network — fall back to bundled cache */
    }

    const cached = await loadNC211FoodCache();
    return filterByRadius(cached, centerLat, centerLng, radiusMiles);
  }

  function mapSoupKitchenCacheRow(row) {
    const lat = parseFloat(row.lat);
    const lng = parseFloat(row.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const address =
      [
        row.address,
        row.city,
        row.state,
        row.zip,
      ]
        .filter(Boolean)
        .join(', ') || 'North Carolina';

    return {
      name: String(row.name || 'Free Meal Site').trim(),
      lat,
      lng,
      address,
      phone: row.phone ? String(row.phone) : '',
      hours: row.hours ? String(row.hours).trim() : null,
      category: 'free_meals_all_ages',
      source: 'NC 211',
    };
  }

  async function loadNC211SoupKitchenCache() {
    if (nc211SoupKitchenCache) return nc211SoupKitchenCache;
    try {
      const res = await fetch(NC211_SOUP_KITCHENS_JSON);
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length) {
          nc211SoupKitchenCache = rows
            .map(mapSoupKitchenCacheRow)
            .filter(Boolean);
          return nc211SoupKitchenCache;
        }
      }
    } catch {
      /* optional cache */
    }
    nc211SoupKitchenCache = [];
    return nc211SoupKitchenCache;
  }

  async function fetchFreeMealsAllAgesNear(centerLat, centerLng, radiusMiles) {
    try {
      const live = await fetchNC211KeywordFromApi(
        centerLat,
        centerLng,
        radiusMiles,
        'soup kitchen',
        'free_meals_all_ages'
      );
      if (live.length) {
        return filterByRadius(live, centerLat, centerLng, radiusMiles);
      }
    } catch {
      /* CORS or network — fall back to bundled cache */
    }

    const cached = await loadNC211SoupKitchenCache();
    return filterByRadius(cached, centerLat, centerLng, radiusMiles);
  }

  function formatFoodFinderHours(grouped) {
    if (!Array.isArray(grouped) || grouped.length === 0) return null;
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const parts = [];
    for (const entry of grouped) {
      if (!entry || typeof entry !== 'object') continue;
      const days = Array.isArray(entry.days)
        ? entry.days
            .map((d) => dayNames[d] || String(d))
            .filter(Boolean)
            .join('/')
        : '';
      const open =
        typeof entry.open_time === 'string' ? entry.open_time.slice(11, 16) : '';
      const close =
        typeof entry.close_time === 'string'
          ? entry.close_time.slice(11, 16)
          : '';
      const window = open && close ? `${open}-${close}` : open || close || '';
      const comment =
        entry.comment && typeof entry.comment.en === 'string'
          ? entry.comment.en.trim()
          : '';
      const line = [days, window, comment].filter(Boolean).join(' ');
      if (line) parts.push(line);
    }
    return parts.length ? parts.join('; ') : null;
  }

  function mapFoodFinderLocation(loc) {
    const lat = parseFloat(loc.latitude);
    const lng = parseFloat(loc.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    return {
      name: String(loc.name || 'Food Assistance Site').trim(),
      lat,
      lng,
      address: String(loc.address || '')
        .replace(/\s+/g, ' ')
        .trim(),
      category: 'food_bank',
      phone: loc.phone ? String(loc.phone).trim() : '',
      hours: formatFoodFinderHours(loc.grouped_location_hours),
      source: 'Food Bank CENC FoodFinder',
    };
  }

  async function loadFoodFinderLocations() {
    if (foodFinderCache) return foodFinderCache;

    try {
      const res = await fetch(FOOD_FINDER_API, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        const rows = (data.locations || [])
          .map(mapFoodFinderLocation)
          .filter(Boolean);
        if (rows.length) {
          foodFinderCache = rows;
          return foodFinderCache;
        }
      }
    } catch {
      /* try bundled cache */
    }

    try {
      const res = await fetch(FOOD_FINDER_JSON);
      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length) {
          foodFinderCache = rows.map((r) => ({
            ...r,
            phone: r.phone ? String(r.phone).trim() : '',
            source: 'Food Bank CENC FoodFinder',
          }));
          return foodFinderCache;
        }
      }
    } catch {
      /* optional cache */
    }

    foodFinderCache = [];
    return foodFinderCache;
  }

  async function fetchFoodBankCenc(centerLat, centerLng, radiusMiles) {
    const locations = await loadFoodFinderLocations();
    return filterByRadius(locations, centerLat, centerLng, radiusMiles);
  }

  /**
   * Feeding America food pantry locator (public ArcGIS REST).
   */
  async function fetchFeedingAmericaFoodBanks(centerLat, centerLng, radiusMiles) {
    const xmin = centerLng - 0.5;
    const ymin = centerLat - 0.5;
    const xmax = centerLng + 0.5;
    const ymax = centerLat + 0.5;

    const queryParams = {
      where: '1=1',
      outFields: '*',
      geometry: `${xmin},${ymin},${xmax},${ymax}`,
      geometryType: 'esriGeometryEnvelope',
      inSR: 4326,
      spatialRel: 'esriSpatialRelIntersects',
      returnGeometry: 'true',
      outSR: 4326,
      f: 'json',
    };

    let data;
    try {
      data = await arcgisQuery(FEEDING_AMERICA_FOOD_BANKS, queryParams);
    } catch {
      data = await arcgisQuery(FEEDING_AMERICA_FOOD_BANKS_FALLBACK, queryParams);
    }

    const mapped = (data.features || [])
      .map(mapFeedingAmericaFeature)
      .filter(Boolean);

    const arcgisNearby = filterByRadius(mapped, centerLat, centerLng, radiusMiles);
    const [nc211, cenc] = await Promise.all([
      fetchNC211(centerLat, centerLng, radiusMiles),
      fetchFoodBankCenc(centerLat, centerLng, radiusMiles),
    ]);
    return dedupeByName([...arcgisNearby, ...nc211, ...cenc]);
  }

  function summerNameCityKey(name, city) {
    const tokens = String(name || '')
      .toLowerCase()
      .replace(/'/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .sort();
    const n = tokens.join(' ');
    const c = String(city || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!n) return '';
    return `${n}|${c}`;
  }

  function mapCachedSummerSite(row) {
    if (!row || !Number.isFinite(row.lat) || !Number.isFinite(row.lng)) return null;
    const address =
      row.address ||
      [row.address, row.city, row.state || 'NC', row.zip].filter(Boolean).join(', ') ||
      [row.city, 'NC'].filter(Boolean).join(', ');
    const sourceId = row.sources?.[0]?.id;
    return {
      name: row.name,
      lat: row.lat,
      lng: row.lng,
      address,
      city: row.city || null,
      category: 'free_meals_under_18',
      season: 'summer',
      windowStart: row.windowStart || null,
      windowEnd: row.windowEnd || null,
      cepStatus: false,
      phone: row.phone || '',
      hours: row.hours || '',
      externalId: row.externalId || null,
      county: row.county || null,
      source:
        sourceId === 'usda_summer'
          ? 'USDA Summer Meals 2026'
          : 'NC DPI Summer Meal Sites',
      sources: row.sources || [],
    };
  }

  async function loadSummerMealsFromCacheFile() {
    const res = await fetch(SUMMER_MEALS_NC_JSON);
    if (!res.ok) throw new Error(`Summer meals cache HTTP ${res.status}`);
    const payload = await res.json();
    const rows = Array.isArray(payload?.sites) ? payload.sites : [];
    const sites = rows.map(mapCachedSummerSite).filter(Boolean);
    return {
      sites,
      fetchedAt: payload.fetchedAt || null,
      tier: 'cache',
      sourceBreakdown: payload.sourceBreakdown || null,
    };
  }

  async function fetchArcgisFeaturesPaged(baseUrl, where, outFields, orderByFields) {
    const features = [];
    let offset = 0;
    const page = 1000;
    for (;;) {
      const data = await arcgisQuery(baseUrl, {
        where,
        outFields,
        returnGeometry: 'true',
        outSR: 4326,
        resultRecordCount: page,
        resultOffset: offset,
        orderByFields,
        f: 'json',
      });
      const batch = data.features || [];
      features.push(...batch);
      if (!data.exceededTransferLimit && batch.length < page) break;
      if (!batch.length) break;
      offset += batch.length;
      if (offset > 50000) break;
    }
    return features;
  }

  function epochToWindowKey(epochMs) {
    return toNyDateKey(epochMs);
  }

  /**
   * Live DPI + USDA fill (browser). Mirrors src/providers/states/nc/summer-meals.js.
   * @returns {Promise<{sites: object[], tier: string, fetchedAt: string, dpi: number, usdaRaw: number, usdaFill: number}>}
   */
  async function fetchSummerMealsLive(today) {
    /** @type {Error | null} */
    let dpiError = null;
    let dpiSites = [];
    const dpiKeys = new Set();

    try {
      const dpiFeatures = await fetchArcgisFeaturesPaged(
        DPI_SUMMER_ARCGIS,
        '1=1',
        'ObjectID,Site_Name,Site_Address1,Site_City,Site_Zip,Site_Supervisor_Phone,Site_Start_Date,Site_End_Date,Breakfast_Time,Lunch_Time,Breakfast_Days_Served,Lunch_Days_Served,Program_Type,Site_County',
        'ObjectID ASC'
      );
      for (const f of dpiFeatures) {
        const a = f.attributes || {};
        const lat = f.geometry?.y;
        const lng = f.geometry?.x;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const city = a.Site_City || null;
        const name = a.Site_Name || null;
        const k = summerNameCityKey(name, city);
        if (k) dpiKeys.add(k);
        const days = a.Breakfast_Days_Served || a.Lunch_Days_Served || '';
        const hoursParts = [];
        if (days) hoursParts.push(`Days: ${days}`);
        if (a.Breakfast_Time) hoursParts.push(`Breakfast: ${a.Breakfast_Time}`);
        if (a.Lunch_Time) hoursParts.push(`Lunch: ${a.Lunch_Time}`);
        dpiSites.push({
          name,
          lat,
          lng,
          address: [a.Site_Address1, city, 'NC', a.Site_Zip]
            .filter(Boolean)
            .join(', '),
          city,
          category: 'free_meals_under_18',
          season: 'summer',
          windowStart: epochToWindowKey(a.Site_Start_Date),
          windowEnd: epochToWindowKey(a.Site_End_Date),
          cepStatus: false,
          phone: a.Site_Supervisor_Phone || '',
          hours: hoursParts.join(' · '),
          externalId: `dpi_summer:${a.ObjectID}`,
          source: 'NC DPI Summer Meal Sites',
        });
      }
    } catch (err) {
      dpiError = err instanceof Error ? err : new Error(String(err));
      dpiSites = [];
    }

    let usdaRaw = 0;
    let usdaInWindow = [];
    /** @type {Error | null} */
    let usdaError = null;
    try {
      const usdaFeatures = await fetchArcgisFeaturesPaged(
        USDA_SUMMER_2026_ARCGIS,
        "Site_State='NC'",
        'FID,Site_Name,Site_Address1,Site_City,Site_Zip,Site_Phone,Start_date,End_date,Days_of_operation,Breakfast_Time2,Lunch_Time2,Expired',
        'FID ASC'
      );
      usdaRaw = usdaFeatures.length;
      for (const f of usdaFeatures) {
        const a = f.attributes || {};
        if (String(a.Expired) === 'True') continue;
        const lat = f.geometry?.y;
        const lng = f.geometry?.x;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const site = {
          name: a.Site_Name || null,
          lat,
          lng,
          address: [a.Site_Address1, a.Site_City, 'NC', a.Site_Zip]
            .filter(Boolean)
            .join(', '),
          city: a.Site_City || null,
          category: 'free_meals_under_18',
          season: 'summer',
          windowStart: epochToWindowKey(a.Start_date),
          windowEnd: epochToWindowKey(a.End_date),
          cepStatus: false,
          phone: a.Site_Phone || '',
          hours: [
            a.Days_of_operation ? `Days: ${a.Days_of_operation}` : '',
            a.Breakfast_Time2 ? `Breakfast: ${a.Breakfast_Time2}` : '',
            a.Lunch_Time2 ? `Lunch: ${a.Lunch_Time2}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
          externalId: `usda_summer:${a.FID}`,
          source: 'USDA Summer Meals 2026',
        };
        if (!isWithinServingWindow(site, today)) continue;
        usdaInWindow.push(site);
      }
    } catch (err) {
      usdaError = err instanceof Error ? err : new Error(String(err));
    }

    if (dpiSites.length) {
      const seen = new Set();
      const usdaFill = [];
      for (const site of usdaInWindow) {
        const k = summerNameCityKey(site.name, site.city);
        if (k && dpiKeys.has(k)) continue;
        const dedupe = k || site.externalId;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        usdaFill.push(site);
      }
      if (usdaFill.length > 150) {
        console.warn(
          `[ProvideDataSources] USDA fill ${usdaFill.length} > 150; name+city dedupe may be too strict`
        );
      }
      return {
        sites: [...dpiSites, ...usdaFill],
        tier: 'dpi_primary_usda_fill',
        fetchedAt: new Date().toISOString(),
        dpi: dpiSites.length,
        usdaRaw,
        usdaFill: usdaFill.length,
      };
    }

    if (usdaInWindow.length) {
      return {
        sites: usdaInWindow,
        tier: 'usda_only',
        fetchedAt: new Date().toISOString(),
        dpi: 0,
        usdaRaw,
        usdaFill: usdaInWindow.length,
      };
    }

    const parts = [
      dpiError ? `DPI: ${dpiError.message}` : 'DPI empty',
      usdaError ? `USDA: ${usdaError.message}` : 'USDA empty',
    ];
    throw new Error(parts.join('; '));
  }

  async function loadSummerMealsNorthCarolina() {
    if (summerMealsCache) return summerMealsCache;
    const today = getMapToday();
    summerMealsMeta = {
      tier: null,
      fetchedAt: null,
      staleNote: null,
      unavailable: false,
    };

    try {
      const cached = await loadSummerMealsFromCacheFile();
      if (cached.sites.length) {
        summerMealsCache = cached.sites;
        summerMealsMeta = {
          tier: 'cache',
          fetchedAt: cached.fetchedAt,
          staleNote: null,
          unavailable: false,
        };
        console.log(
          `[ProvideDataSources] summer meals tier=cache sites=${summerMealsCache.length}` +
            (cached.fetchedAt ? ` fetchedAt=${cached.fetchedAt}` : '')
        );
        return summerMealsCache;
      }
    } catch (cacheErr) {
      console.warn(
        '[ProvideDataSources] Summer meals cache miss:',
        cacheErr?.message || cacheErr
      );
    }

    try {
      const live = await fetchSummerMealsLive(today);
      summerMealsCache = live.sites;
      summerMealsMeta = {
        tier: live.tier,
        fetchedAt: live.fetchedAt,
        staleNote: null,
        unavailable: live.sites.length === 0,
      };
      console.log(
        `[ProvideDataSources] summer meals tier=${live.tier} dpi=${live.dpi} usdaFill=${live.usdaFill} combined=${live.sites.length}`
      );
      return summerMealsCache;
    } catch (liveErr) {
      console.warn(
        '[ProvideDataSources] Live summer meals failed:',
        liveErr?.message || liveErr
      );
    }

    // Last resort: re-read cache even if empty check passed oddly, with stale note
    try {
      const cached = await loadSummerMealsFromCacheFile();
      if (cached.sites.length) {
        summerMealsCache = cached.sites;
        summerMealsMeta = {
          tier: 'cache',
          fetchedAt: cached.fetchedAt,
          staleNote: cached.fetchedAt
            ? `data may be outdated, last updated ${cached.fetchedAt}`
            : 'data may be outdated',
          unavailable: false,
        };
        console.log(
          `[ProvideDataSources] summer meals tier=cache (live failed) sites=${summerMealsCache.length} ${summerMealsMeta.staleNote}`
        );
        return summerMealsCache;
      }
    } catch {
      /* fall through */
    }

    summerMealsCache = [];
    summerMealsMeta = {
      tier: 'empty',
      fetchedAt: null,
      staleNote: null,
      unavailable: true,
    };
    console.log('[ProvideDataSources] summer meals tier=empty');
    return summerMealsCache;
  }

  async function fetchSummerMealsNear(centerLat, centerLng, radiusMiles) {
    const locations = await loadSummerMealsNorthCarolina();
    return filterByRadius(locations, centerLat, centerLng, radiusMiles);
  }

  function getSummerMealsMeta() {
    return { ...summerMealsMeta };
  }

  async function loadWicNorthCarolina() {
    if (wicNorthCarolinaCache) return wicNorthCarolinaCache;

    const res = await fetch(WIC_NC_JSON);
    if (!res.ok) throw new Error(`WIC data failed to load: ${res.status}`);
    const locations = await res.json();
    if (!Array.isArray(locations)) throw new Error('Invalid WIC data format');

    wicNorthCarolinaCache = locations.filter(
      (r) =>
        r &&
        typeof r.name === 'string' &&
        Number.isFinite(r.lat) &&
        Number.isFinite(r.lng)
    );
    wicNorthCarolinaCache = wicNorthCarolinaCache.map((r) => ({
      ...r,
      phone: r.phone ? String(r.phone).trim() : '',
      source: 'NC DHHS WIC Directory',
    }));
    console.log(`Loaded ${wicNorthCarolinaCache.length} NC WIC clinics`);
    return wicNorthCarolinaCache;
  }

  async function fetchWicNear(centerLat, centerLng, radiusMiles) {
    const locations = await loadWicNorthCarolina();
    return filterByRadius(locations, centerLat, centerLng, radiusMiles);
  }

  /**
   * CEP schools from cache. Placeable only (finite lat/lng).
   * needsGeocode rows never leave this loader.
   */
  async function loadCepSchoolsNorthCarolina() {
    if (cepSchoolsCache) return cepSchoolsCache;

    const res = await fetch(CEP_SCHOOLS_NC_JSON);
    if (!res.ok) throw new Error(`CEP schools failed to load: ${res.status}`);
    const payload = await res.json();
    const rows = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.sites)
        ? payload.sites
        : [];

    cepSchoolsCache = rows
      .filter(
        (s) =>
          s &&
          Number.isFinite(s.lat) &&
          Number.isFinite(s.lng) &&
          s.needsGeocode !== true
      )
      .map((s) => ({
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        address: [s.address, s.city, 'NC', s.zip].filter(Boolean).join(', '),
        category: 'free_meals_under_18',
        season: 'school_year',
        cepStatus: true,
        schoolYear: s.schoolYear || null,
        lea: s.lea || null,
        countyFips: s.countyFips || null,
        source: 'NC DPI School Nutrition Services',
      }));

    console.log(
      `Loaded ${cepSchoolsCache.length} placeable CEP schools (needsGeocode excluded)`
    );
    return cepSchoolsCache;
  }

  async function fetchCepSchoolsNear(centerLat, centerLng, radiusMiles) {
    const locations = await loadCepSchoolsNorthCarolina();
    return filterByRadius(locations, centerLat, centerLng, radiusMiles);
  }

  async function fetchAllResources(centerLat, centerLng, radiusMiles) {
    const safe = async (fn) => {
      try {
        return await fn();
      } catch (err) {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }
    };

    const [snap, foodBanks, mealsAllAges, summerMeals, cepSchools, wic] =
      await Promise.all([
        safe(() => fetchSnapNear(centerLat, centerLng, radiusMiles)),
        safe(() =>
          fetchFeedingAmericaFoodBanks(centerLat, centerLng, radiusMiles)
        ),
        safe(() => fetchFreeMealsAllAgesNear(centerLat, centerLng, radiusMiles)),
        safe(() => fetchSummerMealsNear(centerLat, centerLng, radiusMiles)),
        safe(() => fetchCepSchoolsNear(centerLat, centerLng, radiusMiles)),
        safe(() => fetchWicNear(centerLat, centerLng, radiusMiles)),
      ]);

    if (!summerMeals.length) {
      const summerProbe = { season: 'summer' };
      if (isInSeason(summerProbe, getMapToday())) {
        summerMealsMeta.unavailable = true;
        console.warn(
          '[ProvideDataSources] Summer meal site data is temporarily unavailable (in-season layer resolved to 0).'
        );
      }
    }

    return {
      resources: dedupeByName([
        ...snap,
        ...foodBanks,
        ...mealsAllAges,
        ...summerMeals,
        ...cepSchools,
        ...wic,
      ]),
      summerMealsCount: summerMeals.length,
      cepSchoolsCount: cepSchools.length,
      summerMealsMeta: getSummerMealsMeta(),
    };
  }

  async function loadTransitData() {
    if (transitDataCache) return transitDataCache;

    try {
      const res = await fetch(GTFS_NC_ROUTES_JSON);
      if (!res.ok) throw new Error(`GTFS data failed to load: ${res.status}`);
      const geojson = await res.json();
      if (
        !geojson ||
        geojson.type !== 'FeatureCollection' ||
        !Array.isArray(geojson.features)
      ) {
        throw new Error('Invalid GTFS GeoJSON format');
      }
      transitDataCache = geojson;
      return transitDataCache;
    } catch (err) {
      console.error('loadTransitData failed:', err);
      return null;
    }
  }

  function normalizeFoodAccessShare(value) {
    if (value === null || value === undefined) return null;
    let v = Number(value);
    if (Number.isNaN(v)) return null;
    if (v > 1) v = v / 100;
    return v;
  }

  function hexToRgb(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return [r, g, b];
  }

  function rgbToHex(r, g, b) {
    return `#${[r, g, b].map((x) => {
      const h = Math.round(Math.max(0, Math.min(255, x))).toString(16);
      return h.length === 1 ? `0${h}` : h;
    }).join('')}`;
  }

  function lerpColor(hex1, hex2, t) {
    const [r1, g1, b1] = hexToRgb(hex1);
    const [r2, g2, b2] = hexToRgb(hex2);
    return rgbToHex(
      r1 + (r2 - r1) * t,
      g1 + (g2 - g1) * t,
      b1 + (b2 - b1) * t
    );
  }

  function getFoodDesertColor(value) {
    if (value === null || value === undefined || value === '') return null;

    const v = parseFloat(value);
    const normalized = v > 1 ? v / 100 : v;
    if (Number.isNaN(normalized)) return null;

    if (normalized <= 0.2) {
      const t = normalized / 0.2;
      return lerpColor('#4ade80', '#facc15', t);
    }
    if (normalized <= 0.4) {
      const t = (normalized - 0.2) / 0.2;
      return lerpColor('#facc15', '#f97316', t);
    }
    if (normalized <= 0.65) {
      const t = (normalized - 0.4) / 0.25;
      return lerpColor('#f97316', '#dc2626', t);
    }
    return '#dc2626';
  }

  function getNearestStop(lat, lng, stopFeatures) {
    if (!stopFeatures || stopFeatures.length === 0) return null;

    let nearest = null;
    let minDistanceMi = Infinity;

    for (const feature of stopFeatures) {
      const [sLng, sLat] = feature.geometry.coordinates;
      const R = 3958.8;
      const dLat = (sLat - lat) * Math.PI / 180;
      const dLon = (sLng - lng) * Math.PI / 180;
      const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat * Math.PI / 180) * Math.cos(sLat * Math.PI / 180) *
        Math.sin(dLon / 2) ** 2;
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const distanceMi = R * c;

      if (distanceMi < minDistanceMi) {
        minDistanceMi = distanceMi;
        nearest = feature;
      }
    }

    const distance_mi = Math.round(minDistanceMi * 10) / 10;
    const walk_min = Math.ceil(distance_mi / 0.05);

    return {
      stop_name: nearest.properties.stop_name,
      route_ids: nearest.properties.route_ids || [],
      distance_mi,
      walk_min,
    };
  }

  global.ProvideDataSources = {
    fetchAllResources,
    fetchSnapNear,
    fetchFeedingAmericaFoodBanks,
    fetchNC211,
    fetchFoodBankCenc,
    fetchSummerMealsNear,
    fetchCepSchoolsNear,
    fetchFreeMealsAllAgesNear,
    fetchWicNear,
    loadSnapNorthCarolina,
    loadCepSchoolsNorthCarolina,
    loadSummerMealsNorthCarolina,
    loadWicNorthCarolina,
    loadTransitData,
    getNearestStop,
    getSnapStoreCategory,
    getFoodDesertColor,
    normalizeFoodAccessShare,
    geocodeAddress,
    reverseGeocode: reverseGeocodeWithPhoton,
    isInSeason,
    isWithinServingWindow,
    classifySiteAvailability,
    getMapToday,
    setMapClockOverride,
    getSummerMealsMeta,
  };
})(window);
