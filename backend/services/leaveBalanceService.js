// services/leaveBalanceService.js
// Read-only, always-fresh paid-leave balance. `leave_balance.current_balance` is only a cache
// that is rewritten when someone opens their balance page, so it can be a month stale (2 days
// per month) — validation checks (apply leave, mark Paid Leave) must not trust it.
// Same formula as leaveController.getLeaveBalance:
//   available = accrued(this year) + manual adjustments − approved used − pending   (0 during probation)
const supabase = require('../config/supabase');
const {
    calculateCurrentYearAccruedLeaves, calculateFullYearAccruedLeaves, isProbationComplete,
    CARRY_FORWARD_FROM_YEAR,
} = require('../config/leavePolicy');

const PAID = (l) => !['Unpaid', 'Comp-Off', 'Birthday'].includes(l.leave_type);
const missing = (e) => /does not exist|schema cache/i.test(e?.message || '');

const dayRange = (start, end) => {
    const out = [];
    const last = new Date(`${String(end || start).slice(0, 10)}T00:00:00Z`);
    for (let d = new Date(`${String(start).slice(0, 10)}T00:00:00Z`); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
        out.push(d.toISOString().slice(0, 10));
    }
    return out;
};

/**
 * Paid-leave days marked directly on the Attendance Calendar, per employee, for one year.
 * Approving a paid leave request ALSO writes a `paid_leave` attendance row for each day
 * (services/leaveAttendanceSync.js), so counting every such row on top of the approved
 * `leaves` rows counts each approved leave twice (B2B260520: 6 days used showed as 12).
 * Only rows on days NOT covered by an approved paid leave request are "calendar-only".
 * Returns { [employee_id]: days }. Pass employee_id to limit to one employee.
 */
async function getCalendarOnlyPaidLeaveCounts(year, employee_id = null) {
    let attQ = supabase.from('attendance').select('employee_id, attendance_date')
        .eq('attendance_type', 'paid_leave')
        .gte('attendance_date', `${year}-01-01`).lte('attendance_date', `${year}-12-31`);
    let leaveQ = supabase.from('leaves').select('employee_id, start_date, end_date, leave_type')
        .eq('status', 'approved').lte('start_date', `${year}-12-31`).gte('end_date', `${year}-01-01`);
    if (employee_id) { attQ = attQ.eq('employee_id', employee_id); leaveQ = leaveQ.eq('employee_id', employee_id); }
    const [attRes, leaveRes] = await Promise.all([attQ, leaveQ]);
    if (attRes.error) {
        if (missing(attRes.error)) return {};
        throw attRes.error;
    }
    if (leaveRes.error) throw leaveRes.error;

    const covered = {};   // employee_id -> Set of dates already covered by an approved paid leave
    (leaveRes.data || []).filter(PAID).forEach(l => {
        (covered[l.employee_id] ||= new Set());
        dayRange(l.start_date, l.end_date).forEach(d => covered[l.employee_id].add(d));
    });
    const counts = {};
    (attRes.data || []).forEach(r => {
        const date = String(r.attendance_date).slice(0, 10);
        if (covered[r.employee_id]?.has(date)) return;
        counts[r.employee_id] = (counts[r.employee_id] || 0) + 1;
    });
    return counts;
}

/**
 * Unused paid leaves carried into `year` from the year before, as { [employee_id]: days }.
 * Nothing carries into 2026 or earlier (that is how balances behaved before). From 2027 the
 * whole unused balance of the previous year carries over, uncapped:
 *   closing(Y) = full-year accrual + carry-in(Y) + manual adjustments − approved used
 * (0 if the employee had not finished probation by 31 Dec of Y). Pass employee_id to limit
 * the query to one employee.
 */
