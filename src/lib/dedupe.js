/**
 * Cross-provider site dedupe (NC food access).
 *
 * Distance is the primary gate; name/address confirm. Empty normalizeName
 * keys never match on name alone. Candidate pairs come from geohash-6 plus
 * its 8 neighbors. Same-feed records merge only on externalId (or as
 * co-located programs when distance and nameSim are both tight).
 */

import ngeohash from 'ngeohash';

/** Highest priority first. */
export const SOURCE_PRIORITY = [
  'vivery',
  'manna_mobile',
  'albemarle_mobile',
  'nwnc',
  'metrolina',
  'cenc',
  'interfaith',
  'senc',
  'nc211',
  'usda_snap',
  'nc_dhhs_wic',
];

/** Tokens removed from names before similarity. */
const STRIP_TOKENS = new Set([
  'inc',
  'llc',
  'corp',
  'corporation',
  'the',
  'of',
  'at',
  'and',
  'a',
  // category noise
  'food',
  'pantry',
  'pantries',
  'bank',
  'closet',
  // program / provider noise
  'tefap',
  'provider',
  'mobile',
  'emergency',
  'distribution',
  'program',
  'site',
  'meals',
  'meal',
]);

/** Raw names (lowercased, punctuation-stripped) treated as generic labels. */
const GENERIC_RAW_NAMES = new Set([
  'food pantry',
  'food pantries',
  'food bank',
  'pantry',
  'food closet',
  'food distribution',
  'free food',
  'soup kitchen',
  'community meal',
]);

const MERGE_FIELDS = [
  'category',
  'lat',
  'lng',
  'address',
  'city',
  'state',
  'zip',
  'county',
  'countyFips',
  'phone',
  'hours',
  'website',
  'eligibility',
  'languages',
  'wheelchair',
  'season',
  'schedule',
];

const STREET_ABBREV = {
  street: 'st',
  road: 'rd',
  drive: 'dr',
  avenue: 'ave',
  boulevard: 'blvd',
  lane: 'ln',
  court: 'ct',
  place: 'pl',
  terrace: 'ter',
  highway: 'hwy',
  parkway: 'pkwy',
  circle: 'cir',
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  northeast: 'ne',
  northwest: 'nw',
  southeast: 'se',
  southwest: 'sw',
};

/**
 * Ordered name tokens after punctuation strip, saint/mount folding, and
 * category/program token removal. Order is preserved for collapsedSim.
 *
 * @param {string | null | undefined} name
 * @returns {string[]}
 */
export function nameTokens(name) {
  if (typeof name !== 'string' || !name.trim()) return [];

  return name
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => {
      if (t === 'saint') return 'st';
      if (t === 'mount') return 'mt';
      return t;
    })
    .filter((t) => t && !STRIP_TOKENS.has(t));
}

/**
 * Sorted-token normalizeName for token-set matching.
 *
 * @param {string | null | undefined} name
 * @returns {string}
 */
export function normalizeName(name) {
  const tokens = nameTokens(name);
  if (!tokens.length) return '';
  return [...tokens].sort().join(' ');
}

/**
 * @param {string | null | undefined} name
 * @returns {boolean}
 */
export function isGenericName(name) {
  if (typeof name !== 'string' || !name.trim()) return true;
  if (normalizeName(name) === '') return true;
  const raw = name
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return GENERIC_RAW_NAMES.has(raw);
}

/**
 * Token-set similarity: |A ∩ B| / min(|A|, |B|).
 * Empty token sets never contribute a positive score.
 *
 * @param {string | null | undefined} nameA
 * @param {string | null | undefined} nameB
 * @returns {number}
 */
export function tokenSetSimilarity(nameA, nameB) {
  const a = normalizeName(nameA);
  const b = normalizeName(nameB);
  if (!a || !b) return 0;

  const ta = new Set(a.split(' '));
  const tb = new Set(b.split(' '));
  let inter = 0;
  for (const t of ta) {
    if (tb.has(t)) inter += 1;
  }
  const denom = Math.min(ta.size, tb.size);
  if (denom === 0) return 0;
  return inter / denom;
}

