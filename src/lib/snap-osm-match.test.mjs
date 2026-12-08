import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { addressKey, buildIndex, matchRetailer, nameTokens, osmCandidate } from './snap-osm-match.mjs';

const TARGET_USDA = { name: 'TARGET STORE T-1087', address: '7860 Rea Rd', zip: '28277', lat: 35.060493, lng: -80.813324 };

function index(...els) {
  return buildIndex(els.map(osmCandidate).filter(Boolean));
}

describe('SNAP pin matching', () => {
  it('drops store numbers and filler and unifies chain spellings', () => {
    assert.deepEqual([...nameTokens('TARGET STORE T-1087')], ['target']);
    assert.deepEqual([...nameTokens('Wal-Mart Supercenter #3595')], ['walmart']);
    assert.deepEqual([...nameTokens('DOLLAR GENERAL  0425')], ['dollargeneral']);
    assert.equal(addressKey('7860 Rea Rd'), addressKey('7860 Rea Road'));
  });

  it('moves the Target pin from Rea Road onto the store building', () => {
    const m = matchRetailer(TARGET_USDA, index({ type: 'way', id: 1, center: { lat: 35.0588571, lon: -80.8160774 }, tags: { name: 'Target', shop: 'department_store' } }));
    assert.ok(m);
    assert.ok(m.meters > 250 && m.meters < 400);
  });

  it('ignores other stores, far stores, and a shared strip-mall address', () => {
    const near = { lat: 35.0595, lon: -80.8140 };
    assert.equal(matchRetailer(TARGET_USDA, index({ type: 'node', id: 2, ...near, tags: { name: 'Harris Teeter', shop: 'supermarket' } })), null);
    assert.equal(matchRetailer(TARGET_USDA, index({ type: 'node', id: 3, lat: 35.07, lon: -80.83, tags: { name: 'Target', shop: 'department_store' } })), null);
    const strip = (id, name) => ({ type: 'node', id, ...near, tags: { name, shop: 'yes', 'addr:housenumber': '7860', 'addr:street': 'Rea Road' } });
    assert.equal(matchRetailer(TARGET_USDA, index(strip(4, 'Kura Sushi'), strip(5, 'Nail Bar'))), null);
    assert.ok(matchRetailer(TARGET_USDA, index(strip(6, 'Kura Sushi'))).sameAddress);
  });

  it('picks the closest store when a chain has two nearby', () => {
    const store = { name: 'DOLLAR GENERAL 1832', address: '1 Main St', lat: 35.5, lng: -80.5 };
    const m = matchRetailer(store, index(
      { type: 'node', id: 7, lat: 35.5005, lon: -80.5, tags: { name: 'Dollar General' } },
      { type: 'node', id: 8, lat: 35.5025, lon: -80.5, tags: { name: 'Dollar General' } },
    ));
    assert.equal(m.candidate.id, 'node/7');
  });
});
