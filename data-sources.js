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
  const FARMERS_MARKETS_JSON = 'data/farmers-markets-ebt-nc.json';
  const GTFS_NC_ROUTES_JSON = 'data/gtfs-nc-routes.geojson';
  const NC_WATER_SYSTEMS_JSON = 'data/nc-water-systems.geojson';
  const WATER_ACCESS_NC_JSON = 'data/water-access-nc.json';
  const WELL_TESTING_NC_JSON = 'data/well-testing-nc.json';
  const WATER_ASSISTANCE_NC_JSON = 'data/water-assistance-nc.json';
  const LIBRARIES_NC_JSON = 'data/libraries-nc.json';
  const REC_CENTERS_NC_JSON = 'data/rec-centers-nc.json';
  const EXTENSION_OFFICES_NC_JSON = 'data/extension-offices-nc.json';
  const TESTING_LABS_NC_JSON = 'data/testing-labs-nc.json';
  const REST_AREAS_NC_JSON = 'data/rest-areas-nc.json';
  const PARKS_WATER_NC_JSON = 'data/parks-water-nc.json';
  const HEALTH_SATELLITES_NC_JSON = 'data/health-satellites-nc.json';
  const CAMPUS_WATER_NC_JSON = 'data/campus-water-nc.json';
  const PUBLIC_VENUES_WATER_NC_JSON = 'data/public-venues-water-nc.json';
  const WATER_UTILITY_OFFICES_NC_JSON = 'data/water-utility-offices-nc.json';
  const WATER_UTILITY_CONTACTS_NC_JSON = 'data/water-utility-contacts-nc.json';
  const DSS_OFFICES_NC_JSON = 'data/dss-offices-nc.json';
  const HEALTHCARE_WATER_NC_JSON = 'data/healthcare-water-nc.json';
  const HEALTH_CENTERS_NC_JSON = 'data/health-centers-nc.json';
  const HOSPITALS_NC_JSON = 'data/hospitals-nc.json';
  const HEALTH_DEPARTMENTS_NC_JSON = 'data/health-departments-nc.json';
  const FREE_CLINICS_NC_JSON = 'data/free-clinics-nc.json';
  const PHARMACIES_NC_JSON = 'data/pharmacies-nc.json';
  const URGENT_CARE_NC_JSON = 'data/urgent-care-nc.json';
  const NC_HEALTH_VULNERABILITY_JSON = 'data/nc-health-vulnerability.geojson';
  const CEP_SCHOOLS_NC_JSON = 'data/cep-schools-nc.json';
  const SUMMER_MEALS_NC_JSON = 'data/summer-meals-nc.json';
  const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
  const DPI_SUMMER_ARCGIS =
    'https://services.arcgis.com/jBUMuPL1Irp5kPy3/arcgis/rest/services/t_ncdpi_open_summer_meal_sites/FeatureServer/0';
  const USDA_SUMMER_2026_ARCGIS =
    'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/Summer_Meals_Site_Finder_2026_(Testing)/FeatureServer/0';

  let snapIndexCache = null;
  let snapShardCache = new Map();
  let snapNorthCarolinaCache = null;
  let wicNorthCarolinaCache = null;
  let farmersMarketsCache = null;
  let nc211FoodCache = null;
  let nc211SoupKitchenCache = null;
  let foodFinderCache = null;
  let transitDataCache = null;
  let waterQualityCache = null;
  let healthVulnerabilityCache = null;
  let waterAccessCache = null;
  let wellTestingCache = null;
  let waterAssistanceCache = null;
  let librariesCache = null;
  let recCentersCache = null;
  let extensionOfficesCache = null;
  let testingLabsCache = null;
  let restAreasCache = null;
  let parksWaterCache = null;
  let healthSatellitesCache = null;
  let campusWaterCache = null;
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

  /**
   * Collapse duplicates across sources.
   *
   * Food keys on category + name, because the same pantry arriving from NC 211
   * and Feeding America is geocoded slightly differently by each and should
   * still merge.
   *
   * Water and healthcare additionally key on rounded coordinates. Their rows
   * frequently carry generic fallback names — an unnamed OSM fountain becomes
   * "Public drinking water" — so name-only keying silently collapsed every
   * such fountain in a city into a single pin. Cross-source duplicates in
   * these categories are already removed by coordinate in the fetch scripts,
   * so nothing is lost by keying on position here.
   *
   * @param {object[]} resources
   * @returns {object[]}
   */
  function dedupeByName(resources) {
    const seen = new Set();
    return resources.filter((r) => {
      const name = (r.name || '').trim().toLowerCase();
      let key = `${r.category}|${name}`;
      if (r.category === 'water' || r.category === 'health') {
        const lat = Number(r.lat);
        const lng = Number(r.lng);
        const place =
          Number.isFinite(lat) && Number.isFinite(lng)
            ? `${lat.toFixed(4)},${lng.toFixed(4)}`
            : 'nocoord';
        key = `${key}|${place}`;
      }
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
      category: /farmer/i.test(storeType) ? 'farmers_market' : 'snap',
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
      category: /farmer/i.test(row.storeType || '') ? 'farmers_market' : 'snap',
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

  /**
   * OpenStreetMap's postcode point (via Photon) sits where people live. The
   * Zippopotam/Census centroid is the middle of the ZIP's land, which for
   * large ZIPs can be miles away: 28401's lands in the Cape Fear River, so a
   * 2 mile search missed downtown Wilmington entirely.
   */
  async function geocodeZipWithPhoton(zip) {
    const url = new URL('https://photon.komoot.io/api/');
    url.searchParams.set('q', zip);
    url.searchParams.set('osm_tag', 'place:postcode');
    url.searchParams.set('limit', '5');
    url.searchParams.set('lang', 'en');
    url.searchParams.set('lat', '35.5');
    url.searchParams.set('lon', '-79.4');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetch(url.toString(), { signal: controller.signal });
      if (!res.ok) return null;
      const data = await res.json();
      const feature = (data.features || []).find(
        (f) => f?.properties?.name === zip && isNcState(f.properties.state)
      );
      const coords = feature?.geometry?.coordinates;
      if (!coords) return null;
      const [lng, lat] = coords;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      const city = feature.properties.city || '';
      return {
        lat,
        lng,
        displayName: [city, 'North Carolina', zip].filter(Boolean).join(', '),
        inNC: true,
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function geocodeZipCode(zip) {
    const photon = await geocodeZipWithPhoton(zip);
    if (photon) return photon;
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

  const GEOCODE_IGNORED_WORDS = new Set([
    'north', 'carolina', 'nc', 'usa', 'us', 'the', 'and', 'of',
    'st', 'street', 'rd', 'road', 'ave', 'avenue', 'dr', 'drive', 'ln', 'lane',
    'blvd', 'ct', 'court', 'hwy', 'highway', 'way', 'pl', 'place', 'cir',
    'n', 's', 'e', 'w', 'apt', 'suite', 'unit',
  ]);

  /**
   * Photon fuzzy-matches anything: "asdkjh qwe" came back as a street in
   * Raleigh and "123" as an office in Chapel Hill, so a typo silently showed
   * results for a random place. Accept a match only if it shares a word with
   * what was typed (first three letters, so "Raliegh" still finds Raleigh)
   * or, for a bare number, the same house number or ZIP.
   */
  function photonMatchesQuery(query, props) {
    if (!props) return false;
    if (['state', 'country', 'continent'].includes(props.type)) return false;
    const words = String(query)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w && !GEOCODE_IGNORED_WORDS.has(w));
    if (!words.length) return false;
    const haystack = [
      props.name, props.street, props.housenumber, props.city,
      props.district, props.locality, props.county, props.postcode,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    return words.some((w) => {
      if (/^\d+$/.test(w)) return haystack.includes(w);
      if (w.length < 3) return false;
      const stem = w.slice(0, 3);
      return haystack.some((h) => h.startsWith(stem));
    });
  }

  async function geocodeWithPhoton(query) {
    const url = new URL('https://photon.komoot.io/api/');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '5');
    url.searchParams.set('lang', 'en');

    const res = await fetch(url.toString());
    if (!res.ok) return null;

    const data = await res.json();
    const typed = String(query).replace(/,?\s*North Carolina$/i, '');
    const feature = Array.isArray(data.features)
      ? data.features.find((f) => photonMatchesQuery(typed, f?.properties))
      : null;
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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    let data;
    try {
      const res = await fetch(url.toString(), { signal: controller.signal });
      if (!res.ok) return null;
      data = await res.json();
    } finally {
      clearTimeout(timer);
    }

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
    if (global.ProvideDataSources) global.ProvideDataSources.lastGeocodeError = null;
    let cleaned = query.trim().replace(/\s+/g, ' ');
    if (!cleaned) return null;
    // ZIP+4 ("27601-1234") searches as its five-digit ZIP.
    const zipPlus4 = cleaned.match(/^(\d{5})-\d{4}$/);
    if (zipPlus4) cleaned = zipPlus4[1];
    // A bare number that is not a ZIP ("123") is too vague to place.
    if (/^\d+$/.test(cleaned) && cleaned.length !== 5) return null;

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
      // The lookup service did not answer (offline, busy, or rate limited).
      // Tell the caller so it does not blame the spelling.
      if (global.ProvideDataSources) global.ProvideDataSources.lastGeocodeError = 'network';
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

  // The 211 API does not send CORS headers, so browsers block it on the live
  // site. After the first failure, go straight to the bundled NC 211 files for
  // the rest of the visit instead of paying for two blocked requests and a
  // reverse geocode on every search.
  let nc211LiveBlocked = false;
  try {
    nc211LiveBlocked = sessionStorage.getItem('provide-nc211-live') === 'blocked';
  } catch {
    /* storage unavailable */
  }

  function markNC211LiveBlocked() {
    nc211LiveBlocked = true;
    try {
      sessionStorage.setItem('provide-nc211-live', 'blocked');
    } catch {
      /* storage unavailable */
    }
  }

  async function fetchNC211KeywordFromApi(
    centerLat,
    centerLng,
    radiusMiles,
    keyword,
    category
  ) {
    if (nc211LiveBlocked) throw new Error('NC 211 live search unavailable');
    const zip = await resolveZipForCoords(centerLat, centerLng);
    const location =
      zip || `${centerLat.toFixed(4)},${centerLng.toFixed(4)}`;

    const url = new URL(NC211_SEARCH_URL);
    url.searchParams.set('keyword', keyword);
    url.searchParams.set('location', location);
    url.searchParams.set('distance', String(Math.max(radiusMiles, 1)));
    url.searchParams.set('skip', '0');
    url.searchParams.set('top', '100');

    let res;
    try {
      res = await fetch(url.toString(), {
        headers: { 'Api-Key': NC211_API_KEY },
      });
    } catch (err) {
      // A network-level failure here is the CORS block, not a bad search.
      markNC211LiveBlocked();
      throw err;
    }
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

  async function loadFarmersMarkets() {
    if (farmersMarketsCache) return farmersMarketsCache;
    const res = await fetch(FARMERS_MARKETS_JSON);
    if (!res.ok) throw new Error(`Farmers market data failed: ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error('Invalid farmers market data');
    farmersMarketsCache = rows.filter(
      (row) =>
        row &&
        typeof row.name === 'string' &&
        Number.isFinite(row.lat) &&
        Number.isFinite(row.lng)
    );
    return farmersMarketsCache;
  }

  async function fetchFarmersMarketsNear(centerLat, centerLng, radiusMiles) {
    const locations = await loadFarmersMarkets();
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

  /**
   * @param {Record<string, string> | undefined} tags
   * @returns {boolean}
   */
  function waterShouldExcludeTags(tags) {
    if (!tags) return false;
    if (tags.drinking_water === 'no') return true;
    if (tags.access === 'private') return true;
    return false;
  }

  /**
   * @param {Record<string, string> | undefined} tags
   * @returns {string | null}
   */
  function waterAddressFromTags(tags) {
    if (!tags) return null;
    const line = [
      [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' '),
      tags['addr:city'],
      tags['addr:state'],
      tags['addr:postcode'],
    ]
      .map((part) => (part ? String(part).trim() : ''))
      .filter(Boolean)
      .join(', ');
    return line || null;
  }

  /**
   * @param {Record<string, string> | undefined} tags
   * @returns {string}
   */
  function waterAccessTypeFromTags(tags) {
    if (!tags) return 'Public drinking water';
    if (
      tags['drinking_water:refill'] === 'yes' ||
      tags.fountain === 'bottle_refill' ||
      tags.bottle === 'yes'
    ) {
      return 'Bottle refill station';
    }
    if (tags.amenity === 'water_point') return 'Water point';
    if (tags.man_made === 'water_tap') return 'Water tap';
    if (tags.amenity === 'drinking_water' || tags.fountain === 'drinking') {
      return 'Drinking fountain';
    }
    if (tags.drinking_water === 'yes') {
      return 'Drinking water';
    }
    return 'Public drinking water';
  }

  /**
   * @param {Record<string, string> | undefined} tags
   * @returns {boolean | null}
   */
  function waterIndoorFromTags(tags) {
    if (!tags || tags.indoor == null || tags.indoor === '') return null;
    if (tags.indoor === 'yes') return true;
    if (tags.indoor === 'no') return false;
    return null;
  }

  /**
   * Map an Overpass element to the shared water fixture resource shape.
   * @param {object} el
   * @returns {object | null}
   */
  function mapOverpassWaterElement(el) {
    if (!el || (el.type !== 'node' && el.type !== 'way')) return null;

    let lat = null;
    let lng = null;
    if (el.type === 'node') {
      lat = Number(el.lat);
      lng = Number(el.lon);
    } else if (el.center) {
      lat = Number(el.center.lat);
      lng = Number(el.center.lon);
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const tags = el.tags || {};
    if (waterShouldExcludeTags(tags)) return null;

    const name =
      typeof tags.name === 'string' && tags.name.trim()
        ? tags.name.trim()
        : 'Public drinking water';

    return {
      name,
      lat,
      lng,
      address: waterAddressFromTags(tags),
      category: 'water',
      waterResourceType: 'fixture',
      venueType: 'mapped_fixture',
      verified: true,
      accessType: waterAccessTypeFromTags(tags),
      indoor: waterIndoorFromTags(tags),
      wheelchair: tags.wheelchair || null,
      operator: tags.operator || null,
      osmId: `${el.type}/${el.id}`,
      source: 'OpenStreetMap',
    };
  }

  /**
   * Resolve waterResourceType onto the allowed filter values.
   * Keep in sync with WATER_RESOURCE_TYPES in src/lib/water-resources.js —
   * a value missing here silently collapses to 'fixture', which looks like
   * data loss rather than a bug.
   * Legacy well_testing -> testing. Missing -> fixture.
   * @param {unknown} value
   * @returns {'fixture' | 'testing' | 'bill_help' | 'utility'}
   */
  function resolveWaterResourceType(value) {
    if (value === 'well_testing') return 'testing';
    if (
      value === 'testing' ||
      value === 'bill_help' ||
      value === 'fixture' ||
      value === 'utility'
    ) {
      return value;
    }
    return 'fixture';
  }

  /**
   * Normalize a cached water-access row (any subtype).
   * Defaults: waterResourceType fixture, venueType mapped_fixture, verified true.
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeWaterAccessRow(s) {
    if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return null;
    return {
      name: s.name || 'Public drinking water',
      lat: s.lat,
      lng: s.lng,
      address: s.address || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(s.waterResourceType),
      venueType: s.venueType || 'mapped_fixture',
      verified: typeof s.verified === 'boolean' ? s.verified : true,
      accessType: s.accessType || 'Public drinking water',
      indoor: typeof s.indoor === 'boolean' ? s.indoor : null,
      wheelchair: s.wheelchair || null,
      operator: s.operator || null,
      osmId: s.osmId || null,
      inferenceNote: s.inferenceNote || null,
      seasonalNote: s.seasonalNote || null,
      source: s.source || 'OpenStreetMap',
    };
  }

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeWellTestingRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'County Health Department (well testing)',
      lat,
      lng,
      address: s.address || null,
      phone: s.phone || null,
      county: s.county || null,
      testingServicesUrl: s.testingServicesUrl || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'testing'
      ),
      venueType: s.venueType || 'health_dept',
      verified: typeof s.verified === 'boolean' ? s.verified : true,
      source: s.source || 'NC DHHS / county health departments',
    };
  }

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeWaterAssistanceRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'Water bill assistance',
      lat,
      lng,
      address: s.address || null,
      phone: s.phone || null,
      county: s.county || null,
      programUrl: s.programUrl || null,
      administers: s.administers || null,
      notes: s.notes || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'bill_help'
      ),
      venueType: s.venueType || 'utility_program',
      verified: typeof s.verified === 'boolean' ? s.verified : true,
      source: s.source || 'Local utility / county DSS (curated)',
    };
  }

  /**
   * Public library branches as inferred water fixtures (verified false).
   * Always preserve inferenceNote — directory does not assert fountains.
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeLibrariesRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'Public library',
      lat,
      lng,
      address: s.address || null,
      phone: s.phone || null,
      county: s.county || null,
      system: s.system || null,
      url: s.url || null,
      hoursUrl: s.hoursUrl || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'fixture'
      ),
      venueType: s.venueType || 'library',
      verified: typeof s.verified === 'boolean' ? s.verified : false,
      inferenceNote:
        s.inferenceNote ||
        "Public building - drinking water typically available during open hours. Isn't individually verified.",
      source:
        s.source ||
        'State Library of North Carolina public library directory',
    };
  }

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeRecCenterRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'Recreation center',
      lat,
      lng,
      address: s.address || null,
      phone: s.phone || null,
      county: s.county || null,
      operator: s.operator || null,
      url: s.url || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'fixture'
      ),
      venueType: s.venueType || 'rec_center',
      verified: typeof s.verified === 'boolean' ? s.verified : false,
      inferenceNote: s.inferenceNote || null,
      source:
        s.source ||
        'Municipal or county parks & recreation facility directory',
    };
  }

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeExtensionOfficeRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'Cooperative Extension center',
      lat,
      lng,
      address: s.address || null,
      phone: s.phone || null,
      county: s.county || null,
      url: s.url || null,
      services: s.services || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'testing'
      ),
      venueType: s.venueType || 'extension_office',
      verified: typeof s.verified === 'boolean' ? s.verified : true,
      source: s.source || 'NC State Extension county centers directory',
    };
  }

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeTestingLabRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'Certified drinking water laboratory',
      lat,
      lng,
      address: s.address || null,
      phone: s.phone || null,
      county: s.county || null,
      certificationNumber: s.certificationNumber || null,
      url: s.url || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'testing'
      ),
      venueType: s.venueType || 'lab',
      verified: typeof s.verified === 'boolean' ? s.verified : true,
      source:
        s.source ||
        'NCSLPH certified drinking water commercial laboratories',
    };
  }

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeRestAreaRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'Highway rest area',
      lat,
      lng,
      route: s.route || null,
      direction: s.direction || null,
      county: s.county || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'fixture'
      ),
      venueType: s.venueType || 'rest_area',
      verified: typeof s.verified === 'boolean' ? s.verified : false,
      source: s.source || 'NCDOT DriveNC Rest Areas / Welcome Centers',
    };
  }

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeParksWaterRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'Park water access',
      lat,
      lng,
      agency: s.agency || null,
      county: s.county || null,
      url: s.url || null,
      seasonalNote: s.seasonalNote || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'fixture'
      ),
      venueType: s.venueType || 'park',
      verified: typeof s.verified === 'boolean' ? s.verified : false,
      source: s.source || 'NC / federal park recreation directory',
    };
  }

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeHealthSatelliteRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'County health department satellite',
      lat,
      lng,
      address: s.address || null,
      phone: s.phone || null,
      county: s.county || null,
      operator: s.operator || null,
      url: s.url || null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'testing'
      ),
      venueType: s.venueType || 'health_dept',
      verified: typeof s.verified === 'boolean' ? s.verified : true,
      source: s.source || 'NC county health department satellite',
    };
  }

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeCampusWaterRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'Campus water access',
      lat,
      lng,
      address: s.address || null,
      phone: s.phone || null,
      url: s.url || null,
      system: s.system || null,
      publicAccess: typeof s.publicAccess === 'boolean' ? s.publicAccess : null,
      category: 'water',
      waterResourceType: resolveWaterResourceType(
        s.waterResourceType || 'fixture'
      ),
      venueType: s.venueType || 'campus',
      verified: typeof s.verified === 'boolean' ? s.verified : false,
      inferenceNote:
        s.inferenceNote ||
        "Campus facility - drinking water typically available during open hours. Isn't individually verified.",
      stationNote: s.stationNote || null,
      source: s.source || 'NC public campus directory',
    };
  }

  /**
   * @param {unknown} payload
   * @returns {object[]}
   */
  function rowsFromPayload(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload && Array.isArray(payload.sites)) return payload.sites;
    return [];
  }

  async function loadWaterAccessNorthCarolina() {
    if (waterAccessCache) return waterAccessCache;

    const res = await fetch(WATER_ACCESS_NC_JSON);
    if (!res.ok) throw new Error(`Water access failed to load: ${res.status}`);
    const payload = await res.json();
    waterAccessCache = rowsFromPayload(payload)
      .map(normalizeWaterAccessRow)
      .filter(Boolean);

    console.log(
      `Loaded ${waterAccessCache.length} NC water fixtures (OpenStreetMap cache)`
    );
    return waterAccessCache;
  }

  async function loadWellTestingNorthCarolina() {
    if (wellTestingCache) return wellTestingCache;

    const res = await fetch(WELL_TESTING_NC_JSON);
    if (!res.ok) throw new Error(`Well testing failed to load: ${res.status}`);
    const payload = await res.json();
    wellTestingCache = rowsFromPayload(payload)
      .map(normalizeWellTestingRow)
      .filter(Boolean);

    console.log(
      `Loaded ${wellTestingCache.length} NC well-testing contacts (county health)`
    );
    return wellTestingCache;
  }

  async function loadWaterAssistanceNorthCarolina() {
    if (waterAssistanceCache) return waterAssistanceCache;

    const res = await fetch(WATER_ASSISTANCE_NC_JSON);
    if (!res.ok) {
      throw new Error(`Water assistance failed to load: ${res.status}`);
    }
    const payload = await res.json();
    waterAssistanceCache = rowsFromPayload(payload)
      .map(normalizeWaterAssistanceRow)
      .filter(Boolean);

    console.log(
      `Loaded ${waterAssistanceCache.length} NC water bill-help programs (curated)`
    );
    return waterAssistanceCache;
  }

  async function loadLibrariesNorthCarolina() {
    if (librariesCache) return librariesCache;

    const res = await fetch(LIBRARIES_NC_JSON);
    if (!res.ok) throw new Error(`Libraries failed to load: ${res.status}`);
    const payload = await res.json();
    librariesCache = rowsFromPayload(payload)
      .map(normalizeLibrariesRow)
      .filter(Boolean);

    console.log(
      `Loaded ${librariesCache.length} NC public library branches (inferred water)`
    );
    return librariesCache;
  }

  async function loadRecCentersNorthCarolina() {
    if (recCentersCache) return recCentersCache;

    const res = await fetch(REC_CENTERS_NC_JSON);
    if (!res.ok) throw new Error(`Rec centers failed to load: ${res.status}`);
    const payload = await res.json();
    recCentersCache = rowsFromPayload(payload)
      .map(normalizeRecCenterRow)
      .filter(Boolean);

    console.log(
      `Loaded ${recCentersCache.length} NC rec centers (inferred water)`
    );
    return recCentersCache;
  }

  async function loadExtensionOfficesNorthCarolina() {
    if (extensionOfficesCache) return extensionOfficesCache;

    const res = await fetch(EXTENSION_OFFICES_NC_JSON);
    if (!res.ok) {
      throw new Error(`Extension offices failed to load: ${res.status}`);
    }
    const payload = await res.json();
    extensionOfficesCache = rowsFromPayload(payload)
      .map(normalizeExtensionOfficeRow)
      .filter(Boolean);

    console.log(
      `Loaded ${extensionOfficesCache.length} NC Cooperative Extension centers`
    );
    return extensionOfficesCache;
  }

  async function loadTestingLabsNorthCarolina() {
    if (testingLabsCache) return testingLabsCache;

    const res = await fetch(TESTING_LABS_NC_JSON);
    if (!res.ok) throw new Error(`Testing labs failed to load: ${res.status}`);
    const payload = await res.json();
    testingLabsCache = rowsFromPayload(payload)
      .map(normalizeTestingLabRow)
      .filter(Boolean);

    console.log(
      `Loaded ${testingLabsCache.length} NC certified drinking water labs`
    );
    return testingLabsCache;
  }

  async function loadRestAreasNorthCarolina() {
    if (restAreasCache) return restAreasCache;

    const res = await fetch(REST_AREAS_NC_JSON);
    if (!res.ok) throw new Error(`Rest areas failed to load: ${res.status}`);
    const payload = await res.json();
    restAreasCache = rowsFromPayload(payload)
      .map(normalizeRestAreaRow)
      .filter(Boolean);

    console.log(
      `Loaded ${restAreasCache.length} NCDOT rest areas / welcome centers`
    );
    return restAreasCache;
  }

  async function loadParksWaterNorthCarolina() {
    if (parksWaterCache) return parksWaterCache;

    const res = await fetch(PARKS_WATER_NC_JSON);
    if (!res.ok) throw new Error(`Parks water failed to load: ${res.status}`);
    const payload = await res.json();
    parksWaterCache = rowsFromPayload(payload)
      .map(normalizeParksWaterRow)
      .filter(Boolean);

    console.log(
      `Loaded ${parksWaterCache.length} NC / federal park water sites`
    );
    return parksWaterCache;
  }

  async function loadHealthSatellitesNorthCarolina() {
    if (healthSatellitesCache) return healthSatellitesCache;

    const res = await fetch(HEALTH_SATELLITES_NC_JSON);
    if (!res.ok) {
      throw new Error(`Health satellites failed to load: ${res.status}`);
    }
    const payload = await res.json();
    healthSatellitesCache = rowsFromPayload(payload)
      .map(normalizeHealthSatelliteRow)
      .filter(Boolean);

    console.log(
      `Loaded ${healthSatellitesCache.length} NC health department satellites`
    );
    return healthSatellitesCache;
  }

  async function loadCampusWaterNorthCarolina() {
    if (campusWaterCache) return campusWaterCache;

    const res = await fetch(CAMPUS_WATER_NC_JSON);
    if (!res.ok) throw new Error(`Campus water failed to load: ${res.status}`);
    const payload = await res.json();
    campusWaterCache = rowsFromPayload(payload)
      .map(normalizeCampusWaterRow)
      .filter(Boolean);

    console.log(
      `Loaded ${campusWaterCache.length} NC campus water resources`
    );
    return campusWaterCache;
  }

  /**
   * Live Overpass query around a point (fixtures only). Returns [] on failure.
   * @param {number} centerLat
   * @param {number} centerLng
   * @param {number} radiusMiles
   * @returns {Promise<object[]>}
   */
  /**
   * Water tiers added after the original hand-written loaders. Table-driven
   * because the list keeps growing and each entry differs only by file,
   * default subtype, and fallback copy.
   *
   * @type {{ key: string, path: string, label: string, resourceType: string, venueType: string, note: string, verifiedDefault: boolean }[]}
   */
  const EXTRA_WATER_SOURCES = [
    {
      key: 'publicVenues',
      path: PUBLIC_VENUES_WATER_NC_JSON,
      label: 'public venues (inferred water)',
      resourceType: 'fixture',
      venueType: 'mapped_fixture',
      note:
        "Public building - drinking water typically available during open hours. Isn't individually verified.",
      verifiedDefault: false,
    },
    {
      key: 'healthcareWater',
      path: HEALTHCARE_WATER_NC_JSON,
      label: 'hospitals & health departments (inferred water)',
      resourceType: 'fixture',
      venueType: 'health_dept',
      note:
        "Public healthcare building - drinking water typically available during open hours. Isn't individually verified.",
      verifiedDefault: false,
    },
    {
      key: 'utilityOffices',
      path: WATER_UTILITY_OFFICES_NC_JSON,
      label: 'water utility offices',
      resourceType: 'utility',
      venueType: 'utility_program',
      note: null,
      verifiedDefault: true,
    },
    {
      key: 'dssOffices',
      path: DSS_OFFICES_NC_JSON,
      label: 'county DSS offices (water bill help)',
      resourceType: 'bill_help',
      venueType: 'utility_program',
      note:
        'County social services office. Ask about crisis or emergency assistance for a water or sewer bill; availability varies by county. Call 2-1-1 for other options.',
      verifiedDefault: false,
    },
  ];

  /** @type {Record<string, object[] | null>} */
  const extraWaterCaches = {};

  /**
   * @param {typeof EXTRA_WATER_SOURCES[number]} source
   * @returns {Promise<object[]>}
   */
  async function loadExtraWaterSource(source) {
    if (extraWaterCaches[source.key]) return extraWaterCaches[source.key];

    const res = await fetch(source.path);
    if (!res.ok) throw new Error(`${source.label} failed to load: ${res.status}`);
    const payload = await res.json();

    const rows = rowsFromPayload(payload)
      .map((row) => {
        const lat = Number(row?.lat);
        const lng = Number(row?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        return {
          ...row,
          name: row.name || 'Water resource',
          lat,
          lng,
          address: row.address || null,
          phone: row.phone || null,
          url: row.url || null,
          category: 'water',
          waterResourceType: resolveWaterResourceType(
            row.waterResourceType || source.resourceType
          ),
          venueType: row.venueType || source.venueType,
          verified:
            typeof row.verified === 'boolean'
              ? row.verified
              : source.verifiedDefault,
          inferenceNote: row.inferenceNote || source.note || null,
          source: row.source || source.label,
        };
      })
      .filter(Boolean);

    extraWaterCaches[source.key] = rows;
    console.log(`Loaded ${rows.length} NC ${source.label}`);
    return rows;
  }

  /**
   * @param {number} centerLat
   * @param {number} centerLng
   * @param {number} radiusMiles
   * @returns {Promise<object[]>}
   */
  async function fetchExtraWaterNear(centerLat, centerLng, radiusMiles) {
    const loaded = await Promise.all(
      EXTRA_WATER_SOURCES.map((source) =>
        loadExtraWaterSource(source).catch((err) => {
          console.warn('[ProvideDataSources]', err?.message || err);
          return [];
        })
      )
    );

    /** @type {object[]} */
    const merged = [];
    /** @type {string[]} */
    const summary = [];
    for (let i = 0; i < EXTRA_WATER_SOURCES.length; i++) {
      const near = filterByRadius(loaded[i], centerLat, centerLng, radiusMiles);
      summary.push(`${EXTRA_WATER_SOURCES[i].key}=${near.length}`);
      merged.push(...near);
    }
    console.log(`[ProvideDataSources] extra water ${summary.join(' ')}`);
    return merged;
  }

  /** @type {Record<string, object> | null} */
  let waterUtilityContactsCache = null;

  /**
   * pwsid -> { name, phone, ownerType, city } for the water system popups.
   * @returns {Promise<Record<string, object>>}
   */
  async function loadWaterUtilityContacts() {
    if (waterUtilityContactsCache) return waterUtilityContactsCache;
    try {
      const res = await fetch(WATER_UTILITY_CONTACTS_NC_JSON);
      if (!res.ok) throw new Error(`Water utility contacts: ${res.status}`);
      waterUtilityContactsCache = await res.json();
    } catch (err) {
      console.warn('[ProvideDataSources]', err?.message || err);
      waterUtilityContactsCache = {};
    }
    return waterUtilityContactsCache;
  }

  // ─── Healthcare ─────────────────────────────────────────────

  /**
   * @param {object} s
   * @returns {object | null}
   */
  function normalizeHealthRow(s) {
    if (!s) return null;
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      name: s.name || 'Healthcare location',
      lat,
      lng,
      address: s.address || null,
      phone: s.phone || null,
      url: s.url || null,
      hours: s.hours || null,
      county: s.county || null,
      operator: s.operator || null,
      osmId: s.osmId || null,
      category: 'health',
      healthResourceType: s.healthResourceType || 'health_center',
      venueType: s.venueType || 'mapped_facility',
      verified: typeof s.verified === 'boolean' ? s.verified : true,
      slidingScale: s.slidingScale === true,
      acceptsUninsured: s.acceptsUninsured === true,
      serviceNote: s.serviceNote || null,
      hospitalType: s.hospitalType || null,
      ownership: s.ownership || null,
      emergencyServices: s.emergencyServices === true,
      source: s.source || 'Public healthcare directory',
    };
  }

  /**
   * Healthcare sources, each a bundled cache with its own provenance.
   * Table-driven because the list grows: one entry per file, and a file that
   * fails to load drops that service type without taking the dashboard down.
   *
   * @type {{ key: string, path: string, label: string }[]}
   */
  const HEALTH_SOURCES = [
    {
      key: 'healthCenters',
      path: HEALTH_CENTERS_NC_JSON,
      label: 'community health center sites (HRSA)',
    },
    {
      key: 'hospitals',
      path: HOSPITALS_NC_JSON,
      label: 'hospitals (CMS)',
    },
    {
      key: 'healthDepartments',
      path: HEALTH_DEPARTMENTS_NC_JSON,
      label: 'local health departments (NC DHHS)',
    },
    {
      key: 'freeClinics',
      path: FREE_CLINICS_NC_JSON,
      label: 'free & charitable clinics (NCAFCC)',
    },
    {
      key: 'pharmacies',
      path: PHARMACIES_NC_JSON,
      label: 'pharmacies (NPPES)',
    },
    {
      key: 'urgentCare',
      path: URGENT_CARE_NC_JSON,
      label: 'urgent care centers (NPPES)',
    },
  ];

  /** @type {Record<string, object[] | null>} */
  const healthSourceCaches = {};

  /**
   * @param {{ key: string, path: string, label: string }} source
   * @returns {Promise<object[]>}
   */
  async function loadHealthSource(source) {
    if (healthSourceCaches[source.key]) return healthSourceCaches[source.key];

    const res = await fetch(source.path);
    if (!res.ok) {
      throw new Error(`${source.label} failed to load: ${res.status}`);
    }
    const payload = await res.json();
    const rows = rowsFromPayload(payload).map(normalizeHealthRow).filter(Boolean);
    healthSourceCaches[source.key] = rows;

    console.log(`Loaded ${rows.length} NC ${source.label}`);
    return rows;
  }

  /**
   * @param {string} key
   * @returns {Promise<object[]>}
   */
  function loadHealthSourceByKey(key) {
    const source = HEALTH_SOURCES.find((entry) => entry.key === key);
    if (!source) return Promise.resolve([]);
    return loadHealthSource(source);
  }

  /**
   * All healthcare resources within the search radius.
   * @param {number} centerLat
   * @param {number} centerLng
   * @param {number} radiusMiles
   * @returns {Promise<object[]>}
   */
  async function fetchHealthNear(centerLat, centerLng, radiusMiles) {
    const loaded = await Promise.all(
      HEALTH_SOURCES.map((source) =>
        loadHealthSource(source).catch((err) => {
          console.warn('[ProvideDataSources]', err?.message || err);
          return [];
        })
      )
    );

    /** @type {object[]} */
    const merged = [];
    /** @type {string[]} */
    const summary = [];
    for (let i = 0; i < HEALTH_SOURCES.length; i++) {
      const near = filterByRadius(loaded[i], centerLat, centerLng, radiusMiles);
      summary.push(`${HEALTH_SOURCES[i].key}=${near.length}`);
      merged.push(...near);
    }

    console.log(
      `[ProvideDataSources] health resources merged ${summary.join(' ')}`
    );
    return merged;
  }

  // Live Overpass answers are remembered per search so switching dashboards
  // or re-running the same search does not wait on the network again.
  const overpassMemo = new Map();

  async function fetchWaterAccessOverpassLive(
    centerLat,
    centerLng,
    radiusMiles
  ) {
    const memoKey = `${Number(centerLat).toFixed(4)},${Number(centerLng).toFixed(4)},${radiusMiles}`;
    if (overpassMemo.has(memoKey)) return overpassMemo.get(memoKey);
    const radiusM = Math.max(1, Math.round(Number(radiusMiles) * 1609.34));
    const query = `
[out:json][timeout:25];
(
  node["amenity"="drinking_water"](around:${radiusM},${centerLat},${centerLng});
  way["amenity"="drinking_water"](around:${radiusM},${centerLat},${centerLng});
  node["drinking_water"="yes"](around:${radiusM},${centerLat},${centerLng});
  way["drinking_water"="yes"](around:${radiusM},${centerLat},${centerLng});
  node["amenity"="water_point"](around:${radiusM},${centerLat},${centerLng});
  way["amenity"="water_point"](around:${radiusM},${centerLat},${centerLng});
  node["man_made"="water_tap"](around:${radiusM},${centerLat},${centerLng});
  way["man_made"="water_tap"](around:${radiusM},${centerLat},${centerLng});
  node["fountain"="drinking"](around:${radiusM},${centerLat},${centerLng});
  way["fountain"="drinking"](around:${radiusM},${centerLat},${centerLng});
  node["drinking_water:refill"="yes"](around:${radiusM},${centerLat},${centerLng});
  way["drinking_water:refill"="yes"](around:${radiusM},${centerLat},${centerLng});
);
out center tags;
`.trim();

    const controller = new AbortController();
    // Every dashboard's search waits on this call, and a bundled copy of the
    // same OpenStreetMap data is the fallback, so do not hold results long.
    const timer = setTimeout(() => controller.abort(), 2500);
    try {
      const res = await fetch(OVERPASS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !Array.isArray(data.elements)) {
        throw new Error('Overpass response missing elements');
      }
      /** @type {Map<string, object>} */
      const byId = new Map();
      for (const el of data.elements) {
        const site = mapOverpassWaterElement(el);
        if (!site) continue;
        byId.set(site.osmId, site);
      }
      const sites = [...byId.values()];
      overpassMemo.set(memoKey, sites);
      return sites;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Fixtures: live Overpass then cache fallback. Well testing + bill help:
   * curated JSON only, radius-filtered. Merged result carries waterResourceType.
   * @param {number} centerLat
   * @param {number} centerLng
   * @param {number} radiusMiles
   * @returns {Promise<object[]>}
   */
  async function fetchWaterAccessNear(centerLat, centerLng, radiusMiles) {
    /** @type {object[]} */
    let fixtures = [];
    try {
      const live = await fetchWaterAccessOverpassLive(
        centerLat,
        centerLng,
        radiusMiles
      );
      if (live.length > 0) {
        console.log(
          `[ProvideDataSources] water fixtures tier=live sites=${live.length}`
        );
        fixtures = live;
      } else {
        console.log(
          '[ProvideDataSources] water fixtures tier=live empty; falling back to cache'
        );
        fixtures = filterByRadius(
          await loadWaterAccessNorthCarolina(),
          centerLat,
          centerLng,
          radiusMiles
        );
        console.log(
          `[ProvideDataSources] water fixtures tier=cache sites=${fixtures.length}`
        );
      }
    } catch (err) {
      console.warn(
        '[ProvideDataSources] water fixtures live Overpass failed:',
        err?.message || err
      );
      fixtures = filterByRadius(
        await loadWaterAccessNorthCarolina(),
        centerLat,
        centerLng,
        radiusMiles
      );
      console.log(
        `[ProvideDataSources] water fixtures tier=cache sites=${fixtures.length}`
      );
    }

    const wellTesting = filterByRadius(
      await loadWellTestingNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );
    const billHelp = filterByRadius(
      await loadWaterAssistanceNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );
    const libraries = filterByRadius(
      await loadLibrariesNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );
    const recCenters = filterByRadius(
      await loadRecCentersNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );
    const healthSatellites = filterByRadius(
      await loadHealthSatellitesNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );
    const campusWater = filterByRadius(
      await loadCampusWaterNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );
    const extensionOffices = filterByRadius(
      await loadExtensionOfficesNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );
    const testingLabs = filterByRadius(
      await loadTestingLabsNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );
    const restAreas = filterByRadius(
      await loadRestAreasNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );
    const parksWater = filterByRadius(
      await loadParksWaterNorthCarolina().catch((err) => {
        console.warn('[ProvideDataSources]', err?.message || err);
        return [];
      }),
      centerLat,
      centerLng,
      radiusMiles
    );

    const publicVenues = await fetchExtraWaterNear(
      centerLat,
      centerLng,
      radiusMiles
    );
    console.log(
      `[ProvideDataSources] water resources merged fixtures=${fixtures.length} testing=${wellTesting.length} bill_help=${billHelp.length} libraries=${libraries.length} rec_centers=${recCenters.length} health_satellites=${healthSatellites.length} campus=${campusWater.length} extension=${extensionOffices.length} labs=${testingLabs.length} rest_areas=${restAreas.length} parks=${parksWater.length}`
    );
    return [
      ...fixtures,
      ...wellTesting,
      ...billHelp,
      ...libraries,
      ...recCenters,
      ...healthSatellites,
      ...campusWater,
      ...extensionOffices,
      ...testingLabs,
      ...restAreas,
      ...parksWater,
      ...publicVenues,
    ];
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

    const [
      snap,
      foodBanks,
      mealsAllAges,
      summerMeals,
      cepSchools,
      wic,
      farmersMarkets,
      waterAccess,
      health,
    ] = await Promise.all([
      safe(() => fetchSnapNear(centerLat, centerLng, radiusMiles)),
      safe(() =>
        fetchFeedingAmericaFoodBanks(centerLat, centerLng, radiusMiles)
      ),
      safe(() => fetchFreeMealsAllAgesNear(centerLat, centerLng, radiusMiles)),
      safe(() => fetchSummerMealsNear(centerLat, centerLng, radiusMiles)),
      safe(() => fetchCepSchoolsNear(centerLat, centerLng, radiusMiles)),
      safe(() => fetchWicNear(centerLat, centerLng, radiusMiles)),
      safe(() => fetchFarmersMarketsNear(centerLat, centerLng, radiusMiles)),
      safe(() => fetchWaterAccessNear(centerLat, centerLng, radiusMiles)),
      safe(() => fetchHealthNear(centerLat, centerLng, radiusMiles)),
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
        ...farmersMarkets,
        ...snap,
        ...foodBanks,
        ...mealsAllAges,
        ...summerMeals,
        ...cepSchools,
        ...wic,
        ...waterAccess,
        ...health,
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

  /**
   * CDC/ATSDR Social Vulnerability Index by census tract, with the count of
   * safety-net healthcare providers Provide maps inside each one.
   * @returns {Promise<object | null>}
   */
  async function loadHealthVulnerabilityData() {
    if (healthVulnerabilityCache) return healthVulnerabilityCache;

    try {
      const res = await fetch(NC_HEALTH_VULNERABILITY_JSON);
      if (!res.ok) {
        throw new Error(`Health vulnerability failed to load: ${res.status}`);
      }
      const geojson = await res.json();
      if (
        !geojson ||
        geojson.type !== 'FeatureCollection' ||
        !Array.isArray(geojson.features)
      ) {
        throw new Error('Invalid health vulnerability GeoJSON');
      }
      healthVulnerabilityCache = geojson;
      console.log(
        `Loaded ${geojson.features.length} NC tracts (CDC SVI + provider counts)`
      );
      return healthVulnerabilityCache;
    } catch (err) {
      console.error('loadHealthVulnerabilityData failed:', err);
      return null;
    }
  }

  /**
   * Violet ramp over the SVI percentile. Null when the tract is unscored,
   * which CDC does for very small populations; those render grey rather than
   * as "low vulnerability", since no data is not the same as no problem.
   * @param {number | null} percentile 0-1
   * @returns {string | null}
   */
  function getHealthVulnerabilityColor(percentile) {
    if (percentile == null || !Number.isFinite(Number(percentile))) return null;
    const p = Number(percentile);
    if (p < 0) return null;
    if (p < 0.2) return '#f5edff';
    if (p < 0.4) return '#e0c9fb';
    if (p < 0.6) return '#c4a0f2';
    if (p < 0.8) return '#a274e0';
    return '#7c4dc4';
  }

  async function loadWaterQualityData() {
    if (waterQualityCache) return waterQualityCache;

    try {
      const res = await fetch(NC_WATER_SYSTEMS_JSON);
      if (!res.ok) {
        throw new Error(`Water quality data failed to load: ${res.status}`);
      }
      const geojson = await res.json();
      if (
        !geojson ||
        geojson.type !== 'FeatureCollection' ||
        !Array.isArray(geojson.features)
      ) {
        throw new Error('Invalid water quality GeoJSON format');
      }
      waterQualityCache = geojson;
      return waterQualityCache;
    } catch (err) {
      console.error('loadWaterQualityData failed:', err);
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

  function getWaterRiskColor(score) {
    if (score === null || score === undefined || score === '') return null;

    const v = parseFloat(score);
    if (Number.isNaN(v)) return null;

    if (v <= 0.25) {
      const t = v / 0.25;
      return lerpColor('#dbeafe', '#60a5fa', t);
    }
    if (v <= 0.5) {
      const t = (v - 0.25) / 0.25;
      return lerpColor('#60a5fa', '#f59e0b', t);
    }
    const t = Math.min(1, (v - 0.5) / 0.5);
    return lerpColor('#f59e0b', '#b91c1c', t);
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
    fetchWaterAccessNear,
    fetchHealthNear,
    loadSnapNorthCarolina,
    loadCepSchoolsNorthCarolina,
    loadSummerMealsNorthCarolina,
    loadWicNorthCarolina,
    loadWaterAccessNorthCarolina,
    loadWellTestingNorthCarolina,
    loadWaterAssistanceNorthCarolina,
    loadLibrariesNorthCarolina,
    loadRecCentersNorthCarolina,
    loadExtensionOfficesNorthCarolina,
    loadTestingLabsNorthCarolina,
    loadRestAreasNorthCarolina,
    loadParksWaterNorthCarolina,
    loadHealthSatellitesNorthCarolina,
    loadCampusWaterNorthCarolina,
    loadWaterUtilityContacts,
    loadHealthSourceByKey,
    loadTransitData,
    loadWaterQualityData,
    loadHealthVulnerabilityData,
    getNearestStop,
    getSnapStoreCategory,
    getFoodDesertColor,
    getWaterRiskColor,
    getHealthVulnerabilityColor,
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
