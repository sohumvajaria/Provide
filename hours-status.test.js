const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { describeHours, parseHours } = require('./hours-status.js');

const wedMorning = new Date('2026-10-07T10:00:00-04:00');
const wedEvening = new Date('2026-10-07T18:00:00-04:00');
const satMay = new Date('2026-05-02T09:00:00-04:00');
const wedMay = new Date('2026-05-06T10:00:00-04:00');
const satJan = new Date('2026-01-10T09:00:00-05:00');
const tueEarly = new Date('2026-10-06T07:00:00-04:00');

describe('hours status', () => {
  const cases = [
    ['Mon-Fri 8am-5pm', wedMorning, 'Open now · closes 5 PM'],
    ['Mon–Fri 8am–5pm', wedEvening, 'Closed · opens Thursday 8 AM'],
    ['Mo-Fr 08:00-17:00', wedMorning, 'Open now · closes 5 PM'],
    ['Mo-Fr 09:00-17:00', wedMorning, 'Open now · closes 5 PM'],
    ['Mo-Fr 08:30-17:00', wedMorning, 'Open now · closes 5 PM'],
    ['Mo-Fr 09:00-16:30', wedMorning, 'Open now · closes 4:30 PM'],
    ['Mo-Sa 09:00-17:00', wedMorning, 'Open now · closes 5 PM'],
    ['Mo-Su 08:00-17:00', wedMorning, 'Open now · closes 5 PM'],
    ['Sa 08:00-12:00', wedMorning, 'Closed · opens Saturday 8 AM'],
    ['Mo-Fr 09:00-17:00; Sa 09:00-12:00', wedMorning, 'Open now · closes 5 PM'],
    ['Mo-Sa 10:00-17:00; Su 12:00-17:00', wedMorning, 'Open now · closes 5 PM'],
    ['Tu-Sa 09:00-17:00', wedMorning, 'Open now · closes 5 PM'],
    ['Mo-Fr 08:00-17:00; PH off', wedMorning, 'Open now · closes 5 PM'],
    ['Mo-Fr 07:00-17:00; Sa 08:00-12:00', wedEvening, 'Closed · opens Thursday 7 AM'],
    ['09:00-17:00', wedMorning, 'Open now · closes 5 PM'],
    ['24 hours', wedEvening, 'Open now · open 24 hours'],
    ['24/7', wedEvening, 'Open now · open 24 hours'],
    ['Tue/Fri 6am-7pm, Sat 6am-3pm', tueEarly, 'Open now · closes 7 PM'],
    ['Saturdays 8am-12:30pm (Apr-Dec)', satMay, 'Open now · closes 12:30 PM'],
    ['Saturdays 8am-12:30pm (Apr-Dec)', wedMay, 'Closed · opens Saturday 8 AM'],
    ['Saturdays 8am-12:30pm (Apr-Dec)', satJan, 'Closed for the season · back in April'],
    ['Varies', wedMorning, 'Hours vary - call ahead'],
    ['Call ahead', wedMorning, 'Hours vary - call ahead'],
    ['sunrise-sunset', wedMorning, 'Hours vary - call ahead'],
    ['Sat 09:00-10:00 2nd and 4th Saturdays', satMay, 'Hours vary - call ahead'],
    ['unknown "Open for self-guided tours depending on staff availability."', wedMorning, 'Hours vary - call ahead'],
    ['', wedMorning, 'Hours vary - call ahead'],
  ];

  for (const [raw, now, label] of cases) {
    it(`reads ${raw || '(empty)'}`, () => {
      assert.equal(describeHours(raw, now).label, label);
    });
  }

  it('does not invent a weekly rule from an ordinal Saturday', () => {
    assert.equal(parseHours('Sat 09:00-10:00 2nd and 4th Saturdays').kind, 'unknown');
  });
});
