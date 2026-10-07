import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deriveDayType,
  deriveTimeOfDay,
  formatScheduleSummary,
  makeId,
  nyLocalToDate,
  nyOffset,
  parseCensusResponse,
  parseRobots,
  robotsAllows,
  toNyIso,
} from './lib.mjs';
import { cleanAddress, cleanRole, inferType, isScheduleText, toItem } from './normalize.mjs';
import {
  PublishedItem,
  checkAddress,
  checkDuplicate,
  checkNorthCarolina,
  checkRedFlags,
  checkRelevance,
  checkSchedule,
  checkSignup,
  checkSourceDomain,
  validateOpportunity,
} from './validate.mjs';

const NOW = new Date('2026-09-27T12:00:00-04:00');
const SOURCE = {
  id: 'fixture',
  orgName: 'Fixture Food Bank',
  url: 'https://volunteer.example.org/shifts',
  adapter: 'cervis',
  trusted: false,
  defaultType: 'packing',
  defaultAddress: '',
  defaultContactEmail: '',
};
const GEO_NC = { lat: 35.7996, lng: -78.6269, state: 'NC', city: 'Raleigh', matchedAddress: '' };

function raw(overrides = {}) {
  return {
    adapter: 'cervis',
    title: 'Warehouse Sort',
    description: 'Sort and pack food for pantries.',
    start: '2026-10-06T09:00:00-04:00',
    end: '2026-10-06T11:30:00-04:00',
    allDay: false,
    address: '1924 Capital Boulevard, Raleigh, NC, 27604',
    locationName: '',
    contactName: '',
    contactEmail: 'volunteer@example.org',
    contactPhone: '',
    signupUrl: SOURCE.url,
    sourceUrl: SOURCE.url,
    availability: 'open',
    typeHint: '',
    relevance: null,
    price: null,
    notes: '',
    ...overrides,
  };
}

const item = (overrides = {}, geo = GEO_NC) => toItem(raw(overrides), SOURCE, geo, NOW);

describe('schedule window', () => {
  it('rejects a start time in the past', () => {
    const r = raw({ start: '2026-09-20T09:00:00-04:00', end: '2026-09-20T11:00:00-04:00' });
    assert.equal(checkSchedule(toItem(r, SOURCE, GEO_NC, NOW), r, NOW), 'start time is in the past');
  });

  it('rejects starts more than 60 days out', () => {
    const r = raw({ start: '2026-11-27T09:00:00-05:00', end: '2026-11-27T11:00:00-05:00' });
    assert.equal(checkSchedule(toItem(r, SOURCE, GEO_NC, NOW), r, NOW), 'starts more than 60 days out');
  });

  it('accepts a start inside the 60 day window', () => {
    const r = raw({ start: '2026-11-25T09:00:00-05:00', end: '2026-11-25T11:00:00-05:00' });
    assert.equal(checkSchedule(toItem(r, SOURCE, GEO_NC, NOW), r, NOW), null);
  });

  it('rejects end before start and shifts over 12 hours', () => {
    const backwards = raw({ end: '2026-10-06T08:00:00-04:00' });
    assert.equal(checkSchedule(toItem(backwards, SOURCE, GEO_NC, NOW), backwards, NOW), 'end is not after start');
    const long = raw({ end: '2026-10-06T22:00:00-04:00' });
    assert.equal(checkSchedule(toItem(long, SOURCE, GEO_NC, NOW), long, NOW), 'shift longer than 12 hours');
  });

  it('allows no start only for explicitly ongoing, flexible roles', () => {
    const ongoing = raw({ start: null, end: null, ongoing: true });
    assert.equal(checkSchedule(toItem(ongoing, SOURCE, GEO_NC, NOW), ongoing, NOW), null);
    const missing = raw({ start: null, end: null });
    assert.equal(checkSchedule(toItem(missing, SOURCE, GEO_NC, NOW), missing, NOW), 'no start time');
    const allDay = raw({ start: null, end: null, allDay: true });
    assert.equal(checkSchedule(toItem(allDay, SOURCE, GEO_NC, NOW), allDay, NOW), 'listing has a date but no shift time');
  });
});

