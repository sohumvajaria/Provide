/**
 * Pure merge of this run's validated items into the live and pending files.
 *
 * - Manual items are kept as-is (they only gain source/sourceUrl/verifiedAt
 *   provenance keys) and are removed only once expired.
 * - Any item whose scheduleEnd is more than 1 day past is dropped.
 * - For each source that ran successfully, its auto items are replaced by
 *   what the source lists today (refresh + removal). Sources that failed
 *   keep their previous items; sources removed from sources.json lose them.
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

/**
 * @param {{ live: object[], pending: object[], results: { source: object, ok: boolean, valid: object[] }[], sources: object[], now: Date }} input
 * @returns {{ live: object[], pending: object[] }}
 */
export function mergeRun({ live, pending, results, sources, now }) {
  const liveItems = live.map(withProvenance);
  const pendingItems = pending.map(withProvenance);
  const manual = liveItems.filter((i) => i.source === 'manual');
  const liveAuto = liveItems.filter((i) => i.source === 'auto');

  const known = new Set(sources.map((s) => s.url));
  const succeeded = new Map(results.filter((r) => r.ok).map((r) => [r.source.url, r]));
  const keepPrevious = (item) => known.has(item.sourceUrl) && !succeeded.has(item.sourceUrl);

  const approvedIds = new Set(liveAuto.map((i) => i.id));
  const nextLive = [...manual, ...liveAuto.filter(keepPrevious)];
  const nextPending = pendingItems.filter(keepPrevious);

  for (const { source, valid } of succeeded.values()) {
    for (const item of valid) {
      if (source.trusted || approvedIds.has(item.id)) nextLive.push(item);
      else nextPending.push(item);
    }
  }

  const liveMap = byId(nextLive.filter((i) => !isExpired(i, now)));
  const pendingMap = byId(nextPending.filter((i) => !isExpired(i, now) && !liveMap.has(i.id)));

  return {
    live: sortItems([...liveMap.values()].map(orderKeys)),
    pending: sortItems([...pendingMap.values()].map(orderKeys)),
  };
}
