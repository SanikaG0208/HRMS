// Read-only "extra viewer" grants: an employee who may SEE (clock-in/out, breaks, team
// attendance) everyone in a department, without being their reporting manager.
//
// This is deliberately NOT a change to employees.reporting_manager, so nothing else moves:
// leave approvals, ratings, regularization, shift edits and notification emails keep going to
// the real reporting manager. Only the team attendance / break views consult this list
// (see getViewableTeamEmployeeIds in utils/employeeLookup.js). Nobody is notified.
//
// Members are resolved live by department, so new joiners in the department are covered.
const EXTRA_TEAM_VIEWERS = [
    // Prachi Gaikwad (TL) can view the Quality Analytics team (reports to Sukesh Agarwaal).
    { viewerEmployeeId: 'B2B260812', department: 'Quality Analytics',
      // Sukesh Agarwaal is the team's manager (same department), not a team member.
      excludeEmployeeIds: ['B2B261012'] },
];

module.exports = { EXTRA_TEAM_VIEWERS };
