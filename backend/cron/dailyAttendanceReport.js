// backend/cron/dailyAttendanceReport.js
// Emails a daily attendance summary (with a CSV attachment) at 8:00 PM IST.
//
// Recipients: ATTENDANCE_REPORT_TO env var (comma-separated). If unset, defaults to
// Abhijit Barkade (ab@b2bindemand.com) and sanika@b2bindemand.com.
// Long-running Node: node-cron (scheduleDailyAttendanceReport). Vercel: GET
// /api/cron/daily-attendance-report (see routes/cronRoutes.js + vercel.json).
const cron = require('node-cron');
const supabase = require('../config/supabase');
const emailService = require('../services/emailService');
const { isDateHoliday } = require('../data/holidays');
const CompanyHolidayService = require('../services/companyHolidayService');

const getISTDateString = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const fmtTime = (ts) => {
    if (!ts) return '-';
    // Stored as IST wall-clock ("YYYY-MM-DD HH:mm:ss") or ISO; show HH:mm either way.
    const m = String(ts).match(/(\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : '-';
};

// Abhijit Barkade + Sanika — default recipients when ATTENDANCE_REPORT_TO is not set.
const DEFAULT_REPORT_RECIPIENTS = ['ab@b2bindemand.com', 'sanika@b2bindemand.com'];

const resolveRecipients = async () => {
    const fromEnv = (process.env.ATTENDANCE_REPORT_TO || '').split(',').map(s => s.trim()).filter(Boolean);
    if (fromEnv.length) return fromEnv;
    return DEFAULT_REPORT_RECIPIENTS;
};

const classify = (att, leave) => {
    if (att) {
        if (att.attendance_type === 'paid_leave') return 'Paid Leave';
        if (att.attendance_type === 'comp_off') return 'Comp Off';
        if (att.attendance_type === 'birthday_leave') return 'Birthday Leave';
        if (att.status === 'holiday') return 'Holiday';
        if (att.status === 'half_day') return 'Half Day';
        if (att.status === 'absent' && leave) return 'On Leave';
        if (att.status === 'absent' || !att.clock_in) return leave ? 'On Leave' : 'Absent';
        return att.is_late ? 'Present (Late)' : 'Present';
    }
    return leave ? 'On Leave' : 'Absent';
};

const buildReport = async (date) => {
    const [{ data: employees, error: eErr }, { data: atts, error: aErr }, { data: leaves }] = await Promise.all([
        supabase.from('employees').select('employee_id, first_name, last_name, department, is_active, reporting_manager'),
        supabase.from('attendance').select('employee_id, status, clock_in, clock_out, attendance_type, is_late, late_minutes, total_hours_display').eq('attendance_date', date),
        supabase.from('leaves').select('employee_id, leave_type').eq('status', 'approved').lte('start_date', date).gte('end_date', date),
    ]);
    if (eErr) throw new Error(eErr.message);
    if (aErr) throw new Error(aErr.message);

    const attBy = new Map((atts || []).map(a => [a.employee_id, a]));
    const leaveBy = new Map((leaves || []).map(l => [l.employee_id, l]));

    const rows = employees.map(e => {
        const att = attBy.get(e.employee_id);
        const leave = leaveBy.get(e.employee_id);
        const active = e.is_active !== false;
        return {
            id: e.employee_id,
            name: `${e.first_name || ''} ${e.last_name || ''}`.trim(),
            dept: e.department || '-',
            empStatus: active ? 'Working' : 'Left',
            manager: e.reporting_manager || '-',
            // Employees who have left with no record that day are not counted as Absent.
            status: !active && !att && !leave ? 'Left' : classify(att, leave),
            clockIn: fmtTime(att?.clock_in),
            clockOut: att?.clock_in && !att?.clock_out ? 'Still in' : fmtTime(att?.clock_out),
            hours: att?.total_hours_display || '-',
            late: att?.is_late ? `${Math.round(att.late_minutes || 0)} min` : '-',
        };
    }).sort((a, b) => a.status.localeCompare(b.status) || a.name.localeCompare(b.name));

    const counts = {};
    rows.forEach(r => { counts[r.status] = (counts[r.status] || 0) + 1; });
    return { rows, counts, total: rows.length };
};

const COLORS = { Absent: '#dc2626', 'On Leave': '#d97706', 'Present (Late)': '#ea580c', Present: '#16a34a' };

const buildHtml = (date, { rows, counts, total }) => {
    const summary = Object.entries(counts).sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `<td style="padding:8px 14px;text-align:center;border:1px solid #e8ecf0;"><div style="font-size:20px;font-weight:700;color:${COLORS[k] || '#1e3a5f'};">${v}</div><div style="font-size:11px;color:#64748b;">${esc(k)}</div></td>`).join('');
    const body = rows.map(r => `<tr>${[r.name, r.dept, r.manager, r.empStatus, r.status, r.clockIn, r.clockOut, r.hours, r.late].map((c, i) =>
        `<td style="padding:6px 10px;font-size:12px;border-bottom:1px solid #f1f5f9;${i === 4 ? `color:${COLORS[r.status] || '#1e293b'};font-weight:600;` : ''}">${esc(c)}</td>`).join('')}</tr>`).join('');
    return `<div style="font-family:Arial,sans-serif;max-width:960px;margin:auto;">
<h2 style="color:#1e3a5f;margin:0 0 4px;">Daily Attendance Report</h2>
<p style="color:#64748b;font-size:13px;margin:0 0 16px;">${esc(date)} · ${total} employees · generated 8:00 PM IST</p>
<table cellspacing="0" style="border-collapse:collapse;margin-bottom:20px;"><tr>${summary}</tr></table>
<table cellspacing="0" width="100%" style="border-collapse:collapse;">
<tr style="background:#1e3a5f;color:#fff;font-size:12px;text-align:left;">${['Employee', 'Department', 'Reporting Manager', 'Employment', 'Attendance', 'In', 'Out', 'Hours', 'Late'].map(h => `<th style="padding:8px 10px;">${h}</th>`).join('')}</tr>${body}</table>
<p style="color:#94a3b8;font-size:11px;margin-top:16px;">Full list also attached as CSV. Snapshot at 8 PM — employees still clocked in are shown as "Still in".</p></div>`;
};

const buildCsv = (rows) => ['Employee ID,Name,Department,Reporting Manager,Employment Status,Attendance Status,Clock In,Clock Out,Hours,Late']
    .concat(rows.map(r => [r.id, r.name, r.dept, r.manager, r.empStatus, r.status, r.clockIn, r.clockOut, r.hours, r.late].map(csvCell).join(','))).join('\n');

const sendDailyAttendanceReport = async ({ date = getISTDateString(), force = false } = {}) => {
    try {
        const nonWorking = [0, 6].includes(new Date(date).getDay()) || isDateHoliday(date) || !!(await CompanyHolidayService.getHoliday(date));
        if (nonWorking && !force) return { success: true, skipped: 'weekend/holiday' };

        const to = await resolveRecipients();
        if (!to.length) return { success: false, error: 'No recipient: set ATTENDANCE_REPORT_TO' };

        const report = await buildReport(date);
        const result = await emailService.sendEmail({
            to,
            subject: `Daily Attendance Report — ${date} (${report.counts.Absent || 0} absent)`,
            html: buildHtml(date, report),
            text: `Attendance ${date}: ` + Object.entries(report.counts).map(([k, v]) => `${k} ${v}`).join(', '),
            attachments: [{ filename: `attendance-${date}.csv`, content: Buffer.from('\uFEFF' + buildCsv(report.rows), 'utf8') }],
        });
        console.log(`📧 [AttendanceReport] ${date} → ${to.join(', ')}:`, result.success ? 'sent' : result.error);
        return { ...result, date, counts: report.counts };
    } catch (err) {
        console.error('❌ [AttendanceReport]', err.message);
        return { success: false, error: err.message };
    }
};

const scheduleDailyAttendanceReport = () => {
    cron.schedule('0 20 * * *', () => { sendDailyAttendanceReport(); }, { scheduled: true, timezone: 'Asia/Kolkata' });
    console.log('📅 [AttendanceReport] scheduled for 8:00 PM IST daily');
};

module.exports = { scheduleDailyAttendanceReport, sendDailyAttendanceReport, classify };
