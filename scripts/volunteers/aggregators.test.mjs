import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { parseGalaxyIndex } from './adapters/galaxy.mjs';
import { parseIdealistDetail, parseIdealistList } from './adapters/idealist.mjs';
import { applyPublishLimits } from './limits.mjs';
import { missionBlock } from './validate.mjs';
import { scoreListingOrg } from './verify-org.mjs';

const read = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

describe('mission filter', () => {
  const allowed = [
    'food pantry volunteer',
    'meal service',
    'community garden harvest',
    'food rescue driver',
    'Meals on Wheels delivery',
    'free clinic intake',
    'health fair screening',
    'hospital volunteer program',
    'blood drive',
    'water distribution',
    'disaster relief water and food',
    'public health outreach',
  ];
  const blocked = [
    ['homework tutoring', /tutoring/],
    ['administrative assistant data entry', /admin-only/],
    ['animal shelter dog walking', /animal shelter/],
    ['theater usher and art class', /arts/],
    ['remote food pantry packing', /remote/],
    ['court-ordered community service hours only at the pantry', /court-ordered/],
  ];

  for (const text of allowed) {
    it(`allows ${text}`, () => {
      assert.equal(missionBlock(text), null);
    });
  }
  for (const [text, re] of blocked) {
    it(`blocks ${text}`, () => {
      assert.match(missionBlock(text), re);
    });
  }
});

describe('aggregator fixtures', () => {
  it('parses an Idealist city page and drops remote and court-ordered cards', () => {
    const cards = parseIdealistList(read('idealist-charlotte.html'), 'https://www.idealist.org/en/volunteer-in-charlotte-nc');
    assert.equal(cards.length, 3);
    assert.equal(cards[0].orgName, 'Loaves and Fishes');
    assert.equal(cards[0].location, 'Charlotte, NC');
    assert.equal(cards[1].remote, true);
    assert.match(missionBlock(`${cards[1].title} ${cards[1].chips.join(' ')}`), /remote/);
    assert.match(missionBlock(cards[2].title), /court-ordered/);
  });

  it('parses an Idealist detail page for an NC address and a weekday time', () => {
    const detail = parseIdealistDetail(read('idealist-detail.html'), 'https://www.idealist.org/en/volunteer-opportunity/charlotte-food-pantry-sort-abc12345');
    assert.equal(detail.address, '123 Pantry Street, Charlotte, NC 28202');
    assert.match(detail.schedule, /Monday - Friday from 9:00 a\.m\. to 11:00 a\.m\./);
  });

  it('parses unique Galaxy need links', () => {
    const links = parseGalaxyIndex(read('galaxy-portal-index.html'), 'https://volunteer.handsonnwnc.org/need/');
    assert.deepEqual(links, [
      'https://volunteer.handsonnwnc.org/need/detail/?need_id=111',
      'https://volunteer.handsonnwnc.org/need/detail/?need_id=222',
    ]);
  });

  it('caps shifts per location, so two addresses of one org do not share a day cap', () => {
    const source = { id: 'bank', orgName: 'Food Bank of Central & Eastern NC', url: 'https://bank.example/shifts' };
    const day = '2026-10-07T09:00:00-04:00';
    const make = (prefix, address) => Array.from({ length: 7 }, (_, n) => ({
      id: `${prefix}-${n}`,
      name: `${prefix} shift ${n}`,
      scheduleStart: day.replace('09', String(8 + n).padStart(2, '0')),
      scheduleEnd: day.replace('09', String(9 + n).padStart(2, '0')),
      address,
      sourceUrl: source.url,
    }));
    const out = applyPublishLimits([{
      source,
      valid: [
        ...make('raleigh', '1924 Capital Boulevard, Raleigh, NC 27604'),
        ...make('durham', '1607 Hamlin Road, Durham, NC'),
      ],
    }], '2026-10-01');
    const kept = out.validBySource.get('bank');
    assert.equal(kept.filter((i) => i.address.includes('Raleigh')).length, 6);
    assert.equal(kept.filter((i) => i.address.includes('Durham')).length, 6);
  });
});

describe('org verification cache', () => {
  it('reuses a name and city result for 30 days', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'orgver-'));
    let calls = 0;
    const org = {
      orgName: 'Fixture Pantry',
      city: 'Charlotte',
      listingUrl: 'https://www.idealist.org/en/volunteer-opportunity/fixture-pantry-abc12345',
      aggregatorHost: 'idealist.org',
      quote: 'food pantry',
      pageText: 'food pantry volunteer',
    };
    const deps = {
      now: new Date('2026-10-01T16:00:00Z'),
      cacheDir: dir,
      directories: [],
      lookupPropublica: async () => {
        calls += 1;
        return [];
      },
      searchMentions: async () => ['https://example.org/mentions'],
      apiKey: '',
    };
    const first = await scoreListingOrg(org, deps);
    const second = await scoreListingOrg(org, deps);
    assert.equal(calls, 1);
    assert.equal(second.cached, true);
    assert.equal(second.score, first.score);
    const mention = second.checks.find((c) => c.id === 'mention');
    assert.equal(mention.passed, true);
    await rm(dir, { recursive: true, force: true });
  });
});
