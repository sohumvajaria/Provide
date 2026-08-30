/**
 * Shared schema for the `water` category.
 *
 * Two dimensions stay separate:
 * - waterResourceType — what service (drives Explorer filters; exactly three values)
 * - venueType — where it is (popup copy / styling only; never the filter list)
 * - verified — whether the source asserts water access at this location
 */

/** @typedef {'fixture' | 'testing' | 'bill_help' | 'utility'} WaterResourceType */

/**
 * @typedef {'mapped_fixture' | 'library' | 'park' | 'rest_area'
 *   | 'extension_office' | 'health_dept' | 'lab' | 'rec_center'
 *   | 'campus' | 'utility_program' | 'community_center' | 'government'
 *   | 'post_office' | 'transit_station' | 'museum' | 'visitor_center'
 *   | 'shelter'} WaterVenueType
 */

/**
 * Filter-facing service types — one Explorer checkbox each. Grow this only
 * when a service answers a genuinely different question, not when a new source
 * shows up for an existing one.
 *
 * fixture   — where can I get water right now
 * testing   — what is in my well water
 * bill_help — I can't pay, who helps
 * utility   — something is wrong with my piped water, who do I call
 */
export const WATER_RESOURCE_TYPES = Object.freeze({
  fixture: 'fixture',
  testing: 'testing',
  bill_help: 'bill_help',
  utility: 'utility',
});

/** Venue kinds for popup copy and marker styling. */
export const WATER_VENUE_TYPES = Object.freeze({
  mapped_fixture: 'mapped_fixture',
  library: 'library',
  park: 'park',
  rest_area: 'rest_area',
  extension_office: 'extension_office',
  health_dept: 'health_dept',
  lab: 'lab',
  rec_center: 'rec_center',
  campus: 'campus',
  utility_program: 'utility_program',
  community_center: 'community_center',
  government: 'government',
  post_office: 'post_office',
  transit_station: 'transit_station',
  museum: 'museum',
  visitor_center: 'visitor_center',
  shelter: 'shelter',
});

const RESOURCE_TYPE_SET = new Set(Object.values(WATER_RESOURCE_TYPES));
const VENUE_TYPE_SET = new Set(Object.values(WATER_VENUE_TYPES));

/**
 * Map legacy or missing waterResourceType onto the three allowed values.
 * @param {unknown} value
 * @returns {WaterResourceType}
 */
function resolveWaterResourceType(value) {
  if (value === 'well_testing') return WATER_RESOURCE_TYPES.testing;
  if (typeof value === 'string' && RESOURCE_TYPE_SET.has(value)) {
    return /** @type {WaterResourceType} */ (value);
  }
  return WATER_RESOURCE_TYPES.fixture;
}

/**
 * @param {unknown} value
 * @returns {WaterVenueType}
 */
function resolveVenueType(value) {
  if (typeof value === 'string' && VENUE_TYPE_SET.has(value)) {
    return /** @type {WaterVenueType} */ (value);
  }
  return WATER_VENUE_TYPES.mapped_fixture;
}

/**
 * Normalize the three schema fields on a water resource row.
 * Missing waterResourceType -> fixture; venueType -> mapped_fixture;
 * verified -> true. Legacy well_testing -> testing.
 *
 * @param {object} row
 * @returns {object}
 */
export function normalizeWaterResource(row) {
  if (!row || typeof row !== 'object') {
    throw new Error('normalizeWaterResource requires a row object');
  }

  return {
    ...row,
    waterResourceType: resolveWaterResourceType(row.waterResourceType),
    venueType: resolveVenueType(row.venueType),
    verified: typeof row.verified === 'boolean' ? row.verified : true,
  };
}
