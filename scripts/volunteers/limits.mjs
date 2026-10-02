/**
 * Publish limits applied after per-item validation: per-source and per-org
 * caps, ongoing roles per org, nearby-org dedupe, and the same-run ramp
 * for sources that were just auto-trusted.
 */
import { slugify } from './lib.mjs';

export const MAX_PER_SOURCE = 40;
export const MAX_PER_ORG = 100;
export const MAX_PER_LOCATION_PER_DAY = 6;
export const MAX_ONGOING_PER_ORG = 3;
export const AUTO_TRUST_RAMP = 60;
export const DEDUPE_MILES = 0.1;

const STOP = new Set(['inc', 'llc', 'corp', 'incorporated']);

function tokens(value) {
  return [...new Set(slugify(value).split('-').filter((w) => w && !STOP.has(w)))].sort();
}

function levenshtein(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cur = a[i - 1] === b[j - 1] ? prev : Math.min(prev, row[j], row[j - 1]) + 1;
      prev = row[j];
      row[j] = cur;
    }
  }
  return row[b.length];
}

function ratio(a, b) {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

/** Fuzzywuzzy-style token set ratio, 0 to 1. */
export function tokenSetRatio(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.length || !B.length) return 0;
  const inter = A.filter((t) => B.includes(t)).join(' ');
  const as = A.join(' ');
  const bs = B.join(' ');
  return Math.max(ratio(inter, as), ratio(inter, bs), ratio(as, bs));
}

