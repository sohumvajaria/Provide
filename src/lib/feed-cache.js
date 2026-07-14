/**
 * Persist feed caches with drift logging.
 * Providers must not call this — refresh scripts / build-nc-sites do.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * @typedef {{
 *   added: string[],
 *   removed: string[],
 *   changed: { id: string, field: string, old: unknown, new: unknown }[],
 * }} DriftDiff
 */

const TRACK_FIELDS = [
  'name',
  'address',
  'city',
  'state',
  'zip',
  'lat',
  'lng',
  'phone',
  'website',
  'hours',
  'county',
  'countyFips',
  'active',
  'season',
  'windowStart',
  'windowEnd',
];

/**
 * @param {unknown} value
 * @returns {string}
 */
function stable(value) {
  if (value == null) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * @param {object[]} sites
 * @returns {Map<string, object>}
 */
function indexByExternalId(sites) {
  /** @type {Map<string, object>} */
  const map = new Map();
  for (const s of sites || []) {
    if (s && typeof s.externalId === 'string' && s.externalId) {
      map.set(s.externalId, s);
    }
  }
  return map;
}

/**
 * Diff new vs previous sites on externalId.
 * @param {object[]} previousSites
 * @param {object[]} nextSites
 * @returns {DriftDiff}
 */
export function diffFeedSites(previousSites, nextSites) {
  const prev = indexByExternalId(previousSites);
  const next = indexByExternalId(nextSites);
  /** @type {DriftDiff} */
  const diff = { added: [], removed: [], changed: [] };

  for (const id of next.keys()) {
    if (!prev.has(id)) diff.added.push(id);
  }
  for (const id of prev.keys()) {
    if (!next.has(id)) diff.removed.push(id);
  }
  for (const [id, newSite] of next) {
    const oldSite = prev.get(id);
    if (!oldSite) continue;
    for (const field of TRACK_FIELDS) {
      const oldVal = oldSite[field];
      const newVal = newSite[field];
      if (stable(oldVal) === stable(newVal)) continue;
      diff.changed.push({ id, field, old: oldVal ?? null, new: newVal ?? null });
    }
  }
  return diff;
}

/**
 * @param {DriftDiff} diff
 * @returns {string}
 */
export function formatDriftSummary(diff) {
  return `+${diff.added.length} -${diff.removed.length} ~${diff.changed.length}`;
}

/**
 * Calendar date YYYY-MM-DD in America/New_York.
 * @param {Date} [date]
 * @returns {string}
 */
export function historyDayKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

/**
 * @param {string} historyRoot absolute path to data/history
 * @param {string} feed
 * @param {DriftDiff} diff
 * @param {{ previousCount: number, nextCount: number }} counts
 * @returns {string | null} path written, or null if skipped
 */
export function writeDriftLog(historyRoot, feed, diff, counts) {
  const day = historyDayKey();
  const dir = join(historyRoot, day);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${feed}.diff.json`);
  const payload = {
    feed,
    generatedAt: new Date().toISOString(),
    previousCount: counts.previousCount,
    nextCount: counts.nextCount,
    summary: formatDriftSummary(diff),
    ...diff,
  };
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return path;
}

/**
 * Read sites array from a typical feed cache JSON.
 * @param {string} path
 * @returns {object[] | null} null if file missing/unreadable
 */
export function readCachedSites(path) {
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    if (Array.isArray(raw)) return raw;
    if (Array.isArray(raw?.sites)) return raw.sites;
    return null;
  } catch {
    return null;
  }
}

/**
 * Write feed cache: drift vs existing, then overwrite.
 *
 * @param {{
 *   feed: string,
 *   path: string,
 *   sites: object[],
 *   historyRoot: string,
 *   payloadExtra?: Record<string, unknown>,
 *   flat?: boolean,
 * }} options
 * @returns {{ wrote: string, driftPath: string | null, summary: string, skippedDrift: boolean }}
 */
export function persistFeedCache(options) {
  const {
    feed,
    path,
    sites,
    historyRoot,
    payloadExtra = {},
    flat = false,
  } = options;
  const previous = readCachedSites(path);
  let driftPath = null;
  let skippedDrift = true;
  let summary = '(no previous cache)';

  if (previous) {
    const diff = diffFeedSites(previous, sites);
    summary = formatDriftSummary(diff);
    driftPath = writeDriftLog(historyRoot, feed, diff, {
      previousCount: previous.length,
      nextCount: sites.length,
    });
    skippedDrift = false;
    console.log(`${feed}: ${summary}`);
  } else {
    console.log(`${feed}: (no previous cache, skip drift)`);
  }

  mkdirSync(dirname(path), { recursive: true });
  const fetchedAt =
    sites[0]?.sources?.[0]?.fetchedAt || new Date().toISOString();
  if (flat) {
    writeFileSync(path, `${JSON.stringify(sites, null, 2)}\n`, 'utf8');
  } else {
    const payload = {
      fetchedAt,
      count: sites.length,
      ...payloadExtra,
      sites,
    };
    writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }
  console.log(`Wrote ${path} (${sites.length} sites, fetchedAt=${fetchedAt})`);

  return { wrote: path, driftPath, summary, skippedDrift };
}
