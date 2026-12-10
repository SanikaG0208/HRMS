const test = require('node:test');
const assert = require('node:assert/strict');
const { computeAttendanceRate, countWorkingDays } = require('../utils/attendanceRate');

const range = (dates) => dates.map(([date, isWeekend]) => ({ date, isWeekend: !!isWeekend }));

test('half day counts as 0.5', () => {
  assert.equal(computeAttendanceRate({ present: 3, halfDay: 2 }, 5), 80);
});

test('paid leave counts as a full day', () => {
  assert.equal(computeAttendanceRate({ present: 2, paidLeave: 1 }, 4), 75);
});

test('zero or missing denominator returns 0, not NaN/Infinity', () => {
  assert.equal(computeAttendanceRate({ present: 1 }, 0), 0);
  assert.equal(computeAttendanceRate({ present: 1 }, undefined), 0);
});

test('rate rounds to one decimal', () => {
  assert.equal(computeAttendanceRate({ present: 1 }, 21), 4.8);
});

test('countWorkingDays excludes weekends and holidays', () => {
  const r = range([['2026-12-07'], ['2026-12-08'], ['2026-12-09'], ['2026-12-12', true], ['2026-12-13', true]]);
  assert.equal(countWorkingDays(r), 3);
  assert.equal(countWorkingDays(r, d => d === '2026-12-08'), 2);
});

test('excluding a holiday raises the rate vs. keeping it in the denominator', () => {
  const r = range([['2026-12-07'], ['2026-12-08'], ['2026-12-09'], ['2026-12-10']]);
  const withHoliday = computeAttendanceRate({ present: 3 }, countWorkingDays(r));
  const without = computeAttendanceRate({ present: 3 }, countWorkingDays(r, d => d === '2026-12-10'));
  assert.equal(withHoliday, 75);
  assert.equal(without, 100);
});

test('people still clocked in today count as present (day in progress)', () => {
  // 26 members: 2 on paid leave, 23 still working, 1 absent -> 25/26
  assert.equal(computeAttendanceRate({ paidLeave: 2, working: 23 }, 26), 96.2);
  // without the working credit it is the old misleading 7.7%
  assert.equal(computeAttendanceRate({ paidLeave: 2 }, 26), 7.7);
});
