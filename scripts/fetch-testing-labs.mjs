#!/usr/bin/env node
/**
 * Build data/testing-labs-nc.json: NC state-certified drinking water
 * testing laboratories (commercial labs certified by NCSLPH).
 *
 * Drinking-water laboratory certification for North Carolina is published
 * by the NC State Laboratory of Public Health (NCSLPH), not the DEQ
 * wastewater commercial-lab Excel lists. Source:
 *   https://slphreporting.dph.ncdhhs.gov/Certification/CertifiedLaboratory.asp
 * List view: POST LabType=Commercial&SubTopic=ShowDWLabs
 * Detail view: POST LabType=Commercial&SubTopic=DisplayDWLab&LabNumber=…
 *
 * waterResourceType testing, venueType lab, verified true.
 *
 * Usage: node scripts/fetch-testing-labs.mjs
 *    or: npm run fetch-testing-labs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildCensusBatchCsv,
  geocodeCensusBatch,
  splitNcAddress,
} from '../src/lib/census-batch.js';
import {
  WATER_RESOURCE_TYPES,
  WATER_VENUE_TYPES,
  normalizeWaterResource,
} from '../src/lib/water-resources.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CACHE = join(DATA, '.cache');
const OUT_PATH = join(DATA, 'testing-labs-nc.json');
const LIST_CACHE_PATH = join(CACHE, 'ncslph-dw-labs-commercial.html');
const DETAIL_CACHE_DIR = join(CACHE, 'ncslph-dw-lab-details');
const BATCH_IN_PATH = join(CACHE, 'testing-labs-census-batch-in.csv');
const BATCH_OUT_PATH = join(CACHE, 'testing-labs-census-batch-out.csv');

const CERT_URL =
  'https://slphreporting.dph.ncdhhs.gov/Certification/CertifiedLaboratory.asp';
const USER_AGENT =
  'ProvideNC FoodMap Research bot/1.0 (+https://github.com/sohumvajaria/charlotte-food-access; NC testing labs)';
const DETAIL_DELAY_MS = 250;

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * @param {string} text
 * @returns {string}
 */
function decodeEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .trim();
}

/**
 * @param {string} phone
 * @returns {string | null}
 */
