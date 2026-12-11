// Daily per-agent login / break summary and the 8h-login / 1h-break shift check.
//
// Business rules (confirmed 11 Dec 2026):
//   - One session = one workday. An overnight session (e.g. 10 PM -> 6 AM) belongs entirely to
//     the day it started on (attendance_date), never split across two days.
//   - Login hours EXCLUDE break time:  login = (clock_out - clock_in) - total break time.
//   - Shift met  =  login hours >= 8h  AND  total break <= 1h  (exactly 1h of break is OK).
//   - Missed clock-out: a session with no clock-out that has been open for 15h or more (the same
//     cap the system uses to auto-close sessions), or has status 'missing', is flagged
//     MISSED_CLOCK_OUT and gets NO login hours / compliance verdict (we do not guess an end time).
//     A shorter open session is IN_PROGRESS. This matters for night shifts, which are still
//     legitimately open after midnight and must not be flagged just because the date rolled over.
//   - Invalid session (clock-out before clock-in, or unreadable times) -> INVALID_SESSION, no hours.
//   - Duplicate break rows (identical start+end) are counted once. A break with no end is "open":
//     counted in the number of breaks, contributes 0 minutes, and is noted in remarks.
// Pure functions only (no DB) so they are unit-testable.

const REQUIRED_LOGIN_MINUTES = 8 * 60;
const MAX_BREAK_MINUTES = 60;
const MISSED_CLOCK_OUT_AFTER_MS = 15 * 60 * 60 * 1000; // matches MISSING_CLOCKOUT_THRESHOLD_MS in attendanceController

const STATUS = {
    COMPLIANT: 'compliant',
    NON_COMPLIANT: 'non_compliant',
    MISSED_CLOCK_OUT: 'missed_clock_out',
    IN_PROGRESS: 'in_progress',
    INVALID_SESSION: 'invalid_session',
    NO_SESSION: 'no_session',
};

const toMs = (v) => {
    if (!v) return null;
    const ms = new Date(v).getTime();
    return Number.isNaN(ms) ? null : ms;
};

// Collapse duplicate rows and total up the day's breaks.
const summarizeBreaks = (breaks = []) => {
    const seen = new Set();
    let minutes = 0;
    let count = 0;
    let openBreaks = 0;
    for (const b of breaks) {
        const start = toMs(b.break_start);
        const end = toMs(b.break_end);
        const key = `${b.break_start || ''}|${b.break_end || ''}`;
        if (seen.has(key)) continue; // duplicate row
        seen.add(key);
        if (start === null) continue; // unusable row
        count++;
        if (end === null) { openBreaks++; continue; }
        if (end < start) continue; // invalid break: counted, but no negative time
        minutes += Math.round((end - start) / 60000);
    }
    return { count, minutes, openBreaks };
};

const fmt = (min) => {
    const h = Math.floor(min / 60);
    const m = Math.round(min % 60);
    return `${h}h ${m}m`;
};

/**
 * @param {object|null} attendance  row: { clock_in, clock_out, status, attendance_date }
 * @param {object[]}    breaks      rows: { break_start, break_end }
 * @param {number}      nowMs       current time in ms (Date.now()), to tell "in progress" from "missed"
 */
const summarizeDay = (attendance, breaks, nowMs = Date.now()) => {
    const b = summarizeBreaks(breaks);
    const base = {
        break_count: b.count,
        total_break_minutes: b.minutes,
        login_minutes: null,
        break_ok: b.minutes <= MAX_BREAK_MINUTES,
        login_ok: null,
        status: STATUS.NO_SESSION,
        remarks: [],
    };
    if (b.openBreaks > 0) base.remarks.push(`${b.openBreaks} break(s) not ended`);

    if (!attendance || !attendance.clock_in) return base;

    const inMs = toMs(attendance.clock_in);
    if (inMs === null) {
        return { ...base, status: STATUS.INVALID_SESSION, break_ok: null, remarks: [...base.remarks, 'Unreadable clock-in time'] };
    }

    const hasOut = !!attendance.clock_out;
    if (!hasOut) {
        const missed = attendance.status === 'missing' || (nowMs - inMs) >= MISSED_CLOCK_OUT_AFTER_MS;
        return {
            ...base,
            break_ok: null, // no verdict without a clock-out
            status: missed ? STATUS.MISSED_CLOCK_OUT : STATUS.IN_PROGRESS,
            remarks: [...base.remarks, missed ? 'Missed clock-out' : 'Session still open'],
        };
    }

    const outMs = toMs(attendance.clock_out);
    if (outMs === null || outMs < inMs) {
        return { ...base, status: STATUS.INVALID_SESSION, break_ok: null, remarks: [...base.remarks, 'Clock-out is before clock-in or unreadable'] };
    }

    const sessionMinutes = Math.round((outMs - inMs) / 60000);
    const login = Math.max(0, sessionMinutes - b.minutes);
    const loginOk = login >= REQUIRED_LOGIN_MINUTES;
    const breakOk = b.minutes <= MAX_BREAK_MINUTES;
    const remarks = [...base.remarks];
    if (!loginOk) remarks.push(`Login ${fmt(login)} is under 8h`);
    if (!breakOk) remarks.push(`Break ${fmt(b.minutes)} is over 1h`);

    return {
        ...base,
        login_minutes: login,
        login_ok: loginOk,
        break_ok: breakOk,
        status: loginOk && breakOk ? STATUS.COMPLIANT : STATUS.NON_COMPLIANT,
        remarks,
    };
};

module.exports = { summarizeDay, summarizeBreaks, STATUS, REQUIRED_LOGIN_MINUTES, MAX_BREAK_MINUTES };
