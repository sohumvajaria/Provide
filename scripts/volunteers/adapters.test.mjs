/**
 * Adapter fixture tests, fully offline. cervis-fbcenc-21.html and
 * galaxy-iffs-666535.html are real pages saved on 2026-09-27;
 * volunteermatters-457.html and volunteermatters-457-shifts.json are real
 * responses saved on 2026-10-01; events.ics, events-jsonld.html, and
 * jsrender-*.html are synthetic (example.org, "Test" streets). Playwright is
 * never launched: rendering is a mock passed as ctx.render.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import * as cervis from './adapters/cervis.mjs';
import * as htmlLlm from './adapters/html-llm.mjs';
import * as icalAdapter from './adapters/ical.mjs';
import * as jsonld from './adapters/jsonld.mjs';
import { main, processSource, rawTrustedCollapsed } from './run.mjs';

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
    assert.match(prompt, /repeating weekly pattern/);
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

describe('html-llm recurrence', () => {
  const NOW_REC = new Date('2026-10-01T16:00:00-04:00');
  const source = {
    id: 'fixture-food-shares',
    orgName: 'Fixture Food Shares',
    url: 'https://volunteer.example.org/project',
    adapter: 'html-llm',
    defaultAddress: '100 Test Street, Charlotte, NC 28206',
    defaultType: 'packing',
  };
  const PAGE = [
    'Volunteer at the pop-up food share.',
    'Days/Times: Every other Monday and every Wednesday from 10 a.m. to Noon',
    'Location: 100 Test Street, Charlotte, NC 28206',
  ].join('\n');

  const recItem = (overrides = {}) => ({
    title: 'Food Share Volunteer',
    description: 'Help pack and hand out food boxes.',
    start: null,
    end: null,
    recurrence: { days: ['Monday'], interval: 2, startTime: '10:00', endTime: '12:00' },
    ongoing: false,
    address: '100 Test Street, Charlotte, NC 28206',
    locationName: '',
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    signupUrl: '',
    availability: 'unknown',
    type: 'packing',
    relevance: 0.9,
    evidence: 'Every other Monday and every Wednesday from 10 a.m. to Noon',
    ...overrides,
  });

  it('parses weekday names and clock strings', () => {
    assert.deepEqual(htmlLlm.parseWeekdays(['Monday', 'wed', 'Tue.']), [1, 3, 2]);
    assert.deepEqual(htmlLlm.parseClock('10:00'), [10, 0]);
    assert.deepEqual(htmlLlm.parseClock('9:00 AM'), [9, 0]);
    assert.deepEqual(htmlLlm.parseClock('noon'), [12, 0]);
    assert.deepEqual(htmlLlm.parseClock('12:00 PM'), [12, 0]);
    assert.equal(htmlLlm.parseClock('25:00'), null);
  });

  it('expands every-other Monday and every Wednesday over the next 30 days', () => {
    const mondays = htmlLlm.expandRecurrence({ days: ['Monday'], interval: 2, startTime: '10:00', endTime: '12:00' }, NOW_REC);
    const wednesdays = htmlLlm.expandRecurrence({ days: ['Wednesday'], interval: 1, startTime: '10:00', endTime: '12:00' }, NOW_REC);
    assert.deepEqual(
      mondays.map((o) => o.start.toISOString()),
      ['2026-10-05T14:00:00.000Z', '2026-10-19T14:00:00.000Z'],
    );
    assert.deepEqual(
      wednesdays.map((o) => o.start.toISOString()),
      ['2026-10-07T14:00:00.000Z', '2026-10-14T14:00:00.000Z', '2026-10-21T14:00:00.000Z', '2026-10-28T14:00:00.000Z'],
    );
    assert.equal(wednesdays[0].end.toISOString(), '2026-10-07T16:00:00.000Z');
  });

  it('turns mixed recurrences into dated items, soonest 6 kept', () => {
    const { items, dropped } = htmlLlm.parseModelReply(
      JSON.stringify({
        opportunities: [
          recItem({ title: 'Food Share Monday', recurrence: { days: ['Monday'], interval: 2, startTime: '10:00', endTime: '12:00' } }),
          recItem({ title: 'Food Share Wednesday', recurrence: { days: ['Wednesday'], interval: 1, startTime: '10:00', endTime: '12:00' } }),
        ],
      }),
      source,
      PAGE,
      NOW_REC,
    );
    assert.deepEqual(
      items.map((i) => [i.title, i.start, i.end]),
      [
        ['Food Share Monday', '2026-10-05T10:00:00-04:00', '2026-10-05T12:00:00-04:00'],
        ['Food Share Wednesday', '2026-10-07T10:00:00-04:00', '2026-10-07T12:00:00-04:00'],
        ['Food Share Wednesday', '2026-10-14T10:00:00-04:00', '2026-10-14T12:00:00-04:00'],
        ['Food Share Monday', '2026-10-19T10:00:00-04:00', '2026-10-19T12:00:00-04:00'],
        ['Food Share Wednesday', '2026-10-21T10:00:00-04:00', '2026-10-21T12:00:00-04:00'],
        ['Food Share Wednesday', '2026-10-28T10:00:00-04:00', '2026-10-28T12:00:00-04:00'],
      ],
    );
    assert.equal(dropped.length, 0);
    assert.equal(items[0].notes, '');
    assert.equal(items[0].recurrenceSummary, 'Every other Monday · 10 AM-12 PM');
    assert.ok(items[0].seriesId);
    assert.equal(items[0].address, '100 Test Street, Charlotte, NC 28206');
  });

  it('expands weekday recurrences inside the window and drops a pattern that matches no future dates', () => {
    const { items, dropped } = htmlLlm.parseModelReply(
      JSON.stringify({
        opportunities: [
          recItem({
            recurrence: { days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], interval: 1, startTime: '09:00', endTime: '11:00' },
          }),
          recItem({ title: 'No Match', recurrence: { days: ['Notaday'], interval: 1, startTime: '09:00', endTime: '11:00' } }),
        ],
      }),
      source,
      PAGE,
      NOW_REC,
    );
    assert.ok(items.length > 6);
    assert.equal(items[0].start, '2026-10-02T09:00:00-04:00');
    assert.ok(items.every((i) => i.start.endsWith('T09:00:00-04:00')));
    assert.ok(dropped.some((d) => d.title === 'No Match' && /no dates/.test(d.reason)));
    assert.ok(!dropped.some((d) => /recurrence limit/.test(d.reason)));
  });

  it('expands a Monday-Friday range and reads a footer address split by a br', () => {
    const text = [
      'Lunch Shift',
      '14 volunteers are needed to help serve lunch every day.',
      'Monday – Friday from 9:00 a.m. to 11:00 a.m.',
      'Volunteers must be 18 and older to sign up.',
    ].join('\n');
    const shifts = htmlLlm.dayRangeShifts(text, source, NOW_REC);
    assert.ok(shifts.length > 6);
    assert.equal(shifts[0].start, '2026-10-02T09:00:00-04:00');
    assert.equal(shifts[0].end, '2026-10-02T11:00:00-04:00');
    assert.equal(shifts[0].title, 'Lunch Shift');
    assert.equal(shifts[0].description, '14 volunteers are needed to help serve lunch every day.');
    assert.equal(shifts[0].notes, 'Volunteers must be 18 and older to sign up.');
    assert.equal(shifts[0].recurrenceSummary, 'Every weekday · 9-11 AM');
    assert.ok(!/monday|9:00/i.test(shifts[0].title));
    const html = '<footer>414 E. Northwest Blvd.<br> Winston-Salem, NC 27105</footer>';
    assert.equal(htmlLlm.addressFromHtml(html), '414 E. Northwest Blvd., Winston-Salem, NC 27105');
  });

  it('leaves a missing page address empty so defaultAddress or "no address" applies later', () => {
    const { items } = htmlLlm.parseModelReply(JSON.stringify({ opportunities: [recItem({ address: '' })] }), source, PAGE, NOW_REC);
    assert.equal(items[0].address, '');
  });
});

describe('html-llm page loading', () => {
  const mapHttp = (pages) => ({
    crawled: [],
    async crawl(url) {
      this.crawled.push(url);
      if (!(url in pages)) throw new Error(`HTTP 404 for ${url}`);
      return pages[url];
    },
  });
  const mockRender = (html) => {
    const fn = async (url) => {
      fn.calls.push(url);
      return html;
    };
    fn.calls = [];
    return fn;
  };
  const neverRender = async () => {
    throw new Error('render should not be called');
  };
  const promptFor = async (source, ctx) => {
    let prompt = '';
    await htmlLlm.extract(source, {
      now: NOW,
      ...ctx,
      callModel: async (p) => {
        prompt = p;
        return '{"opportunities":[]}';
      },
    });
    return prompt;
  };

  it('flags short or dateless text for rendering', () => {
    assert.equal(htmlLlm.hasDateLike('Shifts on Oct 7 and 10/14'), true);
    assert.equal(htmlLlm.hasDateLike('Open Mondays 9 to noon'), false);
    assert.equal(htmlLlm.needsRender('Sat Oct 10, 2026'), true, 'too short');
    assert.equal(htmlLlm.needsRender(`${'Pantry help. '.repeat(300)}`), true, 'long but no dates');
    assert.equal(htmlLlm.needsRender(`${'Pantry help. '.repeat(300)} Sat Oct 10, 2026`), false);
  });

  it('renders a JS shell page once and sends the rendered text to the model', async () => {
    const source = { id: 'fixture-js', orgName: 'Fixture Soup Kitchen', url: 'https://kitchen.example.org/volunteer', adapter: 'html-llm' };
    const render = mockRender(read('jsrender-rendered.html'));
    const prompt = await promptFor(source, { http: mapHttp({ [source.url]: read('jsrender-shell.html') }), render });
    assert.deepEqual(render.calls, [source.url]);
    assert.match(prompt, /Sat Oct 10, 2026 @ 10:00am to 1:00pm \| Lunch Service \| 3 of 8 spots open/);
    assert.match(prompt, /300 Test Road, Asheville, NC 28801/);
    assert.doesNotMatch(prompt, /Loading\.\.\./);
  });

  it('keeps the evidence check against the rendered text', async () => {
    const source = { id: 'fixture-js', orgName: 'Fixture Soup Kitchen', url: 'https://kitchen.example.org/volunteer', adapter: 'html-llm' };
    const reply = JSON.stringify({
      opportunities: [
        {
          title: 'Lunch Service',
          start: '2026-10-10T10:00',
          end: '2026-10-10T13:00',
          address: '300 Test Road, Asheville, NC 28801',
          availability: 'open',
          type: 'meal-service',
          relevance: 0.9,
          evidence: 'Sat Oct 10, 2026 @ 10:00am to 1:00pm',
        },
      ],
    });
    const items = await htmlLlm.extract(source, {
      http: mapHttp({ [source.url]: read('jsrender-shell.html') }),
      render: mockRender(read('jsrender-rendered.html')),
      now: NOW,
      callModel: async () => reply,
    });
    assert.deepEqual(items.map((i) => i.start), ['2026-10-10T10:00:00-04:00']);
  });

  it('falls back to the static text when rendering fails', async () => {
    const url = 'https://kitchen.example.org/volunteer';
    const logs = [];
    const page = await htmlLlm.loadPageText(url, {
      http: mapHttp({ [url]: read('jsrender-shell.html') }),
      render: async () => {
        throw new Error('browser missing');
      },
      log: (m) => logs.push(m),
    });
    assert.equal(page.via, 'static (render failed)');
    assert.match(page.text, /Loading\.\.\./);
    assert.match(logs.join('\n'), /browser missing/);
  });

  it('uses the server-rendered Galaxy shift table without rendering', async () => {
    const url = 'https://foodshuttle.galaxydigital.com/need/detail/?need_id=666535';
    const page = await htmlLlm.loadPageText(url, { http: mapHttp({ [url]: read('galaxy-iffs-666535.html') }), render: neverRender });
    assert.equal(page.via, 'galaxy-table');
    assert.match(page.text, /Tue Sep 29, 2026 @ 8:00am/);
  });

  it('uses the public VolunteerMatters shifts.json before rendering', async () => {
    const source = {
      id: 'ymca-fixture',
      orgName: 'YMCA of Greater Charlotte - Food Shares',
      url: 'https://ymcacharlotte.volunteermatters.org/project-catalog/457',
      adapter: 'html-llm',
    };
    const shiftsUrl = 'https://ymcacharlotte.volunteermatters.org/project-catalog/457/shifts.json?date=2026-10-01';
    assert.equal(htmlLlm.volunteerMattersShiftsUrl(source.url, new Date('2026-10-01T16:00:00-04:00')), shiftsUrl);
    assert.equal(htmlLlm.volunteerMattersShiftsUrl('https://ymcacharlotte.volunteermatters.org/volunteer/sign-up/', NOW), null);

    const now = new Date('2026-10-01T16:00:00-04:00');
    const http = mapHttp({ [source.url]: read('volunteermatters-457.html'), [shiftsUrl]: read('volunteermatters-457-shifts.json') });
    let called = false;
    const items = await htmlLlm.extract(source, {
      http,
      render: neverRender,
      now,
      callModel: async () => {
        called = true;
        return '{"opportunities":[]}';
      },
    });
    assert.equal(called, false);
    assert.deepEqual(http.crawled, [source.url, shiftsUrl]);
    assert.match(items[0].title, /Johnston YMCA/);
    assert.equal(items[0].address, '');
    assert.equal(items[0].availability, 'full');
    assert.equal(items[0].start, '2026-10-07T10:00:00-04:00');
    const open = items.find((i) => /Steele Creek/.test(i.title) && i.start.startsWith('2026-10-14'));
    assert.equal(open.availability, 'open');
    assert.equal(open.address, '');
    assert.equal(items.length, 7);
  });

  it('renders a VolunteerMatters page when shifts.json is unavailable', async () => {
    const url = 'https://ymcacharlotte.volunteermatters.org/project-catalog/457';
    const render = mockRender(read('jsrender-rendered.html'));
    const page = await htmlLlm.loadPageText(url, { http: mapHttp({ [url]: read('volunteermatters-457.html') }), render, now: NOW });
    assert.equal(page.via, 'playwright');
    assert.deepEqual(render.calls, [url]);
  });
});

describe('cervis regression (page saved 2026-10-01)', () => {
  const source = {
    id: 'fbcenc-warehouse-raleigh',
    orgName: 'Food Bank of Central & Eastern NC',
    url: 'https://volunteer.foodbankcenc.org/acts/webreg/eventdetail.php?event_id=21&org_id=0225&console_mode=console',
    adapter: 'cervis',
    trusted: true,
    defaultType: 'packing',
    defaultAddress: '1924 Capital Boulevard, Raleigh, NC 27604',
    defaultContactEmail: 'volunteerservices@foodbankcenc.org',
  };

  it('keeps the plain HTML adapter and yields at least 10 valid listings', async () => {
    let rendered = false;
    const out = await processSource(source, {
      http: {
        async crawl() {
          return read('cervis-fbcenc-21-20261001.html');
        },
      },
      geocode: async () => ({ lat: 35.7996, lng: -78.6269, state: 'NC', city: 'Raleigh' }),
      linkWorks: async () => true,
      now: new Date('2026-10-01T12:00:00-04:00'),
      sources: [source],
      existingElsewhere: [],
      log: () => {},
      render: async () => {
        rendered = true;
        throw new Error('CERVIS must not be rendered');
      },
    });
    assert.equal(rendered, false);
    assert.ok(out.rawCount >= 100, `raw ${out.rawCount}`);
    assert.ok(out.valid.length >= 10, `valid ${out.valid.length}: ${out.rejected.slice(0, 3).map((r) => r.reason).join('; ')}`);
  });
});

describe('trusted raw-count guard', () => {
  it('trips only when the drop is more than 70%', () => {
    assert.equal(rawTrustedCollapsed(100, 29), true);
    assert.equal(rawTrustedCollapsed(100, 30), false);
    assert.equal(rawTrustedCollapsed(undefined, 0), false);
  });

  it('writes the report but not the live file when trusted raw listings collapse', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'vol-guard-'));
    const source = {
      id: 'fbcenc-warehouse-raleigh',
      orgName: 'Food Bank of Central & Eastern NC',
      url: 'https://volunteer.example.org/event',
      adapter: 'cervis',
      trusted: true,
      defaultType: 'packing',
      defaultAddress: '1924 Capital Boulevard, Raleigh, NC 27604',
      defaultContactEmail: 'volunteerservices@example.org',
    };
    const paths = {
      sources: join(dir, 'sources.json'),
      live: join(dir, 'live.json'),
      pending: join(dir, 'pending.json'),
      report: join(dir, 'last-run.json'),
    };
    const live = {
      updated: '2026-10-01',
      note: '',
      opportunities: [
        {
          id: 'keep-me',
          name: 'Keep',
          description: 'Pack food.',
          type: 'packing',
          address: '1924 Capital Boulevard, Raleigh, NC 27604',
          lat: 35.8,
          lng: -78.6,
          city: 'Raleigh',
          scheduleSummary: 'Friday, October 2 · 9:00 AM – 11:30 AM',
          scheduleStart: '2026-10-02T09:00:00-04:00',
          scheduleEnd: '2026-10-02T11:30:00-04:00',
          timeOfDay: 'morning',
          dayType: 'weekday',
          contactName: '',
          contactEmail: 'volunteerservices@example.org',
          contactPhone: '',
          website: source.url,
          notes: '',
          source: 'auto',
          sourceUrl: source.url,
          verifiedAt: '2026-10-01T00:00:00.000Z',
        },
      ],
    };
    writeFileSync(paths.sources, JSON.stringify([source]));
    writeFileSync(paths.live, JSON.stringify(live));
    writeFileSync(paths.report, JSON.stringify({ lastSuccessfulRawTrusted: 400, rawTrusted: 400 }));
    const before = readFileSync(paths.live, 'utf8');
    const code = await main(['--now', '2026-10-01T12:00:00-04:00'], {
      paths,
      log: () => {},
      http: {
        async crawl() {
          return '<html><body>temporarily unavailable</body></html>';
        },
        async linkWorks() {
          return true;
        },
      },
      geocode: async () => null,
    });
    assert.equal(code, 1);
    assert.equal(readFileSync(paths.live, 'utf8'), before);
    assert.equal(existsSync(paths.pending), false);
    const report = JSON.parse(readFileSync(paths.report, 'utf8'));
    assert.equal(report.rawTrusted, 0);
    assert.equal(report.lastSuccessfulRawTrusted, 400);
    assert.match(report.aborted, /was not updated/);
    assert.equal(report.sources[0].stale, true);
  });
});

