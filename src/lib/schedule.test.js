import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  inferRruleFromDates,
  isActiveOn,
  isCurrentlyAvailable,
  isInSeason,
  isWithinServingWindow,
  nextOccurrence,
  parseSchedule,
} from './schedule.js';

/**
 * @param {number} year
 * @param {number} month 1-based
 * @param {number} day
 * @returns {Date}
 */
function utcDay(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day, 16, 0, 0)); // ~noon ET
}

describe('parseSchedule', () => {
  it('parses 2nd Saturday of every month with a time range', () => {
    const s = parseSchedule(
      '2nd Saturday of every month, 9:00 AM - 11:00 AM'
    );
    assert.ok(s);
    assert.equal(s.rrule, 'FREQ=MONTHLY;BYDAY=2SA');
    assert.equal(s.startTime, '09:00');
    assert.equal(s.endTime, '11:00');
    assert.equal(s.timezone, 'America/New_York');
    assert.equal(s.raw, '2nd Saturday of every month, 9:00 AM - 11:00 AM');
  });

  it('parses Every Tuesday 10am-12pm', () => {
    const s = parseSchedule('Every Tuesday 10am-12pm');
    assert.ok(s);
    assert.equal(s.rrule, 'FREQ=WEEKLY;BYDAY=TU');
    assert.equal(s.startTime, '10:00');
    assert.equal(s.endTime, '12:00');
  });

  it('parses 1st and 3rd Thursday, 1-3pm', () => {
    const s = parseSchedule('1st and 3rd Thursday, 1-3pm');
    assert.ok(s);
    assert.equal(s.rrule, 'FREQ=MONTHLY;BYDAY=1TH,3TH');
    assert.equal(s.startTime, '13:00');
    assert.equal(s.endTime, '15:00');
  });

  it('parses Last Friday of the month, 9-11', () => {
    const s = parseSchedule('Last Friday of the month, 9-11');
    assert.ok(s);
    assert.equal(s.rrule, 'FREQ=MONTHLY;BYDAY=-1FR');
    assert.equal(s.startTime, '09:00');
    assert.equal(s.endTime, '11:00');
  });

  it('parses Food Shuttle mobile shorthand 4th Saturdays, 8:00am', () => {
    const s = parseSchedule('4th Saturdays, 8:00am');
    assert.ok(s);
    assert.equal(s.rrule, 'FREQ=MONTHLY;BYDAY=4SA');
    assert.equal(s.startTime, '08:00');
    assert.equal(s.endTime, null);
  });

  it('returns null for unparseable text and does not invent a rule', () => {
    assert.equal(parseSchedule('By appointment'), null);
    assert.equal(parseSchedule('Call for appointment'), null);
    assert.equal(
      parseSchedule(
        '1st and 3rd Saturday 10:00am-12pm\n2nd and 4th Thursdays 3:30pm-5:30pm'
      ),
      null
    );
    assert.equal(
      parseSchedule(
        '2nd and 4th Saturdays, 10:00am-11:00am. November and December: 1st and 3rd Saturdays.'
      ),
      null
    );
  });
});

describe('isActiveOn', () => {
  it('2nd Saturday is active only on the correct Saturday', () => {
    const site = {
      schedule: parseSchedule(
        '2nd Saturday of every month, 9:00 AM - 11:00 AM'
      ),
    };
    assert.ok(site.schedule);

    // July 2026: 1st Sat=4, 2nd Sat=11, 3rd Sat=18
    assert.equal(isActiveOn(site, utcDay(2026, 7, 11)), true);
    assert.equal(isActiveOn(site, utcDay(2026, 7, 4)), false);
    assert.equal(isActiveOn(site, utcDay(2026, 7, 18)), false);
    assert.equal(isActiveOn(site, utcDay(2026, 7, 10)), false); // Friday
    assert.equal(isActiveOn(site, utcDay(2026, 7, 13)), false); // Monday
  });

  it('Every Tuesday is active on every Tuesday', () => {
    const site = {
      schedule: parseSchedule('Every Tuesday 10am-12pm'),
    };
    assert.ok(site.schedule);
    assert.equal(isActiveOn(site, utcDay(2026, 7, 14)), true); // Tue
    assert.equal(isActiveOn(site, utcDay(2026, 7, 21)), true);
    assert.equal(isActiveOn(site, utcDay(2026, 7, 15)), false); // Wed
    assert.equal(isActiveOn(site, utcDay(2026, 7, 13)), false); // Mon
  });
});

