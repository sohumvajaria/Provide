// ─── Config ───────────────────────────────────────────────────
const CHARLOTTE_CENTER = [35.2271, -80.8431];

const colors = {
  snap: '#3B82F6',
  food_bank: '#F97316',
  free_meals_all_ages: '#EAB308',
  free_meals_under_18: '#EC4899',
  cep: '#0D9488',
  wic: '#A855F7',
};

const CATEGORY_LABELS = {
  snap: 'SNAP Retailer',
  food_bank: 'Food Pantry',
  free_meals_all_ages: 'Free Meals (all ages)',
  free_meals_under_18: 'Free Meals (under 18)',
  cep: 'CEP Schools',
  wic: 'WIC Location',
};

/** Filter checkbox data-type -> resource filter id */
const FILTER_TYPE_MAP = {
  snap: 'snap',
  foodbank: 'food_bank',
  'meal-all': 'free_meals_all_ages',
  'meal-under18': 'free_meals_under_18',
  cep: 'cep',
  wic: 'wic',
};

const CARD_CLASS_MAP = {
  snap: 'snap',
  food_bank: 'foodbank',
  free_meals_all_ages: 'meal-all',
  free_meals_under_18: 'meal-under18',
  cep: 'cep',
  wic: 'wic',
};

const SEASONAL_INACTIVE_FILL = '#9CA3AF';

const SCARCITY_TRACKER_LABEL = 'Food Scarcity Tracker';

// ─── State ────────────────────────────────────────────────────
let map;
let markersLayer = [];
let radiusCircle = null;
let selectedMiles = 2;
let resourceLoadTimer = 0;
let allResources = [];
let searchCenter = null;
let searchGeneration = 0;
let foodDesertLayer = null;
let foodDesertData = null;
let transitLayer = null;
let transitStopLayer = null;
let transitRouteFeatures = [];
let transitStopFeatures = [];
let transitDataLoaded = false;
let transitLoadPromise = null;
let homeMarker = null;
let shareApproxLat = null;
let shareApproxLng = null;
let resourceTravelCache = new Map();
let mapClickToSearchEnabled = false;

function isExplorerPreviewEmbed() {
  return new URLSearchParams(window.location.search).get('preview') === '1';
}

function lockMapForPreview() {
  map.dragging.disable();
  map.touchZoom.disable();
  map.doubleClickZoom.disable();
  map.scrollWheelZoom.disable();
  map.boxZoom.disable();
  map.keyboard.disable();
  if (map.tap) map.tap.disable();
  map.getContainer().style.cursor = 'default';
}

function isTouchMobileDevice() {
  return window.matchMedia('(max-width: 640px) and (pointer: coarse)').matches;
}

function initMobileMapSearchGestures() {
  if (!map || isExplorerPreviewEmbed() || !isTouchMobileDevice()) return;

  map.doubleClickZoom.disable();

  let lastTapTime = 0;
  let lastTapPoint = null;
  const doubleTapMs = 350;
  const doubleTapPx = 36;

  map.getContainer().addEventListener(
    'touchend',
    (event) => {
      if (!mapClickToSearchEnabled) return;
      if (event.touches.length > 0) return;

      const target = event.target;
      if (target?.closest?.('.leaflet-marker-pane, .leaflet-popup-pane, .leaflet-overlay-pane .leaflet-interactive, .home-marker-wrap')) return;

      const touch = event.changedTouches[0];
      if (!touch) return;

      const now = Date.now();
      const rect = map.getContainer().getBoundingClientRect();
      const point = L.point(touch.clientX - rect.left, touch.clientY - rect.top);

      if (
        lastTapPoint &&
        now - lastTapTime <= doubleTapMs &&
        point.distanceTo(lastTapPoint) <= doubleTapPx
      ) {
        event.preventDefault();
        const latlng = map.containerPointToLatLng(point);
        handleMapClickToSearch({ latlng, originalEvent: event });
        lastTapTime = 0;
        lastTapPoint = null;
        return;
      }

      lastTapTime = now;
      lastTapPoint = point;
    },
    { passive: false }
  );
}

// ─── Init Map ─────────────────────────────────────────────────
const MAP_TILE_PROVIDERS = [
  {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
      subdomains: 'abc',
    },
  },
  {
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    options: {
      attribution: '&copy; OpenStreetMap &copy; <a href="https://carto.com/attributions">CARTO</a>',
      maxZoom: 20,
      subdomains: 'abcd',
    },
  },
  {
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    options: {
      attribution: '&copy; OpenStreetMap &copy; <a href="https://carto.com/attributions">CARTO</a>',
      maxZoom: 20,
      subdomains: 'abcd',
    },
  },
];

function showMapBootError(message) {
  const mapEl = document.getElementById('map');
  if (!mapEl) return;
  mapEl.innerHTML = `<div class="map-boot-error" role="alert">${message}</div>`;
}

function addResilientTileLayer(targetMap) {
  let providerIndex = 0;
  let activeLayer = null;
  let errorCount = 0;
  let loadedCount = 0;
  let switchTimer = 0;

  function tryProvider(index) {
    if (activeLayer) {
      targetMap.removeLayer(activeLayer);
      activeLayer = null;
    }

    if (index >= MAP_TILE_PROVIDERS.length) {
      showMapBootError(
        'Map tiles could not be loaded. If you are in China or on a restricted network, try a VPN or check that tile servers are reachable.'
      );
      return;
    }

    providerIndex = index;
    errorCount = 0;
    loadedCount = 0;
    const provider = MAP_TILE_PROVIDERS[index];
    activeLayer = L.tileLayer(provider.url, provider.options);

    activeLayer.on('tileload', () => {
      loadedCount += 1;
      if (switchTimer) {
        window.clearTimeout(switchTimer);
        switchTimer = 0;
      }
    });

    activeLayer.on('tileerror', () => {
      errorCount += 1;
      if (loadedCount > 0 || providerIndex >= MAP_TILE_PROVIDERS.length - 1) return;
      if (errorCount < 4) return;
      if (switchTimer) return;
      switchTimer = window.setTimeout(() => {
        switchTimer = 0;
        if (loadedCount > 0) return;
        tryProvider(providerIndex + 1);
      }, 1200);
    });

    activeLayer.addTo(targetMap);
  }

  tryProvider(0);
}

function initMap() {
  if (typeof L === 'undefined') {
    showMapBootError(
      'Leaflet failed to load. Ensure <code>vendor/leaflet/leaflet.js</code> is present when running locally.'
    );
    return;
  }

  const isPreview = isExplorerPreviewEmbed();

  map = L.map('map', {
    center: CHARLOTTE_CENTER,
    zoom: 12,
    zoomControl: !isPreview,
  });

  addResilientTileLayer(map);

  map.on('zoomend', updateTransitStopVisibility);

  if (isPreview) {
    lockMapForPreview();
  } else {
    mapClickToSearchEnabled = true;
    map.on('click', (event) => {
      if (!mapClickToSearchEnabled || isTouchMobileDevice()) return;
      handleMapClickToSearch(event);
    });
    initMobileMapSearchGestures();
  }
}

function getActiveFilterIds() {
  const active = [];
  document.querySelectorAll('.filter-cb').forEach((cb) => {
    if (cb.checked) {
      const key = FILTER_TYPE_MAP[cb.dataset.type];
      if (key) active.push(key);
    }
  });
  return active;
}

/** @deprecated use getActiveFilterIds — kept name alias for call sites */
function getActiveCategories() {
  return getActiveFilterIds();
}

/**
 * CEP schools share category free_meals_under_18 but use filter id "cep".
 * Summer kids meals use filter id "free_meals_under_18".
 */
function getResourceFilterId(resource) {
  if (resource && resource.cepStatus === true) return 'cep';
  return resource?.category;
}

function getResourceDisplayLabel(resource) {
  if (resource?.cepStatus === true) return CATEGORY_LABELS.cep;
  return CATEGORY_LABELS[resource?.category] || resource?.category || '';
}

function getResourceMarkerColor(resource, availability) {
  if (availability?.markerMode === 'seasonal_inactive') {
    return SEASONAL_INACTIVE_FILL;
  }
  if (resource?.cepStatus === true) return colors.cep;
  return colors[resource?.category] || '#888888';
}

