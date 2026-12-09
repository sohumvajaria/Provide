/**
 * Move Healthcare and Water pins onto the matching OpenStreetMap building.
 *
 * Most of these lists (hospitals, health departments, libraries, DSS offices,
 * pharmacies...) are placed by the Census geocoder, which interpolates along
 * the street: the pin lands on the road, often 100-300 m from the door, and
 * a few lists carry the head office's address for every branch. OpenStreetMap
 * usually has the building itself. This is the SNAP matcher
 * (snap-osm-match.mjs) made stricter for institutions, whose names share
 * words like "County", "Health" and "Center":
 *
 *   - each list only matches the right kind of place (a library only moves
 *     onto an OSM library, a health department never onto a hospital);
 *   - generic words and the row's own city name don't count as a name match,
 *     so "Bladen County Health Department" needs "Bladen" and a health
 *     building, and "FUQUAY-VARINA" (a clinic named after its town) does not
 *     match a different clinic in that town;
 *   - the name must agree both ways: every distinctive word of one name is
 *     in the other.
 *
 * A row with no confident match keeps its position, so nothing gets worse.
 */

import { addressKey, metersBetween } from './snap-osm-match.mjs';

export const MAX_METERS = 400;
/** For rows placed at a head office or with no position, how far to look. */
export const WIDE_METERS = 40000;

// Words that describe the kind of place, not which one it is.
const GENERIC = new Set([
  'the', 'of', 'and', 'at', 'for', 'in', 'on', 'nc', 'north', 'carolina', 'inc', 'llc', 'pllc', 'pc', 'pa',
  'co', 'corp', 'corporation', 'company', 'dba', 'ltd', 'county', 'cnty', 'city', 'town', 'village', 'department',
  'dept', 'services', 'service', 'social', 'human', 'public', 'health', 'healthcare', 'medical', 'medicine',
  'clinic', 'clinics', 'center', 'centre', 'ctr', 'hospital', 'hospitals', 'regional', 'community', 'library',
  'libraries', 'branch', 'system', 'systems', 'office', 'offices', 'building', 'bldg', 'campus', 'main',
  'college', 'university', 'technical', 'tech', 'institute', 'school', 'family', 'care', 'primary',
  'pharmacy', 'pharmacies', 'drug', 'drugs', 'store', 'recreation', 'rec', 'park', 'parks', 'facility',
  'cooperative', 'extension', 'agricultural', 'agriculture', 'administration', 'administrative', 'government',
  'district', 'authority', 'water', 'sewer', 'utility', 'utilities', 'works', 'hall', 'memorial', 'general',
  'satellite', 'site', 'unit', 'location', 'annex', 'complex', 'plaza', 'mobile', 'stations', 'published',
  'not', 'new', 'old', 'st', 'saint', 'limited', 'partnership', 'lp', 'lc', 'plc', 'enterprises', 'enterprise',
  'holdings', 'group', 'associates', 'stores',
]);

