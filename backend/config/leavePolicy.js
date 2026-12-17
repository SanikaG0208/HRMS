// Single source of truth for paid-leave eligibility/accrual policy.
// Any change to these numbers should only ever need to happen here.

const PAID_LEAVE_ELIGIBILITY_MONTHS = 3;
const MONTHLY_ACCRUAL_RATE = 2;
const COMP_OFF_EXPIRY_DAYS = 90;

// Leave types that draw from the pooled accrual balance (gated by eligibility, deducted on approval).
const PAID_LEAVE_TYPES = ['Annual', 'Sick', 'Personal', 'Maternity', 'Paternity', 'Bereavement'];

// Full enum, mirrors the DB CHECK constraint (backend/scripts/fix-leave-type-check-birthday.sql)
const LEAVE_TYPES = [...PAID_LEAVE_TYPES, 'Unpaid', 'Comp-Off', 'Birthday'];

/**
 * Total whole months completed since joining, as of currentDate.
 */
function getTotalMonthsFromJoining(joiningDate, currentDate = new Date()) {
    const join = new Date(joiningDate);
    const today = new Date(currentDate);

    if (today < join) return 0;

    let totalMonths = (today.getFullYear() - join.getFullYear()) * 12 +
                      (today.getMonth() - join.getMonth());

    if (today.getDate() < join.getDate()) {
        totalMonths = Math.max(0, totalMonths - 1);
    }

    return totalMonths;
}

function isProbationComplete(joiningDate, currentDate = new Date()) {
    return getTotalMonthsFromJoining(joiningDate, currentDate) >= PAID_LEAVE_ELIGIBILITY_MONTHS;
}

/**
 * Date the employee becomes eligible to apply for paid leave.
 */
function getEligibleFromDate(joiningDate) {
    const eligibleDate = new Date(joiningDate);
    eligibleDate.setMonth(eligibleDate.getMonth() + PAID_LEAVE_ELIGIBILITY_MONTHS);
    return eligibleDate.toISOString().split('T')[0];
}

/**
 * Months completed within the current calendar year (resets at Jan 1), used for
 * the current-year accrual display/upsert in getLeaveBalance.
 */
function getCompletedMonthsInCurrentYear(joiningDate, currentDate = new Date()) {
    const today = new Date(currentDate);
    const currentYear = today.getFullYear();
    const currentMonth = today.getMonth();
    const join = new Date(joiningDate);

    if (join.getFullYear() > currentYear) {
        return 0;
    }

    let completedMonths = 0;

    if (join.getFullYear() === currentYear) {
        const joinMonth = join.getMonth();
        for (let month = joinMonth; month < currentMonth; month++) {
            completedMonths++;
        }
    } else {
        for (let month = 0; month < currentMonth; month++) {
            completedMonths++;
        }
    }

    return Math.max(0, completedMonths);
}

function calculateCurrentYearAccruedLeaves(joiningDate, currentDate = new Date()) {
    const completedMonths = getCompletedMonthsInCurrentYear(joiningDate, currentDate);
    return completedMonths * MONTHLY_ACCRUAL_RATE;
}

/**
 * Leaves accrued over a whole calendar year, including December (the month is complete at
 * year end). Used only to work out the closing balance that carries into the next year.
 */
function calculateFullYearAccruedLeaves(joiningDate, year) {
    const join = new Date(joiningDate);
    if (join.getFullYear() > year) return 0;
    const firstMonth = join.getFullYear() === year ? join.getMonth() : 0;
    return (12 - firstMonth) * MONTHLY_ACCRUAL_RATE;
}

// First year whose closing balance carries forward into the next one (2026 -> 2027).
const CARRY_FORWARD_FROM_YEAR = 2026;

// Count inclusive weekdays in UTC, independent of timezone and DST.
function calculateLeaveDays(startDate, endDate = startDate, duration = 'Full Day') {
    const parse = value => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
        const date = new Date(value + 'T00:00:00Z');
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
    };
    const start = parse(startDate);
    const end = parse(endDate || startDate);
    if (!start || !end || start > end) return 0;
    if (duration === 'Half Day') return [0, 6].includes(start.getUTCDay()) ? 0 : 0.5;
    let days = 0;
    for (const date = new Date(start); date <= end; date.setUTCDate(date.getUTCDate() + 1)) {
        if (![0, 6].includes(date.getUTCDay())) days++;
    }
    return days;
}

module.exports = {
    calculateLeaveDays,
    PAID_LEAVE_ELIGIBILITY_MONTHS,
    MONTHLY_ACCRUAL_RATE,
    COMP_OFF_EXPIRY_DAYS,
    PAID_LEAVE_TYPES,
    LEAVE_TYPES,
    getTotalMonthsFromJoining,
    isProbationComplete,
    getEligibleFromDate,
    getCompletedMonthsInCurrentYear,
    calculateCurrentYearAccruedLeaves,
    calculateFullYearAccruedLeaves,
    CARRY_FORWARD_FROM_YEAR,
};
