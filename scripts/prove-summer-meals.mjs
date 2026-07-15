#!/usr/bin/env node
/**
 * Prove summer window gate + fail-loud when sources empty.
 * Usage: node scripts/prove-summer-meals.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  isCurrentlyAvailable,
  isInSeason,
  isWithinServingWindow,
} from '../src/lib/schedule.js';
import {
  loadSummerMealsNc,
  readSummerCache,
  OUT_PATH,
} from '../src/providers/states/nc/summer-meals.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const JULY = new Date('2026-07-14T12:00:00-04:00');
const AUG15 = new Date('2026-08-15T12:00:00-04:00');

function classify(site, date) {
  if (!isInSeason(site, date)) {
    return { currentlyAvailable: false, reason: 'out_of_season' };
  }
  if (!isWithinServingWindow(site, date)) {
    return { currentlyAvailable: false, reason: 'out_of_window' };
  }
  return { currentlyAvailable: true, reason: 'active' };
}

console.log('=== Window gate proof ===');
const windowSite = {
  season: 'summer',
  windowStart: '2026-06-22',
  windowEnd: '2026-07-30',
};
console.log('site window 2026-06-22..2026-07-30');
console.log('  2026-07-14:', classify(windowSite, JULY));
console.log('  2026-08-15:', classify(windowSite, AUG15));
if (!classify(windowSite, JULY).currentlyAvailable) {
  throw new Error('expected active on Jul 14');
}
if (classify(windowSite, AUG15).currentlyAvailable) {
  throw new Error('expected inactive on Aug 15');
}

const cache = readSummerCache(OUT_PATH);
if (!cache?.sites?.length) {
  throw new Error('missing summer-meals-nc.json — run fetch-summer-meals.mjs first');
}

const dpi = cache.sourceBreakdown?.dpi ?? 0;
const usdaFill = cache.sourceBreakdown?.usdaFill ?? 0;
const combined = cache.sites.length;
const activeToday = cache.sites.filter((s) =>
  isCurrentlyAvailable(
    {
      season: 'summer',
      windowStart: s.windowStart,
      windowEnd: s.windowEnd,
    },
    JULY
  )
).length;

console.log('\n=== Cache counts ===');
console.log(`tier written: ${cache.tier}`);
console.log(`DPI: ${dpi} | USDA fill: ${usdaFill} | combined: ${combined}`);
console.log(`active today (2026-07-14): ${activeToday}`);
console.log(`kids-meals current access: was 0, now ${activeToday}`);

console.log('\n=== Fail-loud proof (both sources mocked to fail, no cache) ===');
const emptyPath = join(ROOT, 'data', '.cache', 'summer-meals-empty-test.json');
const empty = await loadSummerMealsNc({
  today: JULY,
  writeCache: false,
  cachePath: emptyPath,
  fetchDpi: async () => {
    throw new Error('mocked DPI down');
  },
  fetchUsda: async () => {
    throw new Error('mocked USDA down');
  },
});
console.log(`tier: ${empty.tier} sites: ${empty.sites.length}`);
const summerInSeason = isInSeason({ season: 'summer' }, JULY);
const failLoud = summerInSeason && empty.tier === 'empty' && empty.sites.length === 0;
console.log(`isInSeason(summer) on Jul 14: ${summerInSeason}`);
console.log(`fail-loud condition met: ${failLoud}`);
console.log('UI copy: "Summer meal site data is temporarily unavailable"');
if (!failLoud) throw new Error('fail-loud should fire when both sources fail and cache empty');

console.log('\nProof OK.');
