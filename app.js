// ─── Config ───────────────────────────────────────────────────
const CHARLOTTE_CENTER = [35.2271, -80.8431];

const colors = {
  snap: '#3B82F6',
  food_bank: '#F97316',
  free_meals_all_ages: '#EAB308',
  free_meals_under_18: '#EC4899',
  cep: '#0D9488',
  wic: '#A855F7',
  farmers_market: '#40916c',
  water: '#0EA5E9',
  water_utility: '#0369A1',
  health: '#DC2626',
};

/** Per-service marker colors for the healthcare dashboard. */
const HEALTH_COLORS = {
  health_center: '#DC2626',
  free_clinic: '#F43F5E',
  health_dept: '#7C3AED',
  pharmacy: '#059669',
  urgent_care: '#EA580C',
  hospital: '#BE123C',
};

const CATEGORY_LABELS = {
  snap: 'SNAP Retailer',
  food_bank: 'Food Pantry',
  free_meals_all_ages: 'Free Meals (all ages)',
  free_meals_under_18: 'Free Meals (under 18)',
  cep: 'CEP Schools',
  wic: 'WIC Location',
  farmers_market: 'Farmers market (EBT)',
  water: 'Drinking Water',
  health: 'Healthcare',
};

const HEALTH_SUBTYPE_LABELS = {
  health_center: 'Community Health Center',
  free_clinic: 'Free / Charitable Clinic',
  health_dept: 'Health Department',
  pharmacy: 'Pharmacy',
  urgent_care: 'Urgent Care',
  hospital: 'Hospital / ER',
};

const WATER_SUBTYPE_LABELS = {
  fixture: 'Drinking Water',
  testing: 'Water Testing',
  bill_help: 'Water Bill Help',
  utility: 'Water Utility Office',
};

/** Default credibility copy when a venue lacks inferenceNote. */
const WATER_VENUE_INFERENCE_DEFAULTS = {
  library:
    "Public building - drinking water typically available during open hours. Isn't individually verified.",
  park:
    "Public park - drinking water typically available during open hours. Isn't individually verified.",
  rec_center:
    "Public recreation / community center - drinking water typically available during open hours. Isn't individually verified.",
  campus:
    "Campus facility - drinking water typically available during open hours. Isn't individually verified.",
  rest_area:
    "Rest area - drinking water typically available during open hours. Isn't individually verified.",
};

const WATER_HOURS_CAVEAT =
  'Confirm hours before you go; water access depends on when the site is open.';

const WATER_PRIVATE_WELL_LINE =
  "Private wells aren't covered by EPA drinking water regulations. Testing is the only way to know what's in your water.";

/** Filter checkbox data-type -> resource filter id */
const FILTER_TYPE_MAP = {
  snap: 'snap',
  foodbank: 'food_bank',
  'meal-all': 'free_meals_all_ages',
  'meal-under18': 'free_meals_under_18',
  cep: 'cep',
  wic: 'wic',
  farmers: 'farmers_market',
  water: 'water',
  'water-well': 'water_well_testing',
  'water-bill': 'water_bill_help',
  'water-utility': 'water_utility',
  'health-center': 'health_center',
  'free-clinic': 'free_clinic',
  'health-dept': 'health_dept',
  pharmacy: 'pharmacy',
  'urgent-care': 'urgent_care',
  hospital: 'hospital',
};

const CARD_CLASS_MAP = {
  snap: 'snap',
  food_bank: 'foodbank',
  free_meals_all_ages: 'meal-all',
  free_meals_under_18: 'meal-under18',
  cep: 'cep',
  wic: 'wic',
  farmers_market: 'farmers',
  water: 'water',
  water_well_testing: 'water-well',
  water_bill_help: 'water-bill',
  water_utility: 'water-utility',
  health_center: 'health-center',
  free_clinic: 'free-clinic',
  health_dept: 'health-dept',
  pharmacy: 'pharmacy',
  urgent_care: 'urgent-care',
  hospital: 'hospital',
};

const SEASONAL_INACTIVE_FILL = '#9CA3AF';

const SCARCITY_TRACKER_LABEL = 'Food Scarcity Tracker';
const WATER_QUALITY_LABEL = 'Water Quality Tracker';
const HEALTH_VULNERABILITY_LABEL = 'Health Vulnerability Tracker';

/**
 * The three dashboards. Each owns its own filter set, its own choropleth, and
 * its own saved state; nothing leaks between them. Transit is deliberately
 * absent here because it belongs to all three — a resource you can't reach is
 * the same problem whether it's a pantry, a water tap, or a clinic.
 */
const DOMAINS = {
  food: {
    id: 'food',
    label: 'Food Access',
    sublabel: 'Food Access',
    /** Overlay toggles this dashboard owns, cleared on the way out. */
    trackerIds: ['food-desert-toggle'],
    printLabel: 'Food resources',
    loadingHint:
      'This may take a moment while we load SNAP, pantry, meal, and WIC locations.',
    printHelpLine: 'For help finding food resources, call 2-1-1',
    emptyMessage:
      'No food resources found in this radius. Call 2-1-1 for a live referral.',
  },
  water: {
    id: 'water',
    label: 'Clean Water',
    sublabel: 'Clean Water',
    trackerIds: ['water-quality-toggle'],
    printLabel: 'Water resources',
    loadingHint:
      'This may take a moment while we load drinking water, well testing, and bill assistance locations.',
    printHelpLine:
      'For help with water bills or well testing, call 2-1-1',
    emptyMessage:
      'No water resources found in this radius. Call 2-1-1 for help with water bills or well testing.',
  },
  health: {
    id: 'health',
    label: 'Healthcare',
    sublabel: 'Healthcare',
    trackerIds: ['health-vulnerability-toggle'],
    printLabel: 'Healthcare locations',
    loadingHint:
      'This may take a moment while we load health centers, clinics, pharmacies, and hospitals.',
    printHelpLine:
      'Community health centers charge on a sliding scale and accept uninsured patients. For help, call 2-1-1',
    emptyMessage:
      'No healthcare locations found in this radius. Call 2-1-1, or contact your county health department.',
  },
};

const DEFAULT_DOMAIN = 'food';

/** Dashboard-scoped "show unverified" checkbox, if the dashboard has one. */
const DOMAIN_EXTRA_TOGGLE = {
  water: 'water-show-unverified',
  health: 'health-show-unverified',
};

// ─── State ────────────────────────────────────────────────────
let map;
let markersLayer = [];
let markersLayerGroup = null;
let resourceMarkerRenderer = null;
let radiusCircle = null;
let selectedMiles = 2;
let resourceLoadTimer = 0;
let allResources = [];
let searchCenter = null;
let showSavedOnly = false;
let searchGeneration = 0;
let foodDesertLayer = null;
let foodDesertFillLayer = null;
let foodDesertOutlineLayer = null;
let foodDesertData = null;
let waterQualityLayer = null;
let waterQualityData = null;
let healthVulnerabilityLayer = null;
let healthVulnerabilityData = null;
/** pwsid -> { name, phone, ownerType, city }, for "who do I call" on popups. */
let waterUtilityContacts = null;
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
let activeDomain = DEFAULT_DOMAIN;
/**
 * Per-dashboard saved state, so switching away and back restores what you had
 * rather than resetting to defaults.
 * @type {Record<string, { filters: Record<string, boolean>, trackers: Record<string, boolean> } | null>}
 */
let domainStateCache = { food: null, water: null, health: null };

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
      if (takeDragSuppressedClick()) {
        lastTapTime = 0;
        lastTapPoint = null;
        return;
      }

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
        lastTapTime = 0;
        lastTapPoint = null;
        if (openNearbyMapTarget(latlng)) return;
        handleMapClickToSearch({ latlng, originalEvent: event });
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
        "Map tiles couldn't be loaded. If you're in China or on a restricted network, try a VPN or check that tile servers are reachable."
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

  // Canvas path renderer: hundreds of circleMarkers as SVG DOM nodes are too slow.
  resourceMarkerRenderer = L.canvas({ padding: 0.5, tolerance: 10 });
  markersLayerGroup = L.layerGroup().addTo(map);

  addResilientTileLayer(map);

  map.on('zoomend', updateTransitStopVisibility);
  armMapClickGuards();
  armPointerFocus();

  if (isPreview) {
    lockMapForPreview();
  } else {
    mapClickToSearchEnabled = true;
    map.on('click', (event) => {
      if (!mapClickToSearchEnabled || isTouchMobileDevice()) return;
      if (takeDragSuppressedClick()) return;
      if (openNearbyMapTarget(event.latlng)) return;
      handleMapClickToSearch(event);
    });
    initMobileMapSearchGestures();
    initMapExpand();
  }
  keepMapSizedToBox();
}

/**
 * Leaflet only measures its box when told to. On phones the box changes size
 * when the browser bar shows or hides, the results sheet moves, or the map
 * goes full screen; without a re-measure the map drifts off the searched area
 * and pins fall outside the visible part.
 */
function keepMapSizedToBox() {
  const box = document.getElementById('map');
  if (!box || typeof ResizeObserver !== 'function') return;
  let queued = false;
  new ResizeObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      map.invalidateSize();
    });
  }).observe(box);
}

const MAP_EXPAND_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>';
const MAP_COLLAPSE_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="M14 10l7-7"/><path d="M3 21l7-7"/></svg>';

/** Full-screen map button (phones and tablets; hidden on desktop by CSS). */
function initMapExpand() {
  const control = L.control({ position: 'topright' });
  let button;
  const setExpanded = (on) => {
    document.body.classList.toggle('map-expanded', on);
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? 'Close full-screen map' : 'Full-screen map');
    button.innerHTML = `${on ? MAP_COLLAPSE_ICON : MAP_EXPAND_ICON}<span>${on ? 'Close' : 'Expand'}</span>`;
    const center = map.getCenter();
    requestAnimationFrame(() => {
      map.invalidateSize();
      map.panTo(center, { animate: false });
    });
  };
  control.onAdd = () => {
    button = L.DomUtil.create('button', 'map-expand-btn');
    button.type = 'button';
    L.DomEvent.disableClickPropagation(button);
    button.addEventListener('click', () => setExpanded(!document.body.classList.contains('map-expanded')));
    return button;
  };
  control.addTo(map);
  setExpanded(false);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.body.classList.contains('map-expanded')) setExpanded(false);
  });
}

/**
 * Checkboxes belonging to a dashboard. Out-of-domain boxes keep their state but
 * are invisible to every read, which is what makes the three maps independent.
 * @param {string} [domain]
 * @returns {NodeListOf<HTMLInputElement>}
 */
function getDomainFilterCheckboxes(domain = activeDomain) {
  return document.querySelectorAll(`.filter-cb[data-domain="${domain}"]`);
}

