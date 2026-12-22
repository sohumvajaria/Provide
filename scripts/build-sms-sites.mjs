#!/usr/bin/env node
/**
 * Builds sms/sites.json: a compact list of free food and free/low-cost care sites
 * used by sms/index.php to answer a texted ZIP code.
 *   node scripts/build-sms-sites.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';

const FOOD = ['nc211-food-pantries', 'nc211-soup-kitchens', 'foodbankcenc-locations', 'metrolina', 'manna-mobile',
  'albemarle-mobile', 'nwnc', 'senc', 'interfaith'];
const CARE = ['free-clinics-nc', 'health-centers-nc'];

const load = (name) => {
  const d = JSON.parse(readFileSync(`data/${name}.json`, 'utf8'));
  return Array.isArray(d) ? d : Object.values(d).find(Array.isArray) || [];
};
const tidy = (t) => {
  t = String(t).replace(/\s+/g, ' ').trim();
  return t === t.toUpperCase() ? t.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : t;
};
const seen = new Set();
const out = [];
for (const [kind, files] of [['food', FOOD], ['care', CARE]]) {
  for (const f of files) {
    for (const s of load(f)) {
      const lat = Number(s.lat), lng = Number(s.lng ?? s.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !s.name) continue;
      const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const addr = tidy([s.address, s.city].filter(Boolean).join(', ').replace(/, NC.*$/i, ''));
      out.push([kind, tidy(s.name), +lat.toFixed(5), +lng.toFixed(5), addr, s.phone || '']);
    }
  }
}
writeFileSync('sms/sites.json', JSON.stringify(out));
console.log(`sms/sites.json: ${out.length} sites`);
