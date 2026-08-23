/**
 * Time renderMarkers() for Charlotte and Raleigh at 10 miles.
 *
 * Requires:
 *   python3 -m http.server 8765
 *   npm install playwright   # or PLAYWRIGHT_PACKAGE=/path/to/playwright/index.mjs
 *
 * Usage: node scripts/measure-render-markers.mjs
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const baseUrl = process.env.MEASURE_BASE_URL || 'http://127.0.0.1:8765';

async function loadPlaywright() {
  if (process.env.PLAYWRIGHT_PACKAGE) {
    return import(pathToFileURL(process.env.PLAYWRIGHT_PACKAGE).href);
  }
  const require = createRequire(path.join(rootDir, 'package.json'));
  try {
    return await import(pathToFileURL(require.resolve('playwright')).href);
  } catch {
    throw new Error(
      'Install playwright locally (`npm install playwright`) or set PLAYWRIGHT_PACKAGE to its index.mjs path.'
    );
  }
}

const { chromium } = await loadPlaywright();

const metros = [
  { name: 'Charlotte', lat: 35.2271, lng: -80.8431, label: 'Charlotte, NC' },
  { name: 'Raleigh', lat: 35.7796, lng: -78.6382, label: 'Raleigh, NC' },
];

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
page.setDefaultTimeout(180000);

for (const metro of metros) {
  await page.goto(`${baseUrl}/explorer.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.runSearchAt === 'function');
  await page.evaluate(async ({ lat, lng, label }) => {
    document.querySelector('.radius-btn[data-miles="10"]')?.click();
    const address = document.getElementById('address-input');
    if (address) address.value = label;
    await window.runSearchAt(lat, lng, { showHomeMarker: true });
  }, metro);
  await page.waitForFunction(
    () =>
      typeof window.__lastRenderMarkersMs === 'number' &&
      window.__lastRenderMarkersCount > 0,
    null,
    { timeout: 120000 }
  );
  const result = await page.evaluate(() => {
    const times = [];
    for (let i = 0; i < 5; i += 1) {
      window.renderAll();
      times.push(window.__lastRenderMarkersMs);
    }
    times.sort((a, b) => a - b);
    return {
      msMedian: times[2],
      msMin: times[0],
      msMax: times[4],
      markers: window.__lastRenderMarkersCount,
    };
  });
  console.log(JSON.stringify({ metro: metro.name, ...result }));
}

await browser.close();
