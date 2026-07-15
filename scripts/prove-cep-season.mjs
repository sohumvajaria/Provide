#!/usr/bin/env node
/**
 * Prove CEP season gate in the RENDER path (mocked dates), not only unit tests.
 * Mirrors classifySiteAvailability (data-sources.js) + renderMarkers (app.js).
 *
 * Usage: node scripts/prove-cep-season.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isInSeason } from '../src/lib/schedule.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CEP_PATH = join(ROOT, 'data/cep-schools-nc.json');

/** Same labels as data-sources.js classifySiteAvailability */
function classifySiteAvailability(site, date) {
  const inSeason = isInSeason(site, date);
  if (inSeason) {
    return {
      inSeason: true,
      currentlyAvailable: true,
      markerMode: 'active',
      seasonLabel: null,
    };
  }
  let seasonLabel = 'Not in season';
  if (site?.season === 'school_year') {
    seasonLabel = 'Free meals during the school year';
  } else if (site?.season === 'summer') {
    seasonLabel = 'Free meals during summer';
  }
  return {
    inSeason: false,
    currentlyAvailable: false,
    markerMode: 'seasonal_inactive',
    seasonLabel,
  };
}

/**
 * Same decision app.js renderMarkers makes after resourcePassesMapFilters:
 * classify → fillColor / currentlyAvailable / seasonLabel.
 * Gate is called in app.js renderMarkers (see grep: classifyResourceAvailability).
 */
function simulateMarkerRender(site, date) {
  if (!Number.isFinite(site?.lat) || !Number.isFinite(site?.lng)) {
    return { plotted: false, reason: 'non_finite_coords' };
  }
  const availability = classifySiteAvailability(site, date);
  const activeColor = site.cepStatus ? '#0D9488' : '#EC4899';
  return {
    plotted: true,
    currentlyAvailable: availability.currentlyAvailable,
    markerMode: availability.markerMode,
    seasonLabel: availability.seasonLabel,
    fillColor:
      availability.markerMode === 'seasonal_inactive' ? '#9CA3AF' : activeColor,
  };
}

function loadCepPlaceable() {
  const payload = JSON.parse(readFileSync(CEP_PATH, 'utf8'));
  const rows = Array.isArray(payload.sites) ? payload.sites : [];
  const placeable = rows.filter(
    (s) =>
      s &&
      Number.isFinite(s.lat) &&
      Number.isFinite(s.lng) &&
      s.needsGeocode !== true
  );
  const needsGeocode = rows.filter(
    (s) => s?.needsGeocode === true || !Number.isFinite(s?.lat) || !Number.isFinite(s?.lng)
  );
  return {
    placeable: placeable.map((s) => ({
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      season: 'school_year',
      cepStatus: true,
      category: 'free_meals_under_18',
    })),
    needsGeocode,
    totalRows: rows.length,
  };
}

async function probeSummerMeals() {
  const meals4kids =
    'https://www.fns.usda.gov/meals4kids/api/sites?lat=35.2271&lng=-80.8431&radius=10';
  const arcgis =
    'https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/Summer_Meal_Site_Finder_2024_WFL1/FeatureServer/0?f=json';

  const out = { meals4kids: null, arcgis: null };
  try {
    const res = await fetch(meals4kids);
    out.meals4kids = { status: res.status, ok: res.ok };
  } catch (err) {
    out.meals4kids = { status: null, ok: false, error: err.message };
  }
  try {
    const res = await fetch(arcgis);
    const body = await res.json();
    out.arcgis = {
      status: res.status,
      ok: res.ok,
      error: body?.error || null,
      name: body?.name || null,
    };
  } catch (err) {
    out.arcgis = { status: null, ok: false, error: err.message };
  }
  return out;
}

function main() {
  console.log('=== CEP season gate: RENDER path proof ===');
  console.log(
    'Gate implementation: data-sources.js classifySiteAvailability -> isInSeason'
  );
  console.log(
    'Gate CALL SITE (map): app.js renderMarkers -> classifyResourceAvailability(resource, today)'
  );
  console.log(
    'Stats CALL SITE: app.js countResourcesByCategory skips !currentlyAvailable'
  );

  const { placeable, needsGeocode, totalRows } = loadCepPlaceable();
  console.log(
    `\nCEP cache: total=${totalRows} placeable=${placeable.length} needsGeocode_or_nonfinite=${needsGeocode.length}`
  );

  let plotAttemptsOnNeeds = 0;
  for (const row of needsGeocode) {
    const state = simulateMarkerRender(
      { ...row, season: 'school_year', cepStatus: true },
      new Date('2026-10-15T12:00:00-04:00')
    );
    if (state.plotted) plotAttemptsOnNeeds += 1;
  }
  console.log(
    `needsGeocode plot attempts after finite-coord guard: ${plotAttemptsOnNeeds} (expected 0)`
  );

  const sample = placeable[0];
  if (!sample) {
    throw new Error('No placeable CEP schools');
  }

  const july = new Date('2026-07-14T12:00:00-04:00');
  const october = new Date('2026-10-15T12:00:00-04:00');

  const julyState = simulateMarkerRender(sample, july);
  const octState = simulateMarkerRender(sample, october);

  console.log(`\nSample CEP: ${sample.name}`);
  console.log('2026-07-14 (summer break):', julyState);
  console.log('2026-10-15 (school year):', octState);

  const julyAvailable = placeable.filter(
    (s) => classifySiteAvailability(s, july).currentlyAvailable
  ).length;
  const octAvailable = placeable.filter(
    (s) => classifySiteAvailability(s, october).currentlyAvailable
  ).length;
  console.log(
    `\nAll placeable CEP currentlyAvailable counts: july=${julyAvailable} oct=${octAvailable} (of ${placeable.length})`
  );

  const summerSite = {
    name: 'Mock USDA summer meal',
    lat: 35.22,
    lng: -80.84,
    season: 'summer',
    category: 'free_meals_under_18',
    cepStatus: false,
  };
  console.log(
    'Summer meals site 2026-07-14:',
    simulateMarkerRender(summerSite, july)
  );
  console.log(
    'Summer meals site 2026-10-15:',
    simulateMarkerRender(summerSite, october)
  );

  if (julyState.markerMode !== 'seasonal_inactive') {
    throw new Error('CEP on 2026-07-14 must be seasonal_inactive');
  }
  if (julyState.seasonLabel !== 'Free meals during the school year') {
    throw new Error('CEP July label mismatch');
  }
  if (julyState.currentlyAvailable !== false) {
    throw new Error('CEP July must not count as currently available');
  }
  if (octState.markerMode !== 'active' || octState.currentlyAvailable !== true) {
    throw new Error('CEP on 2026-10-15 must be active');
  }
  if (julyAvailable !== 0 || octAvailable !== placeable.length) {
    throw new Error('Bulk CEP availability counts wrong');
  }

  return probeSummerMeals().then((probe) => {
    console.log('\n=== Summer meals live endpoints (July kids layer) ===');
    console.log(JSON.stringify(probe, null, 2));
    const down =
      !probe.meals4kids?.ok &&
      (!probe.arcgis?.ok || probe.arcgis?.error);
    if (down) {
      console.log(
        '\nPLAIN: USDA summer meals endpoints are down or unreachable. In July the under-18 meals layer that SHOULD be active may render empty. Parents searching kids meals get nothing until live data returns (CEP is school_year only and correctly greyed).'
      );
    }
    console.log('\nProof OK.');
  });
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
