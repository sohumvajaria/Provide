#!/usr/bin/env node
/**
 * Build data/rec-centers-nc.json: municipal / county parks & recreation
 * community and recreation centers.
 *
 * There is no statewide directory. This script prioritizes Census Bureau
 * subcounty population estimates (top 30 municipalities) and attempts curated
 * official facility directories. Counties without a verified directory URL are
 * reported as skipped; never invented.
 *
 * waterResourceType fixture, venueType rec_center, verified false.
 *
 * Usage: node scripts/fetch-rec-centers.mjs
 *    or: npm run fetch-rec-centers
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildCensusBatchCsv,
  geocodeCensusBatch,
  splitNcAddress,
} from '../src/lib/census-batch.js';
import { applyPlacePins } from '../src/lib/place-pins.mjs';
import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'rec-centers-nc.json');
const POP_CACHE = join(CACHE, 'census-sub-est2023_37.csv');
const POP_URL =
  'https://www2.census.gov/programs-surveys/popest/datasets/2020-2023/cities/totals/sub-est2023_37.csv';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC rec centers)';

/**
 * Curated official directories that returned usable HTML in source probes.
 * Cities without an entry are still listed in the coverage report as skipped.
 * @type {Record<string, { operator: string, county: string, url: string, parser: string }>}
 */
const MUNICIPAL_DIRECTORIES = {
  'Charlotte city': {
    operator: 'Mecklenburg County Park and Recreation',
    county: 'Mecklenburg',
    // Charlotte city P&R centers page 404s; county directory is authoritative for CMPD/city area centers.
    url: 'https://parkandrec.mecknc.gov/Places-to-Visit/Rec-Centers',
    parser: 'mecklenburg',
  },
  'Raleigh city': {
    operator: 'City of Raleigh Parks, Recreation and Cultural Resources',
    county: 'Wake',
    url: 'https://raleighnc.gov/parks-and-recreation/services/find-community-center',
    parser: 'raleigh',
  },
};

/**
 * County parks & rec facility directories to attempt (partial by design).
 * @type {{ county: string, operator: string, url: string, parser: string }[]}
 */
const COUNTY_DIRECTORIES = [
  {
    county: 'Mecklenburg',
    operator: 'Mecklenburg County Park and Recreation',
    url: 'https://parkandrec.mecknc.gov/Places-to-Visit/Rec-Centers',
    parser: 'mecklenburg',
  },
  {
    county: 'Wake',
    operator: 'Wake County Parks, Recreation and Open Space',
    url: 'https://www.wake.gov/departments-government/parks-recreation-open-space/parks',
    parser: 'generic',
  },
];

const NC_COUNTIES = [
  'Alamance','Alexander','Alleghany','Anson','Ashe','Avery','Beaufort','Bertie',
  'Bladen','Brunswick','Buncombe','Burke','Cabarrus','Caldwell','Camden','Carteret',
  'Caswell','Catawba','Chatham','Cherokee','Chowan','Clay','Cleveland','Columbus',
  'Craven','Cumberland','Currituck','Dare','Davidson','Davie','Duplin','Durham',
  'Edgecombe','Forsyth','Franklin','Gaston','Gates','Graham','Granville','Greene',
  'Guilford','Halifax','Harnett','Haywood','Henderson','Hertford','Hoke','Hyde',
  'Iredell','Jackson','Johnston','Jones','Lee','Lenoir','Lincoln','Macon','Madison',
  'Martin','McDowell','Mecklenburg','Mitchell','Montgomery','Moore','Nash',
  'New Hanover','Northampton','Onslow','Orange','Pamlico','Pasquotank','Pender',
  'Perquimans','Person','Pitt','Polk','Randolph','Richmond','Robeson','Rockingham',
  'Rowan','Rutherford','Sampson','Scotland','Stanly','Stokes','Surry','Swain',
  'Transylvania','Tyrrell','Union','Vance','Wake','Warren','Washington','Watauga',
  'Wayne','Wilkes','Wilson','Yadkin','Yancey',
];

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * @returns {Promise<{ name: string, pop: number }[]>}
 */