function classifyResourceAvailability(resource, date) {
  const ds = window.ProvideDataSources;
  if (ds && typeof ds.classifySiteAvailability === 'function') {
    return ds.classifySiteAvailability(resource, date || ds.getMapToday());
  }
  return {
    inSeason: true,
    currentlyAvailable: true,
    markerMode: 'active',
    seasonLabel: null,
  };
}
function getActiveCategoryHashIds() {
  const ids = [];
  document.querySelectorAll('.filter-cb').forEach((cb) => {
    if (cb.checked && cb.dataset.type) ids.push(cb.dataset.type);
  });
  return ids;
}

function applyCategoryFiltersFromHash(catParam) {
  const allowed = new Set(
    catParam
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
  );
  if (!allowed.size) return;

  document.querySelectorAll('.filter-cb').forEach((cb) => {
    if (!cb.dataset.type) return;
    cb.checked = allowed.has(cb.dataset.type);
  });
}

function setRadiusFromHash(radiusParam) {
  const miles = parseInt(radiusParam, 10);
  if (![2, 5, 10].includes(miles)) return;

  selectedMiles = miles;
  document.querySelectorAll('.radius-btn').forEach((btn) => {
    const btnMiles = parseInt(btn.dataset.miles, 10);
    btn.classList.toggle('active', btnMiles === miles);
  });
}

function getAddressInputValue() {
  const input = document.getElementById('address-input');
  if (!input) return '';
  return input.value.trim().replace(/\s+/g, ' ');
}

function showAddressError(message) {
  const errorEl = document.getElementById('address-error');
  if (!errorEl) return;
  errorEl.textContent = message;
  errorEl.style.display = 'block';
}

function hideAddressError() {
  const errorEl = document.getElementById('address-error');
  if (!errorEl) return;
  errorEl.style.display = 'none';
}

function updateShareableHash() {
  if (!searchCenter) return;

  const address = getAddressInputValue();
  if (!address) return;

  const params = new URLSearchParams();
  params.set('address', address);
  params.set('r', String(selectedMiles));
  params.set('cat', getActiveCategoryHashIds().join(','));
  if (shareApproxLat != null && shareApproxLng != null) {
    params.set('approx', '1');
    params.set('lat', shareApproxLat.toFixed(6));
    params.set('lng', shareApproxLng.toFixed(6));
  }

  const hash = params.toString();
  if (window.location.hash.slice(1) === hash) return;

  const nextUrl = `${window.location.pathname}${window.location.search}#${hash}`;
  window.history.replaceState(null, '', nextUrl);
}

function setCopyLinkVisible(visible) {
  const utilityBtns = document.querySelector('.results-utility-btns');
  const copyBtn = document.getElementById('copy-link-btn');
  const printBtn = document.getElementById('print-btn');

  if (utilityBtns) utilityBtns.style.display = visible ? 'flex' : 'none';
  if (copyBtn) copyBtn.style.display = visible ? '' : 'none';
  if (printBtn) printBtn.style.display = visible ? '' : 'none';

  if (copyBtn) {
    copyBtn.textContent = visible ? 'Share this search' : 'Share this search';
    copyBtn.setAttribute('aria-label', 'Share this search');
    copyBtn.title = 'Copy a shareable link to this exact search';
  }
}

function printResourceList() {
  if (!searchCenter) return;

  const address = getAddressInputValue() || '';
  const today = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const header = document.createElement('div');
  header.id = 'print-header';
  header.innerHTML = `
    <h2>Food resources near ${escapeHtml(address)} · within ${selectedMiles} miles</h2>
    <p>Found via Provide · provide-nc.org · ${escapeHtml(today)}</p>
    <p>For help finding food resources, call 2-1-1</p>
  `;
  document.body.prepend(header);

  window.addEventListener(
    'afterprint',
    () => {
      document.getElementById('print-header')?.remove();
    },
    { once: true }
  );

  window.print();
}

async function bootEmbeddedPreview() {
  document.documentElement.classList.add('explorer-preview-embed');

  const addressInput = document.getElementById('address-input');
  if (addressInput) addressInput.value = '28202';

  setRadiusFromHash('5');
  await runSearchAt(CHARLOTTE_CENTER[0], CHARLOTTE_CENTER[1]);

  const foodToggle = document.getElementById('food-desert-toggle');
  const legend = document.getElementById('food-desert-legend');
  if (foodToggle) {
    foodToggle.checked = true;
    const label = getFoodDesertToggleLabel();
    if (label) label.textContent = 'Loading...';
    try {
      await renderFoodDesertOverlay();
    } finally {
      if (foodToggle.checked && label) {
        label.textContent = SCARCITY_TRACKER_LABEL;
      }
    }
    if (legend) {
      legend.classList.remove('hidden');
      legend.hidden = false;
    }
  }

  const transitToggleEl = document.getElementById('transit-toggle');
  if (transitToggleEl && searchCenter) {
    transitToggleEl.checked = true;
    await loadTransitOverlay();
    if (transitDataLoaded) {
      buildTransitLayers(searchCenter.lat, searchCenter.lng, selectedMiles);
    }
  }

  renderAll();
  if (radiusCircle) radiusCircle.bringToFront();
  if (homeMarker) homeMarker.bringToFront();

  window.setTimeout(() => map.invalidateSize(), 100);
  window.setTimeout(() => map.invalidateSize(), 500);
}

function restoreSearchFromHash() {
  const hash = window.location.hash.slice(1);
  if (!hash) return;

  const params = new URLSearchParams(hash);
  const address = params.get('address') || params.get('zip');
  if (!address) return;

  const addressInput = document.getElementById('address-input');
  if (addressInput) addressInput.value = address;

  const radius = params.get('r');
  if (radius) setRadiusFromHash(radius);

  const cats = params.get('cat');
  if (cats) applyCategoryFiltersFromHash(cats);

  const approxFlag = params.get('approx');
  const approxLatRaw = params.get('lat');
  const approxLngRaw = params.get('lng');

  if (approxFlag === '1' && approxLatRaw && approxLngRaw) {
    const approxLat = parseFloat(approxLatRaw);
    const approxLng = parseFloat(approxLngRaw);
    if (Number.isFinite(approxLat) && Number.isFinite(approxLng)) {
      shareApproxLat = approxLat;
      shareApproxLng = approxLng;
      runSearchAt(approxLat, approxLng, { showHomeMarker: true });
      return;
    }
  }

  shareApproxLat = null;
  shareApproxLng = null;
  doSearch();
}

async function reverseGeocodeZip(lat, lng) {
  try {
    if (!window.ProvideDataSources?.reverseGeocode) {
      return { zip: null, inNC: false };
    }
    const data = await window.ProvideDataSources.reverseGeocode(lat, lng);
    if (!data) return { zip: null, inNC: false };
    if (!data.inNC) return { zip: null, inNC: false };
    return { zip: data.zip || null, inNC: true };
  } catch {
    return { zip: null, inNC: false };
  }
}