describe('North Carolina geocode', () => {
  it('rejects an out-of-state match', () => {
    assert.match(checkNorthCarolina({ ...GEO_NC, state: 'SC', city: 'Rock Hill' }), /outside North Carolina \(SC\)/);
  });

  it('rejects no match', () => {
    assert.match(checkNorthCarolina(null), /did not geocode/);
  });

  it('parses a Census response into rounded coordinates', () => {
    const hit = parseCensusResponse({
      result: {
        addressMatches: [
          {
            matchedAddress: '1924 CAPITAL BLVD, RALEIGH, NC, 27604',
            coordinates: { x: -78.62693321, y: 35.79961234 },
            addressComponents: { state: 'NC', city: 'RALEIGH' },
          },
        ],
      },
    });
    assert.deepEqual([hit.lat, hit.lng, hit.state, hit.city], [35.7996, -78.6269, 'NC', 'Raleigh']);
    assert.equal(parseCensusResponse({ result: { addressMatches: [] } }), null);
  });
});

describe('source domain and signup link', () => {
  it('rejects a domain not in sources.json and a malformed URL', () => {
    assert.equal(checkSourceDomain('https://volunteer.example.org/other', [SOURCE]), null);
    assert.match(checkSourceDomain('https://evil.example.net/shifts', [SOURCE]), /not in sources\.json/);
    assert.match(checkSourceDomain('not a url', [SOURCE]), /not a valid URL/);
  });

  it('rejects a listing with no address after the source default is applied', () => {
    assert.equal(checkAddress(item()), null);
    assert.equal(checkAddress(item({ address: '' })), 'no address');
    const withDefault = toItem(raw({ address: '' }), { ...SOURCE, defaultAddress: '1924 Capital Boulevard, Raleigh, NC 27604' }, GEO_NC, NOW);
    assert.equal(checkAddress(withDefault), null);
  });

  it('rejects a dead link when there is no email or phone', () => {
    const noContact = item({ contactEmail: '', contactPhone: '' });
    assert.match(checkSignup(noContact, false), /no working signup link/);
    assert.equal(checkSignup(noContact, true), null);
    assert.equal(checkSignup(item({ contactEmail: '', contactPhone: '(919) 555-0100' }), false), null);
  });
});

describe('duplicates', () => {
  const manual = {
    id: 'fixture-food-bank-warehouse-sort-20261006-0900',
    name: 'Fixture Food Bank: Warehouse Sort',
    address: '1924 Capital Blvd, Raleigh, NC 27604',
    scheduleStart: '2026-10-06T09:15:00-04:00',
    source: 'manual',
  };

  it('flags a duplicate of a manual item (same name, address, start within 30 min)', () => {
    const it0 = { ...item(), id: 'some-other-id' };
    assert.equal(checkDuplicate(it0, [manual]), `duplicate of manual item ${manual.id}`);
  });

  it('does not flag a different start time or the same id (a refresh)', () => {
    assert.equal(checkDuplicate({ ...item({ start: '2026-10-06T13:00:00-04:00', end: '2026-10-06T15:00:00-04:00' }), id: 'x' }, [manual]), null);
    assert.equal(checkDuplicate({ ...item(), id: manual.id }, [manual]), null);
  });
});

describe('red flags and relevance', () => {
  it('rejects a fundraiser', () => {
    assert.equal(checkRedFlags(item({ title: 'Hunger Walk Fundraiser' }), raw()), 'fundraiser or donation-only event');
    assert.equal(checkRedFlags(item({ description: 'Join our annual gala.' }), raw()), 'fundraiser or donation-only event');
  });

  it('rejects fees, membership, licensed-only, and full shifts', () => {
    assert.equal(checkRedFlags(item({ description: 'A $25 registration fee applies.' }), raw()), 'asks for payment or fees');
    assert.equal(checkRedFlags(item(), raw({ price: 40 })), 'asks for payment or fees');
    assert.equal(checkRedFlags(item({ description: 'Members only.' }), raw()), 'requires a membership');
    assert.equal(checkRedFlags(item({ description: 'Licensed RN only.' }), raw()), 'restricted to licensed medical professionals');
    assert.match(checkRedFlags(item(), raw({ availability: 'full' })), /no open spots/);
    assert.equal(checkRedFlags(item(), raw()), null);
  });

  it('requires a mission link for type other, and LLM relevance >= 0.8', () => {
    const src = { ...SOURCE, defaultType: 'other' };
    const officeRaw = raw({ title: 'Office Filing', description: 'Help file paperwork.' });
    const office = toItem(officeRaw, src, GEO_NC, NOW);
    assert.equal(office.type, 'other');
    assert.match(checkRelevance(office, officeRaw), /no clear food, water, or health/);
    const farmRaw = raw({ title: 'Farm Morning', description: 'Harvest vegetables.' });
    assert.equal(checkRelevance(toItem(farmRaw, src, GEO_NC, NOW), farmRaw), null);
    assert.match(checkRelevance(item(), raw({ adapter: 'html-llm', relevance: 0.6 })), /below 0\.8/);
    assert.equal(checkRelevance(item(), raw({ adapter: 'html-llm', relevance: 0.9 })), null);
  });
});