async function loadTopMunicipalities(n) {
  let csv;
  if (existsSync(POP_CACHE)) {
    csv = readFileSync(POP_CACHE, 'utf8');
  } else {
    const res = await fetch(POP_URL, {
      headers: { 'User-Agent': USER_AGENT },
    });
    if (!res.ok) throw new Error(`Census pop CSV HTTP ${res.status}`);
    csv = await res.text();
    writeFileSync(POP_CACHE, csv);
  }
  const lines = csv.trim().split(/\r?\n/);
  const hdr = lines[0].split(',');
  const idx = Object.fromEntries(hdr.map((h, i) => [h, i]));
  const places = [];
  for (const line of lines.slice(1)) {
    const cols = line.split(',');
    if (cols[idx.SUMLEV] !== '162') continue;
    const name = cols[idx.NAME];
    const pop = Number(cols[idx.POPESTIMATE2023]);
    if (!name || !Number.isFinite(pop)) continue;
    places.push({ name, pop });
  }
  places.sort((a, b) => b.pop - a.pop);
  return places.slice(0, n);
}

/**
 * @param {string} html
 * @param {{ operator: string, county: string, url: string }} meta
 * @returns {object[]}
 */
function parseRaleigh(html, meta) {
  /** @type {object[]} */
  const out = [];
  const re =
    /<h4>([^<]+)<\/h4>\s*<p>Phone:\s*<a href="tel:([^"]+)">[^<]+<\/a><br>\s*Address:\s*([^<]+)</gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const name = m[1].replace(/&nbsp;?/g, ' ').trim();
    const phone = m[2].trim();
    let address = m[3].replace(/&nbsp;?/g, ' ').replace(/(,\s*)+,/g, ',').replace(/\s+/g, ' ').trim();
    // Raleigh often omits city; append Raleigh, NC when ZIP present alone
    if (/^\d/.test(address) && !/,\s*NC/i.test(address)) {
      const zipMatch = address.match(/(\d{5})\s*$/);
      if (zipMatch) {
        address = address.replace(/\s*,?\s*\d{5}\s*$/, '');
        address = `${address}, Raleigh, NC ${zipMatch[1]}`;
      }
    }
    out.push({
      name,
      operator: meta.operator,
      address,
      phone,
      county: meta.county,
      url: meta.url,
    });
  }
  return out;
}

/**
 * @param {string} listHtml
 * @param {{ operator: string, county: string, url: string }} meta
 * @returns {Promise<object[]>}
 */
/**
 * "1520 Clanton Rd&nbsp;Charlotte, NC 28208" -> "1520 Clanton Rd, Charlotte, NC 28208"
 * @param {string} raw
 */
function tidyAddress(raw) {
  const s = String(raw).replace(/&nbsp;?/g, ' ').replace(/\s+/g, ' ').trim();
  const m = s.match(/^(.*?\S)\s*,?\s+(Charlotte|Huntersville|Cornelius|Davidson|Matthews|Mint Hill|Pineville),?\s+NC,?\s*(\d{5})?/i);
  return m ? `${m[1].replace(/,$/, '')}, ${m[2]}, NC${m[3] ? ` ${m[3]}` : ''}` : s;
}

async function parseMecklenburg(listHtml, meta) {
  const hrefs = [
    ...new Set(
      [...listHtml.matchAll(/href="([^"]*rec-centers\/[^"]+)"/gi)].map((m) => {
        const href = m[1];
        if (href.startsWith('http')) return href;
        return `https://parkandrec.mecknc.gov${href}`;
      })
    ),
  ].filter((u) => !/\/rec-centers\/?$/i.test(u));

  /** @type {object[]} */
  const out = [];
  for (let i = 0; i < hrefs.length; i++) {
    const url = hrefs[i];
    process.stdout.write(`  Mecklenburg center ${i + 1}/${hrefs.length}\r`);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
      });
      if (!res.ok) continue;
      // The page header and footer carry the department's own phone and
      // office (5841 Brookshire Blvd); read only the page body, from the
      // center's heading to the footer, and prefer its "Address:" line.
      const full = await res.text();
      const h1At = full.search(/<h1[\s>]/i);
      const footerAt = full.search(/<footer\b/i);
      const html = full.slice(Math.max(h1At, 0), footerAt > h1At ? footerAt : undefined);
      const nameMatch = html.match(
        /<h1[^>]*>\s*([^<]+?)\s*<\/h1>/i
      ) || html.match(/property="og:title" content="([^"]+)"/i);
      const name = nameMatch ? nameMatch[1].trim() : null;
      const streetMatch = html.match(/Address:(?:\s|&nbsp;)*(?:<a[^>]*>)?\s*([^<]+?)\s*</i) || html.match(
        /(\d{2,5}\s+[A-Za-z0-9 .#'-]+(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Drive|Dr\.?|Blvd\.?|Boulevard|Lane|Ln\.?|Way|Circle|Cir\.?)[^<\n,]{0,40})/
      );
      const phoneMatch = html.match(
        /href="tel:([^"]+)"/i
      ) || html.match(/(\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})/);
      if (!name || !streetMatch) continue;
      let address = tidyAddress(streetMatch[1]);
      if (!/,\s*NC/i.test(address)) {
        address = `${address}, Charlotte, NC`;
      }
      out.push({
        name,
        operator: meta.operator,
        address,
        phone: phoneMatch ? phoneMatch[1] : null,
        county: meta.county,
        url,
      });
    } catch {
      // continue
    }
    await sleep(200);
  }
  process.stdout.write('\n');
  return out;
}

