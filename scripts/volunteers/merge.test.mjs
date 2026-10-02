import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { approve } from './approve.mjs';
import { diff, isExpired, mergeRun } from './merge.mjs';

const NOW = new Date('2026-09-27T12:00:00-04:00');
const TRUSTED = { id: 't', url: 'https://a.example.org/shifts', trusted: true };
const UNTRUSTED = { id: 'u', url: 'https://b.example.org/shifts', trusted: false };
const SOURCES = [TRUSTED, UNTRUSTED];

function it0(id, start, extra = {}) {
  const end = start ? start.replace(/T(\d{2})/, (_, h) => `T${String(Number(h) + 2).padStart(2, '0')}`) : null;
  return {
    id,
    name: id,
    description: '',
    type: 'packing',
    address: '1 Test St, Raleigh, NC',
    lat: 35.7,
    lng: -78.6,
    city: 'Raleigh',
    scheduleSummary: 'x',
    scheduleStart: start,
    scheduleEnd: end,
    timeOfDay: 'morning',
    dayType: 'weekday',
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    website: '',
    notes: '',
    ...extra,
  };
}

const manualOngoing = it0('manual-ongoing', null, { timeOfDay: 'flexible', dayType: 'both' });
const manualExpired = it0('manual-july', '2026-07-21T09:00:00-04:00');
const manualYesterday = it0('manual-yesterday', '2026-09-26T15:00:00-04:00');

describe('mergeRun', () => {
  it('keeps manual items untouched except for provenance, and drops expired ones', () => {
    const { live } = mergeRun({ live: [manualOngoing, manualExpired, manualYesterday], pending: [], results: [], sources: SOURCES, now: NOW });
    assert.deepEqual(live.map((i) => i.id), ['manual-yesterday', 'manual-ongoing']);
    const kept = live.find((i) => i.id === 'manual-ongoing');
    assert.equal(kept.source, 'manual');
    assert.equal(kept.sourceUrl, '');
    assert.equal(kept.scheduleStart, null);
    const { verifiedAt, source, sourceUrl, ...rest } = kept;
    assert.deepEqual(rest, manualOngoing);
  });

  it('isExpired uses a one-day grace period', () => {
    assert.equal(isExpired(manualYesterday, NOW), false);
    assert.equal(isExpired(manualExpired, NOW), true);
    assert.equal(isExpired(manualOngoing, NOW), false);
  });

  it('routes trusted sources live and untrusted sources to pending', () => {
    const a = it0('a-1', '2026-10-01T09:00:00-04:00', { source: 'auto', sourceUrl: TRUSTED.url });
    const b = it0('b-1', '2026-10-02T09:00:00-04:00', { source: 'auto', sourceUrl: UNTRUSTED.url });
    const out = mergeRun({
      live: [manualOngoing],
      pending: [],
      results: [
        { source: TRUSTED, ok: true, valid: [a] },
        { source: UNTRUSTED, ok: true, valid: [b] },
      ],
      sources: SOURCES,
      now: NOW,
    });
    assert.deepEqual(out.live.map((i) => i.id), ['a-1', 'manual-ongoing']);
    assert.deepEqual(out.pending.map((i) => i.id), ['b-1']);
  });

  it('refreshes and removes auto items for sources that ran, keeps them for sources that failed', () => {
    const old = it0('a-old', '2026-10-01T09:00:00-04:00', { source: 'auto', sourceUrl: TRUSTED.url });
    const changed = it0('a-keep', '2026-10-03T09:00:00-04:00', { source: 'auto', sourceUrl: TRUSTED.url, notes: 'before' });
    const pendingB = it0('b-1', '2026-10-02T09:00:00-04:00', { source: 'auto', sourceUrl: UNTRUSTED.url });
    const refreshed = { ...changed, notes: 'after' };
    const out = mergeRun({
      live: [old, changed],
      pending: [pendingB],
      results: [
        { source: TRUSTED, ok: true, valid: [refreshed] },
        { source: UNTRUSTED, ok: false, valid: [] },
      ],
      sources: SOURCES,
      now: NOW,
    });
    assert.deepEqual(out.live.map((i) => [i.id, i.notes]), [['a-keep', 'after']]);
    assert.deepEqual(out.pending.map((i) => i.id), ['b-1']);
    const d = diff([old, changed], out.live);
    assert.deepEqual(d, { added: [], removed: ['a-old'], updated: ['a-keep'], changed: true });
  });

  it('keeps an approved item from an untrusted source live and refreshes it there', () => {
    const approved = it0('b-1', '2026-10-02T09:00:00-04:00', { source: 'auto', sourceUrl: UNTRUSTED.url });
    const out = mergeRun({
      live: [approved],
      pending: [],
      results: [{ source: UNTRUSTED, ok: true, valid: [{ ...approved, notes: 'new' }] }],
      sources: SOURCES,
      now: NOW,
    });
    assert.deepEqual(out.live.map((i) => [i.id, i.notes]), [['b-1', 'new']]);
    assert.equal(out.pending.length, 0);
  });

  it('drops items from sources removed from sources.json', () => {
    const orphan = it0('gone-1', '2026-10-02T09:00:00-04:00', { source: 'auto', sourceUrl: 'https://gone.example.org/' });
    const out = mergeRun({ live: [orphan], pending: [orphan], results: [], sources: SOURCES, now: NOW });
    assert.equal(out.live.length + out.pending.length, 0);
  });

  it('keeps previous live items when a successful fetch returns 0 raw listings, and still drops expired ones', () => {
    const kept = it0('a-keep', '2026-10-06T09:00:00-04:00', { source: 'auto', sourceUrl: TRUSTED.url });
    const expired = it0('a-old', '2026-07-21T09:00:00-04:00', { source: 'auto', sourceUrl: TRUSTED.url });
    const out = mergeRun({
      live: [kept, expired],
      pending: [],
      results: [{ source: TRUSTED, ok: true, rawCount: 0, valid: [] }],
      sources: SOURCES,
      now: NOW,
    });
    assert.deepEqual(out.live.map((i) => i.id), ['a-keep']);
  });
});

describe('approve', () => {
  const pendingItem = it0('b-1', '2026-10-02T09:00:00-04:00', { source: 'auto', sourceUrl: UNTRUSTED.url, verifiedAt: 'x' });
  const doc = (opportunities) => ({ updated: '', note: 'n', opportunities });

  it('moves one id from pending to live', () => {
    const out = approve(doc([manualOngoing]), doc([pendingItem, { ...pendingItem, id: 'b-2' }]), ['b-1'], NOW);
    assert.deepEqual(out.moved, ['b-1']);
    assert.deepEqual(out.live.opportunities.map((i) => i.id), ['b-1', 'manual-ongoing']);
    assert.deepEqual(out.pending.opportunities.map((i) => i.id), ['b-2']);
  });

  it('supports --all and rejects unknown ids', () => {
    const out = approve(doc([]), doc([pendingItem]), ['--all'], NOW);
    assert.equal(out.live.opportunities.length, 1);
    assert.equal(out.pending.opportunities.length, 0);
    assert.throws(() => approve(doc([]), doc([pendingItem]), ['nope'], NOW), /not in volunteer-pending/);
  });
});
