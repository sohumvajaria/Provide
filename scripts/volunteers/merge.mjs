/**
 * Pure merge of this run's validated items into the live and pending files.
 *
 * - Manual items are kept as-is (they only gain source/sourceUrl/verifiedAt
 *   provenance keys) and are removed only once expired.
 * - Any item whose scheduleEnd is more than 1 day past is dropped.
 * - An auto item is removed only when its source was fetched successfully and
 *   returned at least one raw listing, and the item is no longer in that
 *   result. A failed fetch, or a successful fetch with 0 raw listings, keeps
 *   the previous items (expired ones are still pruned). Sources removed from
 *   sources.json lose their items.
 * - Trusted sources publish live. Untrusted sources go to pending, except
 *   items a human already approved into the live file, which stay live and
 *   are refreshed there.
 */
import { orderKeys } from './normalize.mjs';
import { parseDateTime } from './lib.mjs';

export function isExpired(item, now) {
  const end = parseDateTime(item.scheduleEnd);
  return !!end && end.getTime() < now.getTime() - 86400000;
}

/** Existing items without provenance are hand-entered: tag them manual, change nothing else. */
export function withProvenance(item) {
  if (item.source === 'auto' || item.source === 'manual') {
    return { ...item, sourceUrl: item.sourceUrl ?? '', verifiedAt: item.verifiedAt ?? '' };
  }
  return { ...item, source: 'manual', sourceUrl: item.sourceUrl ?? '', verifiedAt: item.verifiedAt ?? '' };
}

export function sortItems(items) {
  return [...items].sort((a, b) => {
    const x = parseDateTime(a.scheduleStart);
    const y = parseDateTime(b.scheduleStart);
    if (x && y && x.getTime() !== y.getTime()) return x.getTime() - y.getTime();
    if (x && !y) return -1;
    if (!x && y) return 1;
    return String(a.id).localeCompare(String(b.id));
  });
}

function byId(items) {
  const map = new Map();
  for (const it of items) if (!map.has(it.id)) map.set(it.id, it);
  return map;
}

/** Content equality ignoring verifiedAt, so re-verifying alone is not a change. */
export function sameContent(a, b) {
  const strip = ({ verifiedAt, ...rest }) => rest;
  return JSON.stringify(orderKeys(strip(a))) === JSON.stringify(orderKeys(strip(b)));
}

export function diff(before, after) {
  const prev = byId(before);
  const next = byId(after);
  const added = [...next.keys()].filter((id) => !prev.has(id));
  const removed = [...prev.keys()].filter((id) => !next.has(id));
  const updated = [...next.keys()].filter((id) => prev.has(id) && !sameContent(prev.get(id), next.get(id)));
  return { added, removed, updated, changed: added.length + removed.length + updated.length > 0 };
}

/** True when this result may replace the source's previous auto items. */
export function isAuthoritative(result) {
  const raw = result?.rawCount ?? result?.valid?.length ?? 0;
  return !!result?.ok && raw > 0;
}

/**
 * @param {{ live: object[], pending: object[], results: { source: object, ok: boolean, rawCount?: number, valid: object[] }[], sources: object[], now: Date }} input
 * @returns {{ live: object[], pending: object[] }}
 */
export function mergeRun({ live, pending, results, sources, now }) {
  const liveItems = live.map(withProvenance);
  const pendingItems = pending.map(withProvenance);
  const manual = liveItems.filter((i) => i.source === 'manual');
  const liveAuto = liveItems.filter((i) => i.source === 'auto');

  const known = new Set(sources.map((s) => s.url));
  const authoritative = new Map(results.filter(isAuthoritative).map((r) => [r.source.url, r]));
  const keepPrevious = (item) => known.has(item.sourceUrl) && !authoritative.has(item.sourceUrl);

  const approvedIds = new Set(liveAuto.map((i) => i.id));
  const nextLive = [...manual, ...liveAuto.filter(keepPrevious)];
  const nextPending = pendingItems.filter(keepPrevious);

  for (const { source, valid } of authoritative.values()) {
    for (const item of valid) {
      const pendingOnly = item._pending === true;
      const clean = { ...item };
      delete clean._pending;
      delete clean._newOrgTrust;
      delete clean.orgName;
      if (pendingOnly || (!source.trusted && !approvedIds.has(item.id))) nextPending.push(clean);
      else if (source.trusted || approvedIds.has(item.id)) nextLive.push(clean);
    }
  }

  const liveMap = byId(nextLive.filter((i) => !isExpired(i, now)));
  const pendingMap = byId(nextPending.filter((i) => !isExpired(i, now) && !liveMap.has(i.id)));

  return {
    live: sortItems([...liveMap.values()].map(orderKeys)),
    pending: sortItems([...pendingMap.values()].map(orderKeys)),
  };
}