describe('time zone, labels, and ids', () => {
  it('uses -04:00 in July and -05:00 in November (DST)', () => {
    const july = nyLocalToDate(2026, 7, 21, 13, 30);
    const nov = nyLocalToDate(2026, 11, 3, 13, 0);
    assert.equal(nyOffset(july), '-04:00');
    assert.equal(nyOffset(nov), '-05:00');
    assert.equal(toNyIso(july), '2026-07-21T13:30:00-04:00');
    assert.equal(toNyIso(nov), '2026-11-03T13:00:00-05:00');
    assert.equal(july.toISOString(), '2026-07-21T17:30:00.000Z');
    assert.equal(nov.toISOString(), '2026-11-03T18:00:00.000Z');
  });

  it('handles the fall-back day itself', () => {
    assert.equal(toNyIso(nyLocalToDate(2026, 11, 1, 0, 30)), '2026-11-01T00:30:00-04:00');
    assert.equal(toNyIso(nyLocalToDate(2026, 11, 1, 9, 0)), '2026-11-01T09:00:00-05:00');
  });

  it('derives timeOfDay from the New York start hour', () => {
    assert.equal(deriveTimeOfDay(new Date('2026-10-06T11:59:00-04:00')), 'morning');
    assert.equal(deriveTimeOfDay(new Date('2026-10-06T12:00:00-04:00')), 'afternoon');
    assert.equal(deriveTimeOfDay(new Date('2026-10-06T16:59:00-04:00')), 'afternoon');
    assert.equal(deriveTimeOfDay(new Date('2026-10-06T17:00:00-04:00')), 'evening');
    assert.equal(deriveTimeOfDay(new Date('2026-10-06T02:00:00Z')), 'evening');
    assert.equal(deriveTimeOfDay(null), 'flexible');
  });

  it('derives dayType from the New York calendar day', () => {
    assert.equal(deriveDayType(new Date('2026-10-06T09:00:00-04:00')), 'weekday');
    assert.equal(deriveDayType(new Date('2026-10-03T09:00:00-04:00')), 'weekend');
    assert.equal(deriveDayType(new Date('2026-10-04T01:00:00Z')), 'weekend');
    assert.equal(deriveDayType(new Date('2026-10-04T09:00:00-04:00'), new Date('2026-10-05T09:00:00-04:00')), 'both');
    assert.equal(deriveDayType(null), 'both');
  });

  it('formats the summary like the manual listings', () => {
    assert.equal(
      formatScheduleSummary(new Date('2026-07-21T13:30:00-04:00'), new Date('2026-07-21T15:30:00-04:00')),
      'Tuesday, July 21 · 1:30 PM – 3:30 PM'
    );
    assert.equal(
      formatScheduleSummary(new Date('2026-07-23T10:00:00-04:00'), new Date('2026-07-23T12:00:00-04:00')),
      'Thursday, July 23 · 10:00 AM – 12:00 PM'
    );
  });

  it('builds ids in the existing style', () => {
    assert.equal(
      makeId('Raleigh Rescue Mission', 'Pack Up Donations', 'Hargett St', new Date('2026-07-21T13:30:00-04:00')),
      'raleigh-rescue-mission-pack-up-donations-hargett-st-20260721-1330'
    );
    assert.equal(makeId('Org', 'Warehouse - Raleigh', 'Raleigh', new Date('2026-11-03T13:00:00-05:00')), 'org-warehouse-raleigh-20261103-1300');
  });
});

