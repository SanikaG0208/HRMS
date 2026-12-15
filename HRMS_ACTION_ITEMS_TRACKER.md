# HRMS Action Items Tracker

## Task 1 — Team Attendance rate

- **Owner:** Shyam
- **Deadline:** 11 December 2026
- **Status:** Implemented, awaiting review (not committed or pushed)
- **Scope:** Team Attendance rate was reported as 4.8% for 21 members on 8 December 2026. Rule confirmed by the requester on 10 December 2026: half-day counts as 0.5, holidays are excluded from the denominator, fix applies to both the backend report and the header banner. No official formula document exists.
- **Implementation progress:** Done.
  - `backend/utils/attendanceRate.js` (new): shared rate helpers.
  - `backend/controllers/attendanceController.js` (`getTeamAttendanceReport`): per-employee and team rate use half-day = 0.5; denominator excludes weekends plus public and company holidays; daily stats now include `paid_leave` and `attendance_rate` (null on a weekend/holiday).
  - `frontend/src/components/Employee/TeamAttendanceReport.jsx`: header banner uses the backend daily rate (same rule) instead of its own formula.
  - Added 11 Dec rule (confirmed): people still clocked in on the live day count as present; past days with no clock-out are not credited. Root cause of 4.8% / 7.7%: in-progress days counted as 0.
  - No database or employee data changed.
- **Testing status:** `backend/tests/attendanceRate.test.js` added, 7 tests passing. Full backend suite has 5 failures in `leaveInsertSchema.test.js`; they fail identically without this change. Browser check of the earlier screenshot showed 7.7% (2/26) before the in-progress fix; re-check after restarting the backend (expect ~96.2%). Open side issue: Late count looks wrong (23 late of 23 working).
- **Blockers / decisions needed:** None on the rule. Still to do: confirm on real data that 8 December 2026 no longer shows 4.8%. The cause of that exact figure was not reproduced.
- **Completion confirmation:** Pending review and live-data check.

### Investigation notes

Before the change, the backend counted a half-day as a full day and kept holidays in the denominator, and the header banner used a different formula (present + half-day over all members, ignoring paid leave). Those were hypotheses until the rule was confirmed on 10 December 2026.
