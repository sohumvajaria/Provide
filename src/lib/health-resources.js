/**
 * Shared schema for the `health` category.
 *
 * Mirrors the water-resources split so the Explorer can treat all three
 * domains identically:
 * - healthResourceType — what service (drives Explorer filters)
 * - venueType — what kind of building (popup copy only; never a filter)
 * - verified — whether an authoritative source asserts this service here
 *
 * "Verified" here means a federal or state program list (HRSA scope,
 * a county health department directory). OpenStreetMap-derived rows are
 * community-mapped and ship as verified:false, exactly like inferred water.
 */

/**
 * @typedef {'health_center' | 'free_clinic' | 'pharmacy' | 'hospital'
 *   | 'urgent_care' | 'health_dept'} HealthResourceType
 */

/** Filter-facing service types. */
export const HEALTH_RESOURCE_TYPES = Object.freeze({
  /** HRSA-funded FQHC or look-alike. Sliding scale, serves uninsured. */
  health_center: 'health_center',
  /** Free & charitable clinic. No/nominal fee. */
  free_clinic: 'free_clinic',
  pharmacy: 'pharmacy',
  hospital: 'hospital',
  urgent_care: 'urgent_care',
  /** County or district public health department. */
  health_dept: 'health_dept',
});

/** Building kinds, for popup copy and marker styling only. */
export const HEALTH_VENUE_TYPES = Object.freeze({
  clinic: 'clinic',
  school_based: 'school_based',
  mobile: 'mobile',
  hospital: 'hospital',
  retail: 'retail',
  government: 'government',
  mapped_facility: 'mapped_facility',
});

const RESOURCE_TYPE_SET = new Set(Object.values(HEALTH_RESOURCE_TYPES));
const VENUE_TYPE_SET = new Set(Object.values(HEALTH_VENUE_TYPES));

/**
 * @param {unknown} value
 * @returns {HealthResourceType}
 */
function resolveHealthResourceType(value) {
  if (typeof value === 'string' && RESOURCE_TYPE_SET.has(value)) {
    return /** @type {HealthResourceType} */ (value);
  }
  return HEALTH_RESOURCE_TYPES.health_center;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function resolveHealthVenueType(value) {
  if (typeof value === 'string' && VENUE_TYPE_SET.has(value)) return value;
  return HEALTH_VENUE_TYPES.mapped_facility;
}

/**
 * Normalize the schema fields on a health resource row.
 * Missing healthResourceType -> health_center; venueType -> mapped_facility;
 * verified -> true.
 *
 * @param {object} row
 * @returns {object}
 */
export function normalizeHealthResource(row) {
  if (!row || typeof row !== 'object') {
    throw new Error('normalizeHealthResource requires a row object');
  }

  return {
    ...row,
    category: 'health',
    healthResourceType: resolveHealthResourceType(row.healthResourceType),
    venueType: resolveHealthVenueType(row.venueType),
    verified: typeof row.verified === 'boolean' ? row.verified : true,
  };
}
