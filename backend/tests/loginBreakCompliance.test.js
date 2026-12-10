const test = require('node:test');
const assert = require('node:assert/strict');
const { summarizeDay, summarizeBreaks, STATUS } = require('../utils/loginBreakCompliance');

const H = 3600 * 1000;
const T0 = new Date('2026-12-10T12:57:00Z').getTime(); // a 6:27 PM IST clock-in
const att = (inT, outT, extra = {}) => ({ attendance_date: '2026-12-10', clock_in: inT, clock_out: outT, ...extra });
const brk = (s, e) => ({ break_start: s, break_end: e });

test('9h session with 1h break = exactly 8h login, 1h break -> compliant (1h break is OK)', () => {
  const r = summarizeDay(
    att('2026-12-10T04:00:00Z', '2026-12-10T13:00:00Z'),
    [brk('2026-12-10T08:00:00Z', '2026-12-10T09:00:00Z')], T0);
  assert.equal(r.login_minutes, 480);
  assert.equal(r.total_break_minutes, 60);
  assert.equal(r.status, STATUS.COMPLIANT);
});

test('break time is excluded from login hours', () => {
  const r = summarizeDay(
    att('2026-12-10T04:00:00Z', '2026-12-10T12:30:00Z'), // 8.5h session
    [brk('2026-12-10T08:00:00Z', '2026-12-10T08:45:00Z')], T0); // 45m break
  assert.equal(r.login_minutes, 465); // 7h45m
  assert.equal(r.login_ok, false);
  assert.equal(r.status, STATUS.NON_COMPLIANT);
});

test('break over 1h fails the break check even if login is enough', () => {
  const r = summarizeDay(
    att('2026-12-10T04:00:00Z', '2026-12-10T14:30:00Z'), // 10.5h
    [brk('2026-12-10T08:00:00Z', '2026-12-10T09:01:00Z')], T0); // 61m
  assert.equal(r.login_ok, true);
  assert.equal(r.break_ok, false);
  assert.equal(r.status, STATUS.NON_COMPLIANT);
});

test('overnight 10 PM -> 6 AM is a single day with 8h session', () => {
  const r = summarizeDay(
    att('2026-12-10T16:30:00Z', '2026-12-11T00:30:00Z'), // 22:00 -> 06:00 IST
    [], T0);
  assert.equal(r.login_minutes, 480);
  assert.equal(r.status, STATUS.COMPLIANT);
});

test('no clock-out after 15h or more -> missed clock-out, no hours or verdict', () => {
  const r = summarizeDay(att('2026-12-10T04:00:00Z', null), [], new Date('2026-12-10T04:00:00Z').getTime() + 15 * H);
  assert.equal(r.status, STATUS.MISSED_CLOCK_OUT);
  assert.equal(r.login_minutes, null);
  assert.equal(r.break_ok, null);
});

test("status 'missing' is a missed clock-out even before 15h", () => {
  const r = summarizeDay({ attendance_date: '2026-12-10', clock_in: '2026-12-10T04:00:00Z', clock_out: null, status: 'missing' }, [], new Date('2026-12-10T05:00:00Z').getTime());
  assert.equal(r.status, STATUS.MISSED_CLOCK_OUT);
});

test('open session under 15h is in progress even after midnight (night shift), not missed', () => {
  const r = summarizeDay({ attendance_date: '2026-12-10', clock_in: new Date(T0).toISOString(), clock_out: null }, [], T0 + 6 * H); // about 12:57 AM next day
  assert.equal(r.status, STATUS.IN_PROGRESS);
});

test('clock-out before clock-in is an invalid session', () => {
  const r = summarizeDay(att('2026-12-10T10:00:00Z', '2026-12-10T08:00:00Z'), [], T0);
  assert.equal(r.status, STATUS.INVALID_SESSION);
  assert.equal(r.login_minutes, null);
});

test('duplicate break rows are counted once', () => {
  const dup = brk('2026-12-10T08:00:00Z', '2026-12-10T08:30:00Z');
  const s = summarizeBreaks([dup, { ...dup }]);
  assert.equal(s.count, 1);
  assert.equal(s.minutes, 30);
});

test('open break counts in number of breaks but adds no minutes, and is noted', () => {
  const r = summarizeDay(
    att('2026-12-10T04:00:00Z', '2026-12-10T13:00:00Z'),
    [brk('2026-12-10T08:00:00Z', '2026-12-10T08:20:00Z'), brk('2026-12-10T10:00:00Z', null)], T0);
  assert.equal(r.break_count, 2);
  assert.equal(r.total_break_minutes, 20);
  assert.ok(r.remarks.some(x => /not ended/.test(x)));
});

test('breaks only (no attendance row) -> no session, no verdict', () => {
  const r = summarizeDay(null, [brk('2026-12-10T08:00:00Z', '2026-12-10T08:10:00Z')], T0);
  assert.equal(r.status, STATUS.NO_SESSION);
  assert.equal(r.break_count, 1);
});
