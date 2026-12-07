// One-off: re-run the attendance sync for every approved leave so days that still show
// Absent (leaves approved before the sync existed, or sync failed/skipped) become Present.
// Safe to re-run: the sync never overwrites a genuinely worked day.
// Usage: node scripts/backfill-approved-leave-attendance.js
require('dotenv').config();
const supabase = require('../config/supabase');
const { syncAttendanceForApprovedLeave } = require('../services/leaveAttendanceSync');

(async () => {
    const { data: leaves, error } = await supabase.from('leaves').select('*').eq('status', 'approved');
    if (error) { console.error(error); process.exit(1); }
    let ok = 0, failed = 0;
    for (const leave of leaves || []) {
        try { await syncAttendanceForApprovedLeave(leave); ok++; }
        catch (e) { failed++; console.error(`❌ leave ${leave.id} (${leave.employee_id}):`, e.message); }
    }
    console.log(`✅ Done. ${ok} leaves synced, ${failed} failed, ${(leaves || []).length} total.`);
    process.exit(0);
})();