async function getCarryForwardTotals(year, employee_id = null) {
    const prev = year - 1;
    if (prev < CARRY_FORWARD_FROM_YEAR) return {};

    let empQ = supabase.from('employees').select('employee_id, joining_date');
    empQ = employee_id ? empQ.eq('employee_id', employee_id) : empQ.eq('is_active', true);
    let leaveQ = supabase.from('leaves').select('employee_id, days_count, leave_type')
        .eq('status', 'approved')
        .gte('start_date', `${prev}-01-01`).lte('start_date', `${prev}-12-31`);
    let adjQ = supabase.from('leave_balance_adjustments').select('employee_id, adjustment_days')
        .eq('leave_category', 'paid').eq('leave_year', prev);
    if (employee_id) { leaveQ = leaveQ.eq('employee_id', employee_id); adjQ = adjQ.eq('employee_id', employee_id); }

    const [empRes, leaveRes, adjRes, calendarOnly, carryIn] = await Promise.all([
        empQ, leaveQ, adjQ,
        getCalendarOnlyPaidLeaveCounts(prev, employee_id),
        getCarryForwardTotals(prev, employee_id),
    ]);
    if (empRes.error) throw empRes.error;
    if (leaveRes.error) throw leaveRes.error;
    if (adjRes.error && !missing(adjRes.error)) throw adjRes.error;

    const used = {}, adjust = {};
    (leaveRes.data || []).filter(PAID).forEach(l => {
        used[l.employee_id] = (used[l.employee_id] || 0) + (parseFloat(l.days_count) || 0);
    });
    (adjRes.data || []).forEach(a => {
        adjust[a.employee_id] = (adjust[a.employee_id] || 0) + (parseFloat(a.adjustment_days) || 0);
    });

    const yearEnd = new Date(prev, 11, 31);
    const totals = {};
    (empRes.data || []).forEach(emp => {
        if (!emp.joining_date) return;
        const join = new Date(emp.joining_date);
        if (!isProbationComplete(join, yearEnd)) return;
        const closing = calculateFullYearAccruedLeaves(join, prev) + (carryIn[emp.employee_id] || 0)
            + (adjust[emp.employee_id] || 0) - (used[emp.employee_id] || 0) - (calendarOnly[emp.employee_id] || 0);
        totals[emp.employee_id] = Math.max(0, closing);
    });
    return totals;
}

async function getPaidLeaveBalance(employee_id, today = new Date()) {
    const year = today.getFullYear();
    const { data: emp, error: empErr } = await supabase
        .from('employees').select('joining_date').eq('employee_id', employee_id).single();
    if (empErr) throw empErr;

    const carryForward = (await getCarryForwardTotals(year, employee_id))[employee_id] || 0;
    const range = [`${year}-01-01`, `${year}-12-31`];
    const [leavesRes, attRes, adjRes] = await Promise.all([
        supabase.from('leaves').select('days_count, leave_type, status')
            .eq('employee_id', employee_id).in('status', ['approved', 'pending'])
            .gte('start_date', range[0]).lte('start_date', range[1]),
        getCalendarOnlyPaidLeaveCounts(year, employee_id),
        supabase.from('leave_balance_adjustments').select('adjustment_days')
            .eq('employee_id', employee_id).eq('leave_category', 'paid').eq('leave_year', year),
    ]);
    if (leavesRes.error) throw leavesRes.error;
    if (adjRes.error && !missing(adjRes.error)) throw adjRes.error;

    const sum = (rows) => rows.reduce((s, l) => s + (parseFloat(l.days_count) || 0), 0);
    const leaves = (leavesRes.data || []).filter(PAID);
    const used = sum(leaves.filter(l => l.status === 'approved')) + (attRes[employee_id] || 0);
    const pending = sum(leaves.filter(l => l.status === 'pending'));
    const adjustment = (adjRes.data || []).reduce((s, a) => s + (parseFloat(a.adjustment_days) || 0), 0);
    const accrued = calculateCurrentYearAccruedLeaves(new Date(emp.joining_date), today);
    const eligible = isProbationComplete(new Date(emp.joining_date), today);
    const available = eligible ? Math.max(0, accrued + carryForward + adjustment - used - pending) : 0;
    return { accrued, carryForward, used, pending, adjustment, available, eligible };
}

module.exports = { getPaidLeaveBalance, getCalendarOnlyPaidLeaveCounts, getCarryForwardTotals };
