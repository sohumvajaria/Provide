/**
 * Email / manual corrections that survive re-fetch.
 * Applied after mergeSites in build-nc-sites / merge-all-sites.
 */
import { normalizeName, siteKey } from './dedupe.js';

/**
 * @typedef {{
 *   match: {
 *     externalId?: string,
 *     siteKey?: string,
 *     'name+city'?: string,
 *   },
 *   set: Record<string, unknown>,
 *   reason: string,
 *   date: string,
 * }} Override
 */

/**
 * Sorted-token name + lowercased city, matching summer-meals nameCityKey style.
 * @param {string | null | undefined} name
 * @param {string | null | undefined} city
 * @returns {string}
 */
export function nameCityKey(name, city) {
  const n = normalizeName(name);
  const c = String(city || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!n) return '';
  return `${n}|${c}`;
}

/**
 * @param {object} site
 * @param {Override['match']} match
 * @returns {boolean}
 */
function siteMatches(site, match) {
  if (!match || typeof match !== 'object') return false;
  if (typeof match.externalId === 'string' && match.externalId) {
    if (site.externalId === match.externalId) return true;
  }
  if (typeof match.siteKey === 'string' && match.siteKey) {
    if (siteKey(site) === match.siteKey) return true;
  }
  const nameCity = match['name+city'];
  if (typeof nameCity === 'string' && nameCity) {
    const key = nameCityKey(site.name, site.city);
    if (key && key === nameCity) return true;
    // Allow raw "Name|City" comparison after normalize
    const [rawName, rawCity] = nameCity.split('|');
    if (rawName != null && nameCityKey(rawName, rawCity || '') === key) return true;
  }
  return false;
}

/**
 * Apply overrides to merged sites. Mutates a shallow copy of the array
 * (new site objects for matched rows).
 *
 * @param {object[]} sites
 * @param {Override[]} overrides
 * @returns {{
 *   sites: object[],
 *   applied: number,
 *   matchedNothing: number,
 *   hidden: number,
 * }}
 */
export function applyOverrides(sites, overrides) {
  if (!Array.isArray(overrides) || overrides.length === 0) {
    return {
      sites: [...sites],
      applied: 0,
      matchedNothing: 0,
      hidden: 0,
    };
  }

  const out = sites.map((s) => ({ ...s }));
  let applied = 0;
  let matchedNothing = 0;
  let hidden = 0;

  for (const ov of overrides) {
    if (!ov || typeof ov !== 'object') {
      matchedNothing += 1;
      continue;
    }
    const matches = [];
    for (let i = 0; i < out.length; i += 1) {
      if (siteMatches(out[i], ov.match || {})) matches.push(i);
    }
    if (!matches.length) {
      matchedNothing += 1;
      console.warn(
        `[overrides] no match for ${JSON.stringify(ov.match)} (${ov.reason || 'no reason'})`
      );
      continue;
    }

    const set = ov.set && typeof ov.set === 'object' ? ov.set : {};
    for (const i of matches) {
      const next = {
        ...out[i],
        ...set,
        override: {
          reason: typeof ov.reason === 'string' ? ov.reason : '',
          date: typeof ov.date === 'string' ? ov.date : '',
        },
      };
      // set.active:false hides from the mapped set but keeps the record.
      if (next.active === false) {
        hidden += 1;
      }
      out[i] = next;
      applied += 1;
    }
  }

  return { sites: out, applied, matchedNothing, hidden };
}
