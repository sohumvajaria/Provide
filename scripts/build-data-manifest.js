const fs = require('fs');
const path = require('path');
const files = [
  'data/nc211-food-pantries.json',
  'data/nc211-soup-kitchens.json',
  'data/foodbankcenc-locations.json',
  'data/wic-nc.json',
  'data/cep-schools-nc.json',
  'data/summer-meals-nc.json',
  'data/farmers-markets-ebt-nc.json',
  'data/snap-income-limits-nc.json',
  'data/water-access-nc.json',
  'data/well-testing-nc.json',
  'data/water-utility-offices-nc.json',
  'data/dss-offices-nc.json',
  'data/health-centers-nc.json',
  'data/free-clinics-nc.json',
  'data/health-departments-nc.json',
  'data/pharmacies-nc.json',
  'data/hospitals-nc.json',
  'data/urgent-care-nc.json',
  'data/volunteer-opportunities.json',
  'data/nc-food-desert.geojson',
  'data/gtfs-nc-routes.geojson',
];
const out = {};
for (const rel of files) {
  const abs = path.join(__dirname, '..', rel);
  if (!fs.existsSync(abs)) {
    out[rel] = null;
    continue;
  }
  const stat = fs.statSync(abs);
  out[rel] = stat.mtime.toISOString().slice(0, 10);
}
const snapDir = path.join(__dirname, '..', 'data', 'snap');
if (fs.existsSync(snapDir)) {
  let newest = null;
  for (const name of fs.readdirSync(snapDir)) {
    const stat = fs.statSync(path.join(snapDir, name));
    const day = stat.mtime.toISOString().slice(0, 10);
    if (!newest || day > newest) newest = day;
  }
  out['data/snap/'] = newest;
}
const manifest = { generatedAt: new Date().toISOString().slice(0, 10), files: out };
fs.writeFileSync(path.join(__dirname, '..', 'data', 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify(manifest, null, 2));
