import test from 'node:test';
import assert from 'node:assert/strict';
import { countdown, formatCountdownRemaining, planLifecycleTransition, canManageLifecycle, retireUnflownCountdown, type LifecycleState } from './contract-lifecycle';
const pending:LifecycleState={status:'pending_contact',contactedAt:null,countdownDeadline:null,stoppedAt:null,completedAt:null,finalDecisionAt:null,version:0};
const start=new Date('2026-12-01T00:00:00Z');
const step=(state:LifecycleState,action:Parameters<typeof planLifecycleTransition>[1],date:string,notes='notes')=>planLifecycleTransition(state,action,notes,30,new Date(date));
const contacted = planLifecycleTransition(pending, 'contact', '', 90, start);
const flight = planLifecycleTransition(contacted, 'flight', '', 30, start, '2026-12-01');

test('Contacted records the contact time and Flight starts the countdown', () => {
  assert.equal(contacted.contactedAt, start.toISOString());
  assert.equal(contacted.countdownDeadline, null);
  assert.equal(countdown(contacted).started, false);
  assert.equal(flight.contactedAt, contacted.contactedAt);
  assert.equal(flight.countdownDeadline, '2026-12-31T00:00:00.000Z');
  const success = step(flight, 'success', '2026-12-10T00:00:00Z');
  assert.equal(success.status, 'successful_contract');
  assert.equal(countdown(success, Date.parse('2027-01-10')).remainingMs, 21 * 86400000);
  assert.throws(() => step(success, 'report_problem', '2026-12-11'));
});

test('new problems require Flight and existing problems preserve their original stage', () => {
  assert.throws(() => step(contacted, 'report_problem', '2026-12-10'));
  for (const original of [contacted, flight]) {
    const problem = original === flight
      ? step(flight, 'report_problem', '2026-12-10')
      : { ...contacted, status: 'problematic_contract' as const };
    const annotated = step(problem, 'add_note', '2026-12-12');
    const solved = step(annotated, 'solve', '2026-12-15');
    assert.equal(solved.status, original.status);
    assert.equal(solved.contactedAt, original.contactedAt);
    assert.equal(solved.flightDate, original.flightDate);
    assert.equal(solved.countdownDeadline, original.countdownDeadline);
    assert.equal(solved.stoppedAt, null);
    const returned = step(problem, 'unsolved', '2026-12-15');
    assert.equal(returned.status, 'return');
    assert.equal(returned.finalDecisionAt, '2026-12-15T00:00:00.000Z');
    assert.equal(returned.stoppedAt, returned.finalDecisionAt);
    assert.throws(() => step(returned, 'solve', '2026-12-16'));
  }
});

test('past, same-day, and future flights use the duration configured when Flight is recorded', () => {
  for (const date of ['2026-10-01', '2026-12-01', '2027-01-01']) {
    for (const days of [90, 95]) {
      const recorded = planLifecycleTransition(contacted, 'flight', '', days, start, date);
      assert.equal(recorded.flightDate, date);
      assert.equal(Date.parse(recorded.countdownDeadline!), Date.parse(date) + days * 86400000);
      assert.equal(countdown(recorded, start.getTime()).started, Date.parse(date) <= start.getTime());
    }
  }
  const overdue = planLifecycleTransition(contacted, 'flight', '', 90, start, '2026-08-01');
  assert.equal(countdown(overdue, start.getTime()).expired, true);
});

test('invalid transitions, flight dates, missing notes, and roles are rejected', () => {
  for (const action of ['flight', 'success', 'report_problem', 'solve', 'unsolved', 'add_note'] as const) {
    assert.throws(() => step(pending, action, start.toISOString()));
  }
  assert.throws(() => step(contacted, 'success', start.toISOString()));
  assert.throws(() => step(flight, 'report_problem', start.toISOString(), ' '));
  const problem = step(flight, 'report_problem', start.toISOString());
  for (const action of ['solve', 'unsolved', 'add_note'] as const) {
    assert.throws(() => step(problem, action, start.toISOString(), ' '));
  }
  for (const date of [undefined, 'invalid', '2026-02-30', '2026-12-01T00:00:00Z', '0001-01-01', '9999-12-30']) {
    assert.throws(() => planLifecycleTransition(contacted, 'flight', '', 90, start, date));
  }
  assert.throws(() => planLifecycleTransition(pending, 'contact', '', 90, start, '2026-12-01'));
  assert.equal(canManageLifecycle('ADMIN'), true);
  assert.equal(canManageLifecycle('EMPLOYEE'), true);
  assert.equal(canManageLifecycle('COMPANY'), false);
});

test('retirement keeps previous deadlines as history and is idempotent', () => {
  const deadline = '2026-10-01T00:00:00.000Z';
  for (const status of ['contacted', 'problematic_contract'] as const) {
    const retired = retireUnflownCountdown({ ...contacted, status, countdownDeadline: deadline });
    assert.equal(retired.status, status);
    assert.equal(retired.countdownDeadline, null);
    assert.equal(retired.legacyCountdownDeadline, deadline);
    assert.equal(retireUnflownCountdown(retired), retired);
  }
  assert.equal(retireUnflownCountdown(flight), flight);
  const completed = { ...contacted, status: 'successful_contract' as const, countdownDeadline: deadline };
  assert.equal(retireUnflownCountdown(completed), completed);
});

test('assigning a hiring company keeps lifecycle dates', () => {
  const updated = step(flight, 'assign_company', start.toISOString());
  assert.equal(updated.version, flight.version + 1);
  assert.deepEqual({ ...updated, version: flight.version }, flight);
});

test('countdown formatting handles sub-hour, sub-day, full-day boundaries, and invalid dates safely',()=>{
 assert.equal(formatCountdownRemaining(90*86400000-500),'90d 0h remaining');
 assert.equal(formatCountdownRemaining(2*86400000+3*3600000),'2d 3h remaining');
 assert.equal(formatCountdownRemaining(5*3600000+30*60000),'5h 30m remaining');
 assert.equal(formatCountdownRemaining(45*60000),'45m remaining');
 assert.equal(formatCountdownRemaining(5000),'1m remaining');
 assert.equal(formatCountdownRemaining(0),'Expired');
 assert.deepEqual(countdown({countdownDeadline:'not-a-date',stoppedAt:null},Date.now()),{started:false,stopped:false,expired:false,remainingMs:0});
});
