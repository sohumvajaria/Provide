import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { tokenSetRatio } from './limits.mjs';
import {
  buildChecks,
  decideTrust,
  findNonprofit,
  isHandTrusted,
  lostTrustedSources,
  main,
  mentionScore,
  passesByDomain,
  reverifyKind,
} from './verify-org.mjs';

const ORGS = [
  { ein: '561234567', name: 'Second Harvest Food Bank of Metrolina', city: 'Charlotte', state: 'NC' },
  { ein: '999', name: 'Second Harvest Food Bank of Metrolina', city: 'Atlanta', state: 'GA' },
];

describe('trust checks', () => {
  it('matches a nonprofit by token-set ratio and city, and passes .gov and .edu by domain', () => {
    const hit = findNonprofit('Second Harvest Food Bank Metrolina', 'Charlotte', ORGS);
    assert.equal(hit.ein, '561234567');
    assert.ok(tokenSetRatio('Second Harvest Food Bank Metrolina', ORGS[0].name) >= 0.85);
    assert.equal(findNonprofit('Second Harvest Food Bank Metrolina', 'Raleigh', ORGS), null);
    assert.equal(findNonprofit('Unrelated Clinic', 'Charlotte', ORGS), null);
    assert.equal(passesByDomain('https://health.nc.gov/clinics', 'County clinic'), true);
    assert.equal(passesByDomain('https://pantry.ncsu.edu/volunteer', 'Extension pantry'), true);
    assert.equal(passesByDomain('https://example.org/volunteer', 'Wake County Health Department'), true);
    assert.equal(passesByDomain('https://shifts.example.org/volunteer', 'Example pantry'), false);
  });

  it('scores each check and applies the 70, 40, and 3-check thresholds', () => {
    const base = {
      orgName: 'Second Harvest Food Bank of Metrolina',
      city: 'Charlotte',
      listingUrl: 'https://shifts.example.org/warehouse',
      orgWebsite: 'https://secondharvest.example.org',
      orgs: ORGS,
      directories: [{ name: 'Second Harvest Food Bank of Metrolina', lat: 35.22, lng: -80.84, city: 'Charlotte' }],
      geo: { state: 'NC', city: 'Charlotte', lat: 35.22, lng: -80.84 },
      homepageHtml: 'See shifts at shifts.example.org',
      mentionDomains: ['https://news.example.com/story', 'https://partner.example.net/list'],
      pageText: 'food pantry volunteer shifts at the warehouse',
      contentReply: { pass: true, quote: 'food pantry volunteer shifts' },
    };
    const full = buildChecks(base);
    const decision = decideTrust(full);
    assert.ok(full.every((c) => c.passed), full.map((c) => `${c.id}:${c.detail}`).join('; '));
    assert.equal(full.find((c) => c.id === 'nonprofit').points, 30);
    assert.equal(full.find((c) => c.id === 'website').points, 20);
    assert.equal(full.find((c) => c.id === 'mention').points, 20);
    assert.equal(full.find((c) => c.id === 'directory').points, 15);
    assert.equal(full.find((c) => c.id === 'address').points, 10);
    assert.equal(full.find((c) => c.id === 'content').points, 5);
    assert.equal(decision.outcome, 'trust');

    const gov = buildChecks({ ...base, orgWebsite: 'https://health.example.gov', listingUrl: 'https://health.example.gov/volunteer', orgs: [] });
    assert.equal(gov.find((c) => c.id === 'nonprofit').detail, 'government or school domain');

    assert.equal(mentionScore(['https://news.example.com/a']).points, 10);
    assert.equal(mentionScore(['https://shifts.example.org/x'], { listingHost: 'shifts.example.org' }).points, 0);

    const thin = decideTrust([
      { id: 'nonprofit', passed: false, points: 0 },
      { id: 'website', passed: true, points: 20 },
      { id: 'mention', passed: true, points: 20 },
      { id: 'directory', passed: false, points: 0 },
      { id: 'address', passed: false, points: 0 },
      { id: 'content', passed: true, points: 5 },
    ]);
    assert.equal(thin.score, 45);
    assert.equal(thin.outcome, 'pending');

    const low = decideTrust([{ id: 'website', passed: true, points: 20 }]);
    assert.equal(low.outcome, 'drop');

    const almost = decideTrust([
      { id: 'nonprofit', passed: true, points: 30 },
      { id: 'website', passed: true, points: 20 },
      { id: 'mention', passed: true, points: 10 },
    ]);
    assert.equal(almost.score, 60);
    assert.equal(almost.outcome, 'pending');
  });

  it('auto-trusts a corroborated new source, holds a mid score, and drops a low score', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'verify-org-'));
    const paths = { sources: join(dir, 'sources.json'), report: join(dir, 'verify.json'), cache: join(dir, 'cache') };
    const row = (id, extra) => ({
      id,
      orgName: 'Second Harvest Food Bank of Metrolina',
      url: `https://${id}.example.org/shifts`,
      orgWebsite: 'https://secondharvest.example.org',
      adapter: 'html-llm',
      trusted: false,
      provisional: true,
      defaultType: 'pantry',
      defaultAddress: '100 Test Street, Charlotte, NC 28206',
      defaultContactEmail: '',
      discovered: { city: 'Charlotte', evidenceQuote: 'food pantry volunteer shifts' },
      ...extra,
    });
    const hand = {
      id: 'hand-trusted',
      orgName: 'Second Harvest Food Bank of Metrolina',
      url: 'https://www.cervistech.com/acts/webreg/eventdetail.php?event_id=16',
      adapter: 'cervis',
      trusted: true,
      defaultType: 'packing',
      defaultAddress: '500-B Spratt Street, Charlotte, NC 28206',
      defaultContactEmail: 'bvandyne@secondharvestmetrolina.org',
    };
    writeFileSync(paths.sources, JSON.stringify([hand, row('strong'), row('mid', { orgWebsite: '' }), row('weak', { orgName: 'Unknown Popup Table', orgWebsite: '', discovered: { city: 'Charlotte', evidenceQuote: 'sign up' } })]));
    const deps = {
      paths,
      apiKey: '',
      log: () => {},
      directories: [],
      geocode: async () => ({ state: 'NC', city: 'Charlotte', lat: 35.22, lng: -80.84 }),
      lookupPropublica: async (name) => (name.startsWith('Unknown') ? [] : ORGS),
      searchMentions: async (source) => (source.id === 'weak' ? [] : ['https://news.example.com/a', 'https://partner.example.net/b']),
      classifyContent: async () => ({ pass: true, quote: 'food pantry volunteer shifts' }),
      loadPage: async (url) => (url && url.includes('secondharvest') ? 'shifts at strong.example.org and mid.example.org' : 'food pantry volunteer shifts'),
    };
    assert.equal(await main(['--new', '--now', '2026-10-01T16:00:00-04:00'], deps), 0);
    const saved = JSON.parse(readFileSync(paths.sources, 'utf8'));
    const strong = saved.find((s) => s.id === 'strong');
    const mid = saved.find((s) => s.id === 'mid');
    const keptHand = saved.find((s) => s.id === 'hand-trusted');
    assert.equal(strong.trusted, true);
    assert.equal(strong.trustSource, 'auto-verified');
    assert.equal(strong.provisional, undefined);
    assert.ok(strong.verification.score >= 70);
    assert.equal(mid.trusted, false);
    assert.equal(mid.provisional, undefined);
    assert.ok(mid.verification.score >= 40 && mid.verification.score < 70);
    assert.equal(saved.find((s) => s.id === 'weak'), undefined);
    assert.deepEqual(keptHand, hand);
    assert.equal(isHandTrusted(keptHand), true);
  });

  it('re-checks untrusted sources on Monday and auto-verified sources on the 1st, and leaves manual trust alone', async () => {
    const monday = new Date('2026-10-05T16:00:00-04:00');
    const first = new Date('2026-10-01T16:00:00-04:00');
    assert.equal(reverifyKind({ trusted: false }, monday), 'weekly');
    assert.equal(reverifyKind({ trusted: false }, first), null);
    assert.equal(reverifyKind({ trusted: true, trustSource: 'auto-verified' }, first), 'monthly');
    assert.equal(reverifyKind({ trusted: true, trustSource: 'auto-verified' }, monday), null);
    assert.equal(reverifyKind({ trusted: true }, monday), null);
    assert.equal(reverifyKind({ trusted: true, trustSource: 'manual' }, first), null);

    const dir = mkdtempSync(join(tmpdir(), 'verify-re-'));
    const paths = { sources: join(dir, 'sources.json'), report: join(dir, 'verify.json'), cache: join(dir, 'cache') };
    writeFileSync(
      paths.sources,
      JSON.stringify([
        {
          id: 'auto-one',
          orgName: 'Unknown Popup Table',
          url: 'https://popup.example.org/shifts',
          adapter: 'html-llm',
          trusted: true,
          trustSource: 'auto-verified',
          defaultType: 'other',
          defaultAddress: '',
          defaultContactEmail: '',
        },
        {
          id: 'hand',
          orgName: 'Second Harvest Food Bank of Metrolina',
          url: 'https://hand.example.org/shifts',
          adapter: 'cervis',
          trusted: true,
          defaultType: 'packing',
          defaultAddress: '100 Test Street, Charlotte, NC 28206',
          defaultContactEmail: '',
        },
      ]),
    );
    assert.equal(
      await main(['--reverify', '--now', '2026-10-01T16:00:00-04:00'], {
        paths,
        apiKey: '',
        log: () => {},
        directories: [],
        geocode: async () => null,
        lookupPropublica: async () => [],
        searchMentions: async () => [],
        classifyContent: async () => null,
        loadPage: async () => 'hello',
      }),
      0,
    );
    const saved = JSON.parse(readFileSync(paths.sources, 'utf8'));
    assert.equal(saved.find((s) => s.id === 'auto-one').trusted, false);
    assert.equal(saved.find((s) => s.id === 'hand').trusted, true);
    assert.equal(saved.find((s) => s.id === 'hand').verification, undefined);
  });

  it('keeps an existing untrusted source and only withholds a new candidate under 40', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'verify-keep-'));
    const paths = { sources: join(dir, 'sources.json'), report: join(dir, 'verify.json'), cache: join(dir, 'cache') };
    const existing = {
      id: 'already-here',
      orgName: 'Unknown Popup Table',
      url: 'https://popup.example.org/shifts',
      adapter: 'html-llm',
      trusted: false,
      defaultType: 'other',
      defaultAddress: '',
      defaultContactEmail: '',
      discovered: { city: 'Charlotte', evidenceQuote: 'sign up' },
    };
    const newbie = { ...existing, id: 'just-found', url: 'https://new.example.org/shifts', provisional: true };
    writeFileSync(paths.sources, JSON.stringify([existing, newbie]));
    const deps = {
      paths,
      apiKey: '',
      log: () => {},
      directories: [],
      geocode: async () => null,
      lookupPropublica: async () => [],
      searchMentions: async () => [],
      classifyContent: async () => null,
      loadPage: async () => 'hello',
    };
    assert.equal(await main(['--new', '--now', '2026-10-05T16:00:00-04:00'], deps), 0);
    let saved = JSON.parse(readFileSync(paths.sources, 'utf8'));
    assert.equal(saved.find((s) => s.id === 'already-here').verification, undefined);
    assert.equal(saved.find((s) => s.id === 'just-found'), undefined);

    assert.equal(await main(['--reverify', '--now', '2026-10-05T16:00:00-04:00'], deps), 0);
    saved = JSON.parse(readFileSync(paths.sources, 'utf8'));
    const kept = saved.find((s) => s.id === 'already-here');
    assert.ok(kept);
    assert.equal(kept.trusted, false);
    assert.ok(kept.verification.score < 40);
    const report = JSON.parse(readFileSync(paths.report, 'utf8'));
    assert.equal(report.decisions.find((d) => d.id === 'already-here').action, 'removal-candidate');
  });

  it('aborts without writing when a trusted source would disappear', async () => {
    assert.deepEqual(lostTrustedSources([{ id: 'hand', trusted: true }, { id: 'auto', trusted: true }], [{ id: 'hand', trusted: true }], ['auto']), []);
    assert.deepEqual(lostTrustedSources([{ id: 'hand', trusted: true }], []), ['hand']);

    const dir = mkdtempSync(join(tmpdir(), 'verify-shrink-'));
    const paths = { sources: join(dir, 'sources.json'), report: join(dir, 'verify.json'), cache: join(dir, 'cache') };
    const original = [
      {
        id: 'fragile',
        orgName: 'Unknown Popup Table',
        url: 'https://fragile.example.org/shifts',
        adapter: 'html-llm',
        trusted: true,
        trustSource: 'auto-verified',
        provisional: true,
        defaultType: 'other',
        defaultAddress: '',
        defaultContactEmail: '',
      },
    ];
    writeFileSync(paths.sources, JSON.stringify(original));
    const before = readFileSync(paths.sources, 'utf8');
    assert.equal(
      await main(['--new', '--now', '2026-10-05T16:00:00-04:00'], {
        paths,
        apiKey: '',
        log: () => {},
        directories: [],
        geocode: async () => null,
        lookupPropublica: async () => [],
        searchMentions: async () => [],
        classifyContent: async () => null,
        loadPage: async () => 'hello',
      }),
      1,
    );
    assert.equal(readFileSync(paths.sources, 'utf8'), before);
  });
});
