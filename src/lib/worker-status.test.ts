import test from 'node:test';
import assert from 'node:assert/strict';
import { completeContractIfDue, planLifecycleTransition } from './contract-lifecycle';
import { emptyLifecycle } from './worker-directory-lifecycle';
import { workerProblemRecords } from './worker-status-history';
const start = new Date('2026-01-01T00:00:00Z');
const contacted = planLifecycleTransition(emptyLifecycle(), 'contact', '', 90, start);
const contracted = planLifecycleTransition(contacted, 'flight', '', 90, start, '2026-01-01');
test('90 days completes at the exact deadline and completion is idempotent', () => {
  const deadline = new Date(contracted.countdownDeadline!);
  assert.equal(completeContractIfDue(contacted, deadline), contacted);
  assert.equal(completeContractIfDue(contracted, new Date(deadline.getTime() - 1)), contracted);
  const successful = completeContractIfDue(contracted, deadline);
  assert.equal(successful.status, 'successful_contract');
  assert.equal(successful.completedAt, deadline.toISOString());
  assert.equal(successful.stoppedAt, deadline.toISOString());
  assert.equal(completeContractIfDue(successful, new Date('2027-01-01')), successful);
});
test('an unresolved problem blocks success, resolution preserves dates and completes an expired contract', () => {
  const problem = planLifecycleTransition(contracted, 'report_problem', 'Issue', 90, start);
  const later = new Date('2026-05-01');
  assert.equal(completeContractIfDue(problem, later), problem);
  const resolved = planLifecycleTransition(problem, 'solve', 'Resolved', 90, later);
  const successful = completeContractIfDue(resolved, later);
  assert.equal(successful.status, 'successful_contract');
  assert.equal(successful.countdownDeadline, contracted.countdownDeadline);
  assert.equal(successful.contactedAt, contracted.contactedAt);
});
test('custom deadlines are respected and returned contracts do not become successful', () => {
  const custom = planLifecycleTransition(contacted, 'flight', '', 95, start, '2025-10-01');
  assert.equal(completeContractIfDue(custom, new Date('2026-01-10')).status, 'successful_contract');
  const problem = planLifecycleTransition(custom, 'report_problem', 'Issue', 90, start);
  const returned = planLifecycleTransition(problem, 'unsolved', 'Returned', 90, start);
  assert.equal(completeContractIfDue(returned, new Date('2027-01-01')), returned);
});
test('a new problem never reopens an earlier resolved problem in history', () => {
  const rows = [
    { id: '1', action: 'report_problem', details: { notes: 'First issue' }, occurred_at: '2026-01-01' },
    { id: '2', action: 'solve', details: { notes: 'First resolved' }, occurred_at: '2026-01-02' },
    { id: '3', action: 'report_problem', details: { notes: 'Second issue' }, occurred_at: '2026-01-03' },
  ];
  let records = workerProblemRecords(rows);
  assert.equal(records[0].decision, 'solved');assert.equal(records[1].decision, null);
  rows.push({ id: '4', action: 'CONTRACT_RETURNED', details: { notes: 'Return reason' }, occurred_at: '2026-01-04' });
  records = workerProblemRecords(rows);
  assert.equal(records[0].decision, 'solved');assert.equal(records[0].resolution_notes, 'First resolved');
  assert.equal(records[1].decision, 'unsolved');assert.equal(records[1].resolution_notes, 'Return reason');
});
