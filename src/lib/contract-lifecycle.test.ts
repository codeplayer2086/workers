import test from 'node:test';
import assert from 'node:assert/strict';
import { countdown, planLifecycleTransition, canManageLifecycle, type LifecycleState } from './contract-lifecycle';
const pending:LifecycleState={status:'pending_contact',contactedAt:null,countdownDeadline:null,stoppedAt:null,completedAt:null,finalDecisionAt:null,version:0};
const start=new Date('2026-12-01T00:00:00Z');
const step=(state:LifecycleState,action:Parameters<typeof planLifecycleTransition>[1],date:string,notes='notes')=>planLifecycleTransition(state,action,notes,30,new Date(date));
test('countdown begins only at contact; success is terminal and freezes remaining time',()=>{
 assert.equal(countdown(pending).started,false);
 const contact=planLifecycleTransition(pending,'contact','',30,start);
 assert.equal(contact.countdownDeadline,'2026-12-31T00:00:00.000Z');
 const success=step(contact,'success','2026-12-10T00:00:00Z');
 assert.equal(success.status,'successful_contract');
 assert.equal(countdown(success,Date.parse('2027-01-10')).remainingMs,21*86400000);
 assert.throws(()=>step(success,'report_problem','2026-12-11'));
});
test('problem investigation, notes, and solved decisions never change original dates',()=>{
 const contact=planLifecycleTransition(pending,'contact','',30,start);
 let state=step(contact,'report_problem','2026-12-10');
 state=step(state,'add_note','2026-12-12');
 state=step(state,'solve','2026-12-15');
 assert.equal(state.status,'contacted');
 assert.equal(state.contactedAt,contact.contactedAt);assert.equal(state.countdownDeadline,contact.countdownDeadline);assert.equal(state.stoppedAt,null);
 assert.equal(countdown(state,Date.parse('2026-12-16')).remainingMs,15*86400000);
 state=step(state,'report_problem','2026-12-17');state=step(state,'solve','2026-12-18');
 assert.equal(state.countdownDeadline,contact.countdownDeadline);
});
test('unsolved problem returns worker and stops countdown',()=>{
 let state=planLifecycleTransition(pending,'contact','',30,start);state=step(state,'report_problem','2026-12-10');state=step(state,'unsolved','2026-12-15');
 assert.equal(state.status,'return');assert.equal(state.finalDecisionAt,'2026-12-15T00:00:00.000Z');assert.ok(state.stoppedAt);
 assert.throws(()=>step(state,'solve','2026-12-16'));
});
test('expiry during a problem remains expired after solving; configuration changes do not reset dates',()=>{
 const contact=planLifecycleTransition(pending,'contact','',30,start);
 const problem=step(contact,'report_problem','2026-12-10');
 assert.equal(countdown(problem,Date.parse('2027-01-01')).expired,true);
 const solved=planLifecycleTransition(problem,'solve','fixed',90,new Date('2027-01-02'));
 assert.equal(solved.countdownDeadline,contact.countdownDeadline);assert.equal(countdown(solved,Date.parse('2027-01-02')).expired,true);
});
test('invalid transitions, missing notes, and roles are rejected',()=>{
 for(const action of ['success','report_problem','solve','unsolved','add_note'] as const)assert.throws(()=>planLifecycleTransition(pending,action,'notes',30,start));
 const contacted=planLifecycleTransition(pending,'contact','',30,start);
 assert.throws(()=>planLifecycleTransition(contacted,'report_problem','  ',30,start));
 const problem=planLifecycleTransition(contacted,'report_problem','problem',30,start);
 for(const action of ['solve','unsolved','add_note'] as const)assert.throws(()=>planLifecycleTransition(problem,action,' ',30,start));
 assert.equal(canManageLifecycle('ADMIN'),true);assert.equal(canManageLifecycle('EMPLOYEE'),true);assert.equal(canManageLifecycle('COMPANY_REPRESENTATIVE'),false);
});

test('custom contact/deadline dates are normalized to UTC and survive problems',()=>{
 const custom={contactedAt:'2026-11-01T10:00:00+06:00',countdownDeadline:'2026-12-20T10:00:00+06:00'};
 const contacted=planLifecycleTransition(pending,'contact','backdated contract',30,start,custom);
 assert.equal(contacted.contactedAt,'2026-11-01T04:00:00.000Z');
 assert.equal(contacted.countdownDeadline,'2026-12-20T04:00:00.000Z');
 const reported=planLifecycleTransition(contacted,'report_problem','problem',90,start);
 const solved=planLifecycleTransition(reported,'solve','fixed',90,start);
 assert.equal(solved.contactedAt,contacted.contactedAt);assert.equal(solved.countdownDeadline,contacted.countdownDeadline);
 assert.throws(()=>planLifecycleTransition(reported,'solve','fixed',90,start,custom));
});
test('custom start alone uses configured duration; past deadlines stay expired',()=>{
 const contacted=planLifecycleTransition(pending,'contact','',30,start,{contactedAt:'2026-10-01T00:00:00Z'});
 assert.equal(contacted.countdownDeadline,'2026-10-31T00:00:00.000Z');assert.equal(countdown(contacted,start.getTime()).expired,true);
 const explicit=planLifecycleTransition(pending,'contact','',30,start,{contactedAt:'2026-10-01T00:00:00Z',countdownDeadline:'2026-10-15T00:00:00Z'});
 assert.equal(countdown(explicit,start.getTime()).expired,true);
});
test('invalid, future contact dates, and deadlines on or before contact are rejected',()=>{
 for(const dates of [
  {contactedAt:'invalid'}, {contactedAt:'2027-01-01T00:00:00Z'},
  {contactedAt:'2026-11-01T00:00:00Z',countdownDeadline:'2026-10-01T00:00:00Z'},
  {contactedAt:'2026-11-01T00:00:00Z',countdownDeadline:'2026-11-01T00:00:00Z'},
  {countdownDeadline:'invalid'},
 ]) assert.throws(()=>planLifecycleTransition(pending,'contact','',30,start,dates));
});

test('assigning a hiring company does not change lifecycle state or countdown dates',()=>{
 const original=planLifecycleTransition(pending,'contact','',30,start,{contactedAt:'2026-11-01T00:00:00Z'});
 const updated=planLifecycleTransition(original,'assign_company','',30,start);
 assert.equal(updated.status,original.status);assert.equal(updated.contactedAt,original.contactedAt);assert.equal(updated.countdownDeadline,original.countdownDeadline);assert.equal(updated.stoppedAt,null);assert.equal(updated.version,original.version+1);
 const completed=planLifecycleTransition(original,'success','',30,start);
 const assigned=planLifecycleTransition(completed,'assign_company','',30,start);
 assert.equal(assigned.stoppedAt,completed.stoppedAt);assert.equal(assigned.status,'successful_contract');
});
