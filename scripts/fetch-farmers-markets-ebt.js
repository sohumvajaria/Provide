/**
 * Pull North Carolina SNAP farmers markets from the USDA retailer layer
 * and attach incentive details only when a program operator names that market.
 *
 * Usage: node scripts/fetch-farmers-markets-ebt.js
 */
const fs = require('fs');
const path = require('path');

const QUERY =
  'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0/query';
const USDA_URL = 'https://www.fns.usda.gov/snap/retailer-locator';
const VERIFIED_AT = '2026-10-05';
const OUT = path.join(__dirname, '..', 'data', 'farmers-markets-ebt-nc.json');

const MECK_URL = 'https://www.charlottefoodpolicy.com/snapdoublebucks';
const TRI_URL = 'https://triangledoublebucks.com/';

const meck = {
  name: 'SNAP Double Bucks',
  match: '$1 EBT becomes $2 for food at the market',
  cap: '$20 extra per market visit, as of September 1, 2026',
  howToRedeem:
    'Bring your EBT card to the market table. No sign-up. You get tokens for what you spend, plus a match up to $20.',
  sourceUrl: MECK_URL,
};

const tri = {
  name: 'Triangle Double Bucks',
  match: '$1 becomes $2 for SNAP-eligible food',
  cap: 'No match cap listed for Durham and Wake markets',
  howToRedeem:
    'Go to the market information table. Say how much to spend on your EBT card. Staff give you double that amount in tokens.',
  sourceUrl: TRI_URL,
};

const triOrange = {
  ...tri,
  cap: '$50 match cap at Orange County markets',
};

/** nameIncludes + city must both match a USDA row. hours only when the operator published them. */
const CITED = [
  { nameIncludes: 'charlotte regional', city: 'charlotte', incentive: meck },
  { nameIncludes: 'davidson farmers', city: 'davidson', incentive: meck },
  { nameIncludes: 'huntersville growers', city: 'huntersville', incentive: meck },
  { nameIncludes: 'matthews community', city: 'matthews', incentive: meck },
  { nameIncludes: 'north meck', city: 'cornelius', incentive: meck },
  { nameIncludes: 'south end farmers', city: 'charlotte', incentive: meck },
  { nameIncludes: 'uptown farmers', city: 'charlotte', incentive: meck },
  { nameIncludes: 'deep roots', city: 'charlotte', incentive: meck },
  { nameIncludes: 'pascuale', city: 'charlotte', incentive: meck },
  { nameIncludes: 'small city farm', city: 'charlotte', incentive: meck },
  {
    nameIncludes: 'black farmers',
    city: 'durham',
    incentive: tri,
    hours: '1st and 3rd Sunday 1:00pm-4:00pm (Apr-Nov)',
  },
  {
    nameIncludes: 'black farmers',
    city: 'raleigh',
    incentive: tri,
    hours: '2nd and 4th Sunday 1:00pm-4:00pm (Apr-Nov)',
  },
  {
    nameIncludes: 'carrboro farmers',
    city: 'carrboro',
    incentive: triOrange,
    hours: 'Sat 7:00am-12:00pm, Wed 3:00pm-6:00pm (Apr-Oct); Sat 9:00am-12:00pm (Nov-Mar)',
  },
  {
    nameIncludes: 'chapel hill farmers',
    city: 'chapel hill',
    incentive: triOrange,
    hours: 'Sat 8:00am-12:00pm, Tue 3:00pm-6:00pm (Apr-Nov); Sat 9:00am-12:00pm (Dec-Mar)',
  },
  {
    nameIncludes: 'durham farmers',
    city: 'durham',
    notName: ['north durham', 'south durham'],
    incentive: tri,
    hours: 'Sat 8:00am-12:00pm, Wed 3:00pm-6:00pm (Mar-Nov); Sat 9:00am-12:00pm (Nov-Mar)',
  },
  {
    nameIncludes: 'eno river',
    city: 'hillsborough',
    incentive: triOrange,
    hours: 'Sat 8:00am-12:00pm (Apr-Nov); Sat 9:00am-12:00pm (Dec-Mar)',
  },
  {
    nameIncludes: 'south durham',
    city: 'durham',
    incentive: tri,
    hours: 'Sat 8:00am-12:00pm (Apr-Nov); Sat 9:00am-12:00pm (Nov-Mar)',
  },
  {
    nameIncludes: 'north durham',
    city: 'durham',
    incentive: tri,
    hours: '1st and 3rd Sat 12:00pm-4:00pm, 2nd and 4th Fri 3:00pm-6:00pm (Apr-Nov)',
  },
];

function norm(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function matchCited(name, city) {
  const n = norm(name);
  const c = norm(city);
  return CITED.find((row) => {
    if (!n.includes(row.nameIncludes) || !c.includes(row.city)) return false;
    if ((row.notName || []).some((block) => n.includes(block))) return false;
    return true;
  });
}

async function fetchPage(offset) {
  const url = new URL(QUERY);
  url.searchParams.set('where', "State='NC' AND UPPER(Store_Type) LIKE '%FARMER%'");
  url.searchParams.set(
    'outFields',
    'Store_Name,Store_Street_Address,City,State,Zip_Code,Store_Type,Latitude,Longitude,County'
  );
  url.searchParams.set('orderByFields', 'ObjectId');
  url.searchParams.set('returnGeometry', 'false');
  url.searchParams.set('f', 'json');
  url.searchParams.set('resultRecordCount', '1000');
  url.searchParams.set('resultOffset', String(offset));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`ArcGIS ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || 'ArcGIS error');
  return data;
}

async function main() {
  const rows = [];
  let offset = 0;
  while (offset < 20000) {
    const data = await fetchPage(offset);
    const batch = data.features || [];
    rows.push(...batch);
    if (!data.exceededTransferLimit && batch.length < 1000) break;
    offset += batch.length || 1000;
    if (!batch.length) break;
  }

  const markets = [];
  let cited = 0;
  for (const feature of rows) {
    const attrs = feature.attributes || {};
    const lat = Number(attrs.Latitude);
    const lng = Number(attrs.Longitude);
    const name = String(attrs.Store_Name || '').trim();
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const city = attrs.City ? String(attrs.City).trim() : '';
    const address = [attrs.Store_Street_Address, city, attrs.State, attrs.Zip_Code]
      .filter(Boolean)
      .join(', ');
    const hit = matchCited(name, city);
    if (hit) cited += 1;
    markets.push({
      name,
      address: address || null,
      lat,
      lng,
      hours: hit?.hours || null,
      season: null,
      acceptsEBT: true,
      incentive: hit ? hit.incentive : null,
      verifiedAt: VERIFIED_AT,
      category: 'farmers_market',
      storeType: attrs.Store_Type || null,
      phone: null,
      source: 'USDA SNAP Retailer Locator',
      sources: [
        { name: 'USDA SNAP Retailer Locator', url: USDA_URL },
        ...(hit
          ? [{ name: hit.incentive.name, url: hit.incentive.sourceUrl }]
          : []),
      ],
    });
  }

  markets.sort((a, b) => a.name.localeCompare(b.name));
  fs.writeFileSync(OUT, `${JSON.stringify(markets, null, 2)}\n`);
  console.log(`Wrote ${markets.length} markets, ${cited} with a cited incentive`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
