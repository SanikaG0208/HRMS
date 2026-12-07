// Creates (or removes with `remove`) a clearly labelled TEST TL + TEST Agent and one fake
// 9h attendance day (8h login + 1h break) so the TL/Manager attendance reports can be checked.
//   node scripts/seed-test-team.js          -> create
//   node scripts/seed-test-team.js remove   -> delete everything it created
require('dotenv').config();
const bcrypt = require('bcryptjs');
const supabase = require('../config/supabase');

const TL = { employee_id: 'TEST-TL-01', email: 'test.tl@example.test', first_name: 'TEST', last_name: 'TL' };
const AGENT = { employee_id: 'TEST-AGENT-01', email: 'test.agent@example.test', first_name: 'TEST', last_name: 'Agent' };
const PASSWORD = 'TestPass@123';
const DATE = '2026-12-01';
const ids = [TL.employee_id, AGENT.employee_id];

const fail = (what, error) => { console.error(`❌ ${what}:`, error.message); process.exit(1); };

async function remove() {
    for (const t of ['employee_breaks', 'attendance', 'employees']) {
        const { error } = await supabase.from(t).delete().in('employee_id', ids);
        if (error) fail(`delete ${t}`, error);
    }
    console.log('✅ Test accounts and their attendance/breaks removed.');
}

async function create() {
    const password = await bcrypt.hash(PASSWORD, 10);
    const joining_date = '2026-01-01';
    const base = { password, joining_date, is_active: true, department: 'Operations', designation: 'TEST' };
    const { error: e1 } = await supabase.from('employees').insert([
        { ...base, ...TL, role: 'manager' },
        { ...base, ...AGENT, role: 'employee', reporting_manager: `${TL.first_name} ${TL.last_name}` },
    ]);
    if (e1) fail('insert employees', e1);

    // 09:00–18:00 IST = 03:30Z–12:30Z (9h gross)
    const { error: e2 } = await supabase.from('attendance').insert([{
        employee_id: AGENT.employee_id, attendance_date: DATE,
        clock_in: `${DATE}T03:30:00Z`, clock_in_ist: `${DATE} 09:00:00`,
        clock_out: `${DATE}T12:30:00Z`, clock_out_ist: `${DATE} 18:00:00`,
        total_hours: 9, total_minutes: 540, total_hours_display: '9h 0m', status: 'present',
    }]);
    if (e2) fail('insert attendance', e2);

    const br = (type, s, e, mins) => ({
        employee_id: AGENT.employee_id, attendance_date: DATE, break_type: type,
        break_start: `${DATE}T${s}:00Z`, break_end: `${DATE}T${e}:00Z`, break_duration_minutes: mins,
    });
    // 15 + 30 + 15 = 60 min total (UTC times = IST - 5:30)
    const { error: e3 } = await supabase.from('employee_breaks').insert([
        br('tea_break_1', '05:30', '05:45', 15),
        br('lunch_break', '07:30', '08:00', 30),
        br('tea_break_2', '10:30', '10:45', 15),
    ]);
    if (e3) fail('insert breaks', e3);

    console.log(`✅ Created. Log in as ${TL.email} / ${PASSWORD}`);
    console.log(`   Check ${DATE}: expect Login 8h, Break 1h, Total 9h for ${AGENT.employee_id}`);
    console.log('   Remove later with: node scripts/seed-test-team.js remove');
}

(process.argv[2] === 'remove' ? remove() : create()).then(() => process.exit(0));