async function handleMapClickToSearch(e) {
  if (!mapClickToSearchEnabled) return;
  const target = e.originalEvent?.target;
  if (
    target?.closest?.(
      '.leaflet-marker-pane, .leaflet-popup-pane, .leaflet-overlay-pane .leaflet-interactive, .home-marker-wrap'
    )
  ) {
    return;
  }

  const lat = e.latlng?.lat;
  const lng = e.latlng?.lng;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

  const addressInput = document.getElementById('address-input');
  if (!addressInput) return;

  if (!window.ProvideDataSources) {
    showResultsMessage('<p>Data layer failed to load. Refresh the page.</p>');
    return;
  }

  let zip = null;
  let inNC = true;
  try {
    const res = await reverseGeocodeZip(lat, lng);
    zip = res.zip;
    inNC = res.inNC;
  } catch {
    zip = null;
    inNC = true;
  }

  if (!inNC) {
    showAddressError(
      'This location is outside NC — please click on a North Carolina address or ZIP.'
    );
    return;
  }

  shareApproxLat = null;
  shareApproxLng = null;

  hideAddressError();
  if (zip) {
    addressInput.value = zip;
  } else {
    addressInput.value = 'Approx location';
    shareApproxLat = lat;
    shareApproxLng = lng;
  }

  const showHomeMarker = !isZipOnlyQuery(addressInput.value);
  syncSearchMapCenter(lat, lng);
  if (showHomeMarker) {
    setHomeMarker(lat, lng);
  } else {
    clearHomeMarker();
  }
  scheduleResourceLoad(lat, lng);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getTractFoodAccessShareRaw(properties) {
  if (properties.lalowi1share != null && properties.lalowi1share !== '') {
    return properties.lalowi1share;
  }
  if (properties.lapop1share != null && properties.lapop1share !== '') {
    return properties.lapop1share;
  }
  return null;
}

function getFoodDesertToggleLabel() {
  const toggle = document.getElementById('food-desert-toggle');
  if (!toggle) return null;
  return toggle.closest('.scarcity-toggle')?.querySelector('.food-desert-label') ?? null;
}

function getFoodDesertStyle(feature) {
  const { lalowi1share } = feature.properties;
  const fillColor = window.ProvideDataSources.getFoodDesertColor(lalowi1share);

  if (fillColor === null) {
    return {
      fill: true,
      fillColor: '#e5e7eb',
      fillOpacity: 0.3,
      weight: 0.3,
      color: '#94a3b8',
      opacity: 1,
    };
  }

  return {
    fill: true,
    fillColor,
    fillOpacity: 0.65,
    weight: 0.3,
    color: '#94a3b8',
    opacity: 1,
  };
}

function getFoodDesertOutlineStyle() {
  return {
    fillOpacity: 0,
    weight: 2.5,
    color: '#7f1d1d',
  };
}

function formatPovertyRate(p) {
  if (p.PovertyRate == null || p.PovertyRate === undefined) return 'N/A';
  const rate = window.ProvideDataSources.normalizeFoodAccessShare(p.PovertyRate);
  if (rate === null) return 'N/A';
  return `${(rate * 100).toFixed(0)}%`;
}

function getTractCountyLine(p) {
  const county = p.County || p.county;
  if (!county) return '';
  return `<span style="color:#999;font-size:11px;">${escapeHtml(county)} County</span><br/>`;
}

function buildTractTooltipHtml(p) {
  if (window.ProvideDataSources.getFoodDesertColor(p.lalowi1share) === null) {
    return `
      <div class="food-desert-tooltip-inner">
        <span style="color:#ccc;">Data is not available</span><br/>
        ${getTractCountyLine(p)}
      </div>
    `;
  }

  const share = window.ProvideDataSources.normalizeFoodAccessShare(
    getTractFoodAccessShareRaw(p)
  );
  if (share === null) return null;

  const pct = `${(share * 100).toFixed(0)}%`;
  const desertLine =
    p.LILATracts_1And10 === 1
      ? '<span style="color:#dc2626;font-weight:600;">⚠️ USDA-designated food desert</span><br/>'
      : '';

  return `
    <div class="food-desert-tooltip-inner">
      <strong style="color:#fff;">${pct}</strong>
      <span style="color:#ccc;"> of low-income residents have low food access</span><br/>
      ${desertLine}
      ${getTractCountyLine(p)}
    </div>
  `;
}

function buildTractPopupHtml(p) {
  const share = window.ProvideDataSources.normalizeFoodAccessShare(
    getTractFoodAccessShareRaw(p)
  );
  if (share === null) return null;

  const pct = `${(share * 100).toFixed(0)}%`;
  const desertLine =
    p.LILATracts_1And10 === 1
      ? '<p style="color:#dc2626;font-weight:600;margin:0 0 8px;">⚠️ USDA-designated food desert</p>'
      : '';
  const poverty = formatPovertyRate(p);
  const income = p.MedianFamilyIncome
    ? `$${Number(p.MedianFamilyIncome).toLocaleString()}`
    : 'N/A';
  const areaType = p.Urban === 1 ? 'Urban tract' : 'Rural tract';
  const countyLine = getTractCountyLine(p);

  return `
    <div style="font-family:sans-serif;font-size:12px;min-width:200px;line-height:1.6;">
      <p style="margin:0 0 8px;">
        <strong>${pct}</strong> of low-income residents have low food access
      </p>
      ${desertLine}
      ${countyLine}
      <span style="color:#666;font-size:11px;">${areaType}</span><br/>
      <hr style="border-color:#e5e7eb;margin:8px 0;"/>
      <span style="color:#666;">Poverty rate:</span>
      <strong>${poverty}</strong><br/>
      <span style="color:#666;">Median family income:</span>
      <strong>${income}</strong>
    </div>
  `;
}

function onEachTract(feature, layer) {
  const p = feature.properties;
  const tooltipHtml = buildTractTooltipHtml(p);
  if (!tooltipHtml) return;

  layer.bindTooltip(tooltipHtml, {
    sticky: true,
    opacity: 0.95,
    className: 'food-desert-tooltip',
  });

  const popupHtml = buildTractPopupHtml(p);
  if (popupHtml) {
    layer.bindPopup(popupHtml);
  }
}

async function renderFoodDesertOverlay() {
  if (!foodDesertData) {
    try {
      const res = await fetch('data/nc-food-desert.geojson');
      if (!res.ok) throw new Error('Failed to load food desert data');
      foodDesertData = await res.json();
    } catch (err) {
      console.error('Food desert overlay error:', err);
      showFoodDesertError();
      return;
    }
  }

  removeFoodDesertOverlay();

  const fillLayer = L.geoJSON(foodDesertData, {
    style: getFoodDesertStyle,
    onEachFeature: onEachTract,
  });

  const desertFeatures = foodDesertData.features.filter(
    (feature) => feature.properties.LILATracts_1And10 === 1
  );

  const outlineLayer = L.geoJSON(
    { type: 'FeatureCollection', features: desertFeatures },
    {
      style: getFoodDesertOutlineStyle,
      interactive: false,
    }
  );

  foodDesertLayer = L.layerGroup();
  fillLayer.addTo(foodDesertLayer);
  outlineLayer.addTo(foodDesertLayer);
  foodDesertLayer.addTo(map);
  foodDesertLayer.bringToBack();
  if (radiusCircle && map.hasLayer(radiusCircle)) {
    radiusCircle.bringToFront();
  }
}

function removeFoodDesertOverlay() {
  if (foodDesertLayer) {
    map.removeLayer(foodDesertLayer);
    foodDesertLayer = null;
  }
}

function shouldShowTransitOverlayUi(options) {
  if (options && options.silent) return false;
  return Boolean(document.getElementById('transit-toggle')?.checked);
}

function haversineDistance(centerLat, centerLng, lat, lng) {
  const R = 3958.8;
  const dLat = (lat - centerLat) * Math.PI / 180;
  const dLon = (lng - centerLng) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(centerLat * Math.PI / 180) * Math.cos(lat * Math.PI / 180) *
    Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function routeIntersectsRadius(routeFeature, centerLat, centerLng, radiusMi) {
  return routeFeature.geometry.coordinates.some(([lng, lat]) => {
    return haversineDistance(centerLat, centerLng, lat, lng) <= radiusMi;
  });
}

function stopInRadius(stopFeature, centerLat, centerLng, radiusMi) {
  const [lng, lat] = stopFeature.geometry.coordinates;
  return haversineDistance(centerLat, centerLng, lat, lng) <= radiusMi;
}

function showTransitNoSearchMessage() {
  const msgEl = document.getElementById('transit-no-search-msg');
  if (!msgEl) return;
  msgEl.style.display = 'inline';
  setTimeout(() => {
    msgEl.style.display = 'none';
  }, 3000);
}

function buildTransitLayers(centerLat, centerLng, radiusMi) {
  if (transitLayer) {
    map.removeLayer(transitLayer);
    transitLayer = null;
  }
  if (transitStopLayer) {
    map.removeLayer(transitStopLayer);
    transitStopLayer = null;
  }

  const routesInRadius = transitRouteFeatures.filter((feature) =>
    routeIntersectsRadius(feature, centerLat, centerLng, radiusMi)
  );
  const stopsInRadius = transitStopFeatures.filter((feature) =>
    stopInRadius(feature, centerLat, centerLng, radiusMi)
  );

  transitLayer = L.layerGroup();
  routesInRadius.forEach((feature) => {
    const color = feature.properties.color || '#6B7280';
    const latlngs = feature.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const line = L.polyline(latlngs, { color, weight: 2.5, opacity: 0.75 });
    const routeName = escapeHtml(
      `${feature.properties.route_short_name || ''} ${feature.properties.route_long_name || ''}`.trim()
    );
    const agencyName = escapeHtml(feature.properties.agency_name || '');
    line.bindPopup(
      `<strong>${routeName}</strong><br>` +
      `<span style="color:#666;font-size:12px">${agencyName}</span>`
    );
    transitLayer.addLayer(line);
  });

  transitStopLayer = L.layerGroup();
  stopsInRadius.forEach((feature) => {
    const [lng, lat] = feature.geometry.coordinates;
    const marker = L.circleMarker([lat, lng], {
      radius: 4,
      fillColor: '#ffffff',
      fillOpacity: 1,
      color: '#555555',
      weight: 1.5,
    });
    marker.bindPopup(
      `<strong>${escapeHtml(feature.properties.stop_name)}</strong><br>` +
      '<span style="color:#666;font-size:12px">Bus stop</span>'
    );
    transitStopLayer.addLayer(marker);
  });

  if (document.getElementById('transit-toggle')?.checked) {
    transitLayer.addTo(map);
  }
  updateTransitStopVisibility();
}

function refreshTransitLayers() {
  if (!transitDataLoaded) return;
  if (!document.getElementById('transit-toggle')?.checked) return;
  if (!searchCenter) return;

  buildTransitLayers(searchCenter.lat, searchCenter.lng, selectedMiles);
}

async function loadTransitOverlay(options = {}) {
  if (transitDataLoaded) return;
  if (!transitLoadPromise) {
    transitLoadPromise = loadTransitOverlayWork(options).finally(() => {
      transitLoadPromise = null;
    });
  }
  return transitLoadPromise;
}

async function loadTransitOverlayWork(options = {}) {
  const showUi = shouldShowTransitOverlayUi(options);
  const loadingEl = document.getElementById('transit-loading');
  const errorEl = document.getElementById('transit-error');

  if (showUi && loadingEl) loadingEl.style.display = 'inline';
  if (showUi && errorEl) errorEl.style.display = 'none';

  const geojson = await window.ProvideDataSources.loadTransitData();

  const toggleChecked = Boolean(document.getElementById('transit-toggle')?.checked);
  if (loadingEl) loadingEl.style.display = 'none';

  if (!geojson) {
    if (toggleChecked && errorEl) errorEl.style.display = 'inline';
    return;
  }

  transitDataLoaded = true;

  transitRouteFeatures = geojson.features.filter((f) => f.properties.layer === 'route');
  transitStopFeatures = geojson.features.filter((f) => f.properties.layer === 'stop');

  refreshTransitLayers();
}

function updateTransitStopVisibility() {
  if (!transitDataLoaded || !transitStopLayer) return;
  const zoom = map.getZoom();
  const toggleOn = document.getElementById('transit-toggle')?.checked;
  if (toggleOn && zoom >= 13) {
    if (!map.hasLayer(transitStopLayer)) transitStopLayer.addTo(map);
  } else if (map.hasLayer(transitStopLayer)) {
    map.removeLayer(transitStopLayer);
  }
}

function appendTransitPopupBlock(popupHtml, lat, lng) {
  const nearestStop = window.ProvideDataSources.getNearestStop(
    lat,
    lng,
    transitStopFeatures
  );
  if (!nearestStop) return popupHtml;

  return `${popupHtml}
      <div class="popup-transit">
        🚌 <strong>${escapeHtml(nearestStop.stop_name)}</strong>
        &mdash; ${nearestStop.distance_mi} mi &middot; ~${nearestStop.walk_min} min walk
      </div>`;
}

function showFoodDesertError() {
  const toggle = document.getElementById('food-desert-toggle');
  if (toggle) {
    toggle.checked = false;
    const label = getFoodDesertToggleLabel();
    if (label) {
      label.textContent = `${SCARCITY_TRACKER_LABEL} (unavailable)`;
    }
  }
  const legend = document.getElementById('food-desert-legend');
  if (legend) {
    legend.classList.add('hidden');
    legend.hidden = true;
  }
}

function buildWicPopupHtml(resource) {
  const name = escapeHtml(resource.name);
  const address = escapeHtml(resource.address);
  const phone = resource.phone ? escapeHtml(resource.phone) : '';
  const sourceChip = resource.source
    ? `<div style="margin-top:10px;"><span class="popup-source-chip">Source: ${escapeHtml(resource.source)}</span></div>`
    : '';
  const telHref = resource.phone
    ? `tel:${String(resource.phone).replace(/[^\d+]/g, '')}`
    : '';

  let popupHtml = `
    <div style="font-family: sans-serif; min-width: 180px;">
      <strong style="font-size: 13px;">${name}</strong><br/>
      <span style="font-size: 12px; color: #666;">${address}</span><br/><br/>

      <div style="
        background: #fef3c7;
        border: 1px solid #f59e0b;
        border-radius: 4px;
        padding: 5px 8px;
        font-size: 11px;
        color: #92400e;
        margin-bottom: 8px;
      ">
        📞 <strong>Appointment required</strong><br/>
        Call before visiting · Walk-ins not accepted
      </div>

      ${phone ? `
      <a href="${telHref}" style="
        display: block;
        font-size: 12px;
        color: #a855f7;
        margin-bottom: 6px;
        text-decoration: none;
      ">📱 ${phone}</a>` : ''}

      <a href="https://www.google.com/maps/dir/?api=1&destination=${resource.lat},${resource.lng}"
         target="_blank"
         rel="noopener noreferrer"
         style="font-size: 12px; color: #a855f7; text-decoration: none;">
        Get Directions →
      </a>
      ${sourceChip}
    </div>
  `;

  return appendTransitPopupBlock(popupHtml, resource.lat, resource.lng);
}

function buildSnapStoreTypeBlock(resource) {
  const storeType = resource.storeType;
  if (!storeType) return '';

  const category = window.ProvideDataSources.getSnapStoreCategory(storeType);
  if (category === 'grocery') {
    return '<span class="store-type-badge store-type-grocery">🛒 Grocery Store</span>';
  }
  if (category === 'convenience') {
    return `
      <span class="store-type-badge store-type-convenience">⚠️ Convenience Store</span>
      <p class="store-type-warning">
        Limited grocery selection — may not carry fresh produce or staple foods.
        Consider calling ahead before traveling.
      </p>
    `;
  }
  return '';
}

function isSnapGroceryOnlyFilterActive() {
  const el = document.getElementById('snap-grocery-only');
  return Boolean(el && el.checked);
}

function resourcePassesMapFilters(resource, activeFilterIds) {
  // Guard: never plot null-coord / needsGeocode rows (toFixed would throw).
  if (!Number.isFinite(resource?.lat) || !Number.isFinite(resource?.lng)) {
    return false;
  }
  const filterId = getResourceFilterId(resource);
  if (!activeFilterIds.includes(filterId)) return false;
  if (
    resource.category === 'snap' &&
    isSnapGroceryOnlyFilterActive() &&
    window.ProvideDataSources.getSnapStoreCategory(resource.storeType || '') !==
      'grocery'
  ) {
    return false;
  }
  return true;
}

function buildPopupHtml(resource) {
  if (resource.category === 'wic') {
    return buildWicPopupHtml(resource);
  }

  const name = escapeHtml(resource.name);
  const address = escapeHtml(resource.address);
  const hoursLine = resource.hours
    ? `<div style="font-size: 12px; color: #666; margin-top:6px;">Hours: ${escapeHtml(
        resource.hours
      )}</div>`
    : '';
  const sourceChip = resource.source
    ? `<div style="margin-top:10px;"><span class="popup-source-chip">Source: ${escapeHtml(resource.source)}</span></div>`
    : '';
  const snapStoreTypeBlock =
    resource.category === 'snap' ? buildSnapStoreTypeBlock(resource) : '';
  let popupHtml = `
    <div style="font-family: sans-serif; min-width: 160px;">
      <strong style="font-size: 13px;">${name}</strong><br/>
      ${snapStoreTypeBlock}
      <span style="font-size: 12px; color: #666;">${address}</span><br/>
      ${hoursLine}
      <br/>
      <a href="https://www.google.com/maps/dir/?api=1&destination=${resource.lat},${resource.lng}"
         target="_blank"
         rel="noopener noreferrer"
         style="font-size: 12px; color: #22c55e; text-decoration: none;">
        Get Directions →
      </a>
      ${sourceChip}
    </div>
  `;

  return appendTransitPopupBlock(popupHtml, resource.lat, resource.lng);
}

// ─── Search ───────────────────────────────────────────────────
async function runSearchAt(lat, lng, options = {}) {
  hideAddressError();

  if (options.showHomeMarker) {
    setHomeMarker(lat, lng);
  } else {
    clearHomeMarker();
  }

  syncSearchMapCenter(lat, lng);
  map.setView([lat, lng], 13);
  map.invalidateSize();
  await loadResourcesAt(lat, lng);
}

async function doSearch() {
  const addressInput = getAddressInputValue();

  if (!addressInput) {
    setCopyLinkVisible(false);
    showAddressError('Please enter an address or ZIP code.');
    return;
  }

  shareApproxLat = null;
  shareApproxLng = null;

  if (!window.ProvideDataSources) {
    showResultsMessage('<p>Data layer failed to load. Refresh the page.</p>');
    return;
  }

  let geocoded;
  try {
    geocoded = await window.ProvideDataSources.geocodeAddress(addressInput);
  } catch {
    geocoded = null;
  }

  if (!geocoded) {
    searchGeneration += 1;
    setLoading(false);
    setCopyLinkVisible(false);
    clearHomeMarker();
    showResultsMessage(buildResultsEmptyHtml('Address not found', 'Check the spelling or try a nearby ZIP code.'), {
      hideStats: true,
    });
    if (radiusCircle) {
      map.removeLayer(radiusCircle);
      radiusCircle = null;
    }
    searchCenter = null;
    allResources = [];
    applyStatsCounts(countResourcesByCategory([]));
    notifyMobileResultsAvailability(true);
    return;
  }

  if (!geocoded.inNC) {
    showAddressError(
      'This address is outside NC — please enter a North Carolina address or ZIP code.'
    );
    return;
  }

  await runSearchAt(geocoded.lat, geocoded.lng, {
    showHomeMarker: !isZipOnlyQuery(addressInput),
  });
}

function isZipOnlyQuery(query) {
  return /^\d{5}$/.test(query);
}

function createHomeMarkerIcon() {
  return L.divIcon({
    className: 'home-marker-wrap',
    html: `
      <div class="home-marker" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M4 10.5L12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5z" fill="currentColor"/>
        </svg>
      </div>
    `,
    iconSize: [34, 34],
    iconAnchor: [17, 34],
  });
}

function clearHomeMarker() {
  if (homeMarker) {
    map.removeLayer(homeMarker);
    homeMarker = null;
  }
}

function setHomeMarker(lat, lng) {
  clearHomeMarker();
  homeMarker = L.marker([lat, lng], {
    icon: createHomeMarkerIcon(),
    zIndexOffset: 1000,
  });
  homeMarker.addTo(map);
  homeMarker.on('add', () => {
    const el = homeMarker.getElement && homeMarker.getElement();
    if (!el) return;
    el.setAttribute('aria-label', 'Search location');
    el.setAttribute('role', 'img');
    el.setAttribute('tabindex', '-1');
  });
}

function clearMarkers() {
  markersLayer.forEach((marker) => map.removeLayer(marker));
  markersLayer = [];
}

function drawRadiusCircle(lat, lng, radiusMiles) {
  const radiusMeters = radiusMiles * 1609.34;

  if (radiusCircle) {
    radiusCircle.setLatLng([lat, lng]);
    radiusCircle.setRadius(radiusMeters);
    if (!map.hasLayer(radiusCircle)) {
      radiusCircle.addTo(map);
    }
    return;
  }

  radiusCircle = L.circle([lat, lng], {
    radius: radiusMeters,
    color: '#4ade80',
    fillOpacity: 0.05,
    weight: 1.5,
  }).addTo(map);
}

function syncSearchMapCenter(lat, lng) {
  searchCenter = { lat, lng };
  drawRadiusCircle(lat, lng, selectedMiles);
  if (homeMarker) {
    homeMarker.setLatLng([lat, lng]);
  }
}

function scheduleResourceLoad(lat, lng) {
  window.clearTimeout(resourceLoadTimer);
  resourceLoadTimer = window.setTimeout(() => {
    loadResourcesAt(lat, lng);
  }, 200);
}

const WALK_MIN_PER_MILE = 20; // ~3 mph
const BUS_MPH_EST = 12; // heuristic "on-bus" time

function getResourceTravelKey(resource) {
  const name = (resource.name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  return `${resource.category}|${name}|${resource.lat.toFixed(5)}|${resource.lng.toFixed(5)}`;
}

function getResourceDomKey(resource) {
  const travelKey = getResourceTravelKey(resource);
  return travelKey.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function estimateWalkingMinutes(centerLat, centerLng, resource) {
  const miles = haversineDistance(centerLat, centerLng, resource.lat, resource.lng);
  return miles * WALK_MIN_PER_MILE;
}

function getRouteIdIntersection(idsA, idsB) {
  if (!Array.isArray(idsA) || !Array.isArray(idsB)) return [];
  if (!idsA.length || !idsB.length) return [];
  const setA = new Set(idsA);
  return idsB.filter((id) => setA.has(id));
}

function getNearestStopCached(lat, lng, cache) {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  if (cache.has(key)) return cache.get(key);
  const stop = window.ProvideDataSources.getNearestStop(
    lat,
    lng,
    transitStopFeatures
  );
  cache.set(key, stop);
  return stop;
}

function escapeValueForHtml(text) {
  return escapeHtml(text == null ? '' : String(text));
}

function showDetailPanelForResource(resource, marker) {
  if (!resource) return;

  const detailPanel = document.getElementById('detail-panel');
  const detailTypeBadge = document.getElementById('detail-type-badge');
  const detailName = document.getElementById('detail-name');
  const detailAddress = document.getElementById('detail-address');
  const detailMeta = document.getElementById('detail-meta');
  const detailActions = document.getElementById('detail-actions');
  if (!detailPanel || !detailTypeBadge || !detailName || !detailAddress || !detailMeta || !detailActions) {
    return;
  }

  if (marker) {
    map.setView([resource.lat, resource.lng], 15);
  }

  // Active state for whichever card matches this resource.
  document.querySelectorAll('.result-card.active').forEach((el) => {
    el.classList.remove('active');
  });
  const domKey = getResourceDomKey(resource);
  const matchingCard = document.querySelector(
    `.result-card[data-resource-key="${domKey}"]`
  );
  if (matchingCard) matchingCard.classList.add('active');

  const availability = classifyResourceAvailability(resource);
  const filterId = getResourceFilterId(resource);
  const badgeColor = availability.markerMode === 'seasonal_inactive'
    ? '#9ca3af'
    : (colors[filterId] || colors[resource.category]);
  detailTypeBadge.textContent = availability.seasonLabel || getResourceDisplayLabel(resource);
  detailTypeBadge.style.display = 'inline-block';
  detailTypeBadge.style.padding = '4px 10px';
  detailTypeBadge.style.borderRadius = '999px';
  if (badgeColor) {
    detailTypeBadge.style.background = `${badgeColor}22`;
    detailTypeBadge.style.color = badgeColor;
    detailTypeBadge.style.border = `1px solid ${badgeColor}55`;
  } else {
    detailTypeBadge.style.background = 'transparent';
    detailTypeBadge.style.border = '1px solid rgba(148,163,184,0.4)';
    detailTypeBadge.style.color = 'var(--text)';
  }

  detailName.textContent = resource.name || '';
  detailAddress.textContent = resource.address || '';

  const travelKey = getResourceTravelKey(resource);
  const travel = resourceTravelCache.get(travelKey);

  const metaRow = (key, valHtml) => `
    <div class="detail-meta-row">
      <span class="detail-meta-key">${escapeValueForHtml(key)}</span>
      <span class="detail-meta-val">${valHtml}</span>
    </div>
  `;

  const phone = resource.phone ? String(resource.phone).trim() : '';
  const hours = resource.hours ? String(resource.hours).trim() : '';
  const snapStoreType = resource.storeType ? String(resource.storeType).trim() : '';

  const phoneHtml = phone
    ? `<a href="tel:${String(phone).replace(/[^\d+]/g, '')}" style="color: var(--leaf); text-decoration: none;">${escapeValueForHtml(
        phone
      )}</a>`
    : '';

  const snapTypeHtml = snapStoreType
    ? (() => {
        const storeCategory = window.ProvideDataSources.getSnapStoreCategory(
          snapStoreType
        );
        const label =
          storeCategory === 'grocery'
            ? 'Grocery Store'
            : storeCategory === 'convenience'
              ? 'Convenience Store'
              : 'SNAP Store';
        return `${escapeValueForHtml(snapStoreType)} · ${label}`;
      })()
    : '';

  let transitHtml = '';
  if (travel?.centerNearestStop && travel?.stopToResource) {
    transitHtml = `${metaRow(
      'Nearest stop (you)',
      `${escapeValueForHtml(travel.centerNearestStop.stop_name)} · ~${travel.centerNearestStop.walk_min} min walk`
    )}${metaRow(
      'Nearest stop (site)',
      `${escapeValueForHtml(travel.stopToResource.stop_name)} · ~${travel.stopToResource.walk_min} min walk`
    )}`;
  } else {
    transitHtml = metaRow(
      'Nearest bus stop',
      transitDataLoaded ? 'Unavailable nearby' : 'Transit data not loaded'
    );
  }

  const sourceHtml = resource.source
    ? `<span class="source-chip">${escapeValueForHtml(resource.source)}</span>`
    : '';

  const metaParts = [];
  if (phoneHtml) metaParts.push(metaRow('Phone', phoneHtml));
  if (hours) metaParts.push(metaRow('Hours', escapeValueForHtml(hours).replace(/\n/g, '<br/>')));
  if (snapTypeHtml) metaParts.push(metaRow('SNAP type', snapTypeHtml));
  metaParts.push(transitHtml);
  if (sourceHtml) metaParts.push(metaRow('Source', sourceHtml));
  detailMeta.innerHTML = metaParts.join('');

  // Actions
  detailActions.innerHTML = '';

  const origin = searchCenter ? `${searchCenter.lat},${searchCenter.lng}` : '';
  const directionsHref = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
    origin
  )}&destination=${resource.lat},${resource.lng}`;

  const directionsLink = document.createElement('a');
  directionsLink.className = 'detail-btn detail-btn--primary';
  directionsLink.href = directionsHref;
  directionsLink.target = '_blank';
  directionsLink.rel = 'noopener noreferrer';
  directionsLink.innerHTML =
    '<svg class="detail-btn-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h12M13 6l6 6-6 6" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Get directions</span>';
  detailActions.appendChild(directionsLink);

  const secondaryRow = document.createElement('div');
  secondaryRow.className = 'detail-actions-secondary';

  const callBtn = document.createElement('button');
  callBtn.className = 'detail-btn detail-btn--ghost';
  callBtn.type = 'button';
  callBtn.innerHTML =
    '<svg class="detail-btn-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M22 16.92v2.1a2 2 0 01-2.18 2 19.8 19.8 0 01-8.63-3.07 19.5 19.5 0 01-6-6A19.8 19.8 0 013 5.18 2 2 0 015 3h2.09a2 2 0 012 1.72c.12.9.33 1.78.62 2.63a2 2 0 01-.45 2.11L8.09 10.9a16 16 0 006 6l1.44-1.17a2 2 0 012.11-.45c.85.29 1.73.5 2.63.62a2 2 0 011.73 2.02z" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Call</span>';
  if (phone) {
    callBtn.addEventListener('click', () => {
      window.location.href = `tel:${String(phone).replace(/[^\d+]/g, '')}`;
    });
  } else {
    callBtn.disabled = true;
    callBtn.title = 'Phone number unavailable';
  }
  secondaryRow.appendChild(callBtn);

  const copyBtn = document.createElement('button');
  copyBtn.className = 'detail-btn detail-btn--ghost';
  copyBtn.type = 'button';
  const copyLabel = document.createElement('span');
  copyLabel.textContent = 'Copy address';
  copyBtn.innerHTML =
    '<svg class="detail-btn-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" stroke-width="1.75"/><path d="M5 15V5a2 2 0 012-2h10" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  copyBtn.appendChild(copyLabel);
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(resource.address || '');
      copyLabel.textContent = 'Copied';
      setTimeout(() => {
        copyLabel.textContent = 'Copy address';
      }, 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = resource.address || '';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        copyLabel.textContent = 'Copied';
      } catch {
        copyLabel.textContent = 'Copy failed';
      } finally {
        ta.remove();
        setTimeout(() => {
          copyLabel.textContent = 'Copy address';
        }, 2000);
      }
    }
  });
  secondaryRow.appendChild(copyBtn);
  detailActions.appendChild(secondaryRow);

  detailPanel.classList.remove('hidden');
  detailPanel.classList.add('detail-sheet-open');

  // Focus trap / keyboard close
  try {
    detailPanel.dataset.open = 'true';
    const closeBtn = document.getElementById('detail-close');
    if (closeBtn) closeBtn.focus();
  } catch {
    /* noop */
  }
}

