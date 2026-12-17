const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Minimal chainable stub for the supabase query builder, keyed by table.
const tables = {};
const builder = (rows) => {
    const q = { rows, filters: [] };
    const api = new Proxy({}, {
        get: (_, prop) => {
            if (prop === 'then') return (res) => res({ data: q.rows.filter(r => q.filters.every(f => f(r))), error: null });
            if (prop === 'eq') return (c, v) => { q.filters.push(r => c === 'is_active' || r[c] === v); return api; };
            if (['gte', 'lte', 'in'].includes(prop)) return (c, v) => {
                q.filters.push(r => {
                    const x = r[c]; if (x === undefined) return true;
                    if (prop === 'gte') return x >= v; if (prop === 'lte') return x <= v; return v.includes(x);
                });
                return api;
            };
            return () => api; // select, order, ...
        },
    });
    return api;
};
const supabasePath = require.resolve('../config/supabase');
require.cache[supabasePath] = { id: supabasePath, filename: supabasePath, loaded: true, exports: { from: (t) => builder(tables[t] || []) } };
const { getCarryForwardTotals } = require('../services/leaveBalanceService');

test('nothing carries into 2026 or earlier', async () => {
    assert.deepEqual(await getCarryForwardTotals(2026), {});
});

test('unused 2026 leaves carry into 2027 in full, uncapped', async () => {
    tables.employees = [{ employee_id: 'A', joining_date: '2024-01-10' }, { employee_id: 'NEW', joining_date: '2026-11-01' }];
    tables.leaves = [{ employee_id: 'A', days_count: 4, leave_type: 'Annual', status: 'approved', start_date: '2026-05-02' },
        { employee_id: 'A', days_count: 3, leave_type: 'Unpaid', status: 'approved', start_date: '2026-06-02' }];
    tables.attendance = []; tables.leave_balance_adjustments = [{ employee_id: 'A', adjustment_days: 2, leave_category: 'paid', leave_year: 2026 }];
    const carry = await getCarryForwardTotals(2027);
    assert.equal(carry.A, 24 + 2 - 4);   // 12 months x 2 + adjustment - paid used (unpaid ignored)
    assert.equal(carry.NEW, undefined);  // still in probation at 31 Dec 2026
});

test('2027 closing balance carries into 2028', async () => {
    tables.leaves = [{ employee_id: 'A', days_count: 5, leave_type: 'Sick', status: 'approved', start_date: '2027-03-02' }];
    tables.leave_balance_adjustments = [];
    const carry = await getCarryForwardTotals(2028);
    assert.equal(carry.A, 24 + 24 - 5);
});