/**
 * Dice coefficient on character bigrams of an arbitrary string.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function diceBigramOnString(a, b) {
  if (!a || !b) return 0;
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }

  /** @type {Map<string, number>} */
  const countsA = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    countsA.set(bg, (countsA.get(bg) || 0) + 1);
  }
  /** @type {Map<string, number>} */
  const countsB = new Map();
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    countsB.set(bg, (countsB.get(bg) || 0) + 1);
  }

  let inter = 0;
  for (const [bg, ca] of countsA) {
    const cb = countsB.get(bg) || 0;
    inter += Math.min(ca, cb);
  }
  const total = a.length - 1 + (b.length - 1);
  if (total === 0) return 0;
  return (2 * inter) / total;
}

/**
 * Space-aware Dice on sorted normalizeName (spaces kept).
 * Catches typos within tokens; misses space-insertion variants.
 *
 * @param {string | null | undefined} nameA
 * @param {string | null | undefined} nameB
 * @returns {number}
 */
export function diceBigramSimilarity(nameA, nameB) {
  const a = normalizeName(nameA);
  const b = normalizeName(nameB);
  if (!a || !b) return 0;
  return diceBigramOnString(a, b);
}

/**
 * Org-type words kept for token-set discrimination, but optional in collapsed
 * form so a one-sided "Church" suffix does not bury a Bible Way / Bibleway match.
 */
const COLLAPSE_OPTIONAL_TOKENS = new Set([
  'church',
  'ministry',
  'ministries',
  'center',
  'centre',
  'outreach',
]);

/**
 * @param {string | null | undefined} name
 * @returns {string[]}
 */
function collapsedForms(name) {
  const tokens = nameTokens(name);
  if (!tokens.length) return [];
  /** @type {string[]} */
  const forms = [tokens.join('')];
  const soft = tokens.filter((t) => !COLLAPSE_OPTIONAL_TOKENS.has(t));
  if (soft.length) {
    const joined = soft.join('');
    if (joined && joined !== forms[0]) forms.push(joined);
  }
  return forms;
}

/**
 * Dice on space-stripped ordered tokens. Catches "Bible Way" vs "Bibleway".
 *
 * @param {string | null | undefined} nameA
 * @param {string | null | undefined} nameB
 * @returns {number}
 */
export function collapsedDiceSimilarity(nameA, nameB) {
  const formsA = collapsedForms(nameA);
  const formsB = collapsedForms(nameB);
  if (!formsA.length || !formsB.length) return 0;
  let best = 0;
  for (const a of formsA) {
    for (const b of formsB) {
      best = Math.max(best, diceBigramOnString(a, b));
    }
  }
  return best;
}

/**
 * @param {string | null | undefined} nameA
 * @param {string | null | undefined} nameB
 * @returns {number}
 */
export function nameSimilarity(nameA, nameB) {
  return Math.max(
    tokenSetSimilarity(nameA, nameB),
    diceBigramSimilarity(nameA, nameB),
    collapsedDiceSimilarity(nameA, nameB)
  );
}

/**
 * @param {string | null | undefined} address
 * @returns {{ number: string, street: string } | null}
 */