function renderMarkers(activeFilterIds) {
  clearMarkers();
  const visible = [];
  resourceTravelCache = new Map();

  const centerNearestStop =
    transitDataLoaded && transitStopFeatures.length && searchCenter
      ? window.ProvideDataSources.getNearestStop(
          searchCenter.lat,
          searchCenter.lng,
          transitStopFeatures
        )
      : null;

  const stopCache = new Map();
  // Season gate: every site is classified with isInSeason via classifySiteAvailability
  // before being treated as currently available (app.js renderMarkers).
  const today = window.ProvideDataSources.getMapToday();

  allResources.forEach((resource) => {
    if (!resourcePassesMapFilters(resource, activeFilterIds)) return;

    const availability = classifyResourceAvailability(resource, today);

    const travelKey = getResourceTravelKey(resource);
    const walkMin = searchCenter
      ? estimateWalkingMinutes(searchCenter.lat, searchCenter.lng, resource)
      : Infinity;

    let bestMode = 'Walk';
    let bestTimeMin = walkMin;
    let centerNearestStopForResource = null;
    let stopToResource = null;
    let commonRouteIds = [];

    if (centerNearestStop) {
      centerNearestStopForResource = centerNearestStop;
      stopToResource = getNearestStopCached(
        resource.lat,
        resource.lng,
        stopCache
      );
      commonRouteIds = getRouteIdIntersection(
        centerNearestStop.route_ids,
        stopToResource?.route_ids
      );

      if (commonRouteIds.length) {
        const directMi = haversineDistance(
          searchCenter.lat,
          searchCenter.lng,
          resource.lat,
          resource.lng
        );
        const busRideMin = (directMi / BUS_MPH_EST) * 60;
        const busTotalMin =
          centerNearestStop.walk_min +
          (stopToResource?.walk_min ?? 0) +
          busRideMin;

        if (busTotalMin < walkMin) {
          bestMode = 'Bus';
          bestTimeMin = busTotalMin;
        }
      }
    }

    const fillColor = getResourceMarkerColor(resource, availability);
    const marker = L.circleMarker([resource.lat, resource.lng], {
      radius: resource.cepStatus ? 6 : 8,
      fillColor,
      color: '#ffffff',
      weight: 2,
      opacity: availability.markerMode === 'seasonal_inactive' ? 0.75 : 1,
      fillOpacity: availability.markerMode === 'seasonal_inactive' ? 0.45 : 0.95,
    });

    marker.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      if (e.originalEvent) {
        L.DomEvent.stopPropagation(e.originalEvent);
        L.DomEvent.preventDefault(e.originalEvent);
      }
      showDetailPanelForResource(resource, marker);
    });
    marker.on('add', () => {
      const el = marker.getElement && marker.getElement();
      if (!el) return;
      const seasonNote = availability.seasonLabel
        ? ` ${availability.seasonLabel}.`
        : '';
      el.setAttribute(
        'aria-label',
        `${resource.name}. ${getResourceDisplayLabel(resource)}.${seasonNote}`
      );
      el.setAttribute('role', 'img');
      el.setAttribute('tabindex', '-1');
    });
    marker.addTo(map);
    markersLayer.push(marker);

    resourceTravelCache.set(travelKey, {
      bestMode,
      bestTimeMin,
      walkMin,
      centerNearestStop: centerNearestStopForResource,
      stopToResource,
      commonRouteIds,
    });

    visible.push({
      resource,
      marker,
      bestMode,
      bestTimeMin,
      availability,
    });
  });

  if (foodDesertLayer) foodDesertLayer.bringToBack();
  if (homeMarker) homeMarker.bringToFront();

  visible.sort((a, b) => a.bestTimeMin - b.bestTimeMin);
  return visible;
}

