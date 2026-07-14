#!/usr/bin/env node
/**
 * Refresh one NC foodbank feed: fetch RawSite[] from provider, drift-log, write cache.
 * Providers return sites only — this script owns file paths and history.
 *
 * Usage:
 *   node scripts/refresh-nc-feed.mjs <feed>
 *   node scripts/refresh-nc-feed.mjs senc
 *   node scripts/refresh-nc-feed.mjs vivery
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { persistFeedCache } from '../src/lib/feed-cache.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const HISTORY = join(DATA, 'history');

/** @type {Record<string, { path: string, load: () => Promise<{ sites: object[], payloadExtra?: object, postWrite?: Function }> }>} */
const FEEDS = {
  senc: {
    path: join(DATA, 'senc.json'),
    async load() {
      const mod = await import('../src/providers/states/nc/foodbanks/senc.js');
      const sites = await mod.fetchSites();
      return { sites, payloadExtra: { source: mod.meta } };
    },
  },
  metrolina: {
    path: join(DATA, 'metrolina.json'),
    async load() {
      const mod = await import('../src/providers/states/nc/foodbanks/metrolina.js');
      const sites = await mod.fetchSites();
      return { sites, payloadExtra: { source: mod.meta } };
    },
  },
  nwnc: {
    path: join(DATA, 'nwnc.json'),
    async load() {
      const mod = await import('../src/providers/states/nc/foodbanks/nwnc.js');
      const sites = await mod.fetchSites();
      return { sites, payloadExtra: { source: mod.meta } };
    },
  },
  interfaith: {
    path: join(DATA, 'interfaith.json'),
    async load() {
      const mod = await import('../src/providers/states/nc/foodbanks/interfaith.js');
      const sites = await mod.fetchSites();
      return { sites, payloadExtra: { source: mod.meta } };
    },
  },
  manna_mobile: {
    path: join(DATA, 'manna-mobile.json'),
    async load() {
      const mod = await import(
        '../src/providers/states/nc/foodbanks/manna-mobile.js'
      );
      const sites = await mod.fetchSites();
      return { sites, payloadExtra: { source: mod.meta } };
    },
  },
  albemarle_mobile: {
    path: join(DATA, 'albemarle-mobile.json'),
    async load() {
      const mod = await import(
        '../src/providers/states/nc/foodbanks/albemarle-mobile.js'
      );
      const sites = await mod.fetchSites();
      return { sites, payloadExtra: { source: mod.meta } };
    },
  },
  vivery: {
    path: join(DATA, 'vivery'),
    async load() {
      const mod = await import('../src/providers/states/nc/foodbanks/vivery.js');
      const byRegion = await mod.fetchByRegion();
      return { byRegion, sites: [] };
    },
  },
};

async function refreshVivery() {
  const mod = await import('../src/providers/states/nc/foodbanks/vivery.js');
  const byRegion = await mod.fetchByRegion();
  const summaries = [];
  for (const [regionId, { region, sites }] of byRegion) {
    const result = persistFeedCache({
      feed: `vivery_${regionId}`,
      path: join(DATA, 'vivery', `${regionId}.json`),
      sites,
      historyRoot: HISTORY,
      payloadExtra: {
        region: {
          id: region.id,
          name: region.name,
          regionId: region.regionId,
          regionMapId: region.regionMapId,
          url: region.url,
        },
      },
    });
    summaries.push(`vivery_${regionId}: ${result.summary}`);
  }
  const merged = await mod.fetchAll();
  console.log(`vivery merged unique: ${merged.length}`);
  return summaries;
}

async function main() {
  const feed = process.argv[2];
  if (!feed || !FEEDS[feed]) {
    console.error(
      `Usage: node scripts/refresh-nc-feed.mjs <${Object.keys(FEEDS).join('|')}>`
    );
    process.exitCode = 1;
    return;
  }

  if (feed === 'vivery') {
    await refreshVivery();
    return;
  }

  const spec = FEEDS[feed];
  const { sites, payloadExtra } = await spec.load();
  persistFeedCache({
    feed,
    path: spec.path,
    sites,
    historyRoot: HISTORY,
    payloadExtra,
  });
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
