/**
 * Shared SNAP output: data/snap-nc.json, data/snap/geohash-{4}.json shards
 * and data/snap/index.json. Used by fetch-snap-nc.mjs and refine-snap-pins.mjs.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import ngeohash from 'ngeohash';

export const PINS_FILE = 'snap-osm-pins.json';

export function pinKey(row) {
  return `${String(row.name || '').trim().toLowerCase()}|${String(row.address || '').trim().toLowerCase()}|${row.zip || ''}`;
}

/** Move rows onto saved OpenStreetMap positions (data/snap-osm-pins.json). */
export function applyOsmPins(rows, dataDir) {
  const path = join(dataDir, PINS_FILE);
  if (!existsSync(path)) return 0;
  const pins = JSON.parse(readFileSync(path, 'utf8'));
  let moved = 0;
  for (const row of rows) {
    const pin = pins[pinKey(row)];
    if (!pin) continue;
    row.lat = pin[0];
    row.lng = pin[1];
    moved += 1;
  }
  return moved;
}

/** Write the full file, the geohash shards and the index; remove stale shards. */
export function writeSnapOutputs(rows, dataDir) {
  const snapDir = join(dataDir, 'snap');
  mkdirSync(snapDir, { recursive: true });
  const byHash = new Map();
  for (const row of rows) {
    const hash = ngeohash.encode(row.lat, row.lng, 4);
    if (!byHash.has(hash)) byHash.set(hash, []);
    byHash.get(hash).push(row);
  }
  const index = {};
  let largestShardBytes = 0;
  let largestShardHash = '';
  const sortedHashes = [...byHash.keys()].sort();
  for (const hash of sortedHashes) {
    const shard = byHash.get(hash);
    const body = JSON.stringify(shard);
    writeFileSync(join(snapDir, `geohash-${hash}.json`), body);
    index[hash] = shard.length;
    const bytes = Buffer.byteLength(body);
    if (bytes > largestShardBytes) {
      largestShardBytes = bytes;
      largestShardHash = hash;
    }
  }
  for (const file of readdirSync(snapDir)) {
    const m = file.match(/^geohash-(\w+)\.json$/);
    if (m && !byHash.has(m[1])) unlinkSync(join(snapDir, file));
  }
  writeFileSync(join(snapDir, 'index.json'), JSON.stringify(index));
  writeFileSync(join(dataDir, 'snap-nc.json'), JSON.stringify(rows));
  return { index, sortedHashes, largestShardBytes, largestShardHash };
}