function buildResultsLoadingHtml() {
  return `
    <div class="results-state results-loading-state" role="status" aria-live="polite">
      <div class="results-state-spinner" aria-hidden="true"></div>
      <p class="results-state-title">Searching nearby resources…</p>
      <p class="results-state-hint">This may take a moment while we load SNAP, pantry, meal, and WIC locations.</p>
    </div>
  `;
}

function buildResultsEmptyHtml(message, hint) {
  return `
    <div class="results-state results-empty-state">
      <div class="results-state-icon" aria-hidden="true">◎</div>
      <p class="results-state-title">${message}</p>
      <p class="results-state-hint">${hint}</p>
    </div>
  `;
}

function notifyMobileResultsAvailability(hasSearch) {
  if (window.ProvideExplorerMobile?.setShowResultsVisible) {
    window.ProvideExplorerMobile.setShowResultsVisible(Boolean(hasSearch && searchCenter));
  }
}

const LIMITED_FOOD_RESULTS_HTML = `
  <div style="
    background: #1a1a1a;
    border: 1px solid #333;
    border-radius: 6px;
    padding: 12px;
    font-size: 12px;
    color: #999;
    margin-top: 8px;
  ">
    <strong style="color: #fff;">Limited results in this area</strong><br/>
    Call <strong style="color: #22c55e;">2-1-1</strong> or visit
    <a href="https://nc211.org" target="_blank" rel="noopener noreferrer" style="color: #22c55e;">nc211.org</a>
    for additional local food resources.
  </div>
`;

