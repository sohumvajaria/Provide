/**
 * Records known to appear in food-category feeds that are not food resources.
 * Filter at load time so a re-fetch cannot silently reintroduce them.
 */

export const NC211_NON_FOOD = [
  {
    externalId: 'nc211:211northca-96035569',
    nc211LocationId: '211northca-96035569',
    name: 'EMPLOYMENT AND TRAINING',
    reason: 'employment service, not food',
  },
  {
    externalId: 'nc211:211northca-95949070',
    nc211LocationId: '211northca-95949070',
    name: 'PATHWAYS TO EMPLOYABILITY',
    reason: 'employment service, not food',
  },
  {
    externalId: 'nc211:211northca-72429780',
    nc211LocationId: '211northca-72429780',
    name: 'RESOURCE COUNSELING PROGRAM',
    reason: 'counseling service, not food',
  },
];

/** @type {Set<string>} */
export const NC211_NON_FOOD_IDS = new Set(
  NC211_NON_FOOD.flatMap((row) => [row.externalId, row.nc211LocationId])
);

/**
 * @param {{ nc211LocationId?: string, externalId?: string } | null | undefined} row
 * @returns {boolean}
 */
export function isNc211NonFood(row) {
  if (!row) return false;
  if (typeof row.nc211LocationId === 'string') {
    if (NC211_NON_FOOD_IDS.has(row.nc211LocationId)) return true;
    if (NC211_NON_FOOD_IDS.has(`nc211:${row.nc211LocationId}`)) return true;
  }
  if (typeof row.externalId === 'string' && NC211_NON_FOOD_IDS.has(row.externalId)) {
    return true;
  }
  return false;
}
