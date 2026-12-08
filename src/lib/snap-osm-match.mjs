/**
 * Move USDA SNAP retailer pins onto the matching OpenStreetMap store.
 *
 * USDA geocodes each retailer from its street address, so pins land on the
 * road in front of the store (a Target in a big parking lot can be 200 m off).
 * OpenStreetMap usually has the store itself. For each retailer we look for an
 * OSM shop within MAX_METERS whose name or street address matches, and use
 * its position. Retailers with no confident match keep the USDA position.
 */

export const MAX_METERS = 400;

// Words that say nothing about which store it is.
const STOP = new Set([
  'store', 'stores', 'llc', 'inc', 'corp', 'co', 'company', 'the', 'of', 'and', 'dba', 'nc',
  'supercenter', 'super', 'center', 'market', 'mart', 'shop', 'food', 'foods', 'grocery',
  'neighborhood', 'express', 'no', 'num', 'number', 'location', 'llp', 'ltd', 'pharmacy',
]);

// USDA spellings that differ from the brand name on the map.
const ALIASES = [
  [/\bwal[\s-]?mart\b/g, 'walmart'],
  [/\bsams\s+club\b/g, 'samsclub'],
  [/\bbj'?s\b/g, 'bjs'],
  [/\bcvs\s*\/?\s*pharmacy\b/g, 'cvs'],
  [/\bfamily\s+dollar\b/g, 'familydollar'],
  [/\bdollar\s+general\b/g, 'dollargeneral'],
  [/\bdollar\s+tree\b/g, 'dollartree'],
  [/\bfood\s+lion\b/g, 'foodlion'],
  [/\bharris\s+teeter\b/g, 'harristeeter'],
  [/\b7[\s-]?eleven\b/g, 'seveneleven'],
  [/\bcircle\s+k\b/g, 'circlek'],
  [/\bwhole\s+foods\b/g, 'wholefoods'],
  [/\btrader\s+joe'?s\b/g, 'traderjoes'],
  [/\blowes\s+foods\b/g, 'lowesfoods'],
  [/\bpiggly\s+wiggly\b/g, 'pigglywiggly'],
  [/\bsheetz\b/g, 'sheetz'],
];

/** Name -> set of meaningful words, with store numbers and filler removed. */
export function nameTokens(name) {
  let s = String(name || '').toLowerCase().replace(/&/g, ' and ');
  for (const [re, to] of ALIASES) s = s.replace(re, to);
  s = s
    .replace(/#\s*\d+/g, ' ')
    .replace(/\b[a-z]{0,2}-?\d[\d-]*\b/g, ' ') // T-1087, 2345, 12-B
    .replace(/'s\b/g, 's')
    .replace(/[^a-z0-9 ]+/g, ' ');
  return new Set(s.split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
}

/** Street address -> "number street-words" for loose comparison. */
export function addressKey(address) {
  const s = String(address || '').toLowerCase();
  const m = s.match(/^\s*(\d+)\s+(.+)$/);
  if (!m) return null;
  const street = m[2]
    .replace(/\b(suite|ste|unit|#).*$/, '')
    .replace(/\b(road|rd|street|st|avenue|ave|boulevard|blvd|drive|dr|highway|hwy|lane|ln|parkway|pkwy|court|ct|place|pl|way|circle|cir|north|south|east|west|n|s|e|w|nw|ne|sw|se)\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
  return street ? `${m[1]} ${street}` : null;
}

export function metersBetween(lat1, lng1, lat2, lng2) {
  const r = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

/** 0..1: share of the shorter name's words found in the other name. */
export function nameScore(a, b) {
  if (!a.size || !b.size) return 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let hit = 0;
  for (const w of small) if (big.has(w)) hit += 1;
  return hit / small.size;
}

/** OSM element (out center tags) -> candidate, or null without a position. */
export function osmCandidate(el) {
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const t = el.tags || {};
  const names = [t.name, t.brand, t['name:en'], t.operator].filter(Boolean);
  const tokens = new Set();
  for (const n of names) for (const w of nameTokens(n)) tokens.add(w);
  const addr = t['addr:housenumber'] && t['addr:street'] ? addressKey(`${t['addr:housenumber']} ${t['addr:street']}`) : null;
  return { id: `${el.type}/${el.id}`, lat, lng, tokens, addr, name: t.name || t.brand || '' };
}

/** Grid of candidates in ~1 km cells for fast nearby lookups. */
export function buildIndex(candidates) {
  const cell = (v) => Math.floor(v * 100);
  const grid = new Map();
  for (const c of candidates) {
    const key = `${cell(c.lat)},${cell(c.lng)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(c);
  }
  return {
    near(lat, lng) {
      const out = [];
      const cy = cell(lat);
      const cx = cell(lng);
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) out.push(...(grid.get(`${cy + dy},${cx + dx}`) || []));
      return out;
    },
  };
}

/**
 * Best OSM match for one SNAP retailer, or null.
 * A match needs the same street address, or a name that clearly agrees
 * (every word of the shorter name, or at least two words). The closest
 * qualifying store wins.
 */
export function matchRetailer(store, index, maxMeters = MAX_METERS) {
  const tokens = nameTokens(store.name);
  const addr = addressKey(store.address);
  let best = null;
  const nearby = index.near(store.lat, store.lng).filter((c) => metersBetween(store.lat, store.lng, c.lat, c.lng) <= maxMeters);
  // In a strip mall several shops share one street number; an address alone
  // only identifies the store when no other nearby shop has it.
  const sharedAddress = addr ? nearby.filter((c) => c.addr === addr).length : 0;
  for (const c of nearby) {
    const meters = metersBetween(store.lat, store.lng, c.lat, c.lng);
    const sameAddress = !!(addr && c.addr && addr === c.addr);
    const score = nameScore(tokens, c.tokens);
    let shared = 0;
    for (const w of tokens) if (c.tokens.has(w)) shared += 1;
    const nameOk = score === 1 || (shared >= 2 && score >= 0.5);
    if (!nameOk && !(sameAddress && (sharedAddress === 1 || score > 0))) continue;
    const rank = (sameAddress ? 0 : 1) * 1e6 + meters;
    if (!best || rank < best.rank) best = { candidate: c, meters, sameAddress, rank };
  }
  return best;
}