function appendLimitedFoodResultsNotice() {
  const list = document.getElementById('results-list');
  if (!list) return;

  const foodPantryResults = allResources.filter((r) => r.category === 'food_bank');
  if (foodPantryResults.length > 0 || !searchCenter) return;

  if (list.querySelector('[data-limited-food-notice]')) return;

  const notice = document.createElement('div');
  notice.setAttribute('data-limited-food-notice', '');
  notice.innerHTML = LIMITED_FOOD_RESULTS_HTML;
  list.appendChild(notice);
}

function setSearchStatus(html) {
  const status = document.getElementById('search-status');
  if (!status) return;

  if (html) {
    status.innerHTML = html;
    status.hidden = false;
  } else {
    status.innerHTML = '';
    status.hidden = true;
  }
}

function setResultsCountSearching() {
  const countEl = document.getElementById('results-count');
  if (countEl) countEl.textContent = 'Searching…';
  showResultsMessage(buildResultsLoadingHtml(), { hideStats: true, isLoading: true });
}

function showResultsMessage(html, options = {}) {
  const hideStats = options.hideStats !== false;
  const isLoading = options.isLoading === true;
  const list = document.getElementById('results-list');
  const statsBar = document.getElementById('stats-bar');

  notifyMobileResultsAvailability(false);

  if (!list) {
    setSearchStatus(html);
    if (hideStats && statsBar) statsBar.classList.add('hidden');
    return;
  }

  const placeholder = document.getElementById('results-placeholder');
  if (!placeholder) {
    setSearchStatus(html);
    return;
  }
  placeholder.innerHTML = html;
  placeholder.style.display = 'block';
  placeholder.classList.toggle('is-loading', isLoading);
  list.innerHTML = '';
  list.appendChild(placeholder);
  document.getElementById('results-count').textContent = isLoading ? 'Searching…' : '—';
  if (hideStats && statsBar) statsBar.classList.add('hidden');
  appendLimitedFoodResultsNotice();
}