// Legal names in the source lists that differ from the name on the map.
const ALIASES = [
  [/\bwal[\s-]?mart\b/g, 'walmart'],
  [/\bwalgreen\s+co\b/g, 'walgreens'],
  [/\bsam'?s\s+club\b/g, 'samsclub'],
  [/\bharris\s+teeter\b/g, 'harristeeter'],
  [/\bfood\s+lion\b/g, 'foodlion'],
  [/\brite\s+aid\b/g, 'riteaid'],
  [/\bwake\s*med\b/g, 'wakemed'],
];

// "walgreens" and "walgreen", "libraries" and "library" read the same.
const stem = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** Name -> distinctive words (generic words, numbers and `skip` removed). */
export function placeTokens(name, skip = new Set()) {
  let s = String(name || '').toLowerCase();
  for (const [re, to] of ALIASES) s = s.replace(re, to);
  s = s
    .replace(/\(.*?\)/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/'s\b/g, 's')
    .replace(/[^a-z0-9]+/g, ' ');
  const words = s.split(/\s+/).filter((w) => w.length > 1 && !/\d/.test(w) && !GENERIC.has(w) && !skip.has(w));
  return new Set(words.map(stem));
}

/** City words from "123 Main St, Fuquay-Varina, NC 27526" ({fuquay, varina}). */
export function cityWords(address) {
  const parts = String(address || '').split(',').map((p) => p.trim());
  if (parts.length < 3) return new Set();
  return new Set(parts[parts.length - 2].toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 1).map(stem));
}

/** OSM tags -> the kinds of place this element can stand for. */
export function osmKinds(t) {
  const k = new Set();
  const amenity = t.amenity || '';
  const hc = t.healthcare || '';
  const building = t.building || '';
  if (amenity === 'hospital' || hc === 'hospital' || building === 'hospital') k.add('hospital');
  if (amenity === 'pharmacy' || hc === 'pharmacy' || t.shop === 'chemist') k.add('pharmacy');
  if (['clinic', 'doctors', 'dentist'].includes(amenity) || (hc && !['hospital', 'pharmacy'].includes(hc))) k.add('clinic');
  if (amenity === 'library') k.add('library');
  if (['college', 'university'].includes(amenity) || ['college', 'university'].includes(building)) k.add('college');
  if (
    ['townhall', 'courthouse', 'public_building'].includes(amenity) ||
    ['government', 'association', 'ngo'].includes(t.office) ||
    ['government', 'public', 'civic', 'office'].includes(building)
  ) {
    k.add('government');
  }
  if (['community_centre', 'social_centre'].includes(amenity) || ['sports_centre', 'fitness_centre'].includes(t.leisure)) k.add('community');
  if (amenity === 'social_facility') k.add('social');
  return k;
}

/** OSM element (out center tags) -> candidate, or null. */
export function placeCandidate(el) {
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const t = el.tags || {};
  const kinds = osmKinds(t);
  if (!kinds.size) return null;
  const names = [t.name, t.official_name, t.alt_name, t.short_name].filter(Boolean);
  const addr = t['addr:housenumber'] && t['addr:street'] ? addressKey(`${t['addr:housenumber']} ${t['addr:street']}`) : null;
  return { id: `${el.type}/${el.id}`, lat, lng, kinds, names, addr, name: t.name || names[0] || '' };
}

/**
 * Which OSM kinds each data file may move onto, and words the OSM name must
 * (need) or must not (avoid) contain.
 */
export const RULES = {
  'hospitals-nc': { kinds: ['hospital'] },
  'health-centers-nc': { kinds: ['clinic'], avoid: /urgent|pharmacy/i },
  'free-clinics-nc': { kinds: ['clinic'] },
  'urgent-care-nc': { kinds: ['clinic'] },
  'pharmacies-nc': { kinds: ['pharmacy'] },
  'health-departments-nc': { kinds: ['clinic', 'government'], need: /health|human services/i, avoid: /hospital|medical center|pharmacy|urgent/i },
  'well-testing-nc': { kinds: ['clinic', 'government'], need: /health|human services/i, avoid: /hospital|medical center|pharmacy|urgent/i },
  'health-satellites-nc': { kinds: ['clinic', 'government'], need: /health|human services|regional center/i, avoid: /hospital|pharmacy|urgent/i },
  'dss-offices-nc': { kinds: ['government', 'community', 'social'], need: /social services|human services|\bdss\b/i },
  'libraries-nc': { kinds: ['library'] },
  'rec-centers-nc': { kinds: ['community'], wide: true },
  'extension-offices-nc': { kinds: ['government', 'community'], need: /extension|cooperative|agricultur/i },
  'campus-water-nc': { kinds: ['college'] },
  'water-utility-offices-nc': { kinds: ['government'], need: /town|city|village|water|utilit|public works|sanitary|authority/i },
};

/** Grid of candidates in ~1 km cells. */
export function buildPlaceIndex(candidates) {
  const cell = (v) => Math.floor(v * 100);
  const grid = new Map();
  for (const c of candidates) {
    const key = `${cell(c.lat)},${cell(c.lng)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(c);
  }
  return {
    near(lat, lng, meters = MAX_METERS) {
      const r = Math.ceil(meters / 1000) + 1;
      const out = [];
      const cy = cell(lat);
      const cx = cell(lng);
      for (let dy = -r; dy <= r; dy += 1) for (let dx = -r; dx <= r; dx += 1) out.push(...(grid.get(`${cy + dy},${cx + dx}`) || []));
      return out;
    },
  };
}

/**
 * True when every distinctive word of the shorter name is in the longer one,
 * and the longer one adds at most one word. With `loose` (a short search
 * around a geocoded point) two shared words are enough whatever the other
 * name adds: "Hicks Pharmacy" in "Hicks Family Pharmacy & Gifts".
 */
export function namesAgree(a, b, loose = false) {
  if (!a.size || !b.size) return false;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const w of small) if (!big.has(w)) return false;
  return big.size - small.size <= 1 || (loose && small.size >= 2);
}

function kindOk(c, rule) {
  if (!rule.kinds.some((k) => c.kinds.has(k))) return false;
  const all = c.names.join(' ');
  if (rule.need && !rule.need.test(all)) return false;
  if (rule.avoid && rule.avoid.test(all)) return false;
  return true;
}

/**
 * Best OSM match for one row, or null.
 *   row: { name, address, lat, lng }
 *   opts.wide: the position is only rough (a head office, or the middle of
 *   the row's town): search opts.meters (default WIDE_METERS) and accept
 *   only a name match that points at a single place.
 */
export function matchPlace(row, file, index, opts = {}) {
  const rule = RULES[file];
  if (!rule) return null;
  const skip = cityWords(row.address);
  const tokens = placeTokens(row.name, skip);
  const addr = addressKey(row.address);
  if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) return null;
  const wide = !!opts.wide;
  const limit = wide ? opts.meters || WIDE_METERS : MAX_METERS;
  if (wide && !tokens.size) return null;

  const hits = [];
  for (const c of index.near(row.lat, row.lng, limit)) {
    if (!kindOk(c, rule)) continue;
    const meters = metersBetween(row.lat, row.lng, c.lat, c.lng);
    if (meters > limit) continue;
    const nameOk = c.names.some((n) => namesAgree(tokens, placeTokens(n, skip), !wide));
    const sameAddress = !!(addr && c.addr && addr === c.addr);
    if (wide ? !nameOk : !nameOk && !sameAddress) continue;
    hits.push({ candidate: c, meters, sameAddress, nameOk });
  }
  if (!hits.length) return null;
  if (wide) {
    // Without a trustworthy position the name has to point at one place.
    const spots = new Set(hits.map((h) => `${h.candidate.lat.toFixed(3)},${h.candidate.lng.toFixed(3)}`));
    if (spots.size !== 1) return null;
  }
  hits.sort((a, b) => (b.sameAddress && b.nameOk) - (a.sameAddress && a.nameOk) || b.nameOk - a.nameOk || a.meters - b.meters);
  return hits[0];
}
