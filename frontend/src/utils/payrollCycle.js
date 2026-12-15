// Frontend mirror of backend/config/payrollCycle.js — keep the two in step.
// Company payroll cycle: 25th of the previous month through the 24th of the selected month,
// inclusive. It is labelled by its END month (25 Nov - 24 Dec is the December cycle).
export const CYCLE_START_DAY = 25;
export const CYCLE_END_DAY = 24;
// A month's slip becomes available two days after its cycle ends (24th -> 26th).
export const SLIP_AVAILABLE_DAY = CYCLE_END_DAY + 2;