export function normalizeStreetAddress(address) {
  if (typeof address !== 'string' || !address.trim()) return null;

  let s = address.toLowerCase().replace(/'/g, '');
  s = s.replace(
    /\b(suite|ste|unit|apt|apartment|floor|fl|bldg|building|room|rm)\b\.?\s*[a-z0-9-]+/g,
    ' '
  );
  s = s.replace(/#\s*[a-z0-9-]+/g, ' ');
  s = s.replace(/[^a-z0-9\s]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) return null;

  const m = s.match(/^(\d+[a-z]?)\s+(.+)$/);
  if (!m) return null;

  const number = m[1];
  let streetPart = m[2];
  // Cut off trailing city/state/zip when present in a single line.
  streetPart = streetPart.replace(
    /\s+(nc|north carolina)\b.*$/i,
    ''
  );
  streetPart = streetPart.replace(/\s+\d{5}(?:-\d{4})?$/, '');

  const tokens = streetPart
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => STREET_ABBREV[t] || t)
    // Drop trailing city-like tokens that often remain (heuristic: stop at known state already done)
    .filter((t) => t.length > 0);

  if (!tokens.length) return null;

  // Keep first 1-4 street tokens (number already separate).
  const street = tokens.slice(0, 4).join(' ');
  return { number, street };
}

/**
 * @param {string | null | undefined} addressA
 * @param {string | null | undefined} addressB
 * @returns {boolean}
 */
export function addressesMatch(addressA, addressB) {
  const a = normalizeStreetAddress(addressA);
  const b = normalizeStreetAddress(addressB);
  if (!a || !b) return false;
  return a.number === b.number && a.street === b.street;
}

/**
 * @param {number} lat1
 * @param {number} lng1
 * @param {number} lat2
 * @param {number} lng2
 * @returns {number}
 */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Tokens that describe a service/program, not an organization. */
export const SERVICE_VOCAB = new Set([
  'assistance',
  'food',
  'clothing',
  'pantry',
  'pantries',
  'closet',
  'program',
  'programs',
  'backpack',
  'homebound',
  'emergency',
  'hunger',
  'relief',
  'meals',
  'meal',
  'distribution',
  'nutrition',
  'drive',
  'thru',
  'through',
  'client',
  'choice',
  'summer',
  'children',
  'kids',
  'senior',
  'seniors',
  'mobile',
  'market',
  'box',
  'free',
  'community',
  'weekend',
  'snack',
]);

const PROGRAM_STOPWORDS = new Set([
  'inc',
  'llc',
  'corp',
  'corporation',
  'the',
  'of',
  'at',
  'and',
  'a',
]);

const ACRONYM_SKIP = new Set([
  'the',
  'of',
  'at',
  'and',
  'a',
  'an',
  'for',
  'in',
  'on',
  'to',
  'with',
]);

/**
 * Light tokens for program-name detection (does not strip SERVICE_VOCAB words).
 *
 * @param {string | null | undefined} name
 * @returns {string[]}
 */
function programTokens(name) {
  if (typeof name !== 'string' || !name.trim()) return [];
  return name
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !PROGRAM_STOPWORDS.has(t));
}

/**
 * True when every token is a service word (no proper noun / org signal).
 *
 * @param {string | null | undefined} name
 * @returns {boolean}
 */
export function isProgramName(name) {
  const tokens = programTokens(name);
  if (!tokens.length) return false;
  return tokens.every((t) => SERVICE_VOCAB.has(t));
}

/**
 * Extract a 3-6 letter ALL-CAPS acronym token from a name, if present.
 * Accepts bare "SOCKS" or leading "SOCKS (TEFAP Provider)".
 *
 * @param {string | null | undefined} name
 * @returns {string | null}
 */
export function extractAcronymCandidate(name) {
  if (typeof name !== 'string' || !name.trim()) return null;
  const trimmed = name.trim();
  if (/^[A-Z]{3,6}$/.test(trimmed)) return trimmed;
  const m = trimmed.match(/^([A-Z]{3,6})\b/);
  return m ? m[1] : null;
}

/**
 * True when acronym is a 3-6 char all-caps acronym of longName's initials.
 *
 * @param {string} acronym
 * @param {string | null | undefined} longName
 * @returns {boolean}
 */
