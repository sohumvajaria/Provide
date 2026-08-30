#!/usr/bin/env node
/**
 * Build data/public-venues-water-nc.json: statewide NC public venues where
 * drinking water is typically available to the public during open hours.
 *
 * This is the *inferred* water tier. Nothing here is an individually confirmed
 * fixture; every row is written with verified:false and renders as a hollow
 * marker in the Explorer. It exists because a person who needs water needs to
 * know which nearby door they can walk through, not only which fountains a
 * mapper happened to tag.
 *
 * Venue classes were chosen for plausible *public* interior access. Fire
 * stations are deliberately excluded: NC has 1,264 mapped, most are volunteer
 * and unstaffed, and adding them would swamp every higher-confidence venue.
 *
 * Source: OpenStreetMap via Overpass API
 *   https://overpass-api.de/api/interpreter
 *
 * waterResourceType fixture, venueType per class, verified false.
 *
 * Usage: node scripts/fetch-public-venues-water.mjs
 *    or: npm run fetch-public-venues-water
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';
import {
  buildNcQuery,
  overpassAddress,
  overpassCoords,
  overpassQuery,
  sleep,
} from '../src/lib/overpass.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'public-venues-water-nc.json');

/** Existing water caches; used to avoid re-emitting a venue we already ship. */
const EXISTING_WATER_FILES = [
  'water-access-nc.json',
  'libraries-nc.json',
  'rec-centers-nc.json',
  'campus-water-nc.json',
  'parks-water-nc.json',
  'rest-areas-nc.json',
  'health-satellites-nc.json',
  'extension-offices-nc.json',
  'testing-labs-nc.json',
];

/**
 * Venue classes to pull. `filters` are raw Overpass tag selectors; each is
 * expanded to node+way. `note` becomes the popup credibility line.
 * @type {{ key: string, venueType: string, label: string, filters: string[], note: string, source: string }[]}
 */
const VENUE_CLASSES = [
  {
    key: 'community_center',
    venueType: WATER_VENUE_TYPES.community_center,
    label: 'Community center',
    filters: ['["amenity"="community_centre"]'],
    note:
      "Community center - drinking water typically available during open hours. Isn't individually verified.",
    source: 'OpenStreetMap (amenity=community_centre)',
  },
  {
    key: 'shelter',
    venueType: WATER_VENUE_TYPES.shelter,
    label: 'Shelter / social facility',
    filters: ['["amenity"="social_facility"]'],
    note:
      "Shelter or social service facility - drinking water is typically available to visitors. Call ahead; some sites serve specific populations only.",
    source: 'OpenStreetMap (amenity=social_facility)',
  },
  {
    key: 'government',
    venueType: WATER_VENUE_TYPES.government,
    label: 'Government building',
    filters: ['["amenity"="townhall"]', '["office"="government"]'],
    note:
      "Public government building - drinking water typically available in lobbies during business hours. Isn't individually verified.",
    source: 'OpenStreetMap (amenity=townhall, office=government)',
  },
  {
    key: 'post_office',
    venueType: WATER_VENUE_TYPES.post_office,
    label: 'Post office',
    filters: ['["amenity"="post_office"]'],
    note:
      "Post office - lobbies are public during posted hours; water fountains are common but not guaranteed. Isn't individually verified.",
    source: 'OpenStreetMap (amenity=post_office)',
  },
  {
    key: 'visitor_center',
    venueType: WATER_VENUE_TYPES.visitor_center,
    label: 'Visitor center',
    filters: [
      '["tourism"="information"]["information"="office"]',
      '["tourism"="information"]["information"="visitor_centre"]',
    ],
    note:
      "Visitor center - drinking water and restrooms are typically available during open hours. Isn't individually verified.",
    source: 'OpenStreetMap (tourism=information)',
  },
  {
    key: 'transit_station',
    venueType: WATER_VENUE_TYPES.transit_station,
    label: 'Transit station',
    filters: ['["amenity"="bus_station"]', '["public_transport"="station"]'],
    note:
      "Transit station - drinking water is common in staffed terminals but not guaranteed at open-air stops. Isn't individually verified.",
    source: 'OpenStreetMap (amenity=bus_station, public_transport=station)',
  },
  {
    key: 'museum',
    venueType: WATER_VENUE_TYPES.museum,
    label: 'Museum',
    filters: ['["tourism"="museum"]'],
    note:
      "Museum - drinking water is typically available during open hours. Admission may be charged. Isn't individually verified.",
    source: 'OpenStreetMap (tourism=museum)',
  },
  {
    key: 'marketplace',
    venueType: WATER_VENUE_TYPES.community_center,
    label: 'Farmers market / marketplace',
    filters: ['["amenity"="marketplace"]'],
    note:
      "Public market. Water and restrooms are commonly available on market days, but many sites are open only part of the week. Isn't individually verified.",
    source: 'OpenStreetMap (amenity=marketplace)',
  },
  {
    key: 'sports_centre',
    venueType: WATER_VENUE_TYPES.rec_center,
    label: 'Sports / leisure center',
    filters: ['["leisure"="sports_centre"]'],
    note:
      "Sports or leisure center - drinking water is typically available during open hours, though some sites are members-only. Isn't individually verified.",
    source: 'OpenStreetMap (leisure=sports_centre)',
  },
  {
    key: 'airport',
    venueType: WATER_VENUE_TYPES.transit_station,
    label: 'Airport terminal',
    filters: ['["aeroway"="terminal"]'],
    note:
      "Airport terminal - public areas have drinking water and restrooms. Isn't individually verified.",
    source: 'OpenStreetMap (aeroway=terminal)',
  },
  {
    key: 'campus',
    venueType: WATER_VENUE_TYPES.campus,
    label: 'College / university campus',
    filters: ['["amenity"="university"]', '["amenity"="college"]'],
    note:
      "Campus facility - drinking water typically available in public buildings during open hours. Isn't individually verified.",
    source: 'OpenStreetMap (amenity=university, amenity=college)',
  },
];

