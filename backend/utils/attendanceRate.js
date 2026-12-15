// Team Attendance rate rules (confirmed by business, Dec 2026):
//   - Present day = 1, still clocked in today = 1, half day = 0.5, approved paid leave = 1, everything else = 0
//   - Denominator = weekdays in range minus holidays (public + company holidays)
// Shared by the team report endpoint so the per-employee, team and daily rates agree.

// `working` = still clocked in on the live day (day in progress); callers pass it only for today.
const attendanceScore = ({ present = 0, halfDay = 0, paidLeave = 0, working = 0 }) =>
    present + 0.5 * halfDay + paidLeave + working;

// Returns a number rounded to 1 decimal (0 when there are no countable days).
const computeAttendanceRate = ({ present = 0, halfDay = 0, paidLeave = 0, working = 0 }, countableDays) => {
    if (!countableDays || countableDays <= 0) return 0;
    const rate = (attendanceScore({ present, halfDay, paidLeave, working }) / countableDays) * 100;
    return Math.round(rate * 10) / 10;
};

// dateRange: [{ date, isWeekend }]; isHolidayFn(dateStr) => boolean
const countWorkingDays = (dateRange, isHolidayFn = () => false) =>
    dateRange.filter(d => !d.isWeekend && !isHolidayFn(d.date)).length;

module.exports = { attendanceScore, computeAttendanceRate, countWorkingDays };
