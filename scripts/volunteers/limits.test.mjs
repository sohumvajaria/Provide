import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { applyPublishLimits, dedupeAcrossOrgs, tokenSetRatio, verifiedViaLine } from './limits.mjs';

const TODAY = '2026-10-01';

function item(id, start, extra = {}) {
  return {
    id,
    name: extra.name || `Shift ${id}`,
    scheduleStart: start,
    scheduleEnd: extra.scheduleEnd === undefined ? start : extra.scheduleEnd,
    address: extra.address || '100 Test Street, Charlotte, NC 28206',
    lat: extra.lat === undefined ? 35.227 : extra.lat,
    lng: extra.lng === undefined ? -80.843 : extra.lng,
    sourceUrl: extra.sourceUrl || 'https://org.example/shifts',
    orgName: extra.orgName,
  };
}

function source(id, extra = {}) {
  return { id, orgName: extra.orgName || 'Fixture Food Bank', url: extra.url || 'https://org.example/shifts', ...extra };
}

describe('publish limits', () => {
  it('keeps 40 per source, 100 per org, 6 shifts per location per day, and 3 ongoing roles', () => {
    const src = source('warehouse');
    const dated = Array.from({ length: 41 }, (_, n) => {
      const day = String((n % 20) + 1).padStart(2, '0');
      const hour = 8 + Math.floor(n / 20);
      return item(`s-${n}`, `2026-10-${day}T${String(hour).padStart(2, '0')}:00:00-04:00`, { name: `Pack ${n}`, address: `100 Pack Street, Charlotte, NC 2820${n % 10}` });
    });
    const ongoing = ['Apply to volunteer', 'Sort donations', 'Drive deliveries', 'Answer phones'].map((name, n) =>
      item(`ongoing-${n}`, null, { name, scheduleEnd: null }),
    );
    const capped = applyPublishLimits([{ source: src, valid: [...dated, ...ongoing] }], TODAY);
    assert.equal(capped.validBySource.get('warehouse').filter((i) => i.scheduleStart).length, 40);
    assert.ok(capped.dropped.some((d) => /per-source limit of 40/.test(d.reason)));

    const ongoingOnly = applyPublishLimits([{ source: source('desk'), valid: ongoing }], TODAY);
    assert.equal(ongoingOnly.validBySource.get('desk').length, 3);
    assert.ok(ongoingOnly.dropped.some((d) => /ongoing role cap of 3/.test(d.reason)));

    const org = 'Shared Pantry';
    const raleigh = '1924 Capital Boulevard, Raleigh, NC 27604';
    const durham = '1607 Hamlin Road, Durham, NC';
    const results = [0].map((s) => ({
      source: source(`site-${s}`, { orgName: org, url: `https://site${s}.example/shifts` }),
      valid: [
        ...Array.from({ length: 7 }, (_, n) =>
          item(`r-${s}-${n}`, `2026-10-07T${String(8 + n).padStart(2, '0')}:00:00-04:00`, {
            sourceUrl: `https://site${s}.example/shifts`,
            name: `Raleigh pack ${n}`,
            address: raleigh,
            lat: null,
            lng: null,
          }),
        ),
        ...Array.from({ length: 7 }, (_, n) =>
          item(`d-${s}-${n}`, `2026-10-07T${String(8 + n).padStart(2, '0')}:00:00-04:00`, {
            sourceUrl: `https://site${s}.example/shifts`,
            name: `Durham pack ${n}`,
            address: durham,
            lat: null,
            lng: null,
          }),
        ),
      ],
    }));
    const wide = applyPublishLimits(results, TODAY);
    const published = results.flatMap((r) => wide.validBySource.get(r.source.id));
    assert.equal(published.filter((i) => i.address === raleigh).length, 6);
    assert.equal(published.filter((i) => i.address === durham).length, 6);
    assert.ok(wide.dropped.some((d) => /max 6 shifts per location on 2026-10-07/.test(d.reason)));

    const dup = applyPublishLimits(
      [{
        source: source('dup-org'),
        valid: [
          item('o1', null, { name: 'Pantry greeter', scheduleEnd: null }),
          item('o2', null, { name: 'Pantry Greeter', scheduleEnd: null }),
        ],
      }],
      TODAY,
    );
    assert.equal(dup.validBySource.get('dup-org').length, 1);
    assert.ok(dup.dropped.some((d) => /duplicate ongoing role/.test(d.reason)));

    const agg = applyPublishLimits(
      [{
        source: source('idealist', { orgName: 'Idealist' }),
        valid: [
          item('a1', null, { name: 'Pantry greeter', orgName: 'Alpha Pantry', scheduleEnd: null, address: '1 Alpha Street, Charlotte, NC 28202', lat: null, lng: null }),
          item('a2', null, { name: 'Pantry greeter', orgName: 'Beta Clinic', scheduleEnd: null, address: '2 Beta Street, Raleigh, NC 27601', lat: null, lng: null }),
        ],
      }],
      TODAY,
    );
    assert.equal(agg.validBySource.get('idealist').length, 2);
  });

  it('dedupes the same shift within 0.1 miles and 30 minutes', () => {
    const a = item('a', '2026-10-07T10:00:00-04:00', { name: 'Warehouse sort shift', lat: 35.227, lng: -80.843 });
    const b = item('b', '2026-10-07T10:20:00-04:00', { name: 'Warehouse sort', lat: 35.2272, lng: -80.843, sourceUrl: 'https://b.example/shifts' });
    const far = item('c', '2026-10-07T10:00:00-04:00', { name: 'Warehouse sort shift', lat: 35.5, lng: -80.843, sourceUrl: 'https://c.example/shifts' });
    const { kept, dropped } = dedupeAcrossOrgs([a, b, far]);
    assert.deepEqual(kept.map((i) => i.id), ['a', 'c']);
    assert.equal(dropped.length, 1);
    assert.match(dropped[0].reason, /duplicate of a/);
    assert.ok(tokenSetRatio('Food Bank of Central Eastern North Carolina', 'Food Bank of Central and Eastern North Carolina') >= 0.85);
  });

  it('publishes at most 60 items from sources auto-trusted today', () => {
    const freshA = source('new-a', {
      url: 'https://new-a.example/shifts',
      trustSource: 'auto-verified',
      autoTrustedOn: TODAY,
    });
    const freshB = source('new-b', {
      url: 'https://new-b.example/shifts',
      trustSource: 'auto-verified',
      autoTrustedOn: TODAY,
    });
    const older = source('old-org', { url: 'https://old.example/shifts', trustSource: 'auto-verified', autoTrustedOn: '2026-09-01' });
    const make = (prefix, url) => Array.from({ length: 40 }, (_, n) =>
      item(`${prefix}-${n}`, `2026-10-${String((n % 20) + 1).padStart(2, '0')}T${String(8 + Math.floor(n / 20)).padStart(2, '0')}:00:00-04:00`, {
        sourceUrl: url,
        name: `Brand new opening ${prefix} ${n}`,
        address: `${100 + n} ${prefix} Street, Charlotte, NC 2820${n % 5}`,
        lat: null,
        lng: null,
      }),
    );
    const oldItem = item('old-1', '2026-10-02T09:00:00-04:00', { sourceUrl: older.url, name: 'Old shift', address: '9 Old Street, Charlotte, NC 28202' });
    const out = applyPublishLimits(
      [
        { source: freshA, valid: make('a', freshA.url) },
        { source: freshB, valid: make('b', freshB.url) },
        { source: older, valid: [oldItem] },
      ],
      TODAY,
    );
    assert.equal(out.publishedFromNewTrust, 60);
    assert.equal(out.validBySource.get('new-a').length + out.validBySource.get('new-b').length, 60);
    assert.equal(out.validBySource.get('old-org').length, 1);
    assert.ok(out.dropped.some((d) => /auto-trust ramp/.test(d.reason)));
  });

  it('builds the verified-via line from passed checks', () => {
    assert.equal(
      verifiedViaLine([
        { id: 'nonprofit', passed: true, points: 30, detail: 'EIN 12' },
        { id: 'website', passed: true, points: 20 },
        { id: 'mention', passed: true, points: 20 },
        { id: 'directory', passed: true, points: 15 },
      ]),
      'Nonprofit registry · Org website · 2 independent sources · Partner directory',
    );
    assert.equal(verifiedViaLine([{ id: 'nonprofit', passed: true, points: 30, detail: 'government or school domain' }]), 'Government or school');
    assert.equal(verifiedViaLine([]), '');
  });
});