function getActiveFilterIds() {
  const active = [];
  getDomainFilterCheckboxes().forEach((cb) => {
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
 * Water subtypes share category "water" but use distinct filter ids.
 */
function getResourceFilterId(resource) {
  if (resource && resource.cepStatus === true) return 'cep';
  if (resource?.category === 'water') {
    const subtype = resource.waterResourceType || 'fixture';
    if (subtype === 'testing' || subtype === 'well_testing') {
      return 'water_well_testing';
    }
    if (subtype === 'bill_help') return 'water_bill_help';
    if (subtype === 'utility') return 'water_utility';
    return 'water';
  }
  if (resource?.category === 'health') {
    return resource.healthResourceType || 'health_center';
  }
  return resource?.category;
}

/**
 * Which dashboard a resource belongs to. Resources outside the active
 * dashboard are never plotted, even when a stale hash re-checks their filter.
 * @param {object} resource
 * @returns {'food' | 'water' | 'health'}
 */
function getResourceDomain(resource) {
  if (resource?.category === 'water') return 'water';
  if (resource?.category === 'health') return 'health';
  return 'food';
}

// ─── Dashboards ───────────────────────────────────────────────

/**
 * @param {string} [domain]
 * @returns {typeof DOMAINS[keyof typeof DOMAINS]}
 */
function getDomainConfig(domain = activeDomain) {
  return DOMAINS[domain] || DOMAINS[DEFAULT_DOMAIN];
}

/**
 * Snapshot a dashboard's controls so switching away isn't destructive.
 * @param {string} domain
 */
function captureDomainState(domain) {
  /** @type {Record<string, boolean>} */
  const filters = {};
  getDomainFilterCheckboxes(domain).forEach((cb) => {
    if (cb.dataset.type) filters[cb.dataset.type] = cb.checked;
  });

  /** @type {Record<string, boolean>} */
  const trackers = {};
  for (const id of getDomainConfig(domain).trackerIds) {
    const el = document.getElementById(id);
    if (el) trackers[id] = el.checked;
  }

  /** @type {Record<string, boolean>} */
  const extras = {};
  const extraId = DOMAIN_EXTRA_TOGGLE[domain];
  if (extraId) {
    const el = document.getElementById(extraId);
    if (el) extras[extraId] = el.checked;
  }

  return { filters, trackers, extras };
}

/**
 * @param {string} domain
 * @param {{ filters: Record<string, boolean>, trackers: Record<string, boolean>, extras: Record<string, boolean> }} state
 */
function applyDomainState(domain, state) {
  if (!state) return;

  getDomainFilterCheckboxes(domain).forEach((cb) => {
    const saved = state.filters?.[cb.dataset.type];
    if (typeof saved === 'boolean') cb.checked = saved;
  });

  for (const [id, checked] of Object.entries(state.extras || {})) {
    const el = document.getElementById(id);
    if (el) el.checked = checked;
  }

  // Trackers go through their own change handlers so the overlay actually
  // re-renders rather than just the checkbox flipping.
  for (const [id, checked] of Object.entries(state.trackers || {})) {
    const el = document.getElementById(id);
    if (el && el.checked !== checked) {
      el.checked = checked;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
}

/**
 * Take a dashboard's choropleth off the map. Reuses the toggle's own change
 * handler so teardown stays in one place.
 * @param {string} domain
 */
function clearDomainOverlays(domain) {
  for (const id of getDomainConfig(domain).trackerIds) {
    const el = document.getElementById(id);
    if (el && el.checked) {
      el.checked = false;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
}

/**
 * @param {string} domain
 */
function setDomainVisibility(domain) {
  const config = getDomainConfig(domain);

  document
    .querySelectorAll('.filter-group[data-domain], .tracker-group[data-domain]')
    .forEach((group) => {
      group.hidden = group.dataset.domain !== domain;
    });

  document.querySelectorAll('.domain-option[data-domain]').forEach((btn) => {
    const isActive = btn.dataset.domain === domain;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  const currentLabel = document.getElementById('domain-current-label');
  if (currentLabel) currentLabel.textContent = config.label;

  const logoSub = document.querySelector('#logo-text .logo-sub');
  if (logoSub) logoSub.textContent = config.sublabel;

  document.body.dataset.domain = domain;
}

function closeDomainMenu() {
  const menu = document.getElementById('domain-menu');
  const trigger = document.getElementById('domain-trigger');
  if (menu) menu.hidden = true;
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function openDomainMenu() {
  const menu = document.getElementById('domain-menu');
  const trigger = document.getElementById('domain-trigger');
  if (menu) menu.hidden = false;
  if (trigger) trigger.setAttribute('aria-expanded', 'true');
}

/**
 * Switch dashboards. The outgoing dashboard's filters are remembered and its
 * overlay removed; the incoming one is restored from its own snapshot.
 *
 * @param {string} nextDomain
 * @param {{ force?: boolean, skipRender?: boolean }} [options]
 */
function setDomain(nextDomain, options = {}) {
  const target = DOMAINS[nextDomain] ? nextDomain : DEFAULT_DOMAIN;
  if (target === activeDomain && !options.force) {
    closeDomainMenu();
    return;
  }

  if (DOMAINS[activeDomain]) {
    domainStateCache[activeDomain] = captureDomainState(activeDomain);
    clearDomainOverlays(activeDomain);
  }

  activeDomain = target;
  setDomainVisibility(target);
  applyDomainState(target, domainStateCache[target]);
  closeDomainMenu();

  if (options.skipRender) return;
  if (searchCenter || allResources.length) {
    renderAll();
  } else {
    updateShareableHash();
  }
}

function initDomainSwitcher() {
  const trigger = document.getElementById('domain-trigger');
  const menu = document.getElementById('domain-menu');
  if (!trigger || !menu) return;

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menu.hidden) openDomainMenu();
    else closeDomainMenu();
  });

  menu.querySelectorAll('.domain-option[data-domain]').forEach((btn) => {
    btn.addEventListener('click', () => setDomain(btn.dataset.domain));
  });

  document.addEventListener('click', (e) => {
    if (menu.hidden) return;
    if (e.target instanceof Node && menu.contains(e.target)) return;
    if (e.target instanceof Node && trigger.contains(e.target)) return;
    closeDomainMenu();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !menu.hidden) {
      closeDomainMenu();
      trigger.focus();
    }
  });

  setDomainVisibility(activeDomain);
}

function getResourceDisplayLabel(resource) {
  if (resource?.cepStatus === true) return CATEGORY_LABELS.cep;
  if (resource?.category === 'water') {
    const subtype = resource.waterResourceType || 'fixture';
    return (
      WATER_SUBTYPE_LABELS[subtype] ||
      CATEGORY_LABELS.water ||
      'Drinking Water'
    );
  }
  if (resource?.category === 'health') {
    const subtype = resource.healthResourceType || 'health_center';
    return (
      HEALTH_SUBTYPE_LABELS[subtype] || CATEGORY_LABELS.health || 'Healthcare'
    );
  }
  return CATEGORY_LABELS[resource?.category] || resource?.category || '';
}

function getResourceMarkerColor(resource, availability) {
  if (availability?.markerMode === 'seasonal_inactive') {
    return SEASONAL_INACTIVE_FILL;
  }
  if (resource?.cepStatus === true) return colors.cep;
  if (resource?.category === 'water') {
    return resource.waterResourceType === 'utility'
      ? colors.water_utility
      : colors.water;
  }
  if (resource?.category === 'health') {
    return (
      HEALTH_COLORS[resource.healthResourceType || 'health_center'] ||
      colors.health
    );
  }
  return colors[resource?.category] || '#888888';
}

/**
 * True when a water resource is treated as verified (missing defaults to true).
 * @param {object} resource
 * @returns {boolean}
 */
function isWaterVerified(resource) {
  return resource?.verified !== false;
}

/**
 * Whether the "Show unverified locations" checkbox is on (default ON).
 * @returns {boolean}
 */
function showUnverifiedWaterLocations() {
  const el = document.getElementById('water-show-unverified');
  if (!el) return true;
  return Boolean(el.checked);
}

/**
 * HRSA health centers are registry-verified; OSM-derived facilities are not.
 * @param {object} resource
 * @returns {boolean}
 */
function isHealthVerified(resource) {
  return resource?.verified !== false;
}

/**
 * Whether "Show community-mapped locations" is on (default ON).
 * @returns {boolean}
 */
function showUnverifiedHealthLocations() {
  const el = document.getElementById('health-show-unverified');
  if (!el) return true;
  return Boolean(el.checked);
}

/**
 * CircleMarker options. Water stays on --water: verified = filled dot;
 * unverified = hollow / reduced opacity and slightly smaller radius so food
 * pins stay readable when water volume is high.
 * @param {object} resource
 * @param {object} availability
 * @returns {object}
 */
function getMarkerPathOptions(resource, availability) {
  const fillColor = getResourceMarkerColor(resource, availability);
  const inactive = availability?.markerMode === 'seasonal_inactive';
  const base = {
    opacity: inactive ? 0.75 : 1,
    fillOpacity: inactive ? 0.45 : 0.95,
  };

  if (resource?.category === 'water') {
    const verified = isWaterVerified(resource);
    if (!verified) {
      return {
        ...base,
        radius: 6,
        fillColor: '#ffffff',
        color: fillColor,
        weight: 2.5,
        opacity: inactive ? 0.55 : 0.85,
        fillOpacity: inactive ? 0.15 : 0.2,
      };
    }
    return {
      ...base,
      radius: 8,
      fillColor,
      color: '#ffffff',
      weight: 2,
    };
  }

  if (resource?.category === 'health' && !isHealthVerified(resource)) {
    return {
      ...base,
      radius: 6,
      fillColor: '#ffffff',
      color: fillColor,
      weight: 2.5,
      opacity: inactive ? 0.55 : 0.85,
      fillOpacity: inactive ? 0.15 : 0.2,
    };
  }

  return {
    ...base,
    radius: resource?.cepStatus ? 6 : 8,
    fillColor,
    color: '#ffffff',
    weight: 2,
  };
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
  getDomainFilterCheckboxes().forEach((cb) => {
    if (cb.checked && cb.dataset.type) ids.push(cb.dataset.type);
  });
  return ids;
}

/**
 * Which dashboard a legacy `cat` list belongs to. Returns null when the list is
 * empty, mixed, or already food — food is the default, so there's nothing to do.
 *
 * @param {string | null} catParam
 * @returns {string | null}
 */
function inferDomainFromCategories(catParam) {
  if (!catParam) return null;

  const ids = catParam
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!ids.length) return null;

  /** @type {Set<string>} */
  const domains = new Set();
  for (const id of ids) {
    const cb = document.querySelector(`.filter-cb[data-type="${id}"]`);
    if (cb?.dataset.domain) domains.add(cb.dataset.domain);
  }

  if (domains.size !== 1) return null;
  const only = [...domains][0];
  return only === DEFAULT_DOMAIN ? null : only;
}

function applyCategoryFiltersFromHash(catParam) {
  const allowed = new Set(
    catParam
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
  );
  if (!allowed.size) return;

  getDomainFilterCheckboxes().forEach((cb) => {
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
  params.set('mode', activeDomain);
  params.set('r', String(selectedMiles));
  params.set('cat', getActiveCategoryHashIds().join(','));
  params.set('unverified', showUnverifiedWaterLocations() ? '1' : '0');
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

function applyUnverifiedFilterFromHash(unverifiedParam) {
  const el = document.getElementById('water-show-unverified');
  if (!el || unverifiedParam == null || unverifiedParam === '') return;
  el.checked = unverifiedParam !== '0';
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

  const config = getDomainConfig();
  const header = document.createElement('div');
  header.id = 'print-header';
  header.innerHTML = `
    <h2>${escapeHtml(config.printLabel)} near ${escapeHtml(address)} · within ${selectedMiles} miles</h2>
    <p>Found via Provide · provide-nc.org · ${escapeHtml(today)}</p>
    <p>${escapeHtml(config.printHelpLine)}</p>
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
  if (radiusCircle && typeof radiusCircle.bringToFront === 'function') {
    radiusCircle.bringToFront();
  }
  if (homeMarker && typeof homeMarker.bringToFront === 'function') {
    homeMarker.bringToFront();
  } else if (homeMarker && typeof homeMarker.setZIndexOffset === 'function') {
    homeMarker.setZIndexOffset(1000);
  }

  window.setTimeout(() => map.invalidateSize(), 100);
  window.setTimeout(() => map.invalidateSize(), 500);
}

function restoreSearchFromHash() {
  const hash = window.location.hash.slice(1);
  if (!hash) return;

  const params = new URLSearchParams(hash);
  const address = params.get('address') || params.get('zip');
  if (!address) return;

  // Dashboard first — `cat` is scoped to whichever one is active.
  const mode = params.get('mode');
  if (mode && DOMAINS[mode]) {
    setDomain(mode, { skipRender: true });
  } else {
    // Links shared before dashboards existed have no `mode` and a flat `cat`
    // list. Infer the dashboard from the categories so an old link doesn't
    // open on an empty Food map.
    const inferred = inferDomainFromCategories(params.get('cat'));
    if (inferred) setDomain(inferred, { skipRender: true });
  }

  const addressInput = document.getElementById('address-input');
  if (addressInput) addressInput.value = address;

  const radius = params.get('r');
  if (radius) setRadiusFromHash(radius);

  const cats = params.get('cat');
  if (cats) applyCategoryFiltersFromHash(cats);

  applyUnverifiedFilterFromHash(params.get('unverified'));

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

/**
 * NC state outline as [lat, lng], built from the outer edges of
 * data/nc-counties.geojson and simplified (Douglas-Peucker) to 89 points.
 * The simplified edge is within 1.56 km of the real border, so points within
 * NC_BOUNDARY_MARGIN_KM of it also count as NC: a real NC click is never
 * rejected, at the cost of a thin sliver just past the border being accepted.
 */
const NC_BOUNDARY = [
  [36.542, -79.1383], [36.544, -80.2941], [36.5881, -81.6775], [36.5357, -81.7081], [36.4675, -81.695],
  [36.4112, -81.7419], [36.3352, -81.7075], [36.3624, -81.7931], [36.3372, -81.855], [36.302, -81.9082],
  [36.1205, -82.0338], [36.1041, -82.1292], [36.1499, -82.1486], [36.1591, -82.2132], [36.1312, -82.2451],
  [36.1165, -82.3528], [36.083, -82.4098], [36.0077, -82.4606], [35.9539, -82.558], [35.9672, -82.6107],
  [36.0336, -82.5908], [36.0658, -82.6372], [36.0011, -82.7758], [35.9271, -82.8051], [35.9528, -82.8743],
  [35.9289, -82.9198], [35.8792, -82.8962], [35.7739, -82.9921], [35.7901, -83.0743], [35.7647, -83.1596],
  [35.7301, -83.1859], [35.7198, -83.2515], [35.6573, -83.2982], [35.6605, -83.3508], [35.5629, -83.4985],
  [35.58, -83.6083], [35.5646, -83.755], [35.5188, -83.8802], [35.4116, -84.0234], [35.3014, -84.0214],
  [35.2702, -84.0525], [35.24, -84.1835], [35.269, -84.2241], [35.2254, -84.2902], [34.9884, -84.3218],
  [35.0007, -83.1086], [35.0859, -82.7832], [35.0653, -82.7817], [35.0674, -82.7565], [35.128, -82.6817],
  [35.176, -82.4782], [35.1657, -82.4399], [35.2154, -82.3921], [35.1806, -82.3712], [35.2001, -82.2911],
  [35.1493, -81.0343], [35.0857, -81.0571], [35.0447, -81.0415], [35.1073, -80.9347], [34.9358, -80.7819],
  [34.8198, -80.7975], [34.8051, -79.6765], [33.8129, -78.4993], [33.8553, -78.3412], [33.8627, -78.1454],
  [33.848, -78.0666], [33.7671, -77.9997], [33.7529, -77.9538], [33.7875, -77.8967], [33.8787, -77.8942],
  [34.1252, -77.7856], [34.2457, -77.6911], [34.3824, -77.5162], [34.569, -77.1606], [34.6323, -76.9046],
  [34.6429, -76.6928], [34.6183, -76.6147], [34.5425, -76.5721], [34.5351, -76.5149], [34.776, -76.3157],
  [35.0002, -76.0326], [35.1159, -75.8077], [35.1828, -75.5954], [35.1691, -75.5192], [35.2087, -75.4709],
  [35.5442, -75.4024], [35.6601, -75.4114], [36.245, -75.7091], [36.5509, -75.7975],
];
const NC_BOUNDARY_MARGIN_KM = 1.6;
const KM_PER_DEG_LAT = 110.57;
const KM_PER_DEG_LNG = 111.32 * Math.cos((35.5 * Math.PI) / 180);

function isInNorthCarolina(lat, lng) {
  let inside = false;
  let nearestKm = Infinity;
  const px = lng * KM_PER_DEG_LNG;
  const py = lat * KM_PER_DEG_LAT;
  for (let i = 0, j = NC_BOUNDARY.length - 1; i < NC_BOUNDARY.length; j = i++) {
    const [yi, xi] = NC_BOUNDARY[i];
    const [yj, xj] = NC_BOUNDARY[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
    const ax = xj * KM_PER_DEG_LNG;
    const ay = yj * KM_PER_DEG_LAT;
    const dx = xi * KM_PER_DEG_LNG - ax;
    const dy = yi * KM_PER_DEG_LAT - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    nearestKm = Math.min(nearestKm, Math.hypot(px - ax - t * dx, py - ay - t * dy));
  }
  return inside || nearestKm <= NC_BOUNDARY_MARGIN_KM;
}

function isProvideDebug() {
  try {
    return window.localStorage.getItem('provideDebug') === '1';
  } catch {
    return false;
  }
}

let mapClickToken = 0;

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

let mapDragOrigin = null;
let dragDistancePx = 0;

function isDetailOpen() {
  const panel = document.getElementById('detail-panel');
  return Boolean(panel && !panel.classList.contains('hidden'));
}

function closeDetailPanel() {
  const panel = document.getElementById('detail-panel');
  if (!panel) return;
  panel.classList.add('hidden');
  panel.classList.remove('detail-sheet-open');
  panel.dataset.open = 'false';
  document.querySelectorAll('.result-card.active').forEach((el) => el.classList.remove('active'));
}

function mapOverlayOpen() {
  return isDetailOpen() || Boolean(map && typeof map.isPopupOpen === 'function' && map.isPopupOpen());
}

function closeMapOverlays() {
  closeDetailPanel();
  if (map && typeof map.isPopupOpen === 'function' && map.isPopupOpen()) {
    map.closePopup();
  }
}

function armPointerFocus() {
  const root = document.documentElement;
  if (root.dataset.provideFocusBound) return;
  root.dataset.provideFocusBound = '1';
  document.addEventListener('pointerdown', () => {
    root.classList.add('using-pointer');
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') root.classList.remove('using-pointer');
  }, true);
}

function armMapClickGuards() {
  if (!map || map._provideClickGuards) return;
  map._provideClickGuards = true;

  map.on('dragstart', () => {
    dragDistancePx = 0;
    mapDragOrigin = map.latLngToContainerPoint(map.getCenter());
  });
  map.on('drag', () => {
    if (!mapDragOrigin) return;
    const dist = mapDragOrigin.distanceTo(map.latLngToContainerPoint(map.getCenter()));
    if (dist > dragDistancePx) dragDistancePx = dist;
  });

  const swallowOverlayClick = (event) => {
    if (event.target?.closest?.('.leaflet-control, .leaflet-popup')) return;
    if (!mapOverlayOpen()) return;
    event.stopPropagation();
    if (typeof event.preventDefault === 'function') event.preventDefault();
    closeMapOverlays();
  };
  const container = map.getContainer();
  container.addEventListener('click', (event) => {
    if (isTouchMobileDevice()) return;
    swallowOverlayClick(event);
  }, true);
  container.addEventListener('touchend', swallowOverlayClick, true);
}

function takeDragSuppressedClick() {
  const dragging = map && map.dragging && map.dragging._draggable;
  if (!dragging || !dragging._moved) return false;
  return dragDistancePx > 5;
}

function nearestResourceMarker(latlng, maxPx) {
  if (!map || !latlng || !markersLayer.length) return null;
  const clickPt = map.latLngToContainerPoint(latlng);
  const size = map.getSize();
  let best = null;
  let bestDist = maxPx;
  markersLayer.forEach((marker) => {
    if (!marker.getLatLng) return;
    const pt = map.latLngToContainerPoint(marker.getLatLng());
    if (pt.x < -maxPx || pt.y < -maxPx || pt.x > size.x + maxPx || pt.y > size.y + maxPx) return;
    const dist = clickPt.distanceTo(pt);
    if (dist <= bestDist) {
      bestDist = dist;
      best = marker;
    }
  });
  return best ? { layer: best, dist: bestDist, kind: 'resource' } : null;
}

function nearestVisibleStop(latlng, maxPx) {
  if (!map || !latlng || !transitStopLayer || !map.hasLayer(transitStopLayer)) return null;
  const clickPt = map.latLngToContainerPoint(latlng);
  const size = map.getSize();
  let best = null;
  let bestDist = maxPx;
  transitStopLayer.eachLayer((marker) => {
    if (!marker.getLatLng) return;
    const pt = map.latLngToContainerPoint(marker.getLatLng());
    if (pt.x < -maxPx || pt.y < -maxPx || pt.x > size.x + maxPx || pt.y > size.y + maxPx) return;
    const dist = clickPt.distanceTo(pt);
    if (dist <= bestDist) {
      bestDist = dist;
      best = marker;
    }
  });
  return best ? { layer: best, dist: bestDist, kind: 'stop' } : null;
}

function segmentDistancePx(point, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  if (len2 === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * abx + (point.y - a.y) * aby) / len2));
  return Math.hypot(point.x - (a.x + t * abx), point.y - (a.y + t * aby));
}

function visitPolylineSegments(latlngs, fn) {
  if (!Array.isArray(latlngs) || !latlngs.length) return;
  if (latlngs[0] && typeof latlngs[0].lat === 'number') {
    for (let i = 1; i < latlngs.length; i += 1) fn(latlngs[i - 1], latlngs[i]);
    return;
  }
  latlngs.forEach((part) => visitPolylineSegments(part, fn));
}

function nearestVisibleRoute(latlng, maxPx) {
  if (!map || !latlng || !transitLayer || !map.hasLayer(transitLayer)) return null;
  const clickPt = map.latLngToContainerPoint(latlng);
  let best = null;
  let bestDist = maxPx;
  transitLayer.eachLayer((line) => {
    if (!line.getLatLngs || typeof line.getPopup !== 'function' || !line.getPopup()) return;
    visitPolylineSegments(line.getLatLngs(), (from, to) => {
      const dist = segmentDistancePx(
        clickPt,
        map.latLngToContainerPoint(from),
        map.latLngToContainerPoint(to)
      );
      if (dist <= bestDist) {
        bestDist = dist;
        best = line;
      }
    });
  });
  return best ? { layer: best, dist: bestDist, kind: 'route' } : null;
}

function openNearbyMapTarget(latlng) {
  const resource = nearestResourceMarker(latlng, 24);
  const stop = nearestVisibleStop(latlng, 24);
  const route = nearestVisibleRoute(latlng, 10);
  const hits = [resource, stop, route].filter(Boolean).sort((a, b) => a.dist - b.dist);
  const best = hits[0];
  if (!best) return false;
  if (best.kind === 'resource' && best.layer.provideResource) {
    showDetailPanelForResource(best.layer.provideResource, best.layer);
    return true;
  }
  if (typeof best.layer.openPopup === 'function') {
    best.layer.openPopup();
    return true;
  }
  return false;
}

function handleMapClickToSearch(e) {
  if (!mapClickToSearchEnabled) return;
  const clickStart = performance.now();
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
    showResultsMessage('<div class="results-state results-error-state"><p>Data layer failed to load. Refresh the page.</p></div>');
    return;
  }

  if (!isInNorthCarolina(lat, lng)) {
    showAddressError(
      'This location is outside NC - please click on a North Carolina address or ZIP.'
    );
    return;
  }

  const token = ++mapClickToken;
  const approxLabel = 'Approx location';
  hideAddressError();
  addressInput.value = approxLabel;
  shareApproxLat = lat;
  shareApproxLng = lng;
  syncSearchMapCenter(lat, lng);
  setHomeMarker(lat, lng);
  // A radius-change load still waiting on its debounce would overwrite this click.
  window.clearTimeout(resourceLoadTimer);
  loadResourcesAt(lat, lng);

  const debug = isProvideDebug();
  if (debug) {
    const syncMs = performance.now() - clickStart;
    requestAnimationFrame(() => {
      console.log(
        `[provide] map click: visible work ${syncMs.toFixed(1)} ms, next frame ${(performance.now() - clickStart).toFixed(1)} ms`
      );
    });
  }

  reverseGeocodeZip(lat, lng).then(({ zip, inNC }) => {
    if (debug) {
      console.log(`[provide] map click: reverse geocode ${(performance.now() - clickStart).toFixed(0)} ms, zip=${zip}`);
    }
    if (token !== mapClickToken) return;
    if (searchCenter?.lat !== lat || searchCenter?.lng !== lng) return;
    if (addressInput.value !== approxLabel) return;
    // Near the border Photon may disagree with the outline; results are already showing, so leave them.
    if (!inNC || !zip) return;

    addressInput.value = zip;
    shareApproxLat = null;
    shareApproxLng = null;
    if (isZipOnlyQuery(zip)) clearHomeMarker();
    if (window.location.hash) updateShareableHash();
  });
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
        <span style="color:#ccc;">Data isn't available</span><br/>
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
      ? '<span style="color:#dc2626;font-weight:600;">⚠️ USDA-designated food desert</span><br/>'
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

// ─── Choropleth feature highlight ─────────────────────────────
// One selected feature per overlay. The highlight is a thicker stroke on the
// path itself, so it follows the polygon's real boundary.
const selectedOverlayLayer = { food: null, water: null, health: null };

const OVERLAY_HIGHLIGHT_MAX_FILL_OPACITY = 0.9;

function getOverlayGeoJsonLayer(key) {
  if (key === 'food') return foodDesertFillLayer;
  if (key === 'water') return waterQualityLayer;
  if (key === 'health') return healthVulnerabilityLayer;
  return null;
}

function getOverlayBaseStyle(key, feature) {
  if (key === 'food') return getFoodDesertStyle(feature);
  if (key === 'water') return getWaterQualityStyle(feature);
  if (key === 'health') return getHealthVulnerabilityStyle(feature);
  return {};
}

function getOverlayHighlightColor() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? '#f8fafc' : '#1f2937';
}

function resetOverlayFeatureStyle(key, layer) {
  const geojsonLayer = getOverlayGeoJsonLayer(key);
  if (geojsonLayer && geojsonLayer.hasLayer(layer)) {
    geojsonLayer.resetStyle(layer);
  } else if (layer.feature) {
    layer.setStyle(getOverlayBaseStyle(key, layer.feature));
  }
}

/** Put layers that sat above the choropleth back on top of a raised feature. */
function restoreOverlayZOrder() {
  if (foodDesertOutlineLayer && map.hasLayer(foodDesertOutlineLayer)) {
    foodDesertOutlineLayer.bringToFront();
  }
  [transitLayer, transitStopLayer].forEach((group) => {
    if (!group || !map.hasLayer(group)) return;
    group.eachLayer((l) => {
      if (typeof l.bringToFront === 'function') l.bringToFront();
    });
  });
  if (radiusCircle && map.hasLayer(radiusCircle)) {
    radiusCircle.bringToFront();
  }
  if (homeMarker && typeof homeMarker.bringToFront === 'function') {
    homeMarker.bringToFront();
  }
}

function selectOverlayFeature(key, layer) {
  const prev = selectedOverlayLayer[key];
  if (prev === layer) return;
  if (prev) resetOverlayFeatureStyle(key, prev);

  const base = getOverlayBaseStyle(key, layer.feature);
  const baseFill = typeof base.fillOpacity === 'number' ? base.fillOpacity : 0.2;
  layer.setStyle({
    weight: 3,
    color: getOverlayHighlightColor(),
    opacity: 1,
    fillOpacity: Math.min(baseFill + 0.1, OVERLAY_HIGHLIGHT_MAX_FILL_OPACITY),
  });
  layer.bringToFront();
  selectedOverlayLayer[key] = layer;
  restoreOverlayZOrder();
}

function clearOverlaySelection(key, layer) {
  const current = selectedOverlayLayer[key];
  if (!current || (layer && current !== layer)) return;
  resetOverlayFeatureStyle(key, current);
  selectedOverlayLayer[key] = null;
}

/** Call when an overlay's GeoJSON layer is removed or rebuilt. */
function forgetOverlaySelection(key) {
  selectedOverlayLayer[key] = null;
}

function bindOverlayFeatureHighlight(key, layer) {
  layer.on('click', () => selectOverlayFeature(key, layer));
  layer.on('popupclose', () => clearOverlaySelection(key, layer));

  // Chrome also focuses paths on mousedown; only keyboard-style focus
  // (:focus-visible) should move the highlight.
  const onFocus = (e) => {
    if (e.target.matches(':focus-visible')) selectOverlayFeature(key, layer);
  };
  const onBlur = () => {
    if (typeof layer.isPopupOpen === 'function' && layer.isPopupOpen()) return;
    clearOverlaySelection(key, layer);
  };
  layer.on('add', () => {
    const el = layer.getElement && layer.getElement();
    if (!el) return;
    el.addEventListener('focus', onFocus);
    el.addEventListener('blur', onBlur);
  });
  layer.on('remove', () => {
    const el = layer.getElement && layer.getElement();
    if (!el) return;
    el.removeEventListener('focus', onFocus);
    el.removeEventListener('blur', onBlur);
  });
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
  bindOverlayFeatureHighlight('food', layer);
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
  foodDesertFillLayer = fillLayer;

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
  foodDesertOutlineLayer = outlineLayer;

  foodDesertLayer = L.layerGroup();
  fillLayer.addTo(foodDesertLayer);
  outlineLayer.addTo(foodDesertLayer);
  foodDesertLayer.addTo(map);
  if (foodDesertLayer && typeof foodDesertLayer.bringToBack === 'function') {
    foodDesertLayer.bringToBack();
  }
  if (radiusCircle && map.hasLayer(radiusCircle)) {
    radiusCircle.bringToFront();
  }
}

function removeFoodDesertOverlay() {
  forgetOverlaySelection('food');
  if (foodDesertLayer) {
    map.removeLayer(foodDesertLayer);
    foodDesertLayer = null;
  }
  foodDesertFillLayer = null;
  foodDesertOutlineLayer = null;
}

function getWaterQualityToggleLabel() {
  const toggle = document.getElementById('water-quality-toggle');
  if (!toggle) return null;
  return (
    toggle.closest('.scarcity-toggle')?.querySelector('.water-quality-label') ??
    null
  );
}

function getWaterQualityStyle(feature) {
  const { riskScore, geometryLevel } = feature.properties || {};
  const fillColor = window.ProvideDataSources.getWaterRiskColor(riskScore);
  const isServiceArea = geometryLevel === 'service_area';

  if (fillColor === null) {
    return {
      fill: true,
      fillColor: '#e5e7eb',
      fillOpacity: 0.3,
      weight: isServiceArea ? 0.6 : 0.3,
      color: '#94a3b8',
      opacity: 1,
    };
  }

  return {
    fill: true,
    fillColor,
    fillOpacity: 0.65,
    weight: isServiceArea ? 0.6 : 0.3,
    color: '#94a3b8',
    opacity: 1,
  };
}

function formatContaminantsLine(contaminants) {
  if (!Array.isArray(contaminants) || contaminants.length === 0) {
    return 'None listed';
  }
  const shown = contaminants.slice(0, 5).map((c) => escapeHtml(String(c)));
  const more = contaminants.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ');
}

function buildWaterSystemTooltipHtml(p) {
  if (p.geometryLevel === 'service_area') {
    const name = escapeHtml(p.name || p.pwsid || 'Water system');
    if (p.riskScore == null) {
      return `
        <div class="food-desert-tooltip-inner">
          <strong style="color:#fff;">${name}</strong><br/>
          <span style="color:#ccc;">No health-based violations (last 3 years)</span>
        </div>
      `;
    }
    const intensity = `${(Number(p.riskScore) * 100).toFixed(0)}%`;
    return `
      <div class="food-desert-tooltip-inner">
        <strong style="color:#fff;">${name}</strong><br/>
        <span style="color:#ccc;">Violation intensity: </span>
        <strong style="color:#fff;">${intensity}</strong>
        <span style="color:#ccc;"> (${escapeHtml(String(p.healthViolations ?? 0))} health-based)</span>
      </div>
    `;
  }

  const county = p.county ? escapeHtml(p.county) : 'Unknown county';
  if (
    window.ProvideDataSources.getWaterRiskColor(p.riskScore) === null ||
    p.riskScore == null
  ) {
    return `
      <div class="food-desert-tooltip-inner">
        <strong style="color:#fff;">${county}</strong><br/>
        <span style="color:#ccc;">No data available</span>
      </div>
    `;
  }

  const pct = `${(Number(p.riskScore) * 100).toFixed(1)}%`;
  return `
    <div class="food-desert-tooltip-inner">
      <strong style="color:#fff;">${county}</strong><br/>
      <span style="color:#ccc;">Water risk: </span>
      <strong style="color:#fff;">${pct}</strong>
      <span style="color:#ccc;"> of systems with health-based violations</span>
      <br/><span style="color:#999;font-size:11px;">County estimate (service areas incomplete here)</span>
    </div>
  `;
}

/**
 * The tracker can tell someone their water system logged violations; without
 * this it can't tell them who to raise it with. Empty string when the system
 * publishes no phone number, rather than a dead-end placeholder.
 *
 * @param {object} p feature properties
 * @returns {string}
 */
function buildWaterSystemContactHtml(p) {
  const contact = waterUtilityContacts?.[p?.pwsid];
  if (!contact?.phone) return '';

  const tel = String(contact.phone).replace(/[^0-9+]/g, '');
  const owner = contact.ownerType
    ? `<span style="color:#9ca3af;font-size:11px;"> · ${escapeHtml(contact.ownerType)}</span>`
    : '';

  return `
      <hr style="border-color:#e5e7eb;margin:8px 0;"/>
      <p style="margin:0 0 2px;"><strong>Contact this system</strong></p>
      <a href="tel:${escapeHtml(tel)}" style="color:#2563eb;text-decoration:none;">${escapeHtml(
        contact.phone
      )}</a>${owner}
      <p style="margin:4px 0 0;color:#666;font-size:11px;">
        Ask about a bill, a shutoff, a boil-water advisory, or the latest Consumer Confidence Report.
      </p>`;
}

function buildWaterServiceAreaPopupHtml(p) {
  const name = escapeHtml(p.name || p.pwsid || 'Water system');
  const populationServed =
    p.populationServed != null && Number.isFinite(Number(p.populationServed))
      ? escapeHtml(Number(p.populationServed).toLocaleString())
      : 'N/A';
  const healthViolations =
    p.healthViolations != null
      ? escapeHtml(String(p.healthViolations))
      : 'N/A';
  const counties = Array.isArray(p.counties) && p.counties.length
    ? escapeHtml(p.counties.join(', '))
    : 'Not listed';
  const lastViolationDate = p.lastViolationDate
    ? escapeHtml(String(p.lastViolationDate))
    : 'None in window';
  const contaminantsLine = formatContaminantsLine(p.contaminants);

  const riskLine =
    p.riskScore == null
      ? '<p style="margin:0 0 8px;color:#666;">No health-based violations in the last 3 years</p>'
      : `<p style="margin:0 0 8px;"><strong>${escapeHtml(
          `${(Number(p.riskScore) * 100).toFixed(0)}%`
        )}</strong> violation intensity (saturates at 5 health-based violations)</p>`;

  return `
    <div style="font-family:sans-serif;font-size:12px;min-width:200px;line-height:1.6;">
      <p style="margin:0 0 4px;"><strong>${name}</strong></p>
      <p style="margin:0 0 8px;color:#666;font-size:11px;">Utility service area for this community water system</p>
      ${riskLine}
      <span style="color:#666;">Serves:</span>
      <strong>${populationServed}</strong> people<br/>
      <span style="color:#666;">Counties:</span>
      <strong>${counties}</strong><br/>
      <span style="color:#666;">Health-based violations:</span>
      <strong>${healthViolations}</strong><br/>
      <span style="color:#666;">Contaminants:</span>
      <strong>${contaminantsLine}</strong><br/>
      <span style="color:#666;">Last violation date:</span>
      <strong>${lastViolationDate}</strong>
      ${buildWaterSystemContactHtml(p)}
      <hr style="border-color:#e5e7eb;margin:8px 0;"/>
      <span style="color:#9ca3af;font-size:11px;">Source: EPA SDWIS + EPA CWS service areas, last 3 years</span>
    </div>
  `;
}

function buildWaterCountyPopupHtml(p) {
  const county = p.county ? escapeHtml(p.county) : 'Unknown county';
  const systemCount =
    p.systemCount != null ? escapeHtml(String(p.systemCount)) : 'N/A';
  const populationServed =
    p.populationServed != null && Number.isFinite(Number(p.populationServed))
      ? escapeHtml(Number(p.populationServed).toLocaleString())
      : 'N/A';
  const healthViolations =
    p.healthViolations != null
      ? escapeHtml(String(p.healthViolations))
      : 'N/A';
  const systemsInViolation =
    p.systemsInViolation != null
      ? escapeHtml(String(p.systemsInViolation))
      : 'N/A';
  const contaminantsLine = formatContaminantsLine(p.contaminants);
  const lastViolationDate = p.lastViolationDate
    ? escapeHtml(String(p.lastViolationDate))
    : 'None in window';

  const riskLine =
    p.riskScore == null
      ? '<p style="margin:0 0 8px;color:#666;">Risk score: no data</p>'
      : `<p style="margin:0 0 8px;"><strong>${escapeHtml(
          `${(Number(p.riskScore) * 100).toFixed(1)}%`
        )}</strong> of community systems had a health-based violation</p>`;

  return `
    <div style="font-family:sans-serif;font-size:12px;min-width:200px;line-height:1.6;">
      <p style="margin:0 0 8px;"><strong>${county} County</strong></p>
      <p style="margin:0 0 8px;color:#92400e;font-size:11px;">
        Service area boundaries are unavailable or incomplete here, so this is a county-wide estimate.
      </p>
      ${riskLine}
      <span style="color:#666;">Community systems:</span>
      <strong>${systemCount}</strong><br/>
      <span style="color:#666;">Population served:</span>
      <strong>${populationServed}</strong><br/>
      <span style="color:#666;">Health-based violations:</span>
      <strong>${healthViolations}</strong><br/>
      <span style="color:#666;">Systems in violation:</span>
      <strong>${systemsInViolation}</strong><br/>
      <span style="color:#666;">Contaminants:</span>
      <strong>${contaminantsLine}</strong><br/>
      <span style="color:#666;">Last violation date:</span>
      <strong>${lastViolationDate}</strong>
      <hr style="border-color:#e5e7eb;margin:8px 0;"/>
      <span style="color:#9ca3af;font-size:11px;">Source: EPA SDWIS, last 3 years</span>
    </div>
  `;
}

function buildWaterSystemPopupHtml(p) {
  if (p.geometryLevel === 'service_area') {
    return buildWaterServiceAreaPopupHtml(p);
  }
  return buildWaterCountyPopupHtml(p);
}

function onEachWaterFeature(feature, layer) {
  const p = feature.properties;
  const tooltipHtml = buildWaterSystemTooltipHtml(p);
  if (!tooltipHtml) return;

  layer.bindTooltip(tooltipHtml, {
    sticky: true,
    opacity: 0.95,
    className: 'food-desert-tooltip',
  });

  const popupHtml = buildWaterSystemPopupHtml(p);
  if (popupHtml) {
    layer.bindPopup(popupHtml);
  }
  bindOverlayFeatureHighlight('water', layer);
}

async function renderWaterQualityOverlay() {
  if (!waterUtilityContacts) {
    waterUtilityContacts =
      await window.ProvideDataSources.loadWaterUtilityContacts();
  }
  if (!waterQualityData) {
    waterQualityData = await window.ProvideDataSources.loadWaterQualityData();
    if (!waterQualityData) {
      showWaterQualityError();
      return;
    }
  }

  removeWaterQualityOverlay();

  waterQualityLayer = L.geoJSON(waterQualityData, {
    style: getWaterQualityStyle,
    onEachFeature: onEachWaterFeature,
  });
  waterQualityLayer.addTo(map);
  if (typeof waterQualityLayer.bringToBack === 'function') {
    waterQualityLayer.bringToBack();
  }
  if (radiusCircle && map.hasLayer(radiusCircle)) {
    radiusCircle.bringToFront();
  }
}

function removeWaterQualityOverlay() {
  forgetOverlaySelection('water');
  if (waterQualityLayer) {
    map.removeLayer(waterQualityLayer);
    waterQualityLayer = null;
  }
}

function showWaterQualityError() {
  const toggle = document.getElementById('water-quality-toggle');
  if (toggle) {
    toggle.checked = false;
    const label = getWaterQualityToggleLabel();
    if (label) {
      label.textContent = `${WATER_QUALITY_LABEL} (unavailable)`;
    }
  }
  const legend = document.getElementById('water-quality-legend');
  if (legend) {
    legend.classList.add('hidden');
    legend.hidden = true;
  }
}

/**
 * Keep food-desert and water-quality choropleths mutually exclusive.
 * @param {'food' | 'water'} which The layer being activated; the other is cleared.
 */
/**
 * @returns {HTMLElement | null}
 */
function getHealthVulnerabilityToggleLabel() {
  const toggle = document.getElementById('health-vulnerability-toggle');
  if (!toggle) return null;
  return toggle.parentElement?.querySelector('.health-vulnerability-label') || null;
}

/**
 * @param {object} feature
 * @returns {object}
 */
function getHealthVulnerabilityStyle(feature) {
  const p = feature.properties || {};
  const fillColor = window.ProvideDataSources.getHealthVulnerabilityColor(p.svi);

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

  // Outline the tracts that are both most vulnerable and have no sliding-scale
  // or no-cost provider inside them. That overlap is the layer's whole point.
  const strandedHighNeed = p.svi >= 0.75 && p.safetyNetCount === 0;

  return {
    fill: true,
    fillColor,
    fillOpacity: 0.45,
    weight: strandedHighNeed ? 1.6 : 0.3,
    color: strandedHighNeed ? '#4c1d95' : '#94a3b8',
    opacity: 1,
  };
}

/**
 * @param {number | null} value
 * @param {string} [suffix]
 * @returns {string}
 */
function formatVulnerabilityValue(value, suffix = '%') {
  if (value == null || !Number.isFinite(Number(value))) return 'Not reported';
  return `${Number(value).toFixed(1)}${suffix}`;
}

/**
 * @param {number | null} percentile
 * @returns {string}
 */
function formatVulnerabilityPercentile(percentile) {
  if (percentile == null || !Number.isFinite(Number(percentile))) {
    return 'Not scored';
  }
  const n = Math.round(Number(percentile) * 100);
  // 11th/12th/13th are the exceptions to the last-digit rule.
  const teens = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teens
    ? 'th'
    : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
  return `${n}${suffix} percentile`;
}

/**
 * @param {object} p
 * @returns {string}
 */
function buildHealthVulnerabilityTooltipHtml(p) {
  const name = escapeHtml(`Tract ${p.name || p.geoid}`);
  const county = p.county ? escapeHtml(`${p.county} County`) : '';
  const svi = escapeHtml(formatVulnerabilityPercentile(p.svi));
  const care =
    p.safetyNetCount === 0
      ? 'No safety-net provider in this tract'
      : `${p.safetyNetCount} safety-net provider${p.safetyNetCount === 1 ? '' : 's'}`;

  return `
    <div style="font-family:sans-serif;font-size:12px;line-height:1.5;">
      <strong>${name}</strong>${county ? ` &middot; ${county}` : ''}<br/>
      Social vulnerability: <strong>${svi}</strong><br/>
      <span style="color:#666;">${escapeHtml(care)}</span>
    </div>
  `;
}

/**
 * @param {object} p
 * @returns {string}
 */
function buildHealthVulnerabilityPopupHtml(p) {
  const name = escapeHtml(`Census Tract ${p.name || p.geoid}`);
  const county = p.county ? escapeHtml(`${p.county} County`) : 'North Carolina';
  const pop =
    p.pop != null && Number.isFinite(Number(p.pop))
      ? escapeHtml(Number(p.pop).toLocaleString())
      : 'Not reported';

  const themes = p.themes || {};
  const themeRow = (label, value) => `
    <div style="display:flex;justify-content:space-between;gap:12px;">
      <span style="color:#666;">${label}</span>
      <strong>${escapeHtml(formatVulnerabilityPercentile(value))}</strong>
    </div>`;

  const indicator = (label, value) => `
    <div style="display:flex;justify-content:space-between;gap:12px;">
      <span style="color:#666;">${label}</span>
      <strong>${escapeHtml(formatVulnerabilityValue(value))}</strong>
    </div>`;

  const careLine =
    p.safetyNetCount === 0
      ? `<p style="margin:0 0 4px;color:#7f1d1d;"><strong>No sliding-scale or no-cost provider inside this tract.</strong></p>`
      : `<p style="margin:0 0 4px;"><strong>${p.safetyNetCount}</strong> sliding-scale or no-cost provider${p.safetyNetCount === 1 ? '' : 's'} inside this tract.</p>`;

  const otherLine = `<p style="margin:0 0 8px;color:#666;">${p.otherCareCount} pharmacy, urgent care, or hospital location${p.otherCareCount === 1 ? '' : 's'} inside this tract.</p>`;

  return `
    <div style="font-family:sans-serif;font-size:12px;min-width:250px;line-height:1.6;">
      <p style="margin:0 0 2px;"><strong>${name}</strong></p>
      <p style="margin:0 0 8px;color:#666;font-size:11px;">${county} &middot; ${pop} residents</p>

      <p style="margin:0 0 8px;">
        Social vulnerability:
        <strong>${escapeHtml(formatVulnerabilityPercentile(p.svi))}</strong>
        <span style="color:#666;">among NC tracts</span>
      </p>

      ${careLine}
      ${otherLine}

      <hr style="border:0;border-top:1px solid #e5e7eb;margin:8px 0;"/>
      <p style="margin:0 0 4px;font-weight:600;">Vulnerability themes</p>
      ${themeRow('Socioeconomic status', themes.t1)}
      ${themeRow('Household characteristics', themes.t2)}
      ${themeRow('Racial &amp; ethnic minority status', themes.t3)}
      ${themeRow('Housing type &amp; transportation', themes.t4)}

      <hr style="border:0;border-top:1px solid #e5e7eb;margin:8px 0;"/>
      <p style="margin:0 0 4px;font-weight:600;">Selected indicators</p>
      ${indicator('Uninsured', p.uninsured)}
      ${indicator('Below 150% poverty line', p.poverty)}
      ${indicator('No vehicle available', p.noVehicle)}
      ${indicator('With a disability', p.disability)}
      ${indicator('Limited English', p.limitedEnglish)}

      <hr style="border:0;border-top:1px solid #e5e7eb;margin:8px 0;"/>
      <p style="margin:0;color:#6b7280;font-size:11px;">
        SVI ranks each tract against every other NC tract; it measures the
        conditions around illness, not illness itself. It is also a
        classification governments use to decide where resources go, so read
        it as one authority's model of need rather than a neutral fact.
      </p>
      <p style="margin:6px 0 0;color:#9ca3af;font-size:11px;">
        Source: CDC/ATSDR SVI 2022 (Census ACS 2018-2022)
      </p>
    </div>
  `;
}

/**
 * @param {object} feature
 * @param {object} layer
 */
function onEachVulnerabilityTract(feature, layer) {
  const p = feature.properties;
  if (!p) return;
  layer.bindTooltip(buildHealthVulnerabilityTooltipHtml(p), {
    sticky: true,
    opacity: 0.95,
    className: 'food-desert-tooltip',
  });
  layer.bindPopup(buildHealthVulnerabilityPopupHtml(p));
  bindOverlayFeatureHighlight('health', layer);
}

async function renderHealthVulnerabilityOverlay() {
  if (!healthVulnerabilityData) {
    healthVulnerabilityData =
      await window.ProvideDataSources.loadHealthVulnerabilityData();
    if (!healthVulnerabilityData) {
      showHealthVulnerabilityError();
      return;
    }
  }

  removeHealthVulnerabilityOverlay();

  healthVulnerabilityLayer = L.geoJSON(healthVulnerabilityData, {
    style: getHealthVulnerabilityStyle,
    onEachFeature: onEachVulnerabilityTract,
  });
  healthVulnerabilityLayer.addTo(map);
  if (typeof healthVulnerabilityLayer.bringToBack === 'function') {
    healthVulnerabilityLayer.bringToBack();
  }
  if (radiusCircle && map.hasLayer(radiusCircle)) {
    radiusCircle.bringToFront();
  }
}

function removeHealthVulnerabilityOverlay() {
  forgetOverlaySelection('health');
  if (healthVulnerabilityLayer) {
    map.removeLayer(healthVulnerabilityLayer);
    healthVulnerabilityLayer = null;
  }
}

function showHealthVulnerabilityError() {
  const toggle = document.getElementById('health-vulnerability-toggle');
  if (toggle) toggle.checked = false;
  const label = getHealthVulnerabilityToggleLabel();
  if (label) {
    label.textContent = `${HEALTH_VULNERABILITY_LABEL} (unavailable)`;
    setTimeout(() => {
      label.textContent = HEALTH_VULNERABILITY_LABEL;
    }, 4000);
  }
}

/**
 * Only one choropleth at a time. Each dashboard owns one, so switching
 * dashboards or turning one on clears the others.
 */
const CHOROPLETHS = {
  food: {
    toggleId: 'food-desert-toggle',
    legendId: 'food-desert-legend',
    label: () => SCARCITY_TRACKER_LABEL,
    labelEl: () => getFoodDesertToggleLabel(),
    remove: () => removeFoodDesertOverlay(),
  },
  water: {
    toggleId: 'water-quality-toggle',
    legendId: 'water-quality-legend',
    label: () => WATER_QUALITY_LABEL,
    labelEl: () => getWaterQualityToggleLabel(),
    remove: () => removeWaterQualityOverlay(),
  },
  health: {
    toggleId: 'health-vulnerability-toggle',
    legendId: 'health-vulnerability-legend',
    label: () => HEALTH_VULNERABILITY_LABEL,
    labelEl: () => getHealthVulnerabilityToggleLabel(),
    remove: () => removeHealthVulnerabilityOverlay(),
  },
};

/**
 * @param {string} which the choropleth being turned on
 */
function deactivateOtherChoropleth(which) {
  for (const [key, config] of Object.entries(CHOROPLETHS)) {
    if (key === which) continue;

    const toggle = document.getElementById(config.toggleId);
    if (toggle) toggle.checked = false;
    config.remove();

    const legend = document.getElementById(config.legendId);
    if (legend) {
      legend.classList.add('hidden');
      legend.hidden = true;
    }
    const labelEl = config.labelEl();
    if (labelEl) labelEl.textContent = config.label();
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
    const lineOptions = {
      color,
      weight: 2.5,
      opacity: 0.75,
      interactive: true,
    };
    if (resourceMarkerRenderer) lineOptions.renderer = resourceMarkerRenderer;
    const line = L.polyline(latlngs, lineOptions);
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
    const stopOptions = {
      radius: 4,
      fillColor: '#ffffff',
      fillOpacity: 1,
      color: '#555555',
      weight: 1.5,
      interactive: true,
    };
    if (resourceMarkerRenderer) stopOptions.renderer = resourceMarkerRenderer;
    const marker = L.circleMarker([lat, lng], stopOptions);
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
  transitAgencyByRouteId = null;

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
        &middot; ${nearestStop.distance_mi} mi &middot; ~${nearestStop.walk_min} min walk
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

function buildWaterAccessPopupHtml(resource) {
  return appendTransitPopupBlock(
    buildWaterVenuePopupHtml(resource),
    resource.lat,
    resource.lng
  );
}

/**
 * Healthcare popup. Leads with the cost question, because for the people this
 * map is for that is the first thing they need to know about a clinic — not
 * its hours and not its specialty.
 *
 * @param {object} resource
 * @returns {string}
 */
function buildHealthVenueBodyHtml(resource) {
  const name = escapeHtml(resource.name);
  const subtype = resource.healthResourceType || 'health_center';
  const typeLabel = escapeHtml(
    HEALTH_SUBTYPE_LABELS[subtype] || CATEGORY_LABELS.health
  );
  const address = resource.address ? escapeHtml(resource.address) : '';
  const verified = isHealthVerified(resource);

  const badge = `<span class="popup-type-chip">${typeLabel}</span>`;

  let costLine = '';
  if (resource.slidingScale) {
    costLine = `<div class="popup-cost-line popup-cost-line--good">Sliding scale &middot; uninsured accepted</div>`;
  } else if (resource.emergencyServices) {
    costLine = `<div class="popup-cost-line popup-cost-line--good">Emergency department &middot; must treat regardless of ability to pay</div>`;
  }

  const addressLine = address
    ? `<span style="font-size: 12px; color: #666;">${address}</span><br/>`
    : '';

  const phoneLine = resource.phone
    ? `<div style="font-size: 12px; margin-top:4px;"><a href="tel:${escapeHtml(
        String(resource.phone).replace(/[^0-9+]/g, '')
      )}" style="color:#2563eb; text-decoration:none;">${escapeHtml(
        resource.phone
      )}</a></div>`
    : '';

  const hoursLine = `${hoursStatusHtml(resource)}${incentiveBadgeHtml(resource)}${
    resource.hours
      ? `<div style="font-size: 12px; color: #666; margin-top:6px;">Hours: ${escapeHtml(
          resource.hours
        )}</div>`
      : ''
  }`;

  const noteLine = resource.serviceNote
    ? `<div class="popup-inference-note">${escapeHtml(resource.serviceNote)}</div>`
    : '';

  const unverifiedLine = verified
    ? ''
    : `<div class="popup-inference-note popup-inference-note--warn">Community-mapped location (OpenStreetMap). Services and hours aren't confirmed against a program registry; call before going.</div>`;

  const sourceChip = resource.source
    ? `<div style="margin-top:10px;"><span class="popup-source-chip">Source: ${escapeHtml(
        resource.source
      )}</span></div>`
    : '';

  return `
    <div style="font-family: sans-serif; min-width: 190px;">
      <strong style="font-size: 13px;">${name}</strong><br/>
      ${badge}
      ${costLine}
      ${addressLine}
      ${phoneLine}
      ${hoursLine}
      ${noteLine}
      ${unverifiedLine}
      <br/>
      <a href="https://www.google.com/maps/dir/?api=1&destination=${resource.lat},${resource.lng}"
         target="_blank"
         rel="noopener noreferrer"
         style="font-size: 12px; color: #22c55e; text-decoration: none;">
        Get Directions &rarr;
      </a>
      ${sourceChip}
    </div>
  `;
}

/**
 * @param {object} resource
 * @returns {string}
 */
function buildHealthPopupHtml(resource) {
  return appendTransitPopupBlock(
    buildHealthVenueBodyHtml(resource),
    resource.lat,
    resource.lng
  );
}

/**
 * Resolve credibility copy for an unverified water venue.
 * @param {object} resource
 * @returns {string | null}
 */
function getWaterInferenceNote(resource) {
  if (isWaterVerified(resource)) return null;
  const fromRow =
    resource.inferenceNote && String(resource.inferenceNote).trim()
      ? String(resource.inferenceNote).trim()
      : null;
  const raw =
    fromRow ||
    WATER_VENUE_INFERENCE_DEFAULTS[resource.venueType || ''] ||
    "Drinking water at this location is inferred and hasn't been individually verified.";
  return raw.replace(/[—–]/g, '-');
}

/**
 * Venue-specific body lines inside the shared water popup frame.
 * @param {object} resource
 * @returns {string}
 */
function buildWaterVenueBodyHtml(resource) {
  const venue = resource.venueType || 'mapped_fixture';
  const subtype = resource.waterResourceType || 'fixture';
  const parts = [];

  if (subtype === 'testing' || subtype === 'well_testing' || venue === 'health_dept') {
    parts.push(
      `<p style="font-size: 11px; color: #92400e; margin: 0 0 8px;">${escapeHtml(
        WATER_PRIVATE_WELL_LINE
      )}</p>`
    );
  }

  if (venue === 'extension_office' || venue === 'lab') {
    const services =
      resource.services && String(resource.services).trim()
        ? String(resource.services).trim()
        : null;
    if (services) {
      parts.push(`<div style="font-size: 12px; color: #374151; margin-bottom: 6px;">
        <span style="color:#666;">Services:</span>
        <strong>${escapeHtml(services)}</strong>
      </div>`);
    }
  }

  if (venue === 'mapped_fixture' || (!venue && subtype === 'fixture')) {
    const accessType = resource.accessType
      ? escapeHtml(String(resource.accessType))
      : 'Public drinking water';
    parts.push(`<div style="font-size: 12px; color: #374151; margin-bottom: 6px;">
        <span style="color:#666;">Access:</span>
        <strong>${accessType}</strong>
      </div>`);
    if (
      resource.wheelchair != null &&
      String(resource.wheelchair).trim() !== ''
    ) {
      parts.push(`<div style="font-size: 12px; color: #374151; margin-bottom: 6px;">
        <span style="color:#666;">Wheelchair:</span>
        <strong>${escapeHtml(String(resource.wheelchair))}</strong>
      </div>`);
    }
    if (isWaterVerified(resource)) {
      parts.push(`<p style="font-size: 11px; color: #92400e; margin: 0 0 8px;">
        Community-mapped on OpenStreetMap. Availability and working condition aren't guaranteed.
      </p>`);
    }
  }

  if (subtype === 'utility') {
    // A utility office is a place to raise a problem, not a place to get a
    // drink — its copy is about what this office can actually do for you.
    if (Number.isFinite(Number(resource.populationServed))) {
      parts.push(`<div style="font-size: 12px; color: #374151; margin-bottom: 6px;">
        <span style="color:#666;">Serves:</span>
        <strong>${escapeHtml(
          Number(resource.populationServed).toLocaleString()
        )}</strong> people
      </div>`);
    }
    if (Array.isArray(resource.alsoServes) && resource.alsoServes.length) {
      parts.push(`<div style="font-size: 11px; color: #6b7280; margin-bottom: 6px;">
        Also administers: ${escapeHtml(resource.alsoServes.join(', '))}
      </div>`);
    }
    if (resource.serviceNote) {
      parts.push(
        `<p style="font-size: 11px; color: #6b7280; margin: 0 0 8px;">${escapeHtml(
          String(resource.serviceNote)
        )}</p>`
      );
    }
  } else if (venue === 'utility_program' || subtype === 'bill_help') {
    if (resource.administers) {
      parts.push(`<div style="font-size: 12px; color: #374151; margin-bottom: 6px;">
        <span style="color:#666;">Program:</span>
        <strong>${escapeHtml(String(resource.administers))}</strong>
      </div>`);
    }
    parts.push(`<p style="font-size: 11px; color: #92400e; margin: 0 0 8px;">
      Call first to confirm current program availability before relying on this assistance.
    </p>`);
  }

  if (
    venue === 'library' ||
    venue === 'park' ||
    venue === 'rec_center' ||
    venue === 'campus' ||
    venue === 'rest_area'
  ) {
    parts.push(
      `<p style="font-size: 11px; color: #6b7280; margin: 0 0 8px;">${escapeHtml(
        WATER_HOURS_CAVEAT
      )}</p>`
    );
  }

  if (
    venue === 'park' &&
    resource.seasonalNote &&
    String(resource.seasonalNote).trim()
  ) {
    parts.push(`<div style="font-size: 12px; color: #374151; margin-bottom: 6px;">
      <span style="color:#666;">Season:</span>
      <strong>${escapeHtml(String(resource.seasonalNote).trim())}</strong>
    </div>`);
  }

  return parts.join('');
}

/**
 * Shared water popup frame: name, address, venue body, inference note, links.
 * @param {object} resource
 * @returns {string}
 */
function buildWaterVenuePopupHtml(resource) {
  const name = escapeHtml(resource.name || 'Water resource');
  const county = resource.county
    ? escapeHtml(String(resource.county))
    : null;
  const address = resource.address
    ? escapeHtml(resource.address)
    : '<span style="color:#999;">Address not listed</span>';
  const phone = resource.phone ? String(resource.phone).trim() : '';
  const telHref = phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : '';
  const testingUrl =
    resource.testingServicesUrl && String(resource.testingServicesUrl).trim()
      ? String(resource.testingServicesUrl).trim()
      : null;
  const programUrl =
    resource.programUrl && String(resource.programUrl).trim()
      ? String(resource.programUrl).trim()
      : null;
  const infoUrl =
    resource.url && String(resource.url).trim()
      ? String(resource.url).trim()
      : null;
  const inferenceNote = getWaterInferenceNote(resource);
  const sourceChip = resource.source
    ? `<div style="margin-top:10px;"><span class="popup-source-chip">Source: ${escapeHtml(resource.source)}</span></div>`
    : '';

  return `
    <div style="font-family: sans-serif; min-width: 180px;">
      <strong style="font-size: 13px;">${name}</strong><br/>
      ${
        county
          ? `<span style="font-size: 12px; color: #0ea5e9; font-weight: 600;">${county} County</span><br/>`
          : ''
      }
      <span style="font-size: 12px; color: #666;">${address}</span><br/><br/>

      ${buildWaterVenueBodyHtml(resource)}

      ${
        inferenceNote
          ? `<p style="font-size: 11px; color: #92400e; margin: 0 0 8px; line-height: 1.4;">${escapeHtml(
              inferenceNote
            )}</p>`
          : ''
      }

      ${
        phone
          ? `<a href="${telHref}" style="display:block;font-size:12px;color:#0ea5e9;margin-bottom:6px;text-decoration:none;">${escapeHtml(phone)}</a>`
          : ''
      }
      ${
        testingUrl
          ? `<a href="${escapeHtml(testingUrl)}" target="_blank" rel="noopener noreferrer" style="display:block;font-size:12px;color:#0ea5e9;margin-bottom:6px;text-decoration:none;">Testing / department info →</a>`
          : ''
      }
      ${
        programUrl
          ? `<a href="${escapeHtml(programUrl)}" target="_blank" rel="noopener noreferrer" style="display:block;font-size:12px;color:#0ea5e9;margin-bottom:6px;text-decoration:none;">Program information →</a>`
          : ''
      }
      ${
        infoUrl && !testingUrl && !programUrl
          ? `<a href="${escapeHtml(infoUrl)}" target="_blank" rel="noopener noreferrer" style="display:block;font-size:12px;color:#0ea5e9;margin-bottom:6px;text-decoration:none;">More information →</a>`
          : ''
      }
      <a href="https://www.google.com/maps/dir/?api=1&destination=${resource.lat},${resource.lng}"
         target="_blank"
         rel="noopener noreferrer"
         style="font-size: 12px; color: #0ea5e9; text-decoration: none;">
        Get Directions →
      </a>
      ${sourceChip}
    </div>
  `;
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
        Limited grocery selection - may not carry fresh produce or staple foods.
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

function hoursStatusFor(resource) {
  if (!window.ProvideHours) return null;
  return window.ProvideHours.describeHours(resource?.hours, new Date());
}

function uiText(_key, fallback) {
  return fallback;
}

function hoursStatusLabel(status) {
  if (!status || status.state === 'unknown') return uiText('hours.unknown', 'Hours vary - call ahead');
  if (status.allDay) return uiText('hours.open24', 'Open now · open 24 hours');
  if (status.state === 'open') {
    return uiText('hours.open', 'Open now · closes {time}').replace('{time}', status.closes || '');
  }
  if (status.state === 'out-of-season') {
    if (!status.backIn) return uiText('hours.seasonPlain', 'Closed for the season');
    const month = uiText(`month.${String(status.backIn).toLowerCase()}`, status.backIn);
    return uiText('hours.season', 'Closed for the season · back in {month}').replace('{month}', month);
  }
  const day = uiText(`day.${String(status.opensDay || '').toLowerCase()}`, status.opensDay || '');
  return uiText('hours.closed', 'Closed · opens {day} {time}')
    .replace('{day}', day)
    .replace('{time}', status.opensAt || '');
}

function incentiveBadgeHtml(resource) {
  const incentive = resource?.incentive;
  if (!incentive || !incentive.name) return '';
  const cap = incentive.cap ? ` (${incentive.cap})` : '';
  return `<span class="result-badge farmers-incentive">${escapeHtml(incentive.name + cap)}</span>`;
}

function hoursStatusCardHtml(resource) {
  const status = hoursStatusFor(resource);
  if (!status || status.state === 'unknown') return '';
  return `<div class="hours-status hours-status--${status.state}">${escapeHtml(hoursStatusLabel(status))}</div>`;
}

function formatResultMiles(miles) {
  if (!Number.isFinite(miles)) return '';
  const shown = miles < 0.05 ? 0.1 : miles;
  return `${shown.toFixed(1)} mi`;
}

// Icons: Lucide (https://lucide.dev), ISC license.
function lucideSvg(inner) {
  return `<svg class="result-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

const LUCIDE = {
  'shopping-cart': '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  package: '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><polyline points="3.29 7 12 12 20.71 7"/><path d="m7.5 4.27 9 5.15"/>',
  utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  apple: '<path d="M12 6.528V3a1 1 0 0 1 1-1h0"/><path d="M18.237 21A15 15 0 0 0 22 11a6 6 0 0 0-10-4.472A6 6 0 0 0 2 11a15.1 15.1 0 0 0 3.763 10 3 3 0 0 0 3.648.648 5.5 5.5 0 0 1 5.178 0A3 3 0 0 0 18.237 21"/>',
  school: '<path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M18 5v16"/><path d="m4 6 7.106-3.79a2 2 0 0 1 1.788 0L20 6"/><path d="m6 11-3.52 2.147a1 1 0 0 0-.48.854V19a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a1 1 0 0 0-.48-.853L18 11"/><path d="M6 5v16"/><circle cx="12" cy="9" r="2"/>',
  baby: '<path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M15 12h.01"/><path d="M19.38 6.813A9 9 0 0 1 20.8 10.2a2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/><path d="M9 12h.01"/>',
  carrot: '<path d="M2.27 21.7s9.87-3.5 12.73-6.36a4.5 4.5 0 0 0-6.36-6.37C5.77 11.84 2.27 21.7 2.27 21.7zM8.64 14l-2.05-2.04M15.34 15l-2.46-2.46"/><path d="M22 9s-1.33-2-3.5-2C16.86 7 15 9 15 9s1.33 2 3.5 2S22 9 22 9z"/><path d="M15 2s-2 1.33-2 3.5S15 9 15 9s2-1.84 2-3.5C17 3.33 15 2 15 2z"/>',
  droplet: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>',
  'test-tube': '<path d="M14.5 2v17.5c0 1.4-1.1 2.5-2.5 2.5c-1.4 0-2.5-1.1-2.5-2.5V2"/><path d="M8.5 2h7"/><path d="M14.5 16h-5"/>',
  'building-2': '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/>',
  stethoscope: '<path d="M11 2v2"/><path d="M5 2v2"/><path d="M5 3H4a2 2 0 0 0-2 2v4a6 6 0 0 0 12 0V5a2 2 0 0 0-2-2h-1"/><path d="M8 15a6 6 0 0 0 12 0v-3"/><circle cx="20" cy="10" r="2"/>',
  'heart-pulse': '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/><path d="M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  ambulance: '<path d="M10 10H6"/><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.28a1 1 0 0 0-.684-.948l-1.923-.641a1 1 0 0 1-.578-.502l-1.539-3.076A1 1 0 0 0 16.382 8H14"/><path d="M8 8v4"/><path d="M9 18h6"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
  hospital: '<path d="M12 7v4"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M14 9h-4"/><path d="M18 11h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2"/><path d="M18 21V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16"/>',
  footprints: '<path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/><path d="M16 17h4"/><path d="M4 13h4"/>',
  bus: '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  heart: '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/>',
};

function categoryIconSvg(filterId) {
  const names = {
    snap: 'shopping-cart',
    food_bank: 'package',
    free_meals_all_ages: 'utensils',
    free_meals_under_18: 'apple',
    cep: 'school',
    wic: 'baby',
    farmers_market: 'carrot',
    water: 'droplet',
    water_well_testing: 'test-tube',
    water_utility: 'building-2',
    water_bill_help: 'receipt',
    health_center: 'stethoscope',
    free_clinic: 'heart-pulse',
    health_dept: 'building-2',
    pharmacy: 'pill',
    urgent_care: 'ambulance',
    hospital: 'hospital',
  };
  return lucideSvg(LUCIDE[names[filterId] || 'package']);
}

function savePlaceLabel(name, saved) {
  const place = name || 'this place';
  return saved ? `Remove ${place} from saved` : `Save ${place}`;
}

function setSaveButtonState(button, name, saved) {
  if (!button) return;
  button.setAttribute('aria-pressed', saved ? 'true' : 'false');
  button.setAttribute('aria-label', savePlaceLabel(name, saved));
}

function travelModeMarkup(bestMode, minutes) {
  if (bestMode === 'Bus') {
    return `<span class="result-mode">${lucideSvg(LUCIDE.bus)}Bus</span>`;
  }
  if (bestMode === 'Drive') {
    return `<span class="result-mode">${lucideSvg(LUCIDE.car)}Drive</span>`;
  }
  const mins = Number.isFinite(minutes) ? Math.max(1, Math.round(minutes)) : null;
  const label = mins ? `${mins} min walk` : 'Walk';
  return `<span class="result-mode">${lucideSvg(LUCIDE.footprints)}${label}</span>`;
}

function hoursStatusHtml(resource) {
  const status = hoursStatusFor(resource);
  if (!status) return '';
  return `<div class="hours-status hours-status--${status.state}">${escapeHtml(hoursStatusLabel(status))}</div>`;
}

function resourcePassesMapFilters(resource, activeFilterIds) {
  // Guard: never plot null-coord / needsGeocode rows (toFixed would throw).
  if (!Number.isFinite(resource?.lat) || !Number.isFinite(resource?.lng)) {
    return false;
  }
  // Dashboard gate first: a resource from another dashboard never plots, even
  // if a stale hash left its checkbox ticked.
  if (getResourceDomain(resource) !== activeDomain) return false;

  const filterId = getResourceFilterId(resource);
  if (!activeFilterIds.includes(filterId)) return false;
  if (
    resource.category === 'water' &&
    !isWaterVerified(resource) &&
    !showUnverifiedWaterLocations()
  ) {
    return false;
  }
  if (
    resource.category === 'health' &&
    !isHealthVerified(resource) &&
    !showUnverifiedHealthLocations()
  ) {
    return false;
  }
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
  if (resource.category === 'water') {
    return buildWaterAccessPopupHtml(resource);
  }
  if (resource.category === 'health') {
    return buildHealthPopupHtml(resource);
  }

  const name = escapeHtml(resource.name);
  const address = escapeHtml(resource.address);
  const hoursLine = `${hoursStatusHtml(resource)}${incentiveBadgeHtml(resource)}${
    resource.hours
      ? `<div style="font-size: 12px; color: #666; margin-top:6px;">Hours: ${escapeHtml(
          resource.hours
        )}</div>`
      : ''
  }`;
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
    showAddressError('Type a street or ZIP code.');
    return;
  }

  shareApproxLat = null;
  shareApproxLng = null;

  if (!window.ProvideDataSources) {
    showResultsMessage('<div class="results-state results-error-state"><p>Data layer failed to load. Refresh the page.</p></div>');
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
    // On phones the results list is tucked away, so say it by the search box.
    showAddressError(
      window.ProvideDataSources.lastGeocodeError === 'network'
        ? "The address lookup didn't answer. Check your connection and try again, or search a ZIP code."
        : "We couldn't find that place. Check the spelling, or try a ZIP code."
    );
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
      'This address is outside NC - please enter a North Carolina address or ZIP code.'
    );
    return;
  }

  const generationBefore = searchGeneration;
  await runSearchAt(geocoded.lat, geocoded.lng, {
    showHomeMarker: !isZipOnlyQuery(addressInput),
  });
  // Say where we searched. A typo can still match somewhere in NC, and the
  // only clue would otherwise be an unfamiliar map.
  if (searchGeneration === generationBefore + 1 && geocoded.displayName) {
    const place = String(geocoded.displayName)
      .replace(/,\s*United States(?: of America)?$/i, '')
      .replace(/,\s*North Carolina(?=,|$)/i, ', NC')
      // Drop a business name in front of a street address
      // ("Dr Smith & Associates, 100 North Tryon Street, ...").
      .replace(/^[^,\d][^,]*,\s*(?=\d)/, '');
    setSearchStatus(`Showing places near <strong>${escapeHtml(place)}</strong>`);
  }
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
  if (markersLayerGroup) {
    markersLayerGroup.clearLayers();
  } else {
    markersLayer.forEach((marker) => map.removeLayer(marker));
  }
  markersLayer = [];
}

function createResourceCircleMarker(resource, availability) {
  const options = getMarkerPathOptions(resource, availability);
  options.interactive = true;
  if (resourceMarkerRenderer) {
    options.renderer = resourceMarkerRenderer;
  }
  return L.circleMarker([resource.lat, resource.lng], options);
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
    interactive: false,
  }).addTo(map);
}

function syncSearchMapCenter(lat, lng) {
  searchCenter = { lat, lng };
  drawRadiusCircle(lat, lng, selectedMiles);
  if (homeMarker) {
    homeMarker.setLatLng([lat, lng]);
  }
  window.ProvideSnap?.setCenter?.(lat, lng);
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

function httpUrl(value) {
  const text = value == null ? '' : String(value).trim();
  return /^https?:\/\//i.test(text) ? text : '';
}

function sourceLinkUrl(resource) {
  const direct = httpUrl(resource?.sourceUrl);
  if (direct) return direct;
  if (Array.isArray(resource?.sources)) {
    for (const entry of resource.sources) {
      const url = httpUrl(entry && (entry.url || entry.href));
      if (url) return url;
    }
  }
  return httpUrl(resource?.source);
}

function sourceFootnoteHtml(resource) {
  const text = resource?.source ? String(resource.source).trim() : '';
  if (!text) return '';
  const href = sourceLinkUrl(resource);
  const safe = escapeValueForHtml(text);
  const body = href
    ? `<a href="${escapeValueForHtml(href)}" target="_blank" rel="noopener noreferrer">${safe}</a>`
    : safe;
  return `Source: ${body}`;
}

let transitAgencyByRouteId = null;

function agencyNameForRoutes(routeIds) {
  if (!Array.isArray(routeIds) || !routeIds.length || !transitRouteFeatures.length) return '';
  if (!transitAgencyByRouteId) {
    transitAgencyByRouteId = new Map();
    transitRouteFeatures.forEach((feature) => {
      const props = feature?.properties || {};
      if (!props.route_id || !props.agency_name) return;
      const key = String(props.route_id);
      const names = transitAgencyByRouteId.get(key) || new Set();
      names.add(String(props.agency_name));
      transitAgencyByRouteId.set(key, names);
    });
  }
  const names = new Set();
  routeIds.forEach((id) => {
    const found = transitAgencyByRouteId.get(String(id));
    if (found) found.forEach((name) => names.add(name));
  });
  if (names.size !== 1) return '';
  return [...names][0];
}

function walkTimePhrase(minutes) {
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins < 1) return 'less than 1 min walk';
  return `about ${Math.round(mins)} min walk`;
}

function stopValueHtml(stop) {
  const agency = agencyNameForRoutes(stop?.route_ids);
  const title = agency
    ? `${escapeValueForHtml(stop.stop_name)} · ${escapeValueForHtml(agency)}`
    : escapeValueForHtml(stop.stop_name);
  return `<span class="detail-stop-name">${title}</span><span class="detail-stop-walk">${escapeValueForHtml(walkTimePhrase(stop.walk_min))}</span>`;
}

function detailButtonLabel(longText, shortText) {
  const label = document.createElement('span');
  label.className = 'detail-btn-label';
  const longEl = document.createElement('span');
  longEl.className = 'detail-btn-label-long';
  longEl.textContent = longText;
  const shortEl = document.createElement('span');
  shortEl.className = 'detail-btn-label-short';
  shortEl.hidden = true;
  shortEl.textContent = shortText;
  label.append(longEl, shortEl);
  return label;
}

function fitDetailButtons(panel) {
  panel.querySelectorAll('.detail-btn').forEach((btn) => {
    const longEl = btn.querySelector('.detail-btn-label-long');
    const shortEl = btn.querySelector('.detail-btn-label-short');
    if (!longEl || !shortEl) return;
    longEl.hidden = false;
    shortEl.hidden = true;
    if (btn.scrollWidth > btn.clientWidth + 1) {
      longEl.hidden = true;
      shortEl.hidden = false;
    }
  });
}

function fitDetailPills(panel) {
  panel.querySelectorAll('#detail-type-badge').forEach((el) => {
    if (!el.textContent.trim()) return;
    el.classList.remove('is-wrapped');
    const line = parseFloat(getComputedStyle(el).lineHeight) || 16;
    el.classList.toggle('is-wrapped', el.scrollHeight > line * 1.6);
  });
}

function fitDetailDescriptions(panel) {
  panel.querySelectorAll('.detail-description').forEach((paragraph) => {
    if (paragraph.dataset.expanded === 'true') return;
    paragraph.classList.remove('is-clamped');
    const line = parseFloat(getComputedStyle(paragraph).lineHeight) || 18;
    paragraph.querySelectorAll('.detail-more').forEach((button) => button.remove());
    const linePx = Number.isFinite(line) ? line : 20;
    const over = paragraph.scrollHeight > linePx * 4 + 1;
    if (!over) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'detail-more';
    button.textContent = 'Show more';
    button.addEventListener('click', () => {
      const open = paragraph.dataset.expanded === 'true';
      paragraph.dataset.expanded = open ? 'false' : 'true';
      const expanded = paragraph.dataset.expanded === 'true';
      paragraph.classList.toggle('is-clamped', !expanded);
      button.textContent = expanded ? 'Show less' : 'Show more';
      if (expanded) paragraph.append(button);
      else paragraph.prepend(button);
    });
    paragraph.prepend(button);
    paragraph.classList.add('is-clamped');
  });
}

function fitDetailPanel(panel) {
  if (!panel || panel.classList.contains('hidden')) return;
  fitDetailPills(panel);
  fitDetailDescriptions(panel);
  fitDetailButtons(panel);
}

function showDetailPanelForResource(resource, marker) {
  if (!resource) return;

  const detailPanel = document.getElementById('detail-panel');
  const detailTypeBadge = document.getElementById('detail-type-badge');
  const detailName = document.getElementById('detail-name');
  const detailAddress = document.getElementById('detail-address');
  const detailFacts = document.getElementById('detail-facts');
  const detailAbout = document.getElementById('detail-about');
  const detailSource = document.getElementById('detail-source');
  const detailActions = document.getElementById('detail-actions');
  if (!detailPanel || !detailTypeBadge || !detailName || !detailAddress || !detailFacts || !detailAbout || !detailSource || !detailActions) {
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
  // Reuse the marker's own color logic so healthcare and water subtypes get
  // their real color instead of falling back to the category default.
  const badgeColor = availability.markerMode === 'seasonal_inactive'
    ? '#9ca3af'
    : getResourceMarkerColor(resource, availability);
  detailTypeBadge.textContent = availability.seasonLabel || getResourceDisplayLabel(resource);
  detailTypeBadge.style.display = 'inline-block';
  detailTypeBadge.style.padding = '4px 10px';
  detailTypeBadge.style.borderRadius = '';
  if (badgeColor) {
    detailTypeBadge.style.background = `${badgeColor}22`;
    detailTypeBadge.style.setProperty('--badge', badgeColor);
    detailTypeBadge.style.color = '';
    detailTypeBadge.style.border = `1px solid ${badgeColor}55`;
  } else {
    detailTypeBadge.style.background = 'transparent';
    detailTypeBadge.style.removeProperty('--badge');
    detailTypeBadge.style.border = '1px solid rgba(148,163,184,0.4)';
    detailTypeBadge.style.color = 'var(--text)';
  }

  detailName.textContent = resource.name || '';
  detailAddress.textContent = resource.address || '';

  const travelKey = getResourceTravelKey(resource);
  let travel = resourceTravelCache.get(travelKey);

  // Nearest-stop lookup is skipped during bulk renderMarkers when the transit
  // overlay is off (performance). Resolve on demand for the detail panel.
  if (
    transitDataLoaded &&
    transitStopFeatures.length &&
    (!travel?.stopToResource || (searchCenter && !travel?.centerNearestStop))
  ) {
    const stopToResource = window.ProvideDataSources.getNearestStop(
      resource.lat,
      resource.lng,
      transitStopFeatures
    );
    const centerNearestStop = searchCenter
      ? window.ProvideDataSources.getNearestStop(
          searchCenter.lat,
          searchCenter.lng,
          transitStopFeatures
        )
      : null;
    travel = {
      ...(travel || {}),
      stopToResource: stopToResource || travel?.stopToResource || null,
      centerNearestStop:
        centerNearestStop || travel?.centerNearestStop || null,
    };
    resourceTravelCache.set(travelKey, travel);
  }

  const factRow = (label, valHtml) => `
    <div class="detail-fact">
      <div class="detail-fact-label">${escapeValueForHtml(label)}</div>
      <div class="detail-fact-value">${valHtml}</div>
    </div>
  `;
  const aboutCopy = (html, extraClass) =>
    `<p class="detail-about-copy${extraClass ? ` ${extraClass}` : ''}">${html}</p>`;

  const phone = resource.phone ? String(resource.phone).trim() : '';
  const hours = resource.hours ? String(resource.hours).trim() : '';
  const snapStoreType = resource.storeType ? String(resource.storeType).trim() : '';

  const phoneHtml = phone
    ? `<a href="tel:${String(phone).replace(/[^\d+]/g, '')}">${escapeValueForHtml(phone)}</a>`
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
        // Skip the raw USDA type when it already says the same thing.
        return snapStoreType.toLowerCase() === label.toLowerCase()
          ? escapeValueForHtml(label)
          : `${escapeValueForHtml(snapStoreType)} · ${label}`;
      })()
    : '';

  const hoursStatus = hoursStatusFor(resource);
  const hoursParts = [];
  if (hoursStatus && hoursStatus.state !== 'unknown') {
    hoursParts.push(
      `<span class="hours-status hours-status--${hoursStatus.state}">${escapeHtml(hoursStatusLabel(hoursStatus))}</span>`
    );
  }
  if (hours) hoursParts.push(escapeValueForHtml(hours).replace(/\n/g, '<br/>'));

  const factParts = [];
  const aboutParts = [];
  if (phoneHtml) factParts.push(factRow('Phone', phoneHtml));
  if (hoursParts.length) factParts.push(factRow('Hours', hoursParts.join('<br/>')));
  if (travel?.centerNearestStop) {
    factParts.push(factRow('Nearest bus stop to you', stopValueHtml(travel.centerNearestStop)));
  }
  if (travel?.stopToResource) {
    factParts.push(factRow('Nearest bus stop to this place', stopValueHtml(travel.stopToResource)));
  }
  if (resource.incentive?.name) {
    const extra = resource.incentive.cap ? ` (${resource.incentive.cap})` : '';
    const link = resource.incentive.sourceUrl
      ? ` <a href="${escapeValueForHtml(resource.incentive.sourceUrl)}">Source</a>`
      : '';
    factParts.push(
      factRow(
        'SNAP match',
        `${escapeValueForHtml(resource.incentive.name + extra)}. ${escapeValueForHtml(resource.incentive.howToRedeem || '')}${link}`
      )
    );
  }
  if (snapTypeHtml) factParts.push(factRow('SNAP type', snapTypeHtml));

  if (resource.category === 'water') {
    const venue = resource.venueType || 'mapped_fixture';
    const subtype = resource.waterResourceType || 'fixture';
    if (subtype === 'testing' || subtype === 'well_testing' || venue === 'health_dept') {
      aboutParts.push(aboutCopy(escapeValueForHtml(WATER_PRIVATE_WELL_LINE)));
    }
    if (
      (venue === 'extension_office' || venue === 'lab') &&
      resource.services &&
      String(resource.services).trim()
    ) {
      factParts.push(factRow('Services', escapeValueForHtml(String(resource.services).trim())));
    }
    if (resource.accessType) {
      factParts.push(factRow('Access', escapeValueForHtml(String(resource.accessType))));
    }
    if (
      venue === 'library' ||
      venue === 'park' ||
      venue === 'rec_center' ||
      venue === 'campus' ||
      venue === 'rest_area'
    ) {
      aboutParts.push(aboutCopy(escapeValueForHtml(WATER_HOURS_CAVEAT)));
    }
    if (
      venue === 'park' &&
      resource.seasonalNote &&
      String(resource.seasonalNote).trim()
    ) {
      factParts.push(factRow('Season', escapeValueForHtml(String(resource.seasonalNote).trim())));
    }
    if (resource.administers) {
      factParts.push(factRow('Program', escapeValueForHtml(String(resource.administers))));
    }
    const inferenceNote = getWaterInferenceNote(resource);
    if (inferenceNote) {
      aboutParts.push(aboutCopy(escapeValueForHtml(inferenceNote)));
    } else if (venue === 'mapped_fixture' && isWaterVerified(resource)) {
      aboutParts.push(
        aboutCopy(
          'Community-mapped on OpenStreetMap. Availability and working condition aren\'t guaranteed.'
        )
      );
    }

    if (subtype === 'utility' && resource.serviceNote) {
      if (Number.isFinite(Number(resource.populationServed))) {
        factParts.push(
          factRow(
            'Serves',
            `${escapeValueForHtml(Number(resource.populationServed).toLocaleString())} people`
          )
        );
      }
      aboutParts.push(
        aboutCopy(escapeValueForHtml(String(resource.serviceNote)), 'detail-description')
      );
    }
  }

  if (resource.category === 'health') {
    if (resource.slidingScale) {
      aboutParts.push(aboutCopy('Sliding scale &middot; uninsured accepted'));
    } else if (resource.emergencyServices) {
      aboutParts.push(
        aboutCopy('Emergency department &middot; must treat regardless of ability to pay')
      );
    }
    if (resource.serviceNote) {
      aboutParts.push(aboutCopy(escapeValueForHtml(resource.serviceNote), 'detail-description'));
    }
    if (!isHealthVerified(resource)) {
      aboutParts.push(
        aboutCopy(
          'Community-mapped on OpenStreetMap. Services and hours aren\'t confirmed against a program registry - call before going.'
        )
      );
    }
  }

  detailFacts.innerHTML = factParts.join('');
  detailFacts.hidden = factParts.length === 0;
  detailAbout.innerHTML = aboutParts.join('');
  detailAbout.hidden = aboutParts.length === 0;
  const sourceHtml = sourceFootnoteHtml(resource);
  detailSource.innerHTML = sourceHtml;
  detailSource.hidden = !sourceHtml;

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
  directionsLink.setAttribute('aria-label', 'Get directions');
  directionsLink.innerHTML =
    '<svg class="detail-btn-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h12M13 6l6 6-6 6" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  directionsLink.appendChild(detailButtonLabel('Get directions', 'Directions'));
  detailActions.appendChild(directionsLink);

  const secondaryRow = document.createElement('div');
  secondaryRow.className = 'detail-actions-secondary';

  const callBtn = document.createElement('button');
  callBtn.className = 'detail-btn detail-btn--ghost';
  callBtn.type = 'button';
  callBtn.setAttribute('aria-label', 'Call');
  callBtn.innerHTML =
    '<svg class="detail-btn-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M22 16.92v2.1a2 2 0 01-2.18 2 19.8 19.8 0 01-8.63-3.07 19.5 19.5 0 01-6-6A19.8 19.8 0 013 5.18 2 2 0 015 3h2.09a2 2 0 012 1.72c.12.9.33 1.78.62 2.63a2 2 0 01-.45 2.11L8.09 10.9a16 16 0 006 6l1.44-1.17a2 2 0 012.11-.45c.85.29 1.73.5 2.63.62a2 2 0 011.73 2.02z" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  callBtn.appendChild(detailButtonLabel('Call', 'Call'));
  if (phone) {
    callBtn.addEventListener('click', () => {
      window.location.href = `tel:${String(phone).replace(/[^\d+]/g, '')}`;
    });
    secondaryRow.appendChild(callBtn);
  } else {
    secondaryRow.classList.add('is-single');
  }

  const copyBtn = document.createElement('button');
  copyBtn.className = 'detail-btn detail-btn--ghost';
  copyBtn.type = 'button';
  copyBtn.setAttribute('aria-label', 'Copy address');
  copyBtn.innerHTML =
    '<svg class="detail-btn-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" stroke-width="1.75"/><path d="M5 15V5a2 2 0 012-2h10" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const copyLabel = detailButtonLabel('Copy address', 'Copy');
  copyBtn.appendChild(copyLabel);
  const setCopyLabel = (longText, shortText) => {
    copyLabel.querySelector('.detail-btn-label-long').textContent = longText;
    copyLabel.querySelector('.detail-btn-label-short').textContent = shortText;
    fitDetailButtons(detailPanel);
  };
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(resource.address || '');
      setCopyLabel('Copied', 'Copied');
      setTimeout(() => setCopyLabel('Copy address', 'Copy'), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = resource.address || '';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopyLabel('Copied', 'Copied');
      } catch {
        setCopyLabel('Copy failed', 'Failed');
      } finally {
        ta.remove();
        setTimeout(() => setCopyLabel('Copy address', 'Copy'), 2000);
      }
    }
  });
  secondaryRow.appendChild(copyBtn);
  detailActions.appendChild(secondaryRow);

  detailPanel.dataset.resourceKey = domKey;
  const detailSave = document.getElementById('detail-save');
  if (detailSave && window.ProvideSaved) {
    const on = window.ProvideSaved.has(getResourceDomain(resource), domKey);
    setSaveButtonState(detailSave, resource.name, on);
    detailSave.onclick = (event) => {
      event.stopPropagation();
      const saved = window.ProvideSaved.toggle(getResourceDomain(resource), domKey, resource);
      setSaveButtonState(detailSave, resource.name, saved);
      setSaveButtonState(matchingCard?.querySelector('.save-heart'), resource.name, saved);
      if (showSavedOnly) renderAll();
      else syncSavedToggle();
    };
  }
  detailPanel.classList.remove('hidden');
  detailPanel.classList.add('detail-sheet-open');
  if (!detailPanel.dataset.fitBound) {
    detailPanel.dataset.fitBound = 'true';
    const fitObserver = new ResizeObserver(() => fitDetailPanel(detailPanel));
    fitObserver.observe(detailPanel);
    const fontObserver = new MutationObserver(() => fitDetailPanel(detailPanel));
    fontObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-font-scale'],
    });
  }
  fitDetailPanel(detailPanel);

  // Move focus to the heading so a mouse click does not ring the close button.
  try {
    detailPanel.dataset.open = 'true';
    const heading = document.getElementById('detail-name');
    if (heading) heading.focus({ preventScroll: true });
  } catch {
    /* noop */
  }
}

function renderMarkers(activeFilterIds) {
  const renderStartedAt =
    typeof performance !== 'undefined' && performance.now
      ? performance.now()
      : Date.now();

  clearMarkers();
  const visible = [];
  resourceTravelCache = new Map();

  const transitToggleOn = Boolean(
    document.getElementById('transit-toggle')?.checked
  );
  const centerNearestStop =
    transitToggleOn &&
    transitDataLoaded &&
    transitStopFeatures.length &&
    searchCenter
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

    const marker = createResourceCircleMarker(resource, availability);
    marker.provideResource = resource;

    marker.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      if (e.originalEvent) {
        L.DomEvent.stopPropagation(e.originalEvent);
        L.DomEvent.preventDefault(e.originalEvent);
      }
      showDetailPanelForResource(resource, marker);
    });

    marker.addTo(markersLayerGroup || map);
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
      miles: searchCenter
        ? haversineDistance(searchCenter.lat, searchCenter.lng, resource.lat, resource.lng)
        : Number.NaN,
      availability,
    });
  });

  if (foodDesertLayer && typeof foodDesertLayer.bringToBack === 'function') {
    foodDesertLayer.bringToBack();
  }
  if (waterQualityLayer && typeof waterQualityLayer.bringToBack === 'function') {
    waterQualityLayer.bringToBack();
  }
  if (
    healthVulnerabilityLayer &&
    typeof healthVulnerabilityLayer.bringToBack === 'function'
  ) {
    healthVulnerabilityLayer.bringToBack();
  }
  if (homeMarker && typeof homeMarker.bringToFront === 'function') {
    homeMarker.bringToFront();
  } else if (homeMarker && typeof homeMarker.setZIndexOffset === 'function') {
    homeMarker.setZIndexOffset(1000);
  }

  visible.sort((a, b) => a.bestTimeMin - b.bestTimeMin);

  const renderEndedAt =
    typeof performance !== 'undefined' && performance.now
      ? performance.now()
      : Date.now();
  const renderMs = Math.round(renderEndedAt - renderStartedAt);
  console.log(
    `[renderMarkers] ${renderMs}ms · ${visible.length} markers · radius ${selectedMiles}mi`
  );
  if (typeof window !== 'undefined') {
    window.__lastRenderMarkersMs = renderMs;
    window.__lastRenderMarkersCount = visible.length;
  }

  return visible;
}

function buildResultsLoadingHtml() {
  return `
    <div class="results-state results-loading-state" role="status" aria-live="polite">
      <div class="results-state-spinner" aria-hidden="true"></div>
      <p class="results-state-title">Searching nearby resources…</p>
      <p class="results-state-hint">${escapeHtml(getDomainConfig().loadingHint)}</p>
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
  <div class="results-notice">
    <strong>Limited results in this area</strong><br>
    Call <a href="tel:211">2-1-1</a> or visit
    <a href="https://nc211.org" target="_blank" rel="noopener noreferrer">nc211.org</a>
    for additional local food resources.
  </div>
`;

const LIMITED_WATER_BILL_HELP_HTML = `
  <div style="
    background: #e0f2fe;
    border: 1px solid #7dd3fc;
    border-radius: 6px;
    padding: 12px;
    font-size: 12px;
    color: #0369a1;
    margin-top: 8px;
  ">
    <strong style="color: #0c4a6e;">Water bill help is sparse on this map</strong><br/>
    Only a few curated utility programs are listed statewide. Call
    <strong style="color: #0284c7;">2-1-1</strong> or visit
    <a href="https://nc211.org" target="_blank" rel="noopener noreferrer" style="color: #0284c7;">nc211.org</a>
    for local water bill assistance and utility relief options.
  </div>
`;

function appendLimitedFoodResultsNotice() {
  const list = document.getElementById('results-list');
  if (!list) return;

  if (activeDomain !== 'food' || !searchCenter) return;
  const foodPantryResults = allResources.filter((r) => r.category === 'food_bank');
  if (foodPantryResults.length > 0) return;

  if (list.querySelector('[data-limited-food-notice]')) return;

  const notice = document.createElement('div');
  notice.setAttribute('data-limited-food-notice', '');
  notice.innerHTML = LIMITED_FOOD_RESULTS_HTML;
  list.appendChild(notice);
}

function appendLimitedWaterBillHelpNotice() {
  const list = document.getElementById('results-list');
  if (!list) return;

  if (activeDomain !== 'water' || !searchCenter) return;
  const billHelpResults = allResources.filter((r) => {
    if (r.category !== 'water') return false;
    return (r.waterResourceType || '') === 'bill_help';
  });
  if (billHelpResults.length > 0 || !searchCenter) return;

  if (list.querySelector('[data-limited-water-bill-notice]')) return;

  const notice = document.createElement('div');
  notice.setAttribute('data-limited-water-bill-notice', '');
  notice.innerHTML = LIMITED_WATER_BILL_HELP_HTML;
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
  document.getElementById('results-count').textContent = isLoading
    ? uiText('results.searching', 'Searching…')
    : '-';
  if (hideStats && statsBar) statsBar.classList.add('hidden');
  if (!isLoading) {
    appendLimitedFoodResultsNotice();
    appendLimitedWaterBillHelpNotice();
  }
}

function syncSavedToggle() {
  const wrap = document.querySelector('.results-view-toggle');
  if (!wrap) return;
  const count = window.ProvideSaved ? window.ProvideSaved.list(activeDomain).length : 0;
  wrap.hidden = count === 0;
  if (count === 0 && showSavedOnly) {
    showSavedOnly = false;
    document.getElementById('results-view-all')?.setAttribute('aria-pressed', 'true');
    document.getElementById('results-view-saved')?.setAttribute('aria-pressed', 'false');
  }
}

function syncSnapLink(show) {
  const link = document.getElementById('snap-open');
  if (link) link.hidden = !show;
}

function updateFiltersBadge() {
  const badge = document.getElementById('filters-change-count');
  if (!badge) return;
  let changes = 0;
  document.querySelectorAll('#filters-drawer-panel input[type="checkbox"]').forEach((el) => {
    if (el.checked !== el.defaultChecked) changes += 1;
  });
  badge.hidden = changes === 0;
  badge.textContent = String(changes);
}

function renderResultsPanel(visibleEntries) {
  const list = document.getElementById('results-list');
  if (!list) {
    setSearchStatus('');
    return;
  }

  let entries = visibleEntries;
  syncSavedToggle();
  if (showSavedOnly && window.ProvideSaved) {
    const activeFilterIds = getActiveFilterIds();
    const today = window.ProvideDataSources?.getMapToday?.();
    entries = window.ProvideSaved.list(activeDomain)
      .filter((resource) => {
        if (!Number.isFinite(resource?.lat) || !Number.isFinite(resource?.lng)) return false;
        const filterId = getResourceFilterId(resource);
        if (filterId && activeFilterIds.length && !activeFilterIds.includes(filterId)) return false;
        return true;
      })
      .map((resource) => ({
        resource,
        marker: null,
        bestMode: 'Walk',
        bestTimeMin: searchCenter
          ? estimateWalkingMinutes(searchCenter.lat, searchCenter.lng, resource)
          : Number.POSITIVE_INFINITY,
        availability: classifyResourceAvailability(resource, today),
        miles: searchCenter
          ? haversineDistance(searchCenter.lat, searchCenter.lng, resource.lat, resource.lng)
          : Number.POSITIVE_INFINITY,
      }))
      .sort((a, b) => a.miles - b.miles);
  }

  const placeholder = document.getElementById('results-placeholder');
  const visibleResources = entries.map((entry) => entry.resource);

  document.getElementById('results-count').textContent = uiText('results.count', 'Showing {n} locations').replace(
    '{n}',
    String(visibleResources.length)
  );

  if (!visibleResources.length) {
    // Distinguish "nothing loaded here" from "this dashboard has nothing here",
    // since with three dashboards the second is far more likely and the
    // referral to call differs by dashboard.
    const hasOtherDomainResults = allResources.some(
      (r) => getResourceDomain(r) !== activeDomain
    );
    const emptyMsg = allResources.length
      ? hasOtherDomainResults
        ? getDomainConfig().emptyMessage
        : uiText('results.emptyFilters', 'No resources match the selected filters')
      : uiText('results.emptyArea', 'No results found in this area');
    const emptyHint = allResources.length
      ? uiText(
          'results.emptyHintFilters',
          'Try expanding your radius, or switch dashboards from the menu at the top of the sidebar.'
        )
      : uiText(
          'results.emptyHintArea',
          'Try expanding your radius or searching a nearby ZIP code.'
        );
    showResultsMessage(buildResultsEmptyHtml(emptyMsg, emptyHint), {
      hideStats: allResources.length === 0,
    });
    syncSnapLink(false);
    notifyMobileResultsAvailability(true);
    return;
  }

  notifyMobileResultsAvailability(true);

  setSearchStatus('');
  if (placeholder) placeholder.style.display = 'none';
  list.innerHTML = '';

  const fragment = document.createDocumentFragment();

  entries.forEach(({ resource, marker, bestMode, bestTimeMin, miles, availability }) => {
    const filterId = getResourceFilterId(resource);
    const cardClass =
      CARD_CLASS_MAP[filterId] ||
      CARD_CLASS_MAP[resource.category] ||
      'foodbank';
    const card = document.createElement('div');
    card.className = `result-card ${cardClass}${
      availability?.markerMode === 'seasonal_inactive' ? ' seasonal-inactive' : ''
    }`;
    card.dataset.resourceKey = getResourceDomKey(resource);
    card.tabIndex = 0;
    const displayLabel = getResourceDisplayLabel(resource);
    const milesLabel = formatResultMiles(miles);
    const modeSentence =
      bestMode === 'Bus' ? 'Best by bus.' : bestMode === 'Drive' ? 'Best by driving.' : 'Best by walking.';
    card.setAttribute(
      'aria-label',
      `${resource.name}. ${displayLabel}. ${milesLabel ? `${milesLabel}. ` : ''}${modeSentence}${
        availability?.seasonLabel ? ` ${availability.seasonLabel}.` : ''
      } Activate for details.`
    );
    const badgeColor = getResourceMarkerColor(resource, availability);
    const seasonBadge = availability?.seasonLabel
      ? `<span class="result-badge seasonal-badge">${escapeHtml(
          availability.seasonLabel
        )}</span>`
      : '';
    const origin = searchCenter ? `${searchCenter.lat},${searchCenter.lng}` : '';
    const directionsHref = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(
      origin
    )}&destination=${resource.lat},${resource.lng}`;
    const phone = resource.phone ? String(resource.phone).trim() : '';
    const telDigits = phone.replace(/[^\d+]/g, '');
    const telHref = telDigits ? `tel:${telDigits}` : '';
    const callBtn = telHref
      ? `<a class="copy-link-btn result-action" href="${escapeHtml(telHref)}" aria-label="Call ${escapeHtml(resource.name)}">${lucideSvg('<path d="M7 3h4l1.2 3.2-2 1.2a12 12 0 0 0 6.4 6.4l1.2-2L21 13v4a2 2 0 0 1-2.2 2A16 16 0 0 1 5 7.2 2 2 0 0 1 7 3z"/>')}Call</a>`
      : '';
    card.innerHTML = `
      <div class="result-icon" style="--result-tint: ${badgeColor}">${categoryIconSvg(filterId)}</div>
      <div class="result-body">
        <div class="result-name">${escapeHtml(resource.name)}</div>
        <div class="result-address">${escapeHtml(resource.address || '')}</div>
        <div class="result-tags">
          <span class="result-badge result-badge--tinted" style="--badge: ${badgeColor}; background: ${badgeColor}22;">
            ${escapeHtml(displayLabel)}
          </span>
          ${seasonBadge}
          ${incentiveBadgeHtml(resource)}
          ${hoursStatusCardHtml(resource)}
        </div>
        <div class="result-actions">
          <a class="copy-link-btn result-action" href="${escapeHtml(directionsHref)}" target="_blank" rel="noopener noreferrer" aria-label="Directions to ${escapeHtml(resource.name)}">${lucideSvg('<path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z"/><circle cx="12" cy="11" r="2"/>')}Directions</a>
          ${callBtn}
        </div>
      </div>
      <div class="result-aside">
        <button type="button" class="save-heart" aria-pressed="false" aria-label="Save ${escapeHtml(resource.name)}">
          ${lucideSvg(LUCIDE.heart)}
        </button>
        ${milesLabel ? `<div class="result-miles">${escapeHtml(milesLabel)}</div>` : ''}
        ${travelModeMarkup(bestMode, bestTimeMin)}
      </div>
    `;
    card.addEventListener('click', () => {
      showDetailPanelForResource(resource, marker);
    });
    card.querySelectorAll('.result-action').forEach((action) => {
      action.addEventListener('click', (event) => {
        event.stopPropagation();
      });
    });
    const heart = card.querySelector('.save-heart');
    if (heart && window.ProvideSaved) {
      const savedNow = window.ProvideSaved.has(getResourceDomain(resource), card.dataset.resourceKey);
      setSaveButtonState(heart, resource.name, savedNow);
      heart.addEventListener('click', (event) => {
        event.stopPropagation();
        const on = window.ProvideSaved.toggle(getResourceDomain(resource), card.dataset.resourceKey, resource);
        setSaveButtonState(heart, resource.name, on);
        const detailSave = document.getElementById('detail-save');
        if (detailSave && document.getElementById('detail-panel')?.dataset.resourceKey === card.dataset.resourceKey) {
          setSaveButtonState(detailSave, resource.name, on);
        }
        if (showSavedOnly) renderAll();
        else syncSavedToggle();
      });
    }
    card.addEventListener('keydown', (e) => {
      if (e.target !== card) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        showDetailPanelForResource(resource, marker);
      }
    });
    fragment.appendChild(card);
  });

  list.appendChild(fragment);
  syncSnapLink(activeDomain === 'food');
  appendLimitedFoodResultsNotice();
  appendLimitedWaterBillHelpNotice();
  notifyMobileResultsAvailability(true);
}

function countResourcesByCategory(resources) {
  /** @type {Record<string, number>} */
  const counts = {};
  const today = window.ProvideDataSources.getMapToday();
  resources.forEach((r) => {
    const availability = classifyResourceAvailability(r, today);
    // Out-of-season sites are not counted as currently available.
    if (!availability.currentlyAvailable) return;
    const filterId = getResourceFilterId(r);
    if (!filterId) return;
    counts[filterId] = (counts[filterId] || 0) + 1;
  });
  return counts;
}

function applyStatsCounts(counts) {
  document.querySelectorAll('#stats-bar .stat-item[data-stat]').forEach((item) => {
    const num = item.querySelector('.stat-num');
    const value = counts[item.dataset.stat] || 0;
    if (num) num.textContent = String(value);
    item.classList.toggle('is-zero', value === 0);
  });

  document.querySelectorAll('#stats-bar .stats-group[data-domain]').forEach((group) => {
    group.hidden = group.dataset.domain !== activeDomain;
  });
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
        uiText('results.loadError', "Couldn't load map data"),
        uiText('results.loadHint', 'Please refresh the page and try again.')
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
  if (textEl) textEl.textContent = isLoading ? 'Finding you...' : 'Use my location';
}

const locateBtn = document.getElementById('locate-btn');
if (locateBtn) {
  locateBtn.addEventListener('click', () => {
    if (!navigator.geolocation) {
      showAddressError("Geolocation isn't supported by your browser.");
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
            "Couldn't detect your location. Try entering an address manually."
          );
        }

        setLocateBtnLoading(false);
      },
      (err) => {
        const messages = {
          1: 'Location access denied. Please enter an address manually.',
          2: "Couldn't determine your location. Try entering an address manually.",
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
    updateFiltersBadge();
    if (searchCenter || allResources.length) renderAll();
  });
});

document.getElementById('filters-drawer-panel')?.addEventListener('change', updateFiltersBadge);
updateFiltersBadge();

function setResultsView(saved) {
  showSavedOnly = saved;
  const allBtn = document.getElementById('results-view-all');
  const savedBtn = document.getElementById('results-view-saved');
  if (allBtn) allBtn.setAttribute('aria-pressed', saved ? 'false' : 'true');
  if (savedBtn) savedBtn.setAttribute('aria-pressed', saved ? 'true' : 'false');
  if (searchCenter || allResources.length || saved) renderAll();
}

document.getElementById('results-view-all')?.addEventListener('click', () => setResultsView(false));
document.getElementById('results-view-saved')?.addEventListener('click', () => setResultsView(true));

const snapGroceryOnlyCb = document.getElementById('snap-grocery-only');
if (snapGroceryOnlyCb) {
  snapGroceryOnlyCb.addEventListener('change', () => {
    if (searchCenter || allResources.length) renderAll();
  });
}

const waterShowUnverifiedCb = document.getElementById('water-show-unverified');
if (waterShowUnverifiedCb) {
  waterShowUnverifiedCb.addEventListener('change', () => {
    if (searchCenter || allResources.length) renderAll();
  });
}

const healthShowUnverifiedCb = document.getElementById('health-show-unverified');
if (healthShowUnverifiedCb) {
  healthShowUnverifiedCb.addEventListener('change', () => {
    if (searchCenter || allResources.length) renderAll();
  });
}

document.getElementById('detail-close').addEventListener('click', () => {
  closeDetailPanel();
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
      deactivateOtherChoropleth('food');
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

const healthVulnerabilityToggle = document.getElementById(
  'health-vulnerability-toggle'
);
if (healthVulnerabilityToggle) {
  healthVulnerabilityToggle.addEventListener('change', async (e) => {
    const toggle = e.target;
    const legend = document.getElementById('health-vulnerability-legend');
    const label = getHealthVulnerabilityToggleLabel();

    if (toggle.checked) {
      deactivateOtherChoropleth('health');
      if (label) label.textContent = 'Loading...';
      try {
        await renderHealthVulnerabilityOverlay();
      } finally {
        if (toggle.checked && label) {
          label.textContent = HEALTH_VULNERABILITY_LABEL;
        }
      }
      if (toggle.checked && legend) {
        legend.classList.remove('hidden');
        legend.hidden = false;
      }
    } else {
      removeHealthVulnerabilityOverlay();
      if (legend) {
        legend.classList.add('hidden');
        legend.hidden = true;
      }
      if (label) label.textContent = HEALTH_VULNERABILITY_LABEL;
    }
  });
}

const waterQualityToggle = document.getElementById('water-quality-toggle');
if (waterQualityToggle) {
  waterQualityToggle.addEventListener('change', async (e) => {
    const toggle = e.target;
    const legend = document.getElementById('water-quality-legend');
    const label = getWaterQualityToggleLabel();

    if (toggle.checked) {
      deactivateOtherChoropleth('water');
      if (label) label.textContent = 'Loading...';
      try {
        await renderWaterQualityOverlay();
      } finally {
        if (toggle.checked && label) {
          label.textContent = WATER_QUALITY_LABEL;
        }
      }
      if (toggle.checked && legend) {
        legend.classList.remove('hidden');
        legend.hidden = false;
      }
    } else {
      removeWaterQualityOverlay();
      if (legend) {
        legend.classList.add('hidden');
        legend.hidden = true;
      }
      if (label) label.textContent = WATER_QUALITY_LABEL;
    }
  });
}

// ─── Boot ─────────────────────────────────────────────────────
initMap();
initDomainSwitcher();
loadTransitOverlay({ silent: true });
if (isExplorerPreviewEmbed()) {
  bootEmbeddedPreview();
} else {
  restoreSearchFromHash();
}