/**
 * @param {string} html
 * @param {{ operator: string, county: string, url: string }} meta
 * @returns {object[]}
 */
function parseGeneric(html, meta) {
  // Conservative: only accept full street, city, NC ZIP triples.
  /** @type {object[]} */
  const out = [];
  const re =
    /(\d{1,5}\s+[A-Za-z0-9 .#'-]+(?:Street|St\.?|Road|Rd\.?|Avenue|Ave\.?|Drive|Dr\.?|Blvd\.?|Boulevard|Lane|Ln\.?|Way)[^,\n]{0,40}),\s*([A-Za-z .'-]+),\s*NC\s*(\d{5})/gi;
  const seen = new Set();
  let m;
  while ((m = re.exec(html)) !== null) {
    const address = `${m[1].trim()}, ${m[2].trim()}, NC ${m[3]}`;
    if (seen.has(address.toLowerCase())) continue;
    seen.add(address.toLowerCase());
    out.push({
      name: `${meta.county} parks & recreation facility`,
      operator: meta.operator,
      address,
      phone: null,
      county: meta.county,
      url: meta.url,
    });
  }
  return out;
}

/**
 * @param {string} parser
 * @param {string} html
 * @param {object} meta
 * @returns {Promise<object[]>}
 */
async function runParser(parser, html, meta) {
  if (parser === 'raleigh') return parseRaleigh(html, meta);
  if (parser === 'mecklenburg') return parseMecklenburg(html, meta);
  return parseGeneric(html, meta);
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });

  const top30 = await loadTopMunicipalities(30);
  console.log('Top 30 municipalities (Census Vintage 2023 estimates):');
  top30.forEach((p, i) =>
    console.log(`  ${i + 1}. ${p.name} (${p.pop.toLocaleString()})`)
  );

  /** @type {object[]} */
  const collected = [];
  /** @type {string[]} */
  const coveredMuni = [];
  /** @type {string[]} */
  const skippedMuni = [];
  /** @type {string[]} */
  const coveredCounty = [];
  /** @type {string[]} */
  const skippedCounty = [];

  // --- Municipalities ---
  for (const place of top30) {
    const dir = MUNICIPAL_DIRECTORIES[place.name];
    if (!dir) {
      skippedMuni.push(
        `${place.name}: no curated official community/recreation center directory URL verified (HTTP probes failed or no parseable list)`
      );
      continue;
    }
    try {
      const res = await fetch(dir.url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
      });
      if (!res.ok) {
        skippedMuni.push(
          `${place.name}: directory HTTP ${res.status} (${dir.url})`
        );
        continue;
      }
      const html = await res.text();
      writeFileSync(
        join(CACHE, `rec-${place.name.replace(/\s+/g, '-')}.html`),
        html
      );
      const rows = await runParser(dir.parser, html, dir);
      if (!rows.length) {
        skippedMuni.push(
          `${place.name}: directory reachable but parser extracted 0 centers (${dir.url})`
        );
        continue;
      }
      coveredMuni.push(`${place.name}: ${rows.length} centers from ${dir.url}`);
      collected.push(...rows);
    } catch (err) {
      skippedMuni.push(
        `${place.name}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // --- Counties ---
  const attemptedCounties = new Set(COUNTY_DIRECTORIES.map((c) => c.county));
  for (const dir of COUNTY_DIRECTORIES) {
    // Skip re-fetch if Mecklenburg already scraped via Charlotte
    if (
      dir.county === 'Mecklenburg' &&
      coveredMuni.some((l) => /Charlotte/i.test(l))
    ) {
      coveredCounty.push(
        `${dir.county}: covered via Charlotte/Mecklenburg Park and Rec directory (same source)`
      );
      continue;
    }
    try {
      const res = await fetch(dir.url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
      });
      if (!res.ok) {
        skippedCounty.push(
          `${dir.county}: directory HTTP ${res.status} (${dir.url})`
        );
        continue;
      }
      const html = await res.text();
      const rows = await runParser(dir.parser, html, dir);
      if (!rows.length) {
        skippedCounty.push(
          `${dir.county}: directory reachable but parser extracted 0 centers (${dir.url})`
        );
        continue;
      }
      coveredCounty.push(`${dir.county}: ${rows.length} from ${dir.url}`);
      collected.push(...rows);
    } catch (err) {
      skippedCounty.push(
        `${dir.county}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  for (const county of NC_COUNTIES) {
    if (attemptedCounties.has(county)) continue;
    skippedCounty.push(
      `${county}: no curated county parks & rec facility directory URL (no statewide inventory)`
    );
  }

  // Dedupe by name+address
  const seen = new Set();
  const unique = [];
  for (const row of collected) {
    const key = `${(row.name || '').toLowerCase()}|${(row.address || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }

  // Geocode
  const batchRows = [];
  for (let i = 0; i < unique.length; i++) {
    const parts = splitNcAddress(unique[i].address);
    if (!parts) {
      // Try Census with street-only + city inferred from address string
      const loose = unique[i].address.match(
        /^(.+?),\s*([A-Za-z .'-]+),\s*NC(?:\s+(\d{5}))?/i
      );
      if (loose) {
        batchRows.push({
          id: String(i + 1),
          street: loose[1].trim(),
          city: loose[2].trim(),
          zip: loose[3] || '',
        });
      }
      continue;
    }
    batchRows.push({ id: String(i + 1), ...parts });
  }

  console.log(`Geocoding ${batchRows.length} rec center addresses...`);
  const coords = batchRows.length
    ? await geocodeCensusBatch(buildCensusBatchCsv(batchRows), {
        userAgent: USER_AGENT,
        cachePath: join(CACHE, 'rec-centers-census-batch-out.csv'),
      })
    : new Map();

  /** @type {object[]} */
  const sites = [];
  let geocodeFailed = 0;
  for (let i = 0; i < unique.length; i++) {
    const row = unique[i];
    const c = coords.get(String(i + 1));
    if (!c) {
      geocodeFailed += 1;
      continue;
    }
    sites.push(
      normalizeWaterResource({
        name: row.name,
        operator: row.operator,
        address: row.address,
        phone: row.phone,
        county: row.county,
        url: row.url,
        lat: c.lat,
        lng: c.lng,
        category: 'water',
        waterResourceType: WATER_RESOURCE_TYPES.fixture,
        venueType: WATER_VENUE_TYPES.rec_center,
        verified: false,
        inferenceNote:
          "Public recreation / community center - drinking water typically available during open hours. Isn't individually verified.",
        source: 'Municipal or county parks & recreation facility directory',
      })
    );
  }

  // A directory that starts refusing us (Raleigh answers 403 to scripts
  // some days) must not wipe its centers off the map.
  const previous = existsSync(OUT_PATH) ? JSON.parse(readFileSync(OUT_PATH, 'utf8')) : [];
  if (sites.length < previous.length / 2) {
    console.error(`Only ${sites.length} centers this run (${previous.length} in the current file); not overwriting it.`);
    process.exitCode = 1;
    return;
  }
  const pinned = applyPlacePins('rec-centers-nc', sites);
  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  console.log(`✓ Wrote ${OUT_PATH} (${pinned} pins moved onto the building)`);
  console.log(`Rec center records: ${sites.length}`);
  console.log(`Geocode failures: ${geocodeFailed}`);
  console.log('\nMunicipalities COVERED:');
  for (const line of coveredMuni) console.log(`  ✓ ${line}`);
  console.log('\nMunicipalities SKIPPED:');
  for (const line of skippedMuni) console.log(`  ✗ ${line}`);
  console.log('\nCounties COVERED:');
  for (const line of coveredCounty) console.log(`  ✓ ${line}`);
  console.log(
    `\nCounties SKIPPED: ${skippedCounty.length} (no curated directory or empty parse)`
  );
  for (const line of skippedCounty.slice(0, 15)) console.log(`  ✗ ${line}`);
  if (skippedCounty.length > 15) {
    console.log(`  ... and ${skippedCounty.length - 15} more counties`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
