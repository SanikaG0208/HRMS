// Which reporting manager a leave request is routed to.
// Source of truth = the employee's own profile (employees.reporting_manager). A value sent by
// the client is only a fallback for profiles with no manager set, so a stale or edited form
// can never route a request to someone other than the manager on record.
const resolveReportingManager = (profileManager, requestManager) => {
    const fromProfile = typeof profileManager === 'string' ? profileManager.trim() : '';
    if (fromProfile) return fromProfile;
    return typeof requestManager === 'string' ? requestManager.trim() : '';
};

module.exports = { resolveReportingManager };
