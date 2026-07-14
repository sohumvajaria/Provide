import { writeFileSync } from 'node:fs';
import { geoAlbersUsa, geoContains, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';

const WIDTH = 960;
const HEIGHT = 520;
const US_ATLAS_URL = 'https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json';
const DOT_ATTEMPTS = 80;

function seededRandom(seed) {
  let value = seed;
  return () => {
    value = (value * 1664525 + 1013904223) % 4294967296;
    return value / 4294967296;
  };
}

function samplePointInState(stateFeature, path, projection, rand) {
  const bounds = path.bounds(stateFeature);
  if (!Number.isFinite(bounds[0][0])) return null;

  const [[x0, y0], [x1, y1]] = bounds;
  const width = x1 - x0;
  const height = y1 - y0;
  if (width <= 0 || height <= 0) return null;

  for (let attempt = 0; attempt < DOT_ATTEMPTS; attempt += 1) {
    const x = x0 + rand() * width;
    const y = y0 + rand() * height;
    const lonLat = projection.invert([x, y]);
    if (!lonLat) continue;
    if (!geoContains(stateFeature, lonLat)) continue;
    return [x, y];
  }

  const centroid = path.centroid(stateFeature);
  if (!Number.isFinite(centroid[0])) return null;
  const lonLat = projection.invert(centroid);
  if (!lonLat || !geoContains(stateFeature, lonLat)) return null;
  return centroid;
}

const us = await fetch(US_ATLAS_URL).then((response) => {
  if (!response.ok) throw new Error(`Failed to fetch ${US_ATLAS_URL}`);
  return response.json();
});

const states = feature(us, us.objects.states).features;
const projection = geoAlbersUsa().translate([WIDTH / 2, HEIGHT / 2]).scale(1);
const path = geoPath(projection);

projection.fitExtent(
  [[WIDTH * 0.04, HEIGHT * 0.04], [WIDTH * 0.96, HEIGHT * 0.96]],
  { type: 'FeatureCollection', features: states }
);

const [[boundsX0, boundsY0], [boundsX1, boundsY1]] = states.reduce(
  (acc, stateFeature) => {
    const [[x0, y0], [x1, y1]] = path.bounds(stateFeature);
    if (!Number.isFinite(x0)) return acc;
    return [
      [Math.min(acc[0][0], x0), Math.min(acc[0][1], y0)],
      [Math.max(acc[1][0], x1), Math.max(acc[1][1], y1)],
    ];
  },
  [[Infinity, Infinity], [-Infinity, -Infinity]]
);

const viewPad = 10;
const viewBoxX = Math.max(0, boundsX0 - viewPad);
const viewBoxY = Math.max(0, boundsY0 - viewPad);
const viewBoxW = Math.min(WIDTH - viewBoxX, boundsX1 - boundsX0 + viewPad * 2);
const viewBoxH = Math.min(HEIGHT - viewBoxY, boundsY1 - boundsY0 + viewPad * 2);

const statePaths = states
  .map((stateFeature) => {
    const d = path(stateFeature);
    return d ? `<path d="${d}"/>` : '';
  })
  .filter(Boolean)
  .join('\n    ');

const dots = [];
let dotSeed = 42;
let skipped = 0;

states.forEach((stateFeature) => {
  const rand = seededRandom(dotSeed);
  dotSeed += 1;
  const count = stateFeature.id === '06' || stateFeature.id === '48' ? 10 : 6;

  for (let i = 0; i < count; i += 1) {
    const point = samplePointInState(stateFeature, path, projection, rand);
    if (!point) {
      skipped += 1;
      continue;
    }

    dots.push(
      `<circle cx="${point[0].toFixed(2)}" cy="${point[1].toFixed(2)}" r="${(1.2 + rand() * 0.8).toFixed(2)}" fill="#40916c" opacity="0.55"/>`
    );
  }
});

const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBoxX} ${viewBoxY} ${viewBoxW} ${viewBoxH}" role="img" aria-label="Map of the United States">
  <g fill="#d8f3dc" stroke="rgba(45, 106, 79, 0.35)" stroke-width="0.6">
    ${statePaths}
  </g>
  <g>
    ${dots.join('\n    ')}
  </g>
</svg>
`;

writeFileSync(new URL('../assets/hero-us-map.svg', import.meta.url), svg);
console.log(`Wrote assets/hero-us-map.svg (${dots.length} dots on land${skipped ? `, skipped ${skipped}` : ''})`);
