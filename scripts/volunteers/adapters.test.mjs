/**
 * Adapter fixture tests, fully offline. cervis-fbcenc-21.html and
 * galaxy-iffs-666535.html are real pages saved on 2026-09-27; events.ics and
 * events-jsonld.html are synthetic (example.org, "Test" streets).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import * as cervis from './adapters/cervis.mjs';
import * as galaxy from './adapters/galaxy.mjs';
import * as htmlLlm from './adapters/html-llm.mjs';
import * as icalAdapter from './adapters/ical.mjs';
import * as jsonld from './adapters/jsonld.mjs';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (name) => readFileSync(join(FIX, name), 'utf8');
const fakeHttp = (body) => ({
  crawled: [],
  async crawl(url) {
    this.crawled.push(url);
    return body;
  },
});
const NOW = new Date('2026-09-27T12:00:00-04:00');

describe('cervis adapter', () => {
  const source = {
    id: 'fbcenc-warehouse-raleigh',
    orgName: 'Food Bank of Central & Eastern NC',
    url: 'https://volunteer.foodbankcenc.org/acts/webreg/eventdetail.php?event_id=21&org_id=0225&console_mode=console',
    adapter: 'cervis',
  };

  it('extracts every dated slot with page details', async () => {
    const http = fakeHttp(read('cervis-fbcenc-21.html'));
    const items = await cervis.extract(source, { http });
    assert.deepEqual(http.crawled, [source.url]);
    assert.equal(items.length, 89);
    const first = items[0];
    assert.equal(first.title, 'Warehouse Project - Raleigh');
    assert.equal(first.address, '1924 Capital Boulevard, Raleigh, NC, 27604');
    assert.equal(first.contactName, 'Zach Perry');
    assert.equal(first.contactEmail, 'zperry@foodbankcenc.org');
    assert.equal(first.start, '2026-09-29T13:00:00-04:00');
    assert.equal(first.end, '2026-09-29T15:30:00-04:00');
    assert.equal(first.availability, 'open');
    assert.equal(items[1].availability, 'full');
    assert.ok(first.description.startsWith('The Warehouse Project takes place inside the warehouse'));
  });

  it('uses the EST offset after the November DST change', async () => {
    const items = await cervis.extract(source, { http: fakeHttp(read('cervis-fbcenc-21.html')) });
    const nov = items.find((i) => i.start.startsWith('2026-11-03T13:00'));
    assert.equal(nov.start, '2026-11-03T13:00:00-05:00');
    assert.match(nov.notes, /Potential Date SAVE/);
  });

  it('parses a slot label', () => {
    const s = cervis.parseSlot('Sat, Oct 17, 2026 - 12:30 PM to 02:30 PM (EST)');
    assert.equal(s.start.toISOString(), '2026-10-17T16:30:00.000Z');
    assert.equal(s.end.toISOString(), '2026-10-17T18:30:00.000Z');
    assert.equal(cervis.parseSlot('no date here'), null);
  });
});

describe('galaxy adapter', () => {
  const source = {
    id: 'iffs-food-shuttle-farm',
    orgName: 'Inter-Faith Food Shuttle',
    url: 'https://foodshuttle.galaxydigital.com/need/detail/?need_id=666535',
    adapter: 'galaxy',
  };

  it('extracts every shift row with page details', async () => {
    const http = fakeHttp(read('galaxy-iffs-666535.html'));
    const items = await galaxy.extract(source, { http });
    assert.deepEqual(http.crawled, [source.url]);
    assert.equal(items.length, 2);

    const first = items[0];
    assert.equal(first.adapter, 'galaxy');
    assert.equal(first.title, 'Farm Morning');
    assert.equal(first.address, '2300 Dover Farm Road, Raleigh, NC 27606');
    assert.equal(first.start, '2026-09-29T08:00:00-04:00');
    assert.equal(first.end, '2026-09-29T11:00:00-04:00');
    assert.equal(first.availability, 'full');
    assert.equal(first.availabilityText, '0 of 1');
    assert.equal(first.signupUrl, source.url);
    assert.ok(first.description.startsWith('*This opportunity is approved for Court Ordered'));
    assert.equal(items[1].start, '2026-09-30T08:00:00-04:00');
  });

  it('takes the contact from the description, not the site-wide Contact Us link', async () => {
    const items = await galaxy.extract(source, { http: fakeHttp(read('galaxy-iffs-666535.html')) });
    assert.equal(items[0].contactEmail, 'VolunteerTeam@foodshuttle.org');
    assert.equal(items[0].contactPhone, '919.390.1968');
    assert.ok(!items.some((i) => i.contactEmail === 'volunteers@foodshuttle.org'));
  });

  it('parses slot labels, including DST, duration fallback, and overnight shifts', () => {
    const edt = galaxy.parseSlot('Tue Sep 29, 2026 @ 8:00am to 11:00am');
    assert.equal(edt.start.toISOString(), '2026-09-29T12:00:00.000Z');
    assert.equal(edt.end.toISOString(), '2026-09-29T15:00:00.000Z');

    // Same wall-clock time in November is EST, an hour later in UTC.
    assert.equal(galaxy.parseSlot('Tue Nov 10, 2026 @ 8:00am to 11:00am').start.toISOString(), '2026-11-10T13:00:00.000Z');

    // No end time on the page: fall back to the Duration column.
    const dur = galaxy.parseSlot('Tue Sep 29, 2026 @ 8:00am', 2.5);
    assert.equal(dur.end.toISOString(), '2026-09-29T14:30:00.000Z');
    assert.equal(galaxy.parseSlot('Tue Sep 29, 2026 @ 8:00am').end, null);

    // An end before the start is the next morning.
    const overnight = galaxy.parseSlot('Tue Sep 29, 2026 @ 10:00pm to 2:00am');
    assert.equal(overnight.end.toISOString(), '2026-09-30T06:00:00.000Z');

    assert.equal(galaxy.parseSlot('Begins'), null);
    assert.equal(galaxy.parseSlot('no date here'), null);
  });

  it('reads open spots, falling back to the respond button', () => {
    assert.equal(galaxy.parseAvailability('0 of 1', 'Waitlist'), 'full');
    assert.equal(galaxy.parseAvailability('3 of 5', 'Respond'), 'open');
    assert.equal(galaxy.parseAvailability('', 'Sign Up'), 'open');
    assert.equal(galaxy.parseAvailability('', 'Waitlist'), 'full');
    assert.equal(galaxy.parseAvailability('', ''), 'unknown');
  });
});

describe('ical adapter', () => {
  const source = { id: 'fixture-ics', orgName: 'Fixture', url: 'https://example.org/events/?ical=1', adapter: 'ical' };

  it('reads single, recurring, all-day, and cancelled events', async () => {
    const items = await icalAdapter.extract(source, { http: fakeHttp(read('events.ics')), now: NOW });
    const titles = items.map((i) => i.title);
    assert.ok(!titles.includes('Fixture Cancelled Shift'));
    assert.ok(!titles.includes('Fixture Old Shift'));

    const sort = items.find((i) => i.title === 'Fixture Warehouse Sort Shift');
    assert.equal(sort.start, '2026-10-14T09:30:00-04:00');
    assert.equal(sort.end, '2026-10-14T11:30:00-04:00');
    assert.equal(sort.contactEmail, 'volunteer@example.org');
    assert.equal(sort.contactName, 'Fixture Coordinator');
    assert.equal(sort.signupUrl, 'https://example.org/event/sort-shift/');
    assert.match(sort.address, /500 Test Street/);

    const meal = items.find((i) => i.title === 'Fixture Evening Meal Service');
    assert.equal(meal.start, '2026-11-05T18:00:00-05:00');

    const pantry = items.filter((i) => i.title === 'Fixture Saturday Pantry').map((i) => i.start);
    assert.deepEqual(pantry, ['2026-10-03T09:00:00-04:00', '2026-10-10T09:00:00-04:00', '2026-10-17T09:00:00-04:00']);

    const allDay = items.find((i) => i.title === 'Fixture All-Day Food Drive');
    assert.equal(allDay.allDay, true);
    assert.equal(allDay.start, null);
  });

  it('rejects a response that is not a calendar', async () => {
    await assert.rejects(icalAdapter.extract(source, { http: fakeHttp('<html></html>'), now: NOW }), /not an iCalendar/);
  });
});

describe('jsonld adapter', () => {
  const source = { id: 'fixture-jsonld', orgName: 'Fixture', url: 'https://example.org/events', adapter: 'jsonld' };

  it('reads Event objects from @graph and arrays, skipping cancelled and bad JSON', async () => {
    const items = await jsonld.extract(source, { http: fakeHttp(read('events-jsonld.html')) });
    assert.deepEqual(items.map((i) => i.title), ['Fixture Mobile Pantry Volunteers', 'Fixture Gala Dinner']);

    const [pantry, gala] = items;
    assert.equal(pantry.start, '2026-10-20T14:00:00-04:00');
    assert.equal(pantry.address, '40 Test Street, Charlotte, NC 28202');
    assert.equal(pantry.locationName, 'Fixture Church');
    assert.equal(pantry.contactEmail, 'help@example.org');
    assert.equal(pantry.contactPhone, '(704) 555-0100');
    assert.equal(pantry.description, 'Help distribute fresh produce to neighbors.');

    assert.equal(gala.start, '2026-10-22T18:00:00-04:00', 'offset-less times are New York wall clock');
    assert.equal(gala.price, 150);
  });
});

describe('html-llm adapter', () => {
  const source = {
    id: 'iffs-food-shuttle-farm',
    orgName: 'Inter-Faith Food Shuttle',
    url: 'https://foodshuttle.galaxydigital.com/need/detail/?need_id=666535',
    adapter: 'html-llm',
  };

  it('sends readable page text (no scripts) with the no-invention rules', async () => {
    let prompt = '';
    await htmlLlm.extract(source, {
      http: fakeHttp(read('galaxy-iffs-666535.html')),
      now: NOW,
      callModel: async (p) => {
        prompt = p;
        return '{"opportunities":[]}';
      },
    });
    assert.match(prompt, /Never invent or infer dates, times, addresses, contacts, or URLs/);
    assert.match(prompt, /return an empty list/i);
    assert.match(prompt, /Today is 2026-09-27/);
    assert.match(prompt, /Tue Sep 29, 2026 @ 8:00am/);
    assert.match(prompt, /2300 Dover Farm Road/);
    assert.doesNotMatch(prompt, /<script|gtag\(|function\s*\(/);
  });

  it('keeps well-formed items with real evidence and drops the rest', async () => {
    const reply = JSON.stringify({
      opportunities: [
        {
          title: 'Farm Morning',
          description: 'General farm tasks such as harvesting and packing.',
          start: '2026-09-29T08:00',
          end: '2026-09-29T11:00',
          ongoing: false,
          address: '2300 Dover Farm Road, Raleigh, NC 27606',
          locationName: 'Food Shuttle Farm',
          contactName: '',
          contactEmail: 'VolunteerTeam@FoodShuttle.org',
          contactPhone: '919.390.1968',
          signupUrl: '',
          availability: 'full',
          type: 'other',
          relevance: 0.9,
          evidence: 'Tue Sep 29, 2026 @ 8:00am to 11:00am',
        },
        {
          title: 'Invented Shift',
          description: '',
          start: '2026-10-01T08:00',
          end: '2026-10-01T11:00',
          ongoing: false,
          address: '',
          locationName: '',
          contactName: '',
          contactEmail: '',
          contactPhone: '',
          signupUrl: '',
          availability: 'open',
          type: 'packing',
          relevance: 0.95,
          evidence: 'Thu Oct 1, 2026 @ 8:00am to 11:00am',
        },
        { title: 'Malformed', start: 'next tuesday', type: 'packing', relevance: 2 },
      ],
    });
    const dropped = [];
    const items = await htmlLlm.extract(source, {
      http: fakeHttp(read('galaxy-iffs-666535.html')),
      now: NOW,
      callModel: async () => `Here you go:\n${reply}`,
      onDropped: (d) => dropped.push(d),
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].start, '2026-09-29T08:00:00-04:00');
    assert.equal(items[0].relevance, 0.9);
    assert.equal(items[0].availability, 'full');
    assert.deepEqual(dropped.map((d) => d.title), ['Invented Shift', 'Malformed']);
    assert.match(dropped[0].reason, /evidence quote not found/);
    assert.match(dropped[1].reason, /malformed/);
  });

  it('returns nothing for unparseable replies and fails without an API key', async () => {
    const items = await htmlLlm.extract(source, {
      http: fakeHttp(read('galaxy-iffs-666535.html')),
      now: NOW,
      callModel: async () => 'I could not find anything.',
    });
    assert.deepEqual(items, []);
    await assert.rejects(htmlLlm.callAnthropic('x', { apiKey: '' }), /ANTHROPIC_API_KEY/);
  });
});
