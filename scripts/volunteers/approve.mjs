#!/usr/bin/env node
/**
 * Move reviewed items from data/volunteer-pending.json into the live file.
 *
 *   node scripts/volunteers/approve.mjs <id> [<id> ...]
 *   node scripts/volunteers/approve.mjs --all
 */
import { fileURLToPath } from 'node:url';

import { nyDateString } from './lib.mjs';
import { isExpired, sortItems, withProvenance } from './merge.mjs';
import { orderKeys } from './normalize.mjs';
import { PATHS, PENDING_NOTE, readJson, writeJson } from './run.mjs';
import { PublishedFile } from './validate.mjs';

export function approve(liveDoc, pendingDoc, selector, now = new Date()) {
  const pending = pendingDoc.opportunities.map(withProvenance);
  const all = selector.includes('--all');
  const wanted = new Set(selector.filter((s) => s !== '--all'));
  const missing = [...wanted].filter((id) => !pending.some((p) => p.id === id));
  if (missing.length) throw new Error(`not in volunteer-pending.json: ${missing.join(', ')}`);

  const moving = pending.filter((p) => (all || wanted.has(p.id)) && !isExpired(p, now));
  const skippedExpired = pending.filter((p) => (all || wanted.has(p.id)) && isExpired(p, now));
  const movingIds = new Set(moving.map((p) => p.id));
  const live = liveDoc.opportunities.map(withProvenance).filter((i) => !movingIds.has(i.id));
  const today = nyDateString(now);

  return {
    moved: moving.map((p) => p.id),
    skippedExpired: skippedExpired.map((p) => p.id),
    live: {
      updated: today,
      note: liveDoc.note || '',
      opportunities: sortItems([...live, ...moving.map((p) => ({ ...p, source: 'auto' }))].map(orderKeys)),
    },
    pending: {
      updated: today,
      note: pendingDoc.note || PENDING_NOTE,
      opportunities: pending.filter((p) => !movingIds.has(p.id) && !isExpired(p, now)).map(orderKeys),
    },
  };
}

function cli() {
  const selector = process.argv.slice(2);
  if (!selector.length) {
    console.error('Usage: node scripts/volunteers/approve.mjs <id|--all> [...]');
    process.exit(2);
  }
  const liveDoc = readJson(PATHS.live, { updated: '', note: '', opportunities: [] });
  const pendingDoc = readJson(PATHS.pending, { updated: '', note: PENDING_NOTE, opportunities: [] });
  const out = approve(liveDoc, pendingDoc, selector);
  PublishedFile.parse(out.live);
  PublishedFile.parse(out.pending);
  writeJson(PATHS.live, out.live);
  writeJson(PATHS.pending, out.pending);
  console.log(`Approved ${out.moved.length} item(s) into data/volunteer-opportunities.json.`);
  for (const id of out.moved) console.log(`  + ${id}`);
  if (out.skippedExpired.length) {
    console.log(`Dropped ${out.skippedExpired.length} expired item(s) instead of approving:`);
    for (const id of out.skippedExpired) console.log(`  - ${id}`);
  }
  console.log(`${out.pending.opportunities.length} item(s) still pending.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    cli();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