function renderResultsPanel(visibleEntries) {
  const list = document.getElementById('results-list');
  if (!list) {
    setSearchStatus('');
    return;
  }

  const placeholder = document.getElementById('results-placeholder');
  const visibleResources = visibleEntries.map((entry) => entry.resource);

  document.getElementById('results-count').textContent =
    `Showing ${visibleResources.length} locations`;

  if (!visibleResources.length) {
    const emptyMsg = allResources.length
      ? 'No resources match the selected filters'
      : 'No results found in this area';
    const emptyHint = allResources.length
      ? 'Try enabling more resource types in Filters.'
      : 'Try expanding your radius or searching a nearby ZIP code.';
    showResultsMessage(buildResultsEmptyHtml(emptyMsg, emptyHint), {
      hideStats: allResources.length === 0,
    });
    notifyMobileResultsAvailability(true);
    return;
  }

  notifyMobileResultsAvailability(true);

  setSearchStatus('');
  if (placeholder) placeholder.style.display = 'none';
  list.innerHTML = '';

  const fragment = document.createDocumentFragment();

  visibleEntries.forEach(({ resource, marker, bestMode, availability }) => {
    const cardClass =
      CARD_CLASS_MAP[getResourceFilterId(resource)] ||
      CARD_CLASS_MAP[resource.category] ||
      'foodbank';
    const card = document.createElement('div');
    card.className = `result-card ${cardClass}${
      availability?.markerMode === 'seasonal_inactive' ? ' seasonal-inactive' : ''
    }`;
    card.dataset.resourceKey = getResourceDomKey(resource);
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    const displayLabel = getResourceDisplayLabel(resource);
    card.setAttribute(
      'aria-label',
      `${resource.name}. ${displayLabel}. ${bestMode === 'Bus' ? 'Best by bus.' : 'Best by walking.'}${
        availability?.seasonLabel ? ` ${availability.seasonLabel}.` : ''
      } Activate for details.`
    );
    const badgeColor = getResourceMarkerColor(resource, availability);
    const bestLabel = bestMode === 'Bus' ? 'Best: Bus' : 'Best: Walk';
    const seasonBadge = availability?.seasonLabel
      ? `<span class="result-badge seasonal-badge">${escapeHtml(
          availability.seasonLabel
        )}</span>`
      : '';
    card.innerHTML = `
      <div class="result-name">${escapeHtml(resource.name)}</div>
      <div class="result-address">${escapeHtml(resource.address)}</div>
      <div class="result-meta">
        <span class="result-badge" style="background: ${badgeColor}22; color: ${badgeColor};">
          ${escapeHtml(displayLabel)}
        </span>
        ${seasonBadge}
        <span class="result-dist">${bestLabel}</span>
      </div>
    `;
    card.addEventListener('click', () => {
      showDetailPanelForResource(resource, marker);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        showDetailPanelForResource(resource, marker);
      }
    });
    fragment.appendChild(card);
  });

  list.appendChild(fragment);
  appendLimitedFoodResultsNotice();
  notifyMobileResultsAvailability(true);
}

function countResourcesByCategory(resources) {
  const counts = {
    snap: 0,
    food_bank: 0,
    free_meals_all_ages: 0,
    free_meals_under_18: 0,
    cep: 0,
    wic: 0,
  };
  const today = window.ProvideDataSources.getMapToday();
  resources.forEach((r) => {
    const availability = classifyResourceAvailability(r, today);
    // Out-of-season sites are not counted as currently available food access.
    if (!availability.currentlyAvailable) return;
    const filterId = getResourceFilterId(r);
    if (counts[filterId] !== undefined) counts[filterId]++;
  });
  return counts;
}

function applyStatsCounts(counts) {
  document.querySelector('#stat-snap .stat-num').textContent = counts.snap;
  document.querySelector('#stat-foodbank .stat-num').textContent = counts.food_bank;
  document.querySelector('#stat-meal-all .stat-num').textContent =
    counts.free_meals_all_ages;
  document.querySelector('#stat-meal-under18 .stat-num').textContent =
    counts.free_meals_under_18;
  const cepStat = document.querySelector('#stat-cep .stat-num');
  if (cepStat) cepStat.textContent = counts.cep;
  document.querySelector('#stat-wic .stat-num').textContent = counts.wic;
}

function updateStatsBar() {
  const activeFilterIds = getActiveFilterIds();
  const matching = allResources.filter((r) =>
    resourcePassesMapFilters(r, activeFilterIds)
  );
  applyStatsCounts(countResourcesByCategory(matching));

  const statsBar = document.getElementById('stats-bar');
  if (searchCenter && allResources.length > 0) {
    statsBar.classList.remove('hidden');
  }
}

function renderAll() {
  if (searchCenter && radiusCircle) {
    radiusCircle.addTo(map);
  }

  updateStatsBar();

  const activeFilterIds = getActiveFilterIds();
  const visibleEntries = renderMarkers(activeFilterIds);
  renderResultsPanel(visibleEntries);

  if (searchCenter) {
    updateShareableHash();
    setCopyLinkVisible(true);
  }

  refreshTransitLayers();
}

async function loadResourcesAt(lat, lng) {
  const generation = ++searchGeneration;

  searchCenter = { lat, lng };
  setLoading(true);
  setResultsCountSearching();
  document.getElementById('detail-panel')?.classList.add('hidden');

  try {
    if (!window.ProvideDataSources?.fetchAllResources) {
      throw new Error('ProvideDataSources unavailable');
    }

    const result = await window.ProvideDataSources.fetchAllResources(
      lat,
      lng,
      selectedMiles
    );

    if (generation !== searchGeneration) return;

    allResources = Array.isArray(result?.resources) ? result.resources : [];
    updateSummerMealsAvailabilityBanner(result?.summerMealsMeta);
    renderAll();
  } catch {
    if (generation !== searchGeneration) return;

    clearMarkers();
    allResources = [];
    applyStatsCounts(countResourcesByCategory([]));
    showResultsMessage(
      buildResultsEmptyHtml(
        'Could not load map data',
        'Please refresh the page and try again.'
      )
    );
    notifyMobileResultsAvailability(true);
  } finally {
    if (generation === searchGeneration) {
      setLoading(false);
    }
  }
}

