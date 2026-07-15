import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  collapsedDiceSimilarity,
  isGenericName,
  isProgramName,
  mergeSites,
  nameSimilarity,
  normalizeName,
  siteKey,
} from './dedupe.js';

function src(id) {
  return [{ id, name: id, url: '', fetchedAt: '2026-01-01T00:00:00.000Z' }];
}

/** Offset meters north of a lat/lng (approx). */
function offsetMeters(lat, lng, metersNorth) {
  return { lat: lat + metersNorth / 111_320, lng };
}

describe('normalizeName', () => {
  it('keeps church/ministry discriminators and strips category noise', () => {
    assert.equal(
      normalizeName('FIRST BAPTIST CHURCH FOOD PANTRY'),
      'baptist church first'
    );
    assert.equal(
      normalizeName('Food Pantry - First Baptist Church, Inc.'),
      'baptist church first'
    );
  });

  it('FOOD PANTRY and FOOD PANTRIES normalize to empty', () => {
    assert.equal(normalizeName('FOOD PANTRY'), '');
    assert.equal(normalizeName('FOOD PANTRIES'), '');
    assert.equal(isGenericName('FOOD PANTRY'), true);
  });

  it('folds saint->st and mount->mt, but not first->1st', () => {
    assert.equal(
      normalizeName('Saint Stephen Missionary Baptist'),
      normalizeName('St Stephen Missionary Baptist')
    );
    assert.equal(
      normalizeName('Mount Olive Baptist Church'),
      normalizeName('Mt Olive Baptist Church')
    );
    assert.notEqual(normalizeName('First Baptist'), normalizeName('1st Baptist'));
  });

  it('empty name keys never share a siteKey', () => {
    const a = {
      externalId: 'nc211:a',
      name: 'FOOD PANTRY',
      lat: 35.7,
      lng: -78.8,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'cenc:b',
      name: 'FOOD PANTRIES',
      lat: 35.7,
      lng: -78.8,
      sources: src('cenc'),
    };
    assert.equal(normalizeName(a.name), '');
    assert.equal(normalizeName(b.name), '');
    assert.notEqual(siteKey(a), siteKey(b));
  });
});

