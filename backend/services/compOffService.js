// services/compOffService.js
const supabase = require('../config/supabase');
const { holidays } = require('../data/holidays');
const { COMP_OFF_EXPIRY_DAYS, getEligibleFromDate } = require('../config/leavePolicy');
const CompanyHolidayService = require('./companyHolidayService');

// Roles whose normal shifts include weekends — working a Saturday/Sunday is not extra for them.
const WEEKEND_EXCLUDED_ROLES = ['housekeeper', 'desktop_support'];

class CompOffService {

    /**
     * What (if anything) earns comp-off on this date: any public holiday shown on the calendar
     * (data/holidays.js — every region, exactly as employees see it), any holiday HR/Admin
     * added in company_holidays, or a Saturday/Sunday. Optional holidays on a weekday are
     * working days — excluded.
     */
    static async getEarningHoliday(dateStr, role = null) {
        const fixed = holidays.find(h => h.date === dateStr && h.type !== 'optional_holiday');
        if (fixed) return { name: fixed.name };
        const company = await CompanyHolidayService.getHoliday(dateStr);
        if (company) return { name: company.name };
        // Saturday / Sunday worked — same 9-hour rule, recorded as "Saturday (weekend work)".
        // Roles that work weekends as part of their job don't earn it.
        if (WEEKEND_EXCLUDED_ROLES.includes(role)) return null;
        const day = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
        if (day === 6) return { name: 'Saturday (weekend work)', weekend: true };
        if (day === 0) return { name: 'Sunday (weekend work)', weekend: true };
        return null;
    }

    /**
     * Get expiry date: later of (holiday_date, probation-end date) + 90 days.
     * Comp-off earned during probation can't be applied for until probation ends,
     * so its validity window starts at eligibility, not at the earned date.
     */
    static getExpiryDate(holidayDateStr, joiningDate = null) {
        let start = String(holidayDateStr).split('T')[0];
        if (joiningDate) {
            const eligibleFrom = getEligibleFromDate(joiningDate);
            if (eligibleFrom > start) start = eligibleFrom;
        }
        const d = new Date(start);
        d.setDate(d.getDate() + COMP_OFF_EXPIRY_DAYS);
        return d.toISOString().split('T')[0];
    }

    /**
     * Check if employee worked on a holiday and award comp-off if 9+ hours
     * Only uses frontend calendar dates — weekends and non-calendar dates are excluded
     */
    static async checkHolidayWork(employee_id, date, total_hours) {
        try {
            const dateStr = typeof date === 'string' ? date.split('T')[0] : date.toISOString().split('T')[0];

            // Only award comp-off for holidays on the calendar (or added by HR/Admin)
            const { data: emp } = await supabase
                .from('employees').select('role').eq('employee_id', employee_id).maybeSingle();
            const holiday = await this.getEarningHoliday(dateStr, emp?.role);
            if (!holiday) return null;

            if (total_hours >= 9) {
                return await this.earnCompOff(employee_id, dateStr, holiday.name, total_hours);
            }

            return null;
        } catch (error) {
            console.error('Error checking holiday work:', error);
            return null;
        }
    }

    /**
     * Earn comp-off for working on holiday
     * Uses comp_off_earnings table (actual DB table)
     * Expiry is tracked via created_at + 90 days (since no expiry_date column)
     */
    static async earnCompOff(employee_id, holiday_date, holiday_name, worked_hours) {
        try {
            const dateStr = typeof holiday_date === 'string' ? holiday_date.split('T')[0] : holiday_date.toISOString().split('T')[0];

            // Check if already earned comp-off for this holiday
            const { data: existing, error: checkError } = await supabase
                .from('comp_off_earnings')
                .select('id')
                .eq('employee_id', employee_id)
                .eq('attendance_date', dateStr);

            if (checkError) throw checkError;

            if (existing && existing.length > 0) {
                return existing[0]; // Already awarded
            }

            // Insert comp-off record
            const { data, error } = await supabase
                .from('comp_off_earnings')
                .insert([{
                    employee_id,
                    attendance_date: dateStr,
                    holiday_date: dateStr,
                    holiday_name,
                    hours_worked: worked_hours,
                    comp_off_days: 1,
                    is_used: false
                }])
                .select();

            if (error) throw error;

            // Update employees.comp_off_balance
            const { data: emp } = await supabase
                .from('employees')
                .select('comp_off_balance')
                .eq('employee_id', employee_id)
                .single();

            await supabase
                .from('employees')
                .update({ comp_off_balance: (emp?.comp_off_balance || 0) + 1 })
                .eq('employee_id', employee_id);

            const expiryDate = this.getExpiryDate(dateStr);
            console.log(`✅ Comp-Off earned: ${employee_id} for ${holiday_name} on ${dateStr}, expires ${expiryDate}`);
            return data[0];
        } catch (error) {
            console.error('Error earning comp-off:', error);
            throw error;
        }
    }

