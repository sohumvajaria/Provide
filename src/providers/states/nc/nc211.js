/**
 * NC 211 food cache loader.
 *
 * Applies non-food exclusions and TEFAP name cleaning at load time so a
 * re-fetch of the JSON cannot silently reintroduce excluded rows as food.
 *
 * Usage:
 *   import { loadNc211Pantries, loadNc211Meals } from './nc211.js';
 */

import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isNc211NonFood } from '../../../lib/exclusions.js';
import { extractTefap } from '../../../lib/tefap.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../../../..');
const DATA = join(ROOT, 'data');

export const meta = {
  id: 'nc211',
  name: 'NC 211',
  url: 'https://nc211.org/',
  category: 'food_bank',
};

/**
 * @param {string} file
 * @param {string} category
 * @returns {{ sites: object[], fetchedAt: string | null, excluded: object[], rawCount: number }}
 */
function loadNc211File(file, category) {
  const path = join(DATA, file);
  if (!existsSync(path)) {
    return { sites: [], fetchedAt: null, excluded: [], rawCount: 0 };
  }

  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const rows = Array.isArray(raw) ? raw : [];
  /** @type {object[]} */
  const excluded = [];
  /** @type {object[]} */
  const sites = [];

  for (const row of rows) {
    if (isNc211NonFood(row)) {
      excluded.push({
        nc211LocationId: row.nc211LocationId ?? null,
        name: row.name ?? null,
      });
      continue;
    }

    const { name, tefap } = extractTefap(row.name);
    sites.push({
      ...row,
      name,
      tefap: tefap || Boolean(row.tefap),
      category: row.category || category,
      externalId:
        typeof row.nc211LocationId === 'string' && row.nc211LocationId
          ? `nc211:${row.nc211LocationId}`
          : row.externalId ?? null,
    });
  }

  return {
    sites,
    fetchedAt: null,
    excluded,
    rawCount: rows.length,
  };
}

/**
 * @returns {{ sites: object[], excluded: object[], rawCount: number }}
 */
export function loadNc211Pantries() {
  return loadNc211File('nc211-food-pantries.json', 'food_bank');
}

/**
 * @returns {{ sites: object[], excluded: object[], rawCount: number }}
 */
export function loadNc211Meals() {
  return loadNc211File('nc211-soup-kitchens.json', 'free_meals_all_ages');
}

/**
 * @returns {{ sites: object[], excluded: object[], pantryRaw: number, mealsRaw: number }}
 */
export function loadAllNc211Food() {
  const pantries = loadNc211Pantries();
  const meals = loadNc211Meals();
  return {
    sites: [...pantries.sites, ...meals.sites],
    excluded: [...pantries.excluded, ...meals.excluded],
    pantryRaw: pantries.rawCount,
    mealsRaw: meals.rawCount,
  };
}