describe('nextOccurrence', () => {
  it('returns the right next date from a given day', () => {
    const site = {
      schedule: parseSchedule(
        '2nd Saturday of every month, 9:00 AM - 11:00 AM'
      ),
    };
    assert.ok(site.schedule);

    // From Fri Jul 10 2026 -> next is Sat Jul 11
    const next = nextOccurrence(site, utcDay(2026, 7, 10));
    assert.ok(next);
    assert.equal(next.getUTCFullYear(), 2026);
    assert.equal(next.getUTCMonth() + 1, 7);
    assert.equal(next.getUTCDate(), 11);

    // From the active day itself -> following month 2nd Saturday (Aug 8 2026)
    const next2 = nextOccurrence(site, utcDay(2026, 7, 11));
    assert.ok(next2);
    assert.equal(next2.getUTCFullYear(), 2026);
    assert.equal(next2.getUTCMonth() + 1, 8);
    assert.equal(next2.getUTCDate(), 8);
  });
});

describe('inferRruleFromDates', () => {
  it('infers monthly 2nd Saturday from real dates', () => {
    const r = inferRruleFromDates([
      '2026-07-11',
      '2026-08-08',
      '2026-09-12',
    ]);
    assert.equal(r, 'FREQ=MONTHLY;BYDAY=2SA');
  });

  it('infers weekly Tuesday from consecutive Tuesdays', () => {
    const r = inferRruleFromDates([
      '2026-07-14',
      '2026-07-21',
      '2026-07-28',
    ]);
    assert.equal(r, 'FREQ=WEEKLY;BYDAY=TU');
  });

  it('returns null for unclean patterns', () => {
    assert.equal(
      inferRruleFromDates(['2026-07-11', '2026-07-18', '2026-08-08']),
      null
    );
  });
});

describe('isInSeason', () => {
  it('null season is always in season', () => {
    assert.equal(isInSeason({ season: null }, utcDay(2026, 1, 15)), true);
    assert.equal(isInSeason({ season: null }, utcDay(2026, 7, 15)), true);
  });

  it('summer is June-August only', () => {
    const site = { season: 'summer' };
    assert.equal(isInSeason(site, utcDay(2026, 6, 1)), true);
    assert.equal(isInSeason(site, utcDay(2026, 8, 31)), true);
    assert.equal(isInSeason(site, utcDay(2026, 1, 15)), false);
    assert.equal(isInSeason(site, utcDay(2026, 9, 1)), false);
  });

  it('school_year excludes summer months', () => {
    const site = { season: 'school_year' };
    assert.equal(isInSeason(site, utcDay(2026, 1, 15)), true);
    assert.equal(isInSeason(site, utcDay(2026, 9, 1)), true);
    assert.equal(isInSeason(site, utcDay(2026, 7, 4)), false);
  });

  it('CEP school_year: inactive in summer July 14, active Oct 15', () => {
    const cepSite = {
      season: 'school_year',
      category: 'free_meals_under_18',
      cepStatus: true,
    };
    assert.equal(
      isInSeason(cepSite, utcDay(2026, 7, 14)),
      false,
      '2026-07-14 is summer break'
    );
    assert.equal(
      isInSeason(cepSite, utcDay(2026, 10, 15)),
      true,
      '2026-10-15 is school year'
    );
  });

  it('summer sites hidden during school year Oct 15', () => {
    const summerSite = { season: 'summer' };
    assert.equal(isInSeason(summerSite, utcDay(2026, 7, 14)), true);
    assert.equal(isInSeason(summerSite, utcDay(2026, 10, 15)), false);
  });
});

describe('isWithinServingWindow', () => {
  it('site 2026-06-22..2026-07-30 active Jul 14, inactive Aug 15', () => {
    const site = {
      season: 'summer',
      windowStart: '2026-06-22',
      windowEnd: '2026-07-30',
    };
    assert.equal(
      isWithinServingWindow(site, utcDay(2026, 7, 14)),
      true
    );
    assert.equal(
      isWithinServingWindow(site, utcDay(2026, 8, 15)),
      false
    );
  });

  it('isCurrentlyAvailable requires season and window', () => {
    const site = {
      season: 'summer',
      windowStart: '2026-06-22',
      windowEnd: '2026-07-30',
    };
    assert.equal(isCurrentlyAvailable(site, utcDay(2026, 7, 14)), true);
    assert.equal(isCurrentlyAvailable(site, utcDay(2026, 8, 15)), false);
    assert.equal(isCurrentlyAvailable(site, utcDay(2026, 10, 15)), false);
  });
});
