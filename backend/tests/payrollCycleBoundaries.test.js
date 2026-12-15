const test = require('node:test');
const assert = require('node:assert/strict');
const { getCycleDates, CYCLE_START_DAY, CYCLE_END_DAY } = require('../config/payrollCycle');

test('cycle runs 25th to 24th', () => {
  assert.equal(CYCLE_START_DAY, 25);
  assert.equal(CYCLE_END_DAY, 24);
});

test('December 2026 cycle is 25 Nov to 24 Dec (labelled by its end month)', () => {
  const c = getCycleDates(12, 2026);
  assert.equal(c.startDateStr, '2026-11-25');
  assert.equal(c.endDateStr, '2026-12-24');
  assert.equal(c.endMonth, 12);
});

test('boundary dates: the 24th belongs to this cycle, the 25th starts the next', () => {
  const dec = getCycleDates(12, 2026);
  const jan = getCycleDates(1, 2027);
  assert.ok('2026-12-24' >= dec.startDateStr && '2026-12-24' <= dec.endDateStr);
  assert.ok('2026-12-25' > dec.endDateStr);
  assert.equal(jan.startDateStr, '2026-12-25');
  assert.equal(jan.endDateStr, '2027-01-24');
});

test('February (non-leap and leap) ends on the 24th, so no month-length edge cases', () => {
  assert.equal(getCycleDates(2, 2027).endDateStr, '2027-02-24');
  assert.equal(getCycleDates(2, 2028).endDateStr, '2028-02-24');
  assert.equal(getCycleDates(3, 2028).startDateStr, '2028-02-25');
});
