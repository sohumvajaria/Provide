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
    lat: extra.lat ?? 35.227,
    lng: extra.lng ?? -80.843,
    sourceUrl: extra.sourceUrl || 'https://org.example/shifts',
  };
}

function source(id, extra = {}) {
  return { id, orgName: extra.orgName || 'Fixture Food Bank', url: extra.url || 'https://org.example/shifts', ...extra };
}

describe('publish limits', () => {
  it('keeps 25 per source, 60 per org, 4 shifts per org per day, and 1 ongoing role', () => {
    const src = source('warehouse');
    const dated = Array.from({ length: 26 }, (_, n) => {
      const day = String((n % 20) + 1).padStart(2, '0');
      const hour = 8 + Math.floor(n / 20);
      return item(`s-${n}`, `2026-10-${day}T${String(hour).padStart(2, '0')}:00:00-04:00`, { name: `Pack ${n}` });
    });
    const ongoing = [
      item('ongoing-a', null, { name: 'Apply to volunteer', scheduleEnd: null }),
      item('ongoing-b', null, { name: 'Apply again', scheduleEnd: null }),
    ];
    const capped = applyPublishLimits([{ source: src, valid: [...dated, ...ongoing] }], TODAY);
    assert.equal(capped.validBySource.get('warehouse').length, 25);
    assert.ok(capped.dropped.some((d) => /per-source limit of 25/.test(d.reason)));

    const ongoingOnly = applyPublishLimits([{ source: source('desk'), valid: ongoing }], TODAY);
    assert.equal(ongoingOnly.validBySource.get('desk').length, 1);
    assert.ok(ongoingOnly.dropped.some((d) => /ongoing role cap/.test(d.reason)));

    const org = 'Shared Pantry';
    const results = [0, 1, 2].map((s) => ({
      source: source(`site-${s}`, { orgName: org, url: `https://site${s}.example/shifts` }),
      valid: Array.from({ length: 21 }, (_, n) =>
        item(`${s}-${n}`, `2026-10-${String(n + 1).padStart(2, '0')}T${String(9 + s).padStart(2, '0')}:00:00-04:00`, {
          sourceUrl: `https://site${s}.example/shifts`,
          name: `Pantry role ${s}-${n}`,
        }),
      ),
    }));
    const wide = applyPublishLimits(results, TODAY);
    const published = results.reduce((n, r) => n + wide.validBySource.get(r.source.id).length, 0);
    assert.equal(published, 60);
    assert.ok(wide.dropped.some((d) => /per-org limit of 60/.test(d.reason)));

    const crowded = source('crowded', { orgName: 'Crowded Pantry', url: 'https://crowded.example/shifts' });
    const sameDay = Array.from({ length: 5 }, (_, n) =>
      item(`d-${n}`, `2026-10-07T${String(9 + n).padStart(2, '0')}:00:00-04:00`, { sourceUrl: crowded.url, name: `Morning role ${n} unique` }),
    );
    const dayOut = applyPublishLimits([{ source: crowded, valid: sameDay }], TODAY);
    assert.equal(dayOut.validBySource.get('crowded').length, 4);
    assert.ok(dayOut.dropped.some((d) => /max 4 shifts per org on 2026-10-07/.test(d.reason)));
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

  it('publishes at most 20 items from sources auto-trusted today', () => {
    const fresh = source('new-org', {
      url: 'https://new.example/shifts',
      trustSource: 'auto-verified',
      autoTrustedOn: TODAY,
    });
    const older = source('old-org', { url: 'https://old.example/shifts', trustSource: 'auto-verified', autoTrustedOn: '2026-09-01' });
    const freshItems = Array.from({ length: 21 }, (_, n) =>
      item(`n-${n}`, `2026-10-${String(n + 1).padStart(2, '0')}T09:00:00-04:00`, {
        sourceUrl: fresh.url,
        name: `Brand new opening ${n}`,
      }),
    );
    const oldItem = item('old-1', '2026-10-02T09:00:00-04:00', { sourceUrl: older.url, name: 'Old shift' });
    const out = applyPublishLimits(
      [
        { source: fresh, valid: freshItems },
        { source: older, valid: [oldItem] },
      ],
      TODAY,
    );
    assert.equal(out.publishedFromNewTrust, 20);
    assert.equal(out.validBySource.get('new-org').length, 20);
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