function normalizePhone(phone) {
  if (!phone) return null;
  const digits = String(phone).replace(/[^\d]/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    return `${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  const trimmed = String(phone).trim();
  return trimmed || null;
}

/**
 * @param {string} html
 * @returns {object[]}
 */
function parseCommercialLabList(html) {
  /** @type {object[]} */
  const out = [];
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const rowHtml = tr[1];
    const cells = [...rowHtml.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(
      (m) => decodeEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))
    );
    if (cells.length < 4) continue;
    if (/^state$/i.test(cells[0])) continue;

    const click = rowHtml.match(/labNameOnClick\('(\d+)'\)[^>]*>([^<]+)</i);
    if (!click) continue;

    const state = cells[0];
    if (state !== 'NC') continue;

    out.push({
      state,
      city: cells[1] || null,
      name: decodeEntities(click[2]),
      certificationNumber: click[1],
      phone: normalizePhone(cells[4] || cells[cells.length - 1] || ''),
    });
  }
  return out;
}

/**
 * Cell text from a contact-info table row.
 * @param {string} rowHtml
 * @returns {string[]}
 */
function rowCellTexts(rowHtml) {
  return [...rowHtml.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
    decodeEntities(m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))
  );
}

/**
 * Parse Location street + city/zip and Phone from the contact table.
 * Layout (5 columns): label, value, spacer, label, value.
 * @param {string} html
 * @returns {{ address: string | null, phone: string | null }}
 */
function parseLabDetail(html) {
  let street = null;
  let cityZip = null;
  let phone = null;

  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = rowCellTexts(tr[1]);
    if (cells.length < 2) continue;

    if (/^Location:$/i.test(cells[0])) {
      street = cells[1] || null;
    } else if (
      street &&
      !cityZip &&
      cells[1] &&
      /,\s*NC\s+\d{5}/i.test(cells[1])
    ) {
      cityZip = cells[1];
    }

    if (/^Phone:$/i.test(cells[0])) {
      phone = normalizePhone(cells[1] || '');
    }
  }

  let address = null;
  if (street && cityZip && !/^PO\s*BOX\b/i.test(street)) {
    address = `${street}, ${cityZip}`.replace(/\s+/g, ' ').trim();
  }

  return { address, phone };
}

/**
 * @param {string} labNumber
 * @returns {Promise<string>}
 */
async function fetchLabDetailHtml(labNumber) {
  const cachePath = join(DETAIL_CACHE_DIR, `${labNumber}.html`);
  if (existsSync(cachePath)) {
    return readFileSync(cachePath, 'utf8');
  }

  const body = new URLSearchParams({
    LabType: 'Commercial',
    SubTopic: 'DisplayDWLab',
    LabNumber: labNumber,
  });
  const res = await fetch(CERT_URL, {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html',
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: CERT_URL,
    },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(
      `Lab detail unreachable for ${labNumber}: HTTP ${res.status}`
    );
  }
  const html = await res.text();
  writeFileSync(cachePath, html);
  await sleep(DETAIL_DELAY_MS);
  return html;
}

/**
 * @param {object[]} parsed
 * @returns {{ batchRows: object[], idToIndex: Map<string, number> }}
 */
function buildGeocodeInputs(parsed) {
  /** @type {object[]} */
  const batchRows = [];
  /** @type {Map<string, number>} */
  const idToIndex = new Map();

  parsed.forEach((row, index) => {
    const parts = splitNcAddress(row.address || '');
    if (!parts) return;
    const id = String(index + 1);
    batchRows.push({
      id,
      street: parts.street,
      city: parts.city,
      state: 'NC',
      zip: parts.zip,
    });
    idToIndex.set(id, index);
  });

  return { batchRows, idToIndex };
}

async function main() {
  mkdirSync(DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });
  mkdirSync(DETAIL_CACHE_DIR, { recursive: true });

  let listHtml;
  if (existsSync(LIST_CACHE_PATH)) {
    console.log(`  cache hit: ${LIST_CACHE_PATH}`);
    listHtml = readFileSync(LIST_CACHE_PATH, 'utf8');
  } else {
    console.log(`Fetching certified DW commercial labs: ${CERT_URL}`);
    const body = new URLSearchParams({
      LabType: 'Commercial',
      SubTopic: 'ShowDWLabs',
    });
    const res = await fetch(CERT_URL, {
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html',
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: CERT_URL,
      },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(
        `NCSLPH lab list unreachable: HTTP ${res.status} (${CERT_URL})`
      );
    }
    listHtml = await res.text();
    writeFileSync(LIST_CACHE_PATH, listHtml);
    console.log(`  wrote ${LIST_CACHE_PATH}`);
  }

  const listed = parseCommercialLabList(listHtml);
  console.log(`Parsed ${listed.length} NC commercial DW labs from list`);

  /** @type {object[]} */
  const enriched = [];
  for (const lab of listed) {
    let address = null;
    let phone = lab.phone;
    try {
      const detailHtml = await fetchLabDetailHtml(lab.certificationNumber);
      const detail = parseLabDetail(detailHtml);
      address = detail.address;
      if (detail.phone) phone = detail.phone;
    } catch (err) {
      console.warn(
        `  detail failed for ${lab.certificationNumber} (${lab.name}): ${err.message}`
      );
    }

    enriched.push({
      name: lab.name,
      address,
      phone,
      county: null,
      certificationNumber: lab.certificationNumber,
      url: null,
    });
  }

  const { batchRows, idToIndex } = buildGeocodeInputs(enriched);
  console.log(`Geocoding ${batchRows.length} addresses via Census addressbatch`);

  const csvBody = buildCensusBatchCsv(batchRows);
  writeFileSync(BATCH_IN_PATH, csvBody);

  const geoMap = await geocodeCensusBatch(csvBody, {
    userAgent: USER_AGENT,
    cachePath: BATCH_OUT_PATH,
  });

  let geocodeFailures = 0;
  /** @type {object[]} */
  const sites = enriched.map((row, index) => {
    const id = String(index + 1);
    const coords = geoMap.get(id) || null;
    if (!coords) geocodeFailures += 1;
    return normalizeWaterResource({
      name: row.name,
      address: row.address,
      phone: row.phone,
      county: row.county,
      certificationNumber: row.certificationNumber,
      url: row.url,
      lat: coords ? coords.lat : null,
      lng: coords ? coords.lng : null,
      category: 'water',
      waterResourceType: WATER_RESOURCE_TYPES.testing,
      venueType: WATER_VENUE_TYPES.lab,
      verified: true,
      source: 'NCSLPH certified drinking water commercial laboratories',
    });
  });

  writeFileSync(OUT_PATH, `${JSON.stringify(sites, null, 2)}\n`);
  const mappable = sites.filter(
    (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng)
  ).length;

  console.log(`Wrote ${OUT_PATH}`);
  console.log(`  rows: ${sites.length}`);
  console.log(`  mappable: ${mappable}`);
  console.log(`  geocode failures: ${geocodeFailures}`);
  console.log(`  source URL: ${CERT_URL}`);
  console.log(`  batch ids prepared: ${idToIndex.size}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
