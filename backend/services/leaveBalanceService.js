// services/leaveBalanceService.js
// Read-only, always-fresh paid-leave balance. `leave_balance.current_balance` is only a cache
// that is rewritten when someone opens their balance page, so it can be a month stale (2 days
// per month) — validation checks (apply leave, mark Paid Leave) must not trust it.
// Same formula as leaveController.getLeaveBalance:
//   available = accrued(this year) + manual adjustments − approved used − pending   (0 during probation)
const supabase = require('../config/supabase');
const { calculateCurrentYearAccruedLeaves, isProbationComplete } = require('../config/leavePolicy');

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

async function getPaidLeaveBalance(employee_id, today = new Date()) {
    const year = today.getFullYear();
    const { data: emp, error: empErr } = await supabase
        .from('employees').select('joining_date').eq('employee_id', employee_id).single();
    if (empErr) throw empErr;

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
    const available = eligible ? Math.max(0, accrued + adjustment - used - pending) : 0;
    return { accrued, used, pending, adjustment, available, eligible };
}

module.exports = { getPaidLeaveBalance, getCalendarOnlyPaidLeaveCounts };
