// services/salarySlipRegenService.js
// When HR/Admin changes an employee's pay fields, their existing slips for the current and
// previous month must follow — silently, no notification. Only UNPAID slips are touched: a
// slip already marked paid is a record of money that left, and older months keep the salary
// that applied then. Re-uses salaryController.generateSalarySlip so every rule (cycle dates,
// attendance, OT preserved, deductions) stays in one place.
const supabase = require('../config/supabase');

// employees columns that feed generateSalarySlip's salary maths.
const PAY_FIELDS = ['gross_salary', 'salary', 'in_hand_salary', 'pf_amount', 'pt_amount', 'professional_tax_amount'];

const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/** True if any pay field present in `updates` differs from the `before` row. */
function payFieldsChanged(before, updates) {
    return PAY_FIELDS.some(f => f in updates && num(updates[f]) !== num(before?.[f]));
}

async function regenerateOpenSlips(employeeId) {
    const { generateSalarySlip } = require('../controllers/salaryController'); // lazy: avoid load-order cycles
    const now = new Date();
    const currentIdx = now.getFullYear() * 12 + now.getMonth();       // month index, 0-based
    const { data: slips, error } = await supabase
        .from('salary_slips')
        .select('month, year, is_paid')
        .eq('employee_id', employeeId);
    if (error) throw error;

    const targets = new Map();
    (slips || []).forEach(s => {
        const idx = Number(s.year) * 12 + (Number(s.month) - 1);
        if (!s.is_paid && idx >= currentIdx - 1 && idx <= currentIdx) targets.set(`${s.year}-${s.month}`, s);
    });

    for (const s of targets.values()) {
        let status = 200, body = null;
        const res = {
            status(c) { status = c; return this; },
            json(b) { body = b; return this; },
        };
        await generateSalarySlip(
            { body: { employee_id: employeeId, month: s.month, year: s.year }, user: { role: 'admin' } },
            res
        );
        if (status >= 400 || body?.success === false) {
            console.error(`⚠️ Slip regeneration failed for ${employeeId} ${s.month}/${s.year}:`, body?.message);
        } else {
            console.log(`🔁 Slip regenerated after salary change: ${employeeId} ${s.month}/${s.year}`);
        }
    }
    return targets.size;
}

module.exports = { payFieldsChanged, regenerateOpenSlips, PAY_FIELDS };