    /**
     * Get available (non-expired, non-used) comp-offs for employee
     * Expiry = attendance_date + 90 days
     */
    static async getAvailableCompOffs(employee_id) {
        try {
            const today = new Date().toISOString().split('T')[0];
            const { data: emp } = await supabase
                .from('employees').select('joining_date').eq('employee_id', employee_id).maybeSingle();

            const { data, error } = await supabase
                .from('comp_off_earnings')
                .select('*')
                .eq('employee_id', employee_id)
                .eq('is_used', false)
                .order('attendance_date', { ascending: true });

            if (error) throw error;

            // Filter: only those still within their validity window
            return (data || []).filter(c => {
                const expiry = this.getExpiryDate(c.attendance_date, emp?.joining_date);
                return expiry >= today;
            });
        } catch (error) {
            console.error('Error getting available comp-offs:', error);
            return [];
        }
    }

    /**
     * One consistent view of an employee's comp-off ledger, oldest first.
     * Days consumed by Comp-Off leave (approved leave, or marked on the Attendance Calendar —
     * see getManualCompOffMarkCount) are charged to the OLDEST earnings, so a day taken in
     * September can never later eat a comp-off earned in December. Every status is derived
     * here once: 'used' | 'expired' | 'available'.
     */
    static async getLedger(employee_id) {
        const today = new Date().toISOString().split('T')[0];
        const [{ data: emp }, { data, error }, consumed] = await Promise.all([
            supabase.from('employees').select('joining_date').eq('employee_id', employee_id).maybeSingle(),
            supabase.from('comp_off_earnings').select('*').eq('employee_id', employee_id)
                .order('attendance_date', { ascending: true }),
            this.getManualCompOffMarkCount(employee_id),
        ]);
        if (error) throw error;

        let toConsume = consumed;
        const rows = (data || []).map(r => {
            const expiry_date = this.getExpiryDate(String(r.attendance_date).split('T')[0], emp?.joining_date);
            let status;
            if (r.is_used && r.used_for_leave_id) status = 'used';
            else if (r.is_used) {
                // Marked used without a leave: either consumed (used before it expired) or swept
                // by the old expiry cron (used_on on/after its expiry date).
                const usedOn = r.used_on ? String(r.used_on).slice(0, 10) : null;
                status = usedOn && usedOn >= expiry_date ? 'expired' : 'used';
            }
            else if (toConsume > 0) { status = 'used'; toConsume--; }
            else status = expiry_date < today ? 'expired' : 'available';
            const days_remaining = status === 'available'
                ? Math.max(0, Math.ceil((new Date(expiry_date) - new Date(today)) / 86400000)) : 0;
            return { ...r, expiry_date, status, days_remaining };
        });
        const count = (st) => rows.filter(r => r.status === st).length;
        return { rows, earned: rows.length, used: count('used'), expired: count('expired'), available: count('available') };
    }

    /**
     * Get actual valid comp-off count (for balance display)
     * Subtracts days marked "Comp Off" directly on the Attendance Calendar
     * (attendance.attendance_type = 'comp_off') — those never touch comp_off_earnings,
     * so without this the earnings-ledger count alone would ignore that usage and
     * getLeaveBalance would overwrite employees.comp_off_balance back to a stale, too-high
     * number right after adminMarkAttendance decremented it.
     */
    static async getValidCompOffCount(employee_id) {
        return (await this.getLedger(employee_id)).available;
    }

    /**
     * Count of attendance rows where this employee's Comp-Off was marked directly via the
     * Attendance Calendar (not through the comp_off_earnings ledger). See getValidCompOffCount.
     */
    static async getManualCompOffMarkCount(employee_id) {
        const { data, error } = await supabase
            .from('attendance')
            .select('id')
            .eq('employee_id', employee_id)
            .eq('attendance_type', 'comp_off');
        if (error) {
            if (/does not exist|schema cache/i.test(error.message || '')) return 0;
            throw error;
        }
        return (data || []).length;
    }