export function isAcronymOf(acronym, longName) {
  if (typeof acronym !== 'string' || typeof longName !== 'string') return false;
  if (!/^[A-Z]{3,6}$/.test(acronym)) return false;

  const rawTokens = longName
    .replace(/'/g, '')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const initials = rawTokens
    .filter((t) => !ACRONYM_SKIP.has(t.toLowerCase()))
    .map((t) => t[0].toUpperCase())
    .join('');

  if (!initials) return false;
  if (initials === acronym) return true;
  // Subsequence match: each acronym letter appears in order in initials
  // (allows skipped optional words beyond stopwords).
  let i = 0;
  for (const ch of initials) {
    if (ch === acronym[i]) i += 1;
    if (i === acronym.length) return true;
  }
  return false;
}

/**
 * @param {string | null | undefined} nameA
 * @param {string | null | undefined} nameB
 * @returns {boolean}
 */
export function acronymPairMatch(nameA, nameB) {
  const acA = extractAcronymCandidate(nameA);
  const acB = extractAcronymCandidate(nameB);
  if (acA && isAcronymOf(acA, nameB)) return true;
  if (acB && isAcronymOf(acB, nameA)) return true;
  return false;
}

/**
 * @param {object} siteA
 * @param {object} siteB
 * @returns {{ merge: boolean, rule: number | null, distanceM: number, nameSim: number, addrMatch: boolean }}
 */
export function evaluateMerge(siteA, siteB) {
  const latA = toFiniteNumber(siteA?.lat);
  const lngA = toFiniteNumber(siteA?.lng);
  const latB = toFiniteNumber(siteB?.lat);
  const lngB = toFiniteNumber(siteB?.lng);

  if (latA == null || lngA == null || latB == null || lngB == null) {
    return {
      merge: false,
      rule: null,
      distanceM: Infinity,
      nameSim: 0,
      addrMatch: false,
    };
  }

  const distanceM = haversineMeters(latA, lngA, latB, lngB);
  const nameSim = nameSimilarity(siteA?.name, siteB?.name);
  const addrMatch = addressesMatch(siteA?.address, siteB?.address);
  const sameFeed = feedFamilyOf(siteA) === feedFamilyOf(siteB);

  // Same feed: externalId-only for identity; allow tight co-located programs.
  if (sameFeed) {
    if (distanceM <= 50 && nameSim >= 0.7) {
      return { merge: true, rule: 5, distanceM, nameSim, addrMatch };
    }
    return { merge: false, rule: null, distanceM, nameSim, addrMatch };
  }

  if (distanceM > 200) {
    return { merge: false, rule: null, distanceM, nameSim, addrMatch };
  }

  // Rule 1
  if (distanceM <= 50 && addrMatch) {
    return { merge: true, rule: 1, distanceM, nameSim, addrMatch };
  }
  // Rule 2
  if (distanceM <= 50 && nameSim >= 0.4) {
    return { merge: true, rule: 2, distanceM, nameSim, addrMatch };
  }
  // Rule 3: generic name at same pin
  if (
    distanceM <= 50 &&
    (isGenericName(siteA?.name) || isGenericName(siteB?.name))
  ) {
    return { merge: true, rule: 3, distanceM, nameSim, addrMatch };
  }
  // Rule 4
  if (distanceM <= 200 && addrMatch && nameSim >= 0.3) {
    return { merge: true, rule: 4, distanceM, nameSim, addrMatch };
  }
  // Rule 5
  if (distanceM <= 200 && nameSim >= 0.7) {
    return { merge: true, rule: 5, distanceM, nameSim, addrMatch };
  }
  // Rule 6: program-name (service vocab only) at essentially the same address
  if (distanceM <= 25) {
    const progA = isProgramName(siteA?.name);
    const progB = isProgramName(siteB?.name);
    if (progA !== progB) {
      return { merge: true, rule: 6, distanceM, nameSim, addrMatch };
    }
  }
  // Rule 7: short ALL-CAPS acronym of the other name
  if (distanceM <= 25 && acronymPairMatch(siteA?.name, siteB?.name)) {
    return { merge: true, rule: 7, distanceM, nameSim, addrMatch };
  }

  return { merge: false, rule: null, distanceM, nameSim, addrMatch };
}

/**
 * Legacy helper retained for callers/tests that only need a string key.
 * Empty normalizeName NEVER shares a key (unique per externalId).
 *
 * @param {object} site
 * @returns {string}
 */
export function siteKey(site) {
  const nameKey = normalizeName(site?.name);
  const lat = toFiniteNumber(site?.lat);
  const lng = toFiniteNumber(site?.lng);
  const ext =
    typeof site?.externalId === 'string' && site.externalId
      ? site.externalId
      : `anon:${Math.random().toString(36).slice(2)}`;

  if (lat == null || lng == null) return `nogeo:${ext}`;
  const hash = ngeohash.encode(lat, lng, 6);
  if (!nameKey) return `noname:${hash}:${ext}`;
  return `${nameKey}|${hash}`;
}

/**
 * Merge site arrays across providers.
 * Accepts a flat Site[] or an array of Site[] (one per feed).
 *
 * @param {object[] | object[][]} arrays
 * @param {{ trackRules?: boolean }} [options]
 * @returns {object[] | { sites: object[], ruleCounts: Record<number, number>, ruleFirings: object[] }}
 */
export function mergeSites(arrays, options = {}) {
  const trackRules = Boolean(options.trackRules);
  /** @type {Record<number, number>} */
  const ruleCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  /** @type {{ rule: number, nameA: string | null, nameB: string | null, distanceM: number }[]} */
  const ruleFirings = [];

  const sites = flattenSiteArrays(arrays).map((s, i) => {
    const cloned = cloneSite(s);
    cloned.__idx = i;
    return cloned;
  });
  if (!sites.length) {
    return trackRules ? { sites: [], ruleCounts, ruleFirings } : [];
  }

  // Fast path: identical externalId.
  /** @type {Map<string, object[]>} */
  const byExternalId = new Map();
  /** @type {object[]} */
  const withoutExternalId = [];

  for (const site of sites) {
    const ext =
      typeof site.externalId === 'string' && site.externalId.trim()
        ? site.externalId.trim()
        : null;
    if (!ext) {
      withoutExternalId.push(site);
      continue;
    }
    const group = byExternalId.get(ext) || [];
    group.push(site);
    byExternalId.set(ext, group);
  }

  /** @type {object[]} */
  const units = [...withoutExternalId];
  for (const group of byExternalId.values()) {
    if (group.length === 1) {
      units.push(group[0]);
    } else {
      units.push(mergeGroup(group));
    }
  }

  // Spatial index: geohash-6 -> unit indices
  /** @type {Map<string, number[]>} */
  const byHash = new Map();
  for (let i = 0; i < units.length; i += 1) {
    const lat = toFiniteNumber(units[i].lat);
    const lng = toFiniteNumber(units[i].lng);
    if (lat == null || lng == null) continue;
    const gh = ngeohash.encode(lat, lng, 6);
    const list = byHash.get(gh) || [];
    list.push(i);
    byHash.set(gh, list);
  }

  const parent = units.map((_, i) => i);
  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (parent[c] !== c) {
      const next = parent[c];
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  /** @type {Set<string>} */
  const seenPair = new Set();

  for (let i = 0; i < units.length; i += 1) {
    const a = units[i];
    const lat = toFiniteNumber(a.lat);
    const lng = toFiniteNumber(a.lng);
    if (lat == null || lng == null) continue;

    const center = ngeohash.encode(lat, lng, 6);
    const neighborList = ngeohash.neighbors(center);
    const cells = [center, ...neighborList];

    /** @type {Set<number>} */
    const candidateIdx = new Set();
    for (const cell of cells) {
      for (const j of byHash.get(cell) || []) {
        if (j > i) candidateIdx.add(j);
      }
    }

    for (const j of candidateIdx) {
      const b = units[j];
      const pairKey = `${i}|${j}`;
      if (seenPair.has(pairKey)) continue;
      seenPair.add(pairKey);

      const verdict = evaluateMerge(a, b);
      if (!verdict.merge || verdict.rule == null) continue;
      union(i, j);
      if (trackRules && verdict.rule >= 1 && verdict.rule <= 7) {
        ruleCounts[verdict.rule] += 1;
        if (verdict.rule === 6 || verdict.rule === 7) {
          ruleFirings.push({
            rule: verdict.rule,
            nameA: trimString(a.name),
            nameB: trimString(b.name),
            distanceM: verdict.distanceM,
            feedA: feedFamilyOf(a),
            feedB: feedFamilyOf(b),
          });
        }
      }
    }
  }

  /** @type {Map<number, object[]>} */
  const clusters = new Map();
  for (let i = 0; i < units.length; i += 1) {
    const root = find(i);
    const list = clusters.get(root) || [];
    list.push(units[i]);
    clusters.set(root, list);
  }

  const merged = [...clusters.values()].map((group) => mergeGroup(group));
  return trackRules ? { sites: merged, ruleCounts, ruleFirings } : merged;
}

/**
 * @param {object[] | object[][]} input
 * @returns {object[]}
 */
function flattenSiteArrays(input) {
  if (!Array.isArray(input)) return [];
  if (input.length === 0) return [];

  const first = input[0];
  const isNested =
    Array.isArray(first) ||
    (input.length > 1 && input.every((item) => Array.isArray(item)));

  if (isNested) {
    /** @type {object[]} */
    const out = [];
    for (const part of input) {
      if (!Array.isArray(part)) continue;
      for (const site of part) {
        if (site && typeof site === 'object') out.push(site);
      }
    }
    return out;
  }

  return input.filter((site) => site && typeof site === 'object');
}

/**
 * @param {object[]} group
 * @returns {object}
 */
function mergeGroup(group) {
  if (group.length === 1) {
    return finalizeSingleton(group[0]);
  }

  const ranked = [...group].sort(
    (a, b) => bestSourceRank(a) - bestSourceRank(b)
  );

  /** @type {Record<string, string>} */
  const fieldSources = {};
  /** @type {object} */
  const merged = {
    id: null,
    name: null,
    category: null,
    lat: null,
    lng: null,
    address: null,
    city: null,
    state: null,
    zip: null,
    county: null,
    countyFips: null,
    phone: null,
    hours: null,
    website: null,
    eligibility: null,
    languages: null,
    wheelchair: null,
    tefap: false,
    mobile: false,
    season: null,
    schedule: null,
    lastUpdated: null,
    sources: [],
    fieldSources: {},
    externalIds: [],
    services: [],
    confidence: 0,
  };

  let bestName = null;
  for (const site of ranked) {
    const name = trimString(site.name);
    if (!name) continue;
    if (isGenericName(name) && bestName && !isGenericName(bestName)) continue;
    if (
      !bestName ||
      (!isGenericName(name) && isGenericName(bestName)) ||
      (isGenericName(name) === isGenericName(bestName) &&
        name.length > bestName.length)
    ) {
      bestName = name;
    }
  }
  // Prefer longest non-generic; fall back to longest overall.
  if (!bestName) {
    for (const site of ranked) {
      const name = trimString(site.name);
      if (!name) continue;
      if (!bestName || name.length > bestName.length) bestName = name;
    }
  }
  merged.name = bestName;
  if (bestName) {
    const nameDonor = ranked.find((s) => trimString(s.name) === bestName);
    const srcId = primarySourceId(nameDonor);
    if (srcId) fieldSources.name = srcId;
  }

  for (const field of MERGE_FIELDS) {
    // hours and schedule are independent: a fixed pantry (hours) merging with
    // a mobile stop (schedule) must keep BOTH.
    if (field === 'schedule') {
      for (const site of ranked) {
        if (!hasValue(site.schedule)) continue;
        merged.schedule = cloneSchedule(site.schedule);
        const srcId = primarySourceId(site);
        if (srcId) fieldSources.schedule = srcId;
        break;
      }
      continue;
    }
    for (const site of ranked) {
      if (!hasValue(site[field])) continue;
      merged[field] =
        field === 'hours' &&
        site.hours &&
        typeof site.hours === 'object' &&
        !Array.isArray(site.hours)
          ? cloneValue(site.hours)
          : cloneValue(site[field]);
      const srcId = primarySourceId(site);
      if (srcId) fieldSources[field] = srcId;
      break;
    }
  }

  // tefap: true if any source asserts it (false never overwrites true).
  merged.tefap = ranked.some((site) => site.tefap === true);
  if (merged.tefap) {
    const donor = ranked.find((site) => site.tefap === true);
    const srcId = primarySourceId(donor);
    if (srcId) fieldSources.tefap = srcId;
  }

  // mobile: true if any source asserts a mobile distribution.
  merged.mobile = ranked.some((site) => site.mobile === true);
  if (merged.mobile) {
    const donor = ranked.find((site) => site.mobile === true);
    const srcId = primarySourceId(donor);
    if (srcId) fieldSources.mobile = srcId;
  } else {
    merged.mobile = false;
  }

  let bestTs = -Infinity;
  let bestLastUpdated = null;
  let bestLastUpdatedSource = null;
  for (const site of ranked) {
    const raw = trimString(site.lastUpdated);
    if (!raw) continue;
    const ts = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T'));
    if (!Number.isFinite(ts)) continue;
    if (ts >= bestTs) {
      bestTs = ts;
      bestLastUpdated = raw;
      bestLastUpdatedSource = primarySourceId(site);
    }
  }
  merged.lastUpdated = bestLastUpdated;
  if (bestLastUpdatedSource) fieldSources.lastUpdated = bestLastUpdatedSource;

  /** @type {Map<string, object>} */
  const bySourceId = new Map();
  for (const site of ranked) {
    for (const src of site.sources || []) {
      if (!src || typeof src.id !== 'string' || !src.id) continue;
      if (!bySourceId.has(src.id)) {
        bySourceId.set(src.id, { ...src });
      }
    }
  }
  merged.sources = [...bySourceId.values()].sort(
    (a, b) => sourceFamilyRank(a.id) - sourceFamilyRank(b.id)
  );

  /** @type {string[]} */
  const externalIds = [];
  /** @type {Set<string>} */
  const seenExt = new Set();
  for (const site of ranked) {
    for (const id of collectExternalIds(site)) {
      if (seenExt.has(id)) continue;
      seenExt.add(id);
      externalIds.push(id);
    }
  }
  merged.externalIds = externalIds;
  merged.id = externalIds[0] || siteKey(merged);
  merged.fieldSources = fieldSources;
  merged.confidence = merged.sources.length;

  // services[]: one entry per constituent program name
  /** @type {{ name: string, source: string | null }[]} */
  const services = [];
  /** @type {Set<string>} */
  const seenService = new Set();
  for (const site of ranked) {
    const name = trimString(site.name);
    if (!name) continue;
    const source = primarySourceId(site);
    const key = `${name.toLowerCase()}|${source || ''}`;
    if (seenService.has(key)) continue;
    seenService.add(key);
    services.push({ name, source });
  }
  // Also preserve pre-existing services from prior merges
  for (const site of ranked) {
    if (!Array.isArray(site.services)) continue;
    for (const svc of site.services) {
      if (!svc || typeof svc.name !== 'string' || !svc.name.trim()) continue;
      const source = typeof svc.source === 'string' ? svc.source : null;
      const key = `${svc.name.trim().toLowerCase()}|${source || ''}`;
      if (seenService.has(key)) continue;
      seenService.add(key);
      services.push({ name: svc.name.trim(), source });
    }
  }
  merged.services = services;

  for (const extra of [
    'notes',
    'programs',
    'foodOfferings',
    'dietRestrictions',
    'foodServiceTypes',
    'locationFeatures',
    'programType',
    'categoryTitle',
    'categoryId',
    'slug',
    'image',
    'raw',
    'needsGeocode',
  ]) {
    for (const site of ranked) {
      if (!hasValue(site[extra])) continue;
      merged[extra] = cloneValue(site[extra]);
      break;
    }
  }

  return merged;
}

/**
 * @param {object} site
 * @returns {object}
 */
function finalizeSingleton(site) {
  const cloned = cloneSite(site);
  const externalIds = collectExternalIds(cloned);
  const sources = Array.isArray(cloned.sources)
    ? cloned.sources.map((s) => ({ ...s }))
    : [];

  /** @type {Record<string, string>} */
  const fieldSources = {};
  const srcId = primarySourceId(cloned);
  if (srcId) {
    if (hasValue(cloned.name)) fieldSources.name = srcId;
    for (const field of MERGE_FIELDS) {
      if (hasValue(cloned[field])) fieldSources[field] = srcId;
    }
    if (hasValue(cloned.lastUpdated)) fieldSources.lastUpdated = srcId;
  }

  const name = trimString(cloned.name);
  const services =
    Array.isArray(cloned.services) && cloned.services.length
      ? cloned.services.map((s) => ({ ...s }))
      : name
        ? [{ name, source: srcId }]
        : [];

  return {
    ...cloned,
    id: externalIds[0] || siteKey(cloned),
    name,
    tefap: cloned.tefap === true,
    mobile: cloned.mobile === true,
    season: cloned.season ?? null,
    schedule: cloneSchedule(cloned.schedule),
    sources,
    fieldSources:
      cloned.fieldSources && typeof cloned.fieldSources === 'object'
        ? { ...cloned.fieldSources }
        : fieldSources,
    externalIds,
    services,
    confidence:
      typeof cloned.confidence === 'number' && cloned.confidence > 0
        ? cloned.confidence
        : sources.length || (externalIds.length ? 1 : 0),
  };
}

/**
 * @param {object} site
 * @returns {string[]}
 */
function collectExternalIds(site) {
  /** @type {string[]} */
  const ids = [];
  if (Array.isArray(site.externalIds)) {
    for (const id of site.externalIds) {
      if (typeof id === 'string' && id) ids.push(id);
    }
  }
  if (typeof site.externalId === 'string' && site.externalId) {
    ids.push(site.externalId);
  }
  return [...new Set(ids)];
}

/**
 * @param {object | null | undefined} site
 * @returns {string | null}
 */
function primarySourceId(site) {
  if (!site) return null;
  const sources = Array.isArray(site.sources) ? site.sources : [];
  if (!sources.length) {
    if (typeof site.externalId === 'string' && site.externalId.includes(':')) {
      return site.externalId.split(':')[0] || null;
    }
    return null;
  }
  const sorted = [...sources].sort(
    (a, b) => sourceFamilyRank(a.id) - sourceFamilyRank(b.id)
  );
  return typeof sorted[0]?.id === 'string' ? sorted[0].id : null;
}

/**
 * @param {object} site
 * @returns {number}
 */
function bestSourceRank(site) {
  const sources = Array.isArray(site.sources) ? site.sources : [];
  if (!sources.length) {
    return sourceFamilyRank(primarySourceId(site));
  }
  let best = SOURCE_PRIORITY.length + 10;
  for (const src of sources) {
    best = Math.min(best, sourceFamilyRank(src?.id));
  }
  return best;
}

/**
 * @param {object} site
 * @returns {string}
 */
function feedFamilyOf(site) {
  const sources = Array.isArray(site.sources) ? site.sources : [];
  for (const src of sources) {
    const family = sourceFamily(src?.id);
    if (family) return family;
  }
  const guess = primarySourceId(site);
  return sourceFamily(guess) || guess || 'unknown';
}

/**
 * @param {string | null | undefined} sourceId
 * @returns {number}
 */
export function sourceFamilyRank(sourceId) {
  const family = sourceFamily(sourceId);
  if (!family) return SOURCE_PRIORITY.length + 5;
  const idx = SOURCE_PRIORITY.indexOf(family);
  return idx >= 0 ? idx : SOURCE_PRIORITY.length + 5;
}

/**
 * @param {string | null | undefined} sourceId
 * @returns {string | null}
 */
export function sourceFamily(sourceId) {
  if (typeof sourceId !== 'string' || !sourceId) return null;
  const id = sourceId.toLowerCase();
  if (id === 'vivery' || id.startsWith('vivery:')) return 'vivery';
  if (id === 'nc211' || id.startsWith('nc211')) return 'nc211';
  if (id === 'usda_snap' || id.startsWith('usda')) return 'usda_snap';
  if (id === 'nc_dhhs_wic' || id.includes('wic')) return 'nc_dhhs_wic';
  if (SOURCE_PRIORITY.includes(id)) return id;
  if (id.includes(':')) {
    const prefix = id.split(':')[0];
    if (SOURCE_PRIORITY.includes(prefix)) return prefix;
  }
  return id;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function hasValue(value) {
  if (value == null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/**
 * @param {unknown} value
 * @returns {number | null}
 */
function toFiniteNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const n = Number.parseFloat(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function trimString(value) {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t ? t : null;
}

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function cloneValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) =>
      item && typeof item === 'object' ? { ...item } : item
    );
  }
  if (value && typeof value === 'object') {
    return { ...value };
  }
  return value;
}

/**
 * @param {unknown} schedule
 * @returns {object | null}
 */
function cloneSchedule(schedule) {
  if (!schedule || typeof schedule !== 'object') return null;
  const s = /** @type {Record<string, unknown>} */ (schedule);
  return {
    ...s,
    explicitDates: Array.isArray(s.explicitDates)
      ? s.explicitDates.map((d) =>
          d && typeof d === 'object' ? { ...d } : d
        )
      : s.explicitDates,
  };
}

/**
 * @param {object} site
 * @returns {object}
 */
function cloneSite(site) {
  return {
    ...site,
    languages: cloneValue(site.languages),
    foodOfferings: cloneValue(site.foodOfferings),
    dietRestrictions: cloneValue(site.dietRestrictions),
    foodServiceTypes: cloneValue(site.foodServiceTypes),
    locationFeatures: cloneValue(site.locationFeatures),
    hours: Array.isArray(site.hours)
      ? site.hours.map((h) => ({ ...h }))
      : site.hours,
    schedule: cloneSchedule(site.schedule),
    season: site.season ?? null,
    mobile: site.mobile === true,
    programs: Array.isArray(site.programs)
      ? site.programs.map((p) => ({ ...p }))
      : site.programs,
    sources: Array.isArray(site.sources)
      ? site.sources.map((s) => ({ ...s }))
      : [],
    externalIds: Array.isArray(site.externalIds)
      ? [...site.externalIds]
      : undefined,
    fieldSources:
      site.fieldSources && typeof site.fieldSources === 'object'
        ? { ...site.fieldSources }
        : undefined,
    services: Array.isArray(site.services)
      ? site.services.map((s) => ({ ...s }))
      : undefined,
  };
}