/**
 * Venues that explicitly say no water, or that aren't publicly enterable.
 * @param {Record<string, string> | undefined} tags
 * @returns {boolean}
 */
function shouldExclude(tags) {
  if (!tags) return true;
  if (tags.drinking_water === 'no') return true;
  if (tags.access === 'private' || tags.access === 'no') return true;
  if (tags.disused === 'yes' || tags['disused:amenity']) return true;
  if (tags.abandoned === 'yes') return true;
  return false;
}

/**
 * Load coordinates we already ship, so this tier stays additive.
 * @returns {{ ids: Set<string>, coords: Set<string> }}
 */
function loadExisting() {
  const ids = new Set();
  const coords = new Set();
  for (const file of EXISTING_WATER_FILES) {
    const path = join(DATA, file);
    if (!existsSync(path)) continue;
    try {
      const rows = JSON.parse(readFileSync(path, 'utf8'));
      const list = Array.isArray(rows) ? rows : rows?.sites || [];
      for (const row of list) {
        if (row?.osmId) ids.add(String(row.osmId));
        if (typeof row?.lat === 'number' && typeof row?.lng === 'number') {
          coords.add(`${row.lat.toFixed(4)},${row.lng.toFixed(4)}`);
        }
      }
    } catch {
      // ignore unreadable cache
    }
  }
  return { ids, coords };
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const existing = loadExisting();
  console.log(
    `Existing water rows to dedupe against: ${existing.ids.size} osm ids, ${existing.coords.size} coordinates\n`
  );

  console.log('Querying Overpass per venue class:');
  /** @type {object[]} */
  const sites = [];
  /** @type {Record<string, number>} */
  const kept = {};
  /** @type {Record<string, number>} */
  const dropped = {};
  const seen = new Set();

  for (const cls of VENUE_CLASSES) {
    const elements = await overpassQuery({
      query: buildNcQuery(cls.filters),
      cachePath: join(CACHE, `osm-venue-water-${cls.key}.json`),
      label: cls.key,
    });
    kept[cls.key] = 0;
    dropped[cls.key] = 0;

    for (const el of elements) {
      const tags = el.tags || {};
      if (shouldExclude(tags)) {
        dropped[cls.key] += 1;
        continue;
      }
      // OSM names occasionally carry em/en dashes; normalize the typography
      // without altering the name itself, so popups stay consistent.
      const name = (tags.name || '').replace(/\s*[\u2014\u2013]\s*/g, ' - ').trim();
      if (!name) {
        dropped[cls.key] += 1;
        continue;
      }
      const c = overpassCoords(el);
      if (!c) {
        dropped[cls.key] += 1;
        continue;
      }

      const osmId = `${el.type}/${el.id}`;
      const coordKey = `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`;
      if (existing.ids.has(osmId) || existing.coords.has(coordKey)) {
        dropped[cls.key] += 1;
        continue;
      }
      if (seen.has(osmId) || seen.has(coordKey)) {
        dropped[cls.key] += 1;
        continue;
      }
      seen.add(osmId);
      seen.add(coordKey);

      sites.push(
        normalizeWaterResource({
          name,
          address: overpassAddress(tags),
          phone: tags.phone || tags['contact:phone'] || null,
          url: tags.website || tags['contact:website'] || null,
          hours: tags.opening_hours || null,
          lat: c.lat,
          lng: c.lng,
          osmId,
          category: 'water',
          waterResourceType: WATER_RESOURCE_TYPES.fixture,
          venueType: cls.venueType,
          verified: tags.drinking_water === 'yes',
          accessType: cls.label,
          inferenceNote: cls.note,
          source: cls.source,
        })
      );
      kept[cls.key] += 1;
    }
    await sleep(10000);
  }

  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);

  const verified = sites.filter((s) => s.verified).length;
  console.log(`\n✓ Wrote ${OUT_PATH}`);
  console.log(`Public venue water rows: ${sites.length}`);
  console.log(`  verified (drinking_water=yes): ${verified}`);
  console.log(`  inferred (venue type only):    ${sites.length - verified}`);
  console.log('\nPer class (kept / dropped as dup, unnamed, or no-access):');
  for (const cls of VENUE_CLASSES) {
    console.log(
      `  ${cls.key.padEnd(18)} ${String(kept[cls.key] ?? 0).padStart(5)} / ${dropped[cls.key] ?? 0}`
    );
  }
  console.log(
    '\nExcluded by design: amenity=fire_station (1,264 in NC; mostly volunteer/unstaffed, not public interior access).'
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
