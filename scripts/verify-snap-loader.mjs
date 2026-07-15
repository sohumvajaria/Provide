#!/usr/bin/env node
/**
 * Exercise SNAP shard loader without a browser.
 * Usage: node scripts/verify-snap-loader.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createSnapLoader,
  withinRadius,
} from '../src/lib/snap-loader.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @param {string} message
 * @param {boolean} condition
 */
function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERT: ${message}`);
  }
}

/**
 * @param {string} relativePath
 * @returns {Promise<object>}
 */
async function fetchJsonFromDisk(relativePath) {
  const abs = join(ROOT, relativePath);
  try {
    return JSON.parse(readFileSync(abs, 'utf8'));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read ${relativePath}: ${message}`);
  }
}

/**
 * @param {object[]} rows
 * @param {number} centerLat
 * @param {number} centerLng
 * @param {number} radiusMiles
 * @param {string} label
 */
function assertSnapRows(rows, centerLat, centerLng, radiusMiles, label) {
  assert(Array.isArray(rows), `${label}: expected array`);
  assert(rows.length > 0, `${label}: expected >0 records, got ${rows.length}`);

  for (const row of rows) {
    assert(
      row.category === 'snap',
      `${label}: category must be 'snap', got ${JSON.stringify(row.category)}`
    );
    assert(
      withinRadius(centerLat, centerLng, row.lat, row.lng, radiusMiles),
      `${label}: ${row.name} at (${row.lat},${row.lng}) outside ${radiusMiles}mi`
    );
  }
}

async function main() {
  let arcgisCallCount = 0;

  const loader = createSnapLoader({
    fetchJson: fetchJsonFromDisk,
    fetchArcgisEnvelope: async (lat, lng, radiusMiles) => {
      arcgisCallCount += 1;
      return [
        {
          name: 'MOCK ArcGIS SNAP',
          lat,
          lng,
          address: 'mock',
          category: 'snap',
          storeType: 'Grocery Store',
          source: 'USDA SNAP (mock)',
        },
      ].filter((r) =>
        withinRadius(lat, lng, r.lat, r.lng, radiusMiles)
      );
    },
  });

  // --- Charlotte ---
  const charlotteLat = 35.2271;
  const charlotteLng = -80.8431;
  const charlotteRadius = 10;
  loader.resetFallbackFlag();
  const charlotteBeforeArcgis = arcgisCallCount;
  const charlotteRows = await loader.fetchSnapNear(
    charlotteLat,
    charlotteLng,
    charlotteRadius
  );
  const charlotteShards = loader.getLastShardHashes();
  assertSnapRows(
    charlotteRows,
    charlotteLat,
    charlotteLng,
    charlotteRadius,
    'Charlotte'
  );
  assert(
    charlotteShards.length >= 1,
    `Charlotte: expected a handful of shards, got ${charlotteShards.length}`
  );
  assert(
    !loader.wasArcgisFallbackInvoked(),
    'Charlotte: should use shards, not ArcGIS fallback'
  );
  assert(
    arcgisCallCount === charlotteBeforeArcgis,
    'Charlotte: ArcGIS must not be called'
  );
  console.log(
    `Charlotte (35.2271, -80.8431) r=10mi: shards=${charlotteShards.length} records=${charlotteRows.length}`
  );

  // --- Sparta / Alleghany (rural) ---
  const spartaLat = 36.5065;
  const spartaLng = -81.1223;
  const spartaRadius = 15;
  loader.resetFallbackFlag();
  const spartaBeforeArcgis = arcgisCallCount;
  const spartaRows = await loader.fetchSnapNear(
    spartaLat,
    spartaLng,
    spartaRadius
  );
  const spartaShards = loader.getLastShardHashes();
  assertSnapRows(spartaRows, spartaLat, spartaLng, spartaRadius, 'Sparta');
  assert(
    !loader.wasArcgisFallbackInvoked(),
    'Sparta: should use shards, not ArcGIS fallback'
  );
  assert(
    arcgisCallCount === spartaBeforeArcgis,
    'Sparta: ArcGIS must not be called'
  );
  console.log(
    `Sparta/Alleghany (36.5065, -81.1223) r=15mi: shards=${spartaShards.length} records=${spartaRows.length}`
  );

  // --- No nearby shard: Mid-Atlantic far offshore (no NC index cells) ---
  const oceanLat = 34.0;
  const oceanLng = -72.0;
  const oceanRadius = 5;
  loader.resetFallbackFlag();
  const oceanBeforeArcgis = arcgisCallCount;
  const oceanRows = await loader.fetchSnapNear(oceanLat, oceanLng, oceanRadius);
  assert(
    loader.wasArcgisFallbackInvoked(),
    'Ocean: ArcGIS fallback flag must be set'
  );
  assert(
    arcgisCallCount === oceanBeforeArcgis + 1,
    `Ocean: ArcGIS must be invoked once, got ${arcgisCallCount - oceanBeforeArcgis}`
  );
  assert(
    oceanRows.length > 0,
    'Ocean: fallback must return mock rows, not silent empty'
  );
  assert(
    oceanRows.every((r) => r.category === 'snap'),
    'Ocean: all fallback rows must be category snap'
  );
  console.log(
    `No-shard point (34.0, -72.0) r=5mi: arcgisFallback=true records=${oceanRows.length}`
  );

  // --- Category invariant across all returned SNAP rows ---
  const allRows = [...charlotteRows, ...spartaRows, ...oceanRows];
  assert(
    allRows.every((r) => r.category === 'snap'),
    'All returned SNAP records must have category === "snap"'
  );
  console.log(`Category check: ${allRows.length} rows all category=snap`);

  // --- loadSnapNorthCarolina single path ---
  const statewide = await loader.loadSnapNorthCarolina();
  assert(statewide.length > 0, 'loadSnapNorthCarolina returned empty');
  assert(
    statewide.every((r) => r.category === 'snap'),
    'loadSnapNorthCarolina: non-snap category found'
  );
  console.log(`loadSnapNorthCarolina: ${statewide.length} records`);

  console.log('\nOK: verify-snap-loader passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