    /**
     * Comp-off days genuinely consumed via an approved Comp-Off leave this calendar year,
     * for every employee at once — one query instead of N, for bulk exports (Payroll Excel's
     * "Comp-Off Used" column). Deliberately scoped to used_for_leave_id IS NOT NULL: rows
     * marked is_used=true by expireCompOffs() (unused comp-offs that simply expired) leave
     * used_for_leave_id null, so they're excluded here — "Used" should mean actually taken,
     * not lapsed. Returns { [employee_id]: count }.
     */
    static async getUsedCompOffCountsBulk(year) {
        const { data, error } = await supabase
            .from('comp_off_earnings')
            .select('employee_id')
            .eq('is_used', true)
            .not('used_for_leave_id', 'is', null)
            .gte('used_on', `${year}-01-01`)
            .lte('used_on', `${year}-12-31`);
        if (error) throw error;

        const counts = {};
        (data || []).forEach(row => {
            counts[row.employee_id] = (counts[row.employee_id] || 0) + 1;
        });

        // Add Comp-Off days marked directly on the Attendance Calendar — those are never
        // linked to a comp_off_earnings row (see getManualCompOffMarkCount), so without this
        // they'd be invisible to the payroll export's "Comp-Off Used" column.
        const { data: manualRows, error: manualErr } = await supabase
            .from('attendance')
            .select('employee_id')
            .eq('attendance_type', 'comp_off')
            .gte('attendance_date', `${year}-01-01`)
            .lte('attendance_date', `${year}-12-31`);
        if (!manualErr) {
            (manualRows || []).forEach(row => {
                counts[row.employee_id] = (counts[row.employee_id] || 0) + 1;
            });
        }

        return counts;
    }

    /**
     * Mark comp-off as used when leave is applied
     */
    static async useCompOff(employee_id, leaveId, days = 1) {
        try {
            const available = await this.getAvailableCompOffs(employee_id);

            if (available.length < days) {
                throw new Error('Insufficient comp-off balance');
            }

            const toUse = available.slice(0, days);

            for (const comp of toUse) {
                await supabase
                    .from('comp_off_earnings')
                    .update({
                        is_used: true,
                        used_on: new Date().toISOString().split('T')[0],
                        used_for_leave_id: leaveId
                    })
                    .eq('id', comp.id);
            }

            // Update employees.comp_off_balance
            const { data: emp } = await supabase
                .from('employees')
                .select('comp_off_balance')
                .eq('employee_id', employee_id)
                .single();

            await supabase
                .from('employees')
                .update({ comp_off_balance: Math.max(0, (emp?.comp_off_balance || 0) - days) })
                .eq('employee_id', employee_id);

            return toUse;
        } catch (error) {
            console.error('Error using comp-off:', error);
            throw error;
        }
    }

    /**
     * Nightly sweep (cron). Expiry is DERIVED from dates in getLedger(), so this no longer
     * flags comp_off_earnings rows as used — doing that broke the oldest-first accounting
     * (a day taken in September would later eat a comp-off earned in December). It only
     * refreshes employees.comp_off_balance so reports reading that column stay current.
     */
    static async expireCompOffs() {
        try {
            const { data: rows, error } = await supabase
                .from('comp_off_earnings').select('employee_id').eq('is_used', false);
            if (error) throw error;

            let updated = 0;
            for (const empId of [...new Set((rows || []).map(r => r.employee_id))]) {
                const { available } = await this.getLedger(empId);
                const { data: emp } = await supabase
                    .from('employees').select('comp_off_balance').eq('employee_id', empId).maybeSingle();
                if (emp && Number(emp.comp_off_balance || 0) !== available) {
                    await supabase.from('employees').update({ comp_off_balance: available }).eq('employee_id', empId);
                    updated++;
                }
            }
            console.log(`✅ Comp-off balances refreshed (${updated} changed)`);
            return { expired: 0, balancesUpdated: updated };
        } catch (error) {
            console.error('Error refreshing comp-off balances:', error);
            return { expired: 0 };
        }
    }
}

module.exports = CompOffService;
