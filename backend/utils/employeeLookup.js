// backend/utils/employeeLookup.js
// Centralized employee/hierarchy lookups — moved out of attendanceController.js
// so regularizationService.js (and anything else) can reuse them without
// duplicating the same name-matching logic yet again.

const supabase = require('../config/supabase');
const { EXTRA_TEAM_VIEWERS } = require('../config/extraTeamViewers');

const normalizeName = (value) => {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
};

const getEmployeeById = async (employeeId) => {
    if (!employeeId) return null;
    const { data, error } = await supabase
        .from('employees')
        .select('employee_id, first_name, last_name, reporting_manager')
        .eq('employee_id', employeeId)
        .maybeSingle();
    if (error) {
        console.error(`❌ Error fetching employee ${employeeId}:`, error);
        return null;
    }
    return data;
};

// Scoped to active employees only — this is the shared primitive behind "who's on my
// team" everywhere (team attendance report, break widgets, regularization scoping, manager
// dashboards), so a deactivated employee must drop out of every one of those views the
// moment they're deactivated, not just the employee list itself.
const getTeamEmployeeIdsByManagerName = async (managerName) => {
    if (!managerName) return [];
    const { data, error } = await supabase
        .from('employees')
        .select('employee_id, reporting_manager')
        .eq('is_active', true);
    if (error || !data) {
        console.error('❌ Error fetching team members for manager:', error);
        return [];
    }
    const normalizedManager = normalizeName(managerName);
    return (data || [])
        .filter(emp => normalizeName(emp.reporting_manager) === normalizedManager)
        .map(emp => emp.employee_id);
};

// VIEW-ONLY team: direct reports plus any department granted to this viewer in
// config/extraTeamViewers.js. Use only for read views (team attendance, breaks, login/break
// report) — never for approve/regularize/rate checks, which must stay on direct reports.
// Pass { includeSubordinates: true } (used for the "Manager" role, sub_admin) to also include
// everyone reporting to your team leaders, at any depth — the whole line under you.
const getViewableTeamEmployeeIds = async (managerName, viewerEmployeeId, { includeSubordinates = false } = {}) => {
    if (includeSubordinates) {
        const { data, error } = await supabase
            .from('employees')
            .select('employee_id, first_name, last_name, reporting_manager')
            .eq('is_active', true);
        if (!error && data) {
            const byManager = {};
            data.forEach(e => {
                const k = normalizeName(e.reporting_manager);
                if (k) (byManager[k] = byManager[k] || []).push(e);
            });
            const seen = new Set([viewerEmployeeId]);
            const result = [];
            const queue = [normalizeName(managerName)];
            while (queue.length) {
                for (const e of byManager[queue.shift()] || []) {
                    if (seen.has(e.employee_id)) continue; // guards against reporting cycles
                    seen.add(e.employee_id);
                    result.push(e.employee_id);
                    queue.push(normalizeName(`${e.first_name} ${e.last_name}`));
                }
            }
            return result;
        }
        console.error('❌ Error fetching subordinate tree:', error);
    }
    const direct = await getTeamEmployeeIdsByManagerName(managerName);
    const grants = EXTRA_TEAM_VIEWERS.filter(g => g.viewerEmployeeId === viewerEmployeeId);
    if (grants.length === 0) return direct;
    const { data, error } = await supabase
        .from('employees')
        .select('employee_id, department')
        .eq('is_active', true);
    if (error || !data) {
        console.error('❌ Error fetching extra-viewer team members:', error);
        return direct;
    }
    const extra = data
        .filter(e => grants.some(g => normalizeName(g.department) === normalizeName(e.department)
            && !(g.excludeEmployeeIds || []).includes(e.employee_id)
            && e.employee_id !== viewerEmployeeId))
        .map(e => e.employee_id);
    return [...new Set([...direct, ...extra])];
};

// Manager Dashboard team filter: given the employee_id typed into the "View Team"
// dropdown, resolve it to that manager's team member employee_ids. Composed from the
// two primitives above rather than re-deriving reporting_manager matching again.
// Returns null for a falsy/'ALL' managerId (meaning "no scope — company-wide"), and
// [] if the manager_id doesn't resolve to anyone or has no direct reports (empty team).
const getTeamEmployeeIdsByEmployeeId = async (managerId) => {
    if (!managerId || managerId === 'ALL') return null;
    const manager = await getEmployeeById(managerId);
    if (!manager) return [];
    const fullName = `${manager.first_name} ${manager.last_name}`.trim();
    return getTeamEmployeeIdsByManagerName(fullName);
};

const employeeHasDirectReports = async (employeeName) => {
    if (!employeeName) return false;
    const { data, error } = await supabase
        .from('employees')
        .select('employee_id, reporting_manager')
        .eq('is_active', true);
    if (error || !data) {
        console.error('❌ Error checking direct reports for:', employeeName, error);
        return false;
    }
    const normalizedManager = normalizeName(employeeName);
    return (data || []).some(emp => normalizeName(emp.reporting_manager) === normalizedManager);
};

module.exports = { normalizeName, getEmployeeById, getTeamEmployeeIdsByManagerName, getViewableTeamEmployeeIds, getTeamEmployeeIdsByEmployeeId, employeeHasDirectReports };