export function milesBetween(a, b) {
  if (!Number.isFinite(a?.lat) || !Number.isFinite(a?.lng) || !Number.isFinite(b?.lat) || !Number.isFinite(b?.lng)) return Infinity;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.7613 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function similarName(a, b) {
  return tokenSetRatio(a, b) >= 0.6;
}

function startsClose(a, b) {
  if (!a.scheduleStart && !b.scheduleStart) return true;
  if (!a.scheduleStart || !b.scheduleStart) return false;
  const x = new Date(a.scheduleStart).getTime();
  const y = new Date(b.scheduleStart).getTime();
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  return Math.abs(x - y) <= 30 * 60000;
}

function samePlace(a, b) {
  if (Number.isFinite(a.lat) && Number.isFinite(b.lat)) return milesBetween(a, b) <= DEDUPE_MILES;
  return slugify(a.address) && slugify(a.address) === slugify(b.address);
}

/** Drop a later item when another org lists the same shift nearby. */
export function dedupeAcrossOrgs(items) {
  const kept = [];
  const dropped = [];
  for (const item of items) {
    const prior = kept.find((other) => other.id !== item.id && startsClose(other, item) && similarName(other.name, item.name) && samePlace(other, item));
    if (prior) dropped.push({ item, reason: `duplicate of ${prior.id} (same place and time at another listing)` });
    else kept.push(item);
  }
  return { kept, dropped };
}

const VERIFIED_LABELS = {
  nonprofit: 'Nonprofit registry',
  website: 'Org website',
  directory: 'Partner directory',
};

/** Short card line from passed corroboration checks. Empty when nothing passed. */
export function verifiedViaLine(checks) {
  if (!Array.isArray(checks)) return '';
  const bits = [];
  const nonprofit = checks.find((c) => c.id === 'nonprofit' && c.passed);
  if (nonprofit) bits.push(/government or school/i.test(nonprofit.detail || '') ? 'Government or school' : VERIFIED_LABELS.nonprofit);
  if (checks.some((c) => c.id === 'website' && c.passed)) bits.push(VERIFIED_LABELS.website);
  const mention = checks.find((c) => c.id === 'mention' && c.passed);
  if (mention) bits.push(mention.points >= 20 ? '2 independent sources' : '1 independent source');
  if (checks.some((c) => c.id === 'directory' && c.passed)) bits.push(VERIFIED_LABELS.directory);
  return bits.join(' · ');
}

/**
 * Cap validated items, then dedupe across orgs, then hold back all but
 * AUTO_TRUST_RAMP items from sources auto-trusted today.
 * @param {{ source: object, valid: object[] }[]} results
 * @param {string} today  America/New_York YYYY-MM-DD
 */
export function applyPublishLimits(results, today) {
  const tagged = [];
  for (const result of results) {
    for (const item of result.valid || []) tagged.push({ item, source: result.source });
  }
  tagged.sort((a, b) => String(a.item.scheduleStart || '9999').localeCompare(String(b.item.scheduleStart || '9999')) || String(a.item.id).localeCompare(String(b.item.id)));

  const perSource = new Map();
  const perOrg = new Map();
  const perLocationDay = new Map();
  const perOrgOngoing = new Map();
  const dropped = [];
  const capped = [];

  for (const row of tagged) {
    const org = slugify(row.item.orgName || row.source.orgName) || row.source.id;
    const ongoing = !row.item.scheduleStart;
    const reject = (reason) => dropped.push({ sourceId: row.source.id, title: row.item.name, reason });
    if ((perSource.get(row.source.id) || 0) >= MAX_PER_SOURCE) {
      reject(`valid, but over the per-source limit of ${MAX_PER_SOURCE}`);
      continue;
    }
    if ((perOrg.get(org) || 0) >= MAX_PER_ORG) {
      reject(`valid, but over the per-org limit of ${MAX_PER_ORG}`);
      continue;
    }
    if (ongoing) {
      const titles = perOrgOngoing.get(org) || new Set();
      const title = slugify(row.item.name);
      if (titles.has(title)) {
        reject('duplicate ongoing role');
        continue;
      }
      if (titles.size >= MAX_ONGOING_PER_ORG) {
        reject(`ongoing role cap of ${MAX_ONGOING_PER_ORG} per org`);
        continue;
      }
      titles.add(title);
      perOrgOngoing.set(org, titles);
    } else {
      const day = String(row.item.scheduleStart).slice(0, 10);
      const place = slugify(row.item.address) || org;
      const key = `${place}|${day}`;
      if ((perLocationDay.get(key) || 0) >= MAX_PER_LOCATION_PER_DAY) {
        reject(`max ${MAX_PER_LOCATION_PER_DAY} shifts per location on ${day}`);
        continue;
      }
      perLocationDay.set(key, (perLocationDay.get(key) || 0) + 1);
    }
    perSource.set(row.source.id, (perSource.get(row.source.id) || 0) + 1);
    perOrg.set(org, (perOrg.get(org) || 0) + 1);
    capped.push(row);
  }

  const deduped = dedupeAcrossOrgs(capped.map((row) => row.item));
  const droppedIds = new Set(deduped.dropped.map((d) => d.item.id));
  for (const d of deduped.dropped) {
    const row = capped.find((r) => r.item.id === d.item.id);
    dropped.push({ sourceId: row?.source.id || '', title: d.item.name, reason: d.reason });
  }

  const newly = new Set(
    results
      .map((r) => r.source)
      .filter((s) => s.trustSource === 'auto-verified' && s.autoTrustedOn === today)
      .map((s) => s.url),
  );
  let rampUsed = 0;
  const ramped = [];
  for (const item of deduped.kept) {
    if (droppedIds.has(item.id)) continue;
    if (newly.has(item.sourceUrl) || item._newOrgTrust) {
      if (rampUsed >= AUTO_TRUST_RAMP) {
        const row = capped.find((r) => r.item.id === item.id);
        dropped.push({
          sourceId: row?.source.id || '',
          title: item.name,
          reason: `auto-trust ramp: only ${AUTO_TRUST_RAMP} items from sources trusted today are published`,
        });
        continue;
      }
      rampUsed += 1;
    }
    ramped.push(item);
  }

  const bySource = new Map(results.map((r) => [r.source.id, []]));
  for (const item of ramped) {
    const row = capped.find((r) => r.item.id === item.id);
    if (row && bySource.has(row.source.id)) bySource.get(row.source.id).push(item);
  }
  return {
    validBySource: bySource,
    dropped,
    publishedFromNewTrust: rampUsed,
  };
}