describe('normalization', () => {
  it('produces a schema-valid item with stable key order', () => {
    const it0 = item();
    assert.equal(PublishedItem.safeParse(it0).success, true);
    assert.deepEqual(Object.keys(it0).slice(0, 3), ['id', 'name', 'description']);
    assert.deepEqual(Object.keys(it0).slice(-3), ['source', 'sourceUrl', 'verifiedAt']);
    assert.equal(it0.address, '1924 Capital Boulevard, Raleigh, NC 27604');
    assert.equal(it0.source, 'auto');
    assert.equal(it0.contactPhone, '');
  });

  it('cleans venue-prefixed addresses and infers types', () => {
    assert.equal(cleanAddress('Grant Center, 285 Livingston St., Asheville, NC, 28801, United States'), '285 Livingston St., Asheville, NC 28801');
    assert.equal(cleanAddress('1607 Hamlin Road, Durham NC'), '1607 Hamlin Road, Durham, NC');
    assert.equal(inferType(raw({ title: 'Food Drive and Client Services' }), SOURCE), 'food-drive');
    assert.equal(inferType(raw({ title: 'Kitchen Support - Wilmington' }), SOURCE), 'meal-service');
    assert.equal(inferType(raw({ title: 'Senior Box Distribution' }), SOURCE), 'pantry');
    assert.equal(inferType(raw({ title: "Kids' Day" }), SOURCE), 'packing');
    assert.equal(isScheduleText('Monday – Friday from 9:00 a.m. to 11:00 a.m.'), true);
    assert.equal(cleanRole('Samaritan Ministries Monday – Friday from 9:00 a.m. to 11:00 a.m.', 'Samaritan Ministries').role, '');
    const meal = toItem(
      raw({
        title: 'Samaritan Ministries Monday – Friday from 9:00 a.m. to 11:00 a.m.',
        role: 'Dinner Shift',
        description: 'Monday – Friday from 9:00 a.m. to 11:00 a.m.',
        notes: 'Monday – Friday from 9:00 a.m. to 11:00 a.m.',
        typeHint: 'other',
        seriesId: 'samaritan-dinner',
        recurrenceSummary: 'Every weekday · 9-11 AM',
      }),
      { ...SOURCE, orgName: 'Samaritan Ministries', defaultType: 'food-drive' },
      GEO_NC,
      NOW
    );
    assert.equal(meal.name, 'Samaritan Ministries: Dinner Shift');
    assert.equal(meal.description, '');
    assert.equal(meal.notes, '');
    assert.equal(meal.type, 'meal-service');
    assert.equal(meal.seriesId, 'samaritan-dinner');
    assert.equal(meal.recurrenceSummary, 'Every weekday · 9-11 AM');
    assert.equal(
      inferType(
        raw({ title: 'Grocery Store Pickup', description: 'Pick up donations from grocery stores.', typeHint: 'other' }),
        { ...SOURCE, defaultType: 'food-drive' }
      ),
      'delivery'
    );
  });

  it('passes the full validator for a good listing', () => {
    const it0 = item();
    assert.equal(validateOpportunity(it0, raw(), { sources: [SOURCE], now: NOW, geo: GEO_NC, linkOk: true, existing: [] }), null);
  });
});

describe('robots.txt', () => {
  it('uses our group when named, else *, with longest match', () => {
    const txt = 'User-agent: *\nDisallow: /private/\nAllow: /private/ok\n\nUser-agent: SemrushBot\nDisallow: /\n';
    const g = parseRobots(txt);
    assert.equal(robotsAllows(g, '/acts/webreg/eventdetail.php?event_id=1'), true);
    assert.equal(robotsAllows(g, '/private/x'), false);
    assert.equal(robotsAllows(g, '/private/ok'), true);
    const mine = parseRobots('User-agent: *\nDisallow:\n\nUser-agent: ProvideNC-VolunteerBot\nDisallow: /need/\nCrawl-delay: 5\n');
    assert.equal(robotsAllows(mine, '/need/detail/'), false);
    assert.equal(mine.crawlDelay, 5);
  });
});
