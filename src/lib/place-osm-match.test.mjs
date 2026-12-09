import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildPlaceIndex, cityWords, matchPlace, namesAgree, placeCandidate, placeTokens } from './place-osm-match.mjs';
import { applyPlacePins, placeKey } from './place-pins.mjs';

function index(...els) {
  return buildPlaceIndex(els.map(placeCandidate).filter(Boolean));
}
// ~110 m north of the geocoded point
const near = (lat, lng, dLat = 0.001) => ({ lat: lat + dLat, lon: lng });

const BLADEN = { name: 'Bladen County Health Department', address: '300 Mercer Mill Rd, Elizabethtown, NC 28337', lat: 34.6235, lng: -78.6058 };

describe('Healthcare and Water pin matching', () => {
  it('keeps only the words that say which place it is', () => {
    assert.deepEqual([...placeTokens('Bladen County Health Department')], ['bladen']);
    assert.deepEqual([...placeTokens('Walgreen Co')], ['walgreen']);
    assert.deepEqual([...placeTokens('Walgreens')], ['walgreen']);
    assert.deepEqual([...cityWords('123 Main St, Fuquay-Varina, NC 27526')], ['fuquay', 'varina']);
  });

  it('needs every word of the shorter name and at most one extra', () => {
    assert.ok(namesAgree(placeTokens('Avery Morrison Library'), placeTokens('Avery County Morrison Library')));
    assert.ok(!namesAgree(placeTokens('Hickory Grove Recreation Center'), placeTokens('Hickory Grove Baptist Church Recreation Complex')));
  });

  it('moves a health department onto its building', () => {
    const m = matchPlace(BLADEN, 'health-departments-nc', index({ type: 'way', id: 1, center: near(BLADEN.lat, BLADEN.lng), tags: { name: 'Bladen County Health Department', amenity: 'clinic' } }));
    assert.ok(m);
    assert.equal(m.candidate.id, 'way/1');
  });

  it('never moves a health department onto the hospital next door', () => {
    const m = matchPlace(BLADEN, 'health-departments-nc', index({ type: 'way', id: 2, center: near(BLADEN.lat, BLADEN.lng), tags: { name: 'Cape Fear Valley Bladen County Hospital', amenity: 'hospital' } }));
    assert.equal(m, null);
  });

  it('only moves a library onto a library', () => {
    const row = { name: 'Ashe County Public Library', address: '148 Library Dr, West Jefferson, NC 28694', lat: 36.4, lng: -81.49 };
    const office = { type: 'way', id: 3, center: near(row.lat, row.lng), tags: { name: 'Ashe County Offices', office: 'government' } };
    assert.equal(matchPlace(row, 'libraries-nc', index(office)), null);
    const library = { type: 'way', id: 4, center: near(row.lat, row.lng), tags: { name: 'Ashe County Library', amenity: 'library' } };
    assert.equal(matchPlace(row, 'libraries-nc', index(office, library))?.candidate.id, 'way/4');
  });

  it('does not match a clinic named only after its town', () => {
    const row = { name: 'FUQUAY-VARINA', address: '200 S Main St, Fuquay-Varina, NC 27526', lat: 35.58, lng: -78.8 };
    const other = { type: 'node', id: 5, ...near(row.lat, row.lng), tags: { name: 'WakeMed Urgent Care - Fuquay-Varina', amenity: 'clinic' } };
    assert.equal(matchPlace(row, 'health-centers-nc', index(other)), null);
  });

  it('leaves a row alone when nothing is within 400 m', () => {
    const far = { type: 'way', id: 6, center: near(BLADEN.lat, BLADEN.lng, 0.01), tags: { name: 'Bladen County Health Department', amenity: 'clinic' } };
    assert.equal(matchPlace(BLADEN, 'health-departments-nc', index(far)), null);
  });

  it('wide search finds a center listed at its head office, if the name is unique', () => {
    const hq = { name: 'Sugaw Creek Recreation Center', address: '5841 Brookshire Blvd, Charlotte, NC', lat: 35.2823, lng: -80.9012 };
    const real = { type: 'way', id: 7, center: { lat: 35.2731, lon: -80.7937 }, tags: { name: 'Sugaw Creek Recreation Center', leisure: 'sports_centre' } };
    assert.equal(matchPlace(hq, 'rec-centers-nc', index(real), { wide: true, meters: 25000 })?.candidate.id, 'way/7');
    const twin = { type: 'way', id: 8, center: { lat: 35.2, lon: -80.85 }, tags: { name: 'Sugaw Creek Recreation Center', amenity: 'community_centre' } };
    assert.equal(matchPlace(hq, 'rec-centers-nc', index(real, twin), { wide: true, meters: 25000 }), null);
  });
});

describe('saved place pins', () => {
  const pins = { 'hospitals-nc': { [placeKey({ name: 'A Hospital', address: '1 Main St' })]: [35.1, -80.1, 35.0, -80.0, 'way/1'] } };

  it('re-applies a saved pin while the source position is unchanged', () => {
    const rows = [{ name: 'A Hospital', address: '1 Main St', lat: 35.0, lng: -80.0 }];
    assert.equal(applyPlacePins('hospitals-nc', rows, pins), 1);
    assert.deepEqual([rows[0].lat, rows[0].lng], [35.1, -80.1]);
  });

  it('leaves the row alone once the source moves it', () => {
    const rows = [{ name: 'A Hospital', address: '1 Main St', lat: 35.05, lng: -80.05 }];
    assert.equal(applyPlacePins('hospitals-nc', rows, pins), 0);
    assert.equal(rows[0].lat, 35.05);
  });
});