describe('mergeSites real audit pairs', () => {
  it('MERGES Stanly Community Christian Ministry @ 0.0m', () => {
    const lat = 35.3501;
    const lng = -80.2002;
    const a = {
      externalId: 'nc211:stanly',
      name: 'STANLY COMMUNITY CHRISTIAN MINISTRY',
      lat,
      lng,
      address: '100 Main St',
      sources: src('nc211'),
    };
    const b = {
      externalId: 'metrolina:stanly',
      name: 'Stanly Christian Ministry Albemarle',
      lat,
      lng,
      address: '100 Main Street',
      sources: src('metrolina'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
    assert.ok(nameSimilarity(a.name, b.name) >= 0.4);
  });

  it('MERGES generic FOOD PANTRY onto named CORA @ 0.6m', () => {
    const base = { lat: 35.72, lng: -79.177 };
    const a = {
      externalId: 'nc211:cora',
      name: 'FOOD PANTRY',
      ...base,
      address: '12 W Salisbury St Pittsboro, NC',
      sources: src('nc211'),
    };
    const b = {
      externalId: 'cenc:cora',
      name: 'CORA Food Pantry in Pittsboro',
      ...offsetMeters(base.lat, base.lng, 0.6),
      address: '12 W Salisbury Street Pittsboro, NC',
      sources: src('cenc'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
    assert.ok(merged[0].name.toLowerCase().includes('cora'));
  });

  it('MERGES Pay it Forward / Foward typo @ 1.1m', () => {
    const base = { lat: 35.91, lng: -81.54 };
    const a = {
      externalId: 'nc211:pay',
      name: 'PAY IT FORWARD FOOD PANTRY',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'nwnc:pay',
      name: 'Pay it Foward Food Pantry',
      ...offsetMeters(base.lat, base.lng, 1.1),
      sources: src('nwnc'),
    };
    assert.ok(nameSimilarity(a.name, b.name) > 0.4);
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
  });

  it("MERGES Pastor's / Pastors Pantry @ 2.0m", () => {
    const base = { lat: 36.1, lng: -80.2 };
    const a = {
      externalId: 'nc211:pastor',
      name: "THE PASTOR'S PANTRY",
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'nwnc:pastor',
      name: 'Pastors Pantry',
      ...offsetMeters(base.lat, base.lng, 2.0),
      sources: src('nwnc'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
  });

  it('MERGES Millbrook UMC @ 103m', () => {
    const base = { lat: 35.87, lng: -78.6 };
    const a = {
      externalId: 'nc211:millbrook',
      name: 'MILLBROOK UNITED METHODIST CHURCH FOOD PANTRY',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'cenc:millbrook',
      name: 'Millbrook United Methodist',
      ...offsetMeters(base.lat, base.lng, 103),
      sources: src('cenc'),
    };
    assert.ok(nameSimilarity(a.name, b.name) >= 0.7);
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
  });

  it('MERGES Upper Room Church of God @ 2.5m', () => {
    const base = { lat: 35.78, lng: -78.64 };
    const a = {
      externalId: 'nc211:upper',
      name: 'UPPER ROOM CHURCH OF GOD IN CHRIST FOOD PANTRY',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'cenc:upper',
      name: 'Upper Room Church of God',
      ...offsetMeters(base.lat, base.lng, 2.5),
      sources: src('cenc'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
  });

  it('MERGES Bible Way Apostolic / Bibleway Project Relief @ 3.5m', () => {
    const base = { lat: 36.22, lng: -76.22 };
    const a = {
      externalId: 'nc211:bibleway',
      name: 'Bible Way Apostolic',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'nwnc:bibleway',
      name: 'Bibleway Project Relief',
      ...offsetMeters(base.lat, base.lng, 3.5),
      sources: src('nwnc'),
    };
    assert.ok(
      collapsedDiceSimilarity(a.name, b.name) >= 0.4,
      `collapsedSim=${collapsedDiceSimilarity(a.name, b.name)}`
    );
    assert.ok(nameSimilarity(a.name, b.name) >= 0.4);
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
  });

  it('MERGES Saint Stephen / St Stephen Missionary Baptist', () => {
    const base = { lat: 36.1, lng: -80.25 };
    const a = {
      externalId: 'nc211:stephen',
      name: 'Saint Stephen Missionary Baptist',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'nwnc:stephen',
      name: 'St Stephen Missionary Baptist',
      ...offsetMeters(base.lat, base.lng, 5),
      sources: src('nwnc'),
    };
    assert.equal(normalizeName(a.name), normalizeName(b.name));
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
  });

  it('DOES NOT merge Bible Way Apostolic / Bible Study Group @ 3m', () => {
    const base = { lat: 36.22, lng: -76.22 };
    const a = {
      externalId: 'nc211:bibleway2',
      name: 'Bible Way Apostolic',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'nwnc:biblestudy',
      name: 'Bible Study Group',
      ...offsetMeters(base.lat, base.lng, 3),
      sources: src('nwnc'),
    };
    assert.ok(
      nameSimilarity(a.name, b.name) < 0.4,
      `nameSim=${nameSimilarity(a.name, b.name)} must stay under 0.4`
    );
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 2);
  });

  it('isProgramName detects service-only labels', () => {
    assert.equal(isProgramName('FOOD AND CLOTHING ASSISTANCE'), true);
    assert.equal(isProgramName('BACKPACK PROGRAM'), true);
    assert.equal(isProgramName('DRIVE-THRU FOOD PANTRY'), true);
    assert.equal(isProgramName('FAITH CITY CHURCH'), false);
    assert.equal(isProgramName('CROOKED CREEK'), false);
    assert.equal(isProgramName('EMPLOYMENT AND TRAINING'), false);
  });

  it('RULE 6 MERGES FOOD AND CLOTHING ASSISTANCE onto Salvation Army @ 1.8m', () => {
    const base = { lat: 35.595, lng: -82.551 };
    const a = {
      externalId: 'nc211:fca',
      name: 'FOOD AND CLOTHING ASSISTANCE',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'vivery:sa',
      name: 'The Salvation Army Asheville - Downtown',
      ...offsetMeters(base.lat, base.lng, 1.8),
      sources: src('vivery:manna'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
    assert.ok(merged[0].services.some((s) => /FOOD AND CLOTHING/i.test(s.name)));
    assert.ok(merged[0].services.some((s) => /Salvation Army/i.test(s.name)));
  });

  it('RULE 6 MERGES BACKPACK PROGRAM onto Eagles Wings @ 9.2m', () => {
    const base = { lat: 36.3, lng: -76.2 };
    const a = {
      externalId: 'nc211:bp',
      name: 'BACKPACK PROGRAM',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'vivery:ew',
      name: 'Eagles Wings',
      ...offsetMeters(base.lat, base.lng, 9.2),
      sources: src('vivery:albemarle'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
  });

  it('RULE 6 MERGES EMERGENCY ASSISTANCE onto Fayetteville Urban Ministry @ 4.5m', () => {
    const base = { lat: 35.05, lng: -78.88 };
    const a = {
      externalId: 'nc211:ea',
      name: 'EMERGENCY ASSISTANCE PROGRAM',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'senc:fum',
      name: 'Fayetteville Urban Ministry',
      ...offsetMeters(base.lat, base.lng, 4.5),
      sources: src('senc'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
  });

  it('RULE 7 MERGES SOCKS acronym onto Serving Our Community... @ 0m', () => {
    const base = { lat: 35.35, lng: -80.2 };
    const a = {
      externalId: 'nc211:socks',
      name: 'SERVING OUR COMMUNITY WITH KINDNESS IN SPRINGWOOD',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'metrolina:socks',
      name: 'SOCKS (TEFAP Provider)',
      ...base,
      sources: src('metrolina'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
  });

  it('DOES NOT merge Faith Tabernacle / FAITH CITY CHURCH @ 15.6m', () => {
    const base = { lat: 35.5, lng: -78.3 };
    const a = {
      externalId: 'nc211:faithcity',
      name: 'FAITH CITY CHURCH FOOD PANTRY',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'cenc:tabernacle',
      name: 'Faith Tabernacle Ministry',
      ...offsetMeters(base.lat, base.lng, 15.6),
      sources: src('cenc'),
    };
    assert.equal(isProgramName(a.name), false);
    assert.equal(isProgramName(b.name), false);
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 2);
  });

  it('DOES NOT merge Crooked Creek / FOOTHILLS FOOD HUB... @ 1.8m', () => {
    const base = { lat: 35.68, lng: -82.0 };
    const a = {
      externalId: 'nc211:foothills',
      name: 'FOOTHILLS FOOD HUB SALEM FREEWILL BAPTIST CHURCH; FOOD PANTRY',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'vivery:crooked',
      name: 'Crooked Creek',
      ...offsetMeters(base.lat, base.lng, 1.8),
      sources: src('vivery:manna'),
    };
    assert.equal(isProgramName(a.name), false);
    assert.equal(isProgramName(b.name), false);
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 2);
  });

  it('DOES NOT merge The Help Center / EMPLOYMENT AND TRAINING', () => {
    const base = { lat: 35.23, lng: -80.84 };
    const a = {
      externalId: 'nc211:emp',
      name: 'EMPLOYMENT AND TRAINING',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'metrolina:help',
      name: 'The Help Center',
      ...offsetMeters(base.lat, base.lng, 2.7),
      sources: src('metrolina'),
    };
    assert.equal(isProgramName(a.name), false);
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 2);
  });

  it('DOES NOT merge two FOOD PANTRY labels 800m apart', () => {
    const base = { lat: 35.5, lng: -80.0 };
    const a = {
      externalId: 'nc211:fp1',
      name: 'FOOD PANTRY',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'cenc:fp2',
      name: 'FOOD PANTRY',
      ...offsetMeters(base.lat, base.lng, 800),
      sources: src('cenc'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 2);
  });

  it('DOES NOT merge Catholic Charities in different cities', () => {
    const a = {
      externalId: 'vivery:cath-avl',
      name: 'Catholic Charities',
      lat: 35.5951,
      lng: -82.5515,
      sources: src('vivery:manna'),
    };
    const b = {
      externalId: 'nwnc:cath-ws',
      name: 'Catholic Charities',
      lat: 36.0999,
      lng: -80.2442,
      sources: src('nwnc'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 2);
  });

  it('DOES NOT merge Jesus Is Justice / DarrensVoice @ 331m', () => {
    const base = { lat: 34.94, lng: -79.77 };
    const a = {
      externalId: 'cenc:jesus',
      name: 'Jesus Is Justice Mission',
      ...base,
      sources: src('cenc'),
    };
    const b = {
      externalId: 'vivery:darren',
      name: 'DarrensVoice',
      ...offsetMeters(base.lat, base.lng, 331),
      sources: src('vivery:manna'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 2);
  });

  it('DOES NOT merge Covenant Fellowship / Hope in Christ @ 2.6m', () => {
    const base = { lat: 36.07, lng: -79.79 };
    const a = {
      externalId: 'nc211:covenant',
      name: 'COVENANT FELLOWSHIP MINISTRIES',
      ...base,
      sources: src('nc211'),
    };
    const b = {
      externalId: 'nwnc:hope',
      name: 'Hope in Christ Church',
      ...offsetMeters(base.lat, base.lng, 2.6),
      sources: src('nwnc'),
    };
    assert.ok(nameSimilarity(a.name, b.name) < 0.4);
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 2);
  });

  it('SERVICES: Backpack Beginnings Market + Meals -> one site, 2 services', () => {
    const base = { lat: 36.0726, lng: -79.792 };
    const a = {
      externalId: 'nwnc:bb-market',
      name: 'Backpack Beginnings Family Market',
      ...base,
      sources: src('nwnc'),
    };
    const b = {
      externalId: 'nwnc:bb-meals',
      name: 'Backpack Beginnings - Meals',
      ...offsetMeters(base.lat, base.lng, 0.9),
      sources: src('nwnc'),
    };
    const merged = mergeSites([a, b]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].services.length, 2);
    const names = merged[0].services.map((s) => s.name).sort();
    assert.deepEqual(names, [
      'Backpack Beginnings - Meals',
      'Backpack Beginnings Family Market',
    ]);
  });

  it('takes phone from Vivery when CENC has null', () => {
    const lat = 35.12;
    const lng = -80.84;
    const cenc = {
      externalId: 'cenc:shared',
      name: 'Hope Ministries Food Pantry',
      lat,
      lng,
      phone: null,
      sources: src('cenc'),
    };
    const vivery = {
      externalId: 'vivery:99',
      name: 'Hope Ministries',
      lat,
      lng,
      phone: '(704) 555-0199',
      sources: src('vivery:manna'),
    };
    const [merged] = mergeSites([cenc, vivery]);
    assert.equal(merged.phone, '(704) 555-0199');
    assert.equal(merged.fieldSources.phone, 'vivery:manna');
  });

  it('never lets a null phone overwrite a real phone', () => {
    const lat = 35.2;
    const lng = -80.8;
    const withPhone = {
      externalId: 'nwnc:1',
      name: 'Community Outreach Center',
      lat,
      lng,
      phone: '(336) 555-0142',
      sources: src('nwnc'),
    };
    const nullPhone = {
      externalId: 'senc:2',
      name: 'Community Outreach Center Food Pantry',
      lat,
      lng,
      phone: null,
      sources: src('senc'),
    };
    const [merged] = mergeSites([withPhone, nullPhone]);
    assert.equal(merged.phone, '(336) 555-0142');
  });
});
