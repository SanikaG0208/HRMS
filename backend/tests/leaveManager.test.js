const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveReportingManager } = require('../utils/leaveManager');

test('profile manager wins over a different value sent by the client', () => {
  assert.equal(resolveReportingManager('Shubham Patil', 'Someone Else'), 'Shubham Patil');
});
test('profile manager is trimmed', () => {
  assert.equal(resolveReportingManager('  Shubham Patil ', ''), 'Shubham Patil');
});
test('falls back to the request value only when the profile has no manager', () => {
  assert.equal(resolveReportingManager(null, ' Test Manager '), 'Test Manager');
  assert.equal(resolveReportingManager('   ', 'Test Manager'), 'Test Manager');
});
test('no manager anywhere -> empty (caller rejects the request)', () => {
  assert.equal(resolveReportingManager(null, undefined), '');
});
