/**
 * Census Bureau locations/addressbatch helper for bulk geocoding.
 * CSV columns: Unique ID, Street address, City, State, ZIP
 */
import { writeFileSync } from 'node:fs';

const CENSUS_BATCH_URL =
  'https://geocoding.geo.census.gov/geocoder/locations/addressbatch';

/**
 * @param {string} line
 * @returns {string[]}
 */
function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQ = !inQ;
      }
      continue;
    }
    if (ch === ',' && !inQ) {
      fields.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  fields.push(cur);
  return fields;
}

/**
 * @param {{ id: string, street: string, city: string, state?: string, zip: string }[]} rows
 * @returns {string}
 */
export function buildCensusBatchCsv(rows) {
  return `${rows
    .map((row) => {
      const street = String(row.street || '').replace(/"/g, '""');
      const city = String(row.city || '').replace(/"/g, '""');
      const zip = String(row.zip || '').replace(/"/g, '""');
      const state = String(row.state || 'NC').replace(/"/g, '""');
      return `${row.id},"${street}","${city}","${state}","${zip}"`;
    })
    .join('\n')}\n`;
}

/**
 * @param {string} csvText
 * @returns {Map<string, { lat: number, lng: number }>}
 */
export function parseCensusBatchResult(csvText) {
  /** @type {Map<string, { lat: number, lng: number }>} */
  const map = new Map();
  for (const line of csvText.split(/\r?\n/).filter((l) => l.trim())) {
    const fields = parseCsvLine(line);
    const id = fields[0];
    const matchStatus = fields[2];
    const coordField = fields[5] || '';
    if (!id || !/^Match$/i.test(matchStatus || '')) continue;
    const parts = coordField.split(',');
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    map.set(String(id), { lat, lng });
  }
  return map;
}

/**
 * @param {string} csvBody
 * @param {{ userAgent: string, cachePath?: string }} options
 * @returns {Promise<Map<string, { lat: number, lng: number }>>}
 */
export async function geocodeCensusBatch(csvBody, options) {
  const form = new FormData();
  form.append(
    'addressFile',
    new Blob([csvBody], { type: 'text/csv' }),
    'addresses.csv'
  );
  form.append('benchmark', 'Public_AR_Current');

  const res = await fetch(CENSUS_BATCH_URL, {
    method: 'POST',
    headers: { 'User-Agent': options.userAgent },
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Census addressbatch HTTP ${res.status}`);
  }
  const text = await res.text();
  if (options.cachePath) {
    writeFileSync(options.cachePath, text);
  }
  return parseCensusBatchResult(text);
}

/**
 * Split a one-line NC address into Census batch parts when possible.
 * @param {string} address
 * @returns {{ street: string, city: string, zip: string } | null}
 */
export function splitNcAddress(address) {
  if (!address || typeof address !== 'string') return null;
  const cleaned = address.replace(/\s+/g, ' ').trim();
  const m = cleaned.match(
    /^(.+?),\s*([^,]+),\s*(?:NC|North Carolina)\s*(\d{5})(?:-\d{4})?$/i
  );
  if (!m) return null;
  return { street: m[1].trim(), city: m[2].trim(), zip: m[3] };
}