function updateSummerMealsAvailabilityBanner(meta) {
  const existing = document.getElementById('summer-meals-unavailable');
  if (existing) existing.remove();

  const today = window.ProvideDataSources?.getMapToday?.() || new Date();
  const inSummer = window.ProvideDataSources?.isInSeason?.(
    { season: 'summer' },
    today
  );
  if (!inSummer) return;

  const shouldWarn = Boolean(meta?.unavailable) || meta?.tier === 'empty';
  if (!shouldWarn) {
    if (meta?.staleNote) console.warn('[summer meals]', meta.staleNote);
    return;
  }

  const banner = document.createElement('div');
  banner.id = 'summer-meals-unavailable';
  banner.setAttribute('role', 'status');
  banner.className = 'summer-meals-unavailable';
  banner.innerHTML =
    '<strong>Summer meal site data is temporarily unavailable</strong>' +
    '<span>Kids meals may still be open nearby. Call 1-866-3-HUNGRY or try again later.</span>';
  const resultsList = document.getElementById('results-list');
  if (resultsList?.parentElement) {
    resultsList.parentElement.insertBefore(banner, resultsList);
  } else {
    document.body.prepend(banner);
  }
  console.warn(
    '[Provide] Summer meal site data is temporarily unavailable (in-season layer resolved to 0).'
  );
}

// ─── Loading ──────────────────────────────────────────────────
function setLoading(on) {
  const btn = document.getElementById('search-btn');
  btn.disabled = on;
  btn.textContent = on ? 'Searching...' : 'Find';
  document.getElementById('loading-overlay').classList.toggle('hidden', !on);
  const loadingText = document.getElementById('loading-text');
  if (loadingText) {
    loadingText.textContent = on ? 'Searching...' : 'Finding resources...';
  }
}

// ─── Event Listeners ──────────────────────────────────────────
document.getElementById('search-btn').addEventListener('click', doSearch);
document.getElementById('address-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') doSearch();
});
document.getElementById('address-input').addEventListener('input', () => {
  hideAddressError();
});

function setLocateBtnLoading(isLoading) {
  const btn = document.getElementById('locate-btn');
  if (!btn) return;
  const textEl = btn.querySelector('.locate-btn-text');
  btn.disabled = isLoading;
  if (textEl) textEl.textContent = isLoading ? 'Locating...' : 'Current Location';
}

const locateBtn = document.getElementById('locate-btn');
if (locateBtn) {
  locateBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      showAddressError('Geolocation is not supported by your browser.');
      return;
    }

    setLocateBtnLoading(true);

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;

        try {
          const reversed = await window.ProvideDataSources?.reverseGeocode?.(
            latitude,
            longitude
          );

          if (!reversed?.inNC) {
            showAddressError('Your current location is outside NC.');
            setLocateBtnLoading(false);
            return;
          }

          const displayAddress =
            reversed.displayName ||
            reversed.zip ||
            `${latitude}, ${longitude}`;
          const addressInput = document.getElementById('address-input');
          if (addressInput) addressInput.value = displayAddress;
          hideAddressError();

          await runSearchAt(latitude, longitude, { showHomeMarker: true });
        } catch {
          showAddressError(
            'Could not detect your location. Try entering an address manually.'
          );
        }

        setLocateBtnLoading(false);
      },
      (err) => {
        const messages = {
          1: 'Location access denied. Please enter an address manually.',
          2: 'Could not determine your location. Try entering an address manually.',
          3: 'Location request timed out. Try entering an address manually.',
        };
        showAddressError(messages[err.code] || 'Location unavailable.');
        setLocateBtnLoading(false);
      },
      { timeout: 10000, maximumAge: 60000 }
    );
  });
}

document.querySelectorAll('.radius-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.radius-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    selectedMiles = parseInt(btn.dataset.miles, 10);
    if (searchCenter) {
      syncSearchMapCenter(searchCenter.lat, searchCenter.lng);
      scheduleResourceLoad(searchCenter.lat, searchCenter.lng);
      return;
    }
    if (allResources.length) renderAll();
  });
});

document.querySelectorAll('.filter-cb').forEach((cb) => {
  cb.addEventListener('change', () => {
    if (searchCenter || allResources.length) renderAll();
  });
});

const snapGroceryOnlyCb = document.getElementById('snap-grocery-only');
if (snapGroceryOnlyCb) {
  snapGroceryOnlyCb.addEventListener('change', () => {
    if (searchCenter || allResources.length) renderAll();
  });
}

document.getElementById('detail-close').addEventListener('click', () => {
  const panel = document.getElementById('detail-panel');
  if (panel) {
    panel.classList.add('hidden');
    panel.classList.remove('detail-sheet-open');
    panel.dataset.open = 'false';
  }
  document.querySelectorAll('.result-card.active').forEach((el) => el.classList.remove('active'));
});

function trapDetailPanelFocus(e) {
  const panel = document.getElementById('detail-panel');
  if (!panel || panel.classList.contains('hidden')) return;

  if (e.key === 'Escape') {
    e.preventDefault();
    document.getElementById('detail-close')?.click();
    return;
  }

  if (e.key !== 'Tab') return;

  const focusables = panel.querySelectorAll(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
  );
  const items = Array.from(focusables).filter((el) => !el.disabled && el.offsetParent !== null);
  if (!items.length) return;

  const first = items[0];
  const last = items[items.length - 1];

  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

document.addEventListener('keydown', trapDetailPanelFocus);

const copyLinkBtn = document.getElementById('copy-link-btn');
if (copyLinkBtn) {
  copyLinkBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(window.location.href).then(() => {
      copyLinkBtn.textContent = 'Link copied!';
      setTimeout(() => {
        copyLinkBtn.textContent = 'Share this search';
      }, 2000);
    });
  });
}

const printBtn = document.getElementById('print-btn');
if (printBtn) {
  printBtn.addEventListener('click', printResourceList);
}

const transitToggle = document.getElementById('transit-toggle');
if (transitToggle) {
  transitToggle.addEventListener('change', async function () {
    if (this.checked) {
      if (!searchCenter) {
        this.checked = false;
        showTransitNoSearchMessage();
        return;
      }

      const loadingEl = document.getElementById('transit-loading');
      if (!transitDataLoaded && transitLoadPromise && loadingEl) {
        loadingEl.style.display = 'inline';
      }
      await loadTransitOverlay();
      if (transitDataLoaded) {
        buildTransitLayers(searchCenter.lat, searchCenter.lng, selectedMiles);
      }
    } else {
      const loadingEl = document.getElementById('transit-loading');
      const errorEl = document.getElementById('transit-error');
      if (loadingEl) loadingEl.style.display = 'none';
      if (errorEl) errorEl.style.display = 'none';
      if (transitLayer) map.removeLayer(transitLayer);
      if (transitStopLayer) map.removeLayer(transitStopLayer);
    }
  });
}

const foodDesertToggle = document.getElementById('food-desert-toggle');
if (foodDesertToggle) {
  foodDesertToggle.addEventListener('change', async (e) => {
    const toggle = e.target;
    const legend = document.getElementById('food-desert-legend');
    const label = getFoodDesertToggleLabel();

    if (toggle.checked) {
      if (label) label.textContent = 'Loading...';
      try {
        await renderFoodDesertOverlay();
      } finally {
        if (toggle.checked && label) {
          label.textContent = SCARCITY_TRACKER_LABEL;
        }
      }
      if (toggle.checked && legend) {
        legend.classList.remove('hidden');
        legend.hidden = false;
      }
    } else {
      removeFoodDesertOverlay();
      if (legend) {
        legend.classList.add('hidden');
        legend.hidden = true;
      }
      if (label) label.textContent = SCARCITY_TRACKER_LABEL;
    }
  });
}

// ─── Boot ─────────────────────────────────────────────────────
initMap();
loadTransitOverlay({ silent: true });
if (isExplorerPreviewEmbed()) {
  bootEmbeddedPreview();
} else {
  restoreSearchFromHash();
}
