const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateCurrentYearAccruedLeaves: accrued } = require('../config/leavePolicy');

test('2026 keeps the legacy calculation', () => {
    assert.equal(accrued(new Date('2025-01-10'), new Date('2026-12-15')), 22);
});

test('January 2027 starts from a fresh 2 leaves, nothing carried over', () => {
    assert.equal(accrued(new Date('2024-01-10'), new Date('2027-01-01')), 2);
    assert.equal(accrued(new Date('2024-01-10'), new Date('2027-01-31')), 2);
});

test('2 leaves per month through the year', () => {
    assert.equal(accrued(new Date('2024-01-10'), new Date('2027-03-15')), 6);
    assert.equal(accrued(new Date('2024-01-10'), new Date('2027-12-31')), 24);
});

test('employee joining mid-2027 accrues from their joining month', () => {
    assert.equal(accrued(new Date('2027-03-10'), new Date('2027-05-01')), 6);
    assert.equal(accrued(new Date('2027-06-10'), new Date('2027-02-01')), 0);
});
