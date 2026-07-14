#!/usr/bin/env node
/**
 * Refresh data/summer-meals-nc.json (DPI primary + USDA in-window fill).
 * Usage: node scripts/fetch-summer-meals.mjs
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { persistFeedCache } from '../src/lib/feed-cache.js';
import { isWithinServingWindow } from '../src/lib/schedule.js';
import {
  loadSummerMealsNc,
  OUT_PATH,
} from '../src/providers/states/nc/summer-meals.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HISTORY = join(ROOT, 'data', 'history');
const today = new Date('2026-07-14T12:00:00-04:00');

const result = await loadSummerMealsNc({ today });
const active = result.sites.filter((s) => isWithinServingWindow(s, today)).length;

console.log('\nPrint:');
console.log(`  DPI loaded: ${result.counts.dpi}`);
console.log(`  USDA raw: ${result.counts.usdaRaw}`);
console.log(`  USDA after expired/window filter: ${result.counts.usdaAfterWindow}`);
console.log(`  USDA after dedupe-vs-DPI (fill): ${result.counts.usdaFill}`);
console.log(`  combined total: ${result.counts.combined}`);
console.log(`  active today: ${active}`);
console.log(`  tier: ${result.tier}`);

if (result.counts.usdaFill > 150) {
  console.error('STOP: USDA fill > 150; dedupe too strict.');
  process.exit(2);
}

if (result.warning && result.tier === 'dpi_primary_usda_fill') {
  console.error(result.warning);
  process.exit(2);
}

if (result.sites.length) {
  persistFeedCache({
    feed: 'summer_meals',
    path: OUT_PATH,
    sites: result.sites,
    historyRoot: HISTORY,
    payloadExtra: {
      season: 'summer',
      tier: result.tier,
      sourceBreakdown: {
        dpi: result.counts.dpi,
        usdaFill: result.counts.usdaFill,
      },
    },
  });
}
