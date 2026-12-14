import crypto from 'node:crypto';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { canManageLifecycle, LifecycleError, planLifecycleTransition, type LifecycleAction, type LifecycleState } from './contract-lifecycle.ts';
const iso = (value: unknown) => value == null ? null : (value instanceof Date ? value : new Date(String(value))).toISOString();
const sqlDate = (value: string | null) => value ? value.replace('T',' ').replace('Z','') : null;
export function stateFromRow(row?: RowDataPacket): LifecycleState {
  return { status: row?.status || 'pending_contact', contactedAt: iso(row?.contacted_at), countdownDeadline: iso(row?.countdown_deadline), stoppedAt: iso(row?.stopped_at), completedAt: iso(row?.completed_at), finalDecisionAt: iso(row?.final_decision_at), version: row?.version || 0 };
}
export async function transitionLifecycle(pool: Pool, workerId: string, actor: {id: string; role: string}, input: {action: LifecycleAction; notes?: string; supportingNotes?: string; contractedCompanyId?: string; contactedAt?: string; countdownDeadline?: string; expectedVersion: number; requestId: string}) {
  if (!canManageLifecycle(actor.role)) throw new LifecycleError('Access denied', 403);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [workers] = await conn.query<RowDataPacket[]>('SELECT id,contracted_company_id FROM workers WHERE id=? FOR UPDATE', [workerId]);
    if (!workers.length) throw new LifecycleError('Worker not found',404);
    const [previous] = await conn.query<RowDataPacket[]>('SELECT id FROM lifecycle_events WHERE request_id=?', [input.requestId]);
    if (previous.length) throw new LifecycleError('This request has already been submitted.');
    const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM worker_lifecycle WHERE worker_id=? FOR UPDATE',[workerId]);
    const state = stateFromRow(rows[0]);
    if (state.version !== input.expectedVersion) throw new LifecycleError('The worker was changed by another user. Refresh and try again.');
    const [settings] = await conn.query<RowDataPacket[]>('SELECT duration_days FROM contract_settings WHERE id=1');
    const [times] = await conn.query<RowDataPacket[]>('SELECT UTC_TIMESTAMP(3) AS now');
    const now = new Date(times[0].now);
    const next = planLifecycleTransition(state, input.action, input.notes || '', Number(settings[0]?.duration_days ?? 90), now);
    let hiredCompanyId = workers[0].contracted_company_id;
    let hiredCompanyName: string | null = null;
    if (input.contractedCompanyId && !['contact','assign_company'].includes(input.action)) throw new LifecycleError('Use the hiring-company action to change company.',400);
    if (input.action === 'contact' || input.action === 'assign_company') {
      hiredCompanyId = input.contractedCompanyId || hiredCompanyId;
      if (!hiredCompanyId) throw new LifecycleError('Select the hiring company.',400);
      const [hiringCompanies] = await conn.query<RowDataPacket[]>('SELECT id,name_en FROM companies WHERE id=? AND is_active=TRUE',[hiredCompanyId]);
      if (!hiringCompanies.length) throw new LifecycleError('Select an active hiring company.',400);
      hiredCompanyName = hiringCompanies[0].name_en;
      if (input.action === 'contact') await conn.query('UPDATE workers SET contracted_company_id=?,contracted_at=?,updated_by_id=? WHERE id=?',[hiredCompanyId,sqlDate(next.contactedAt),actor.id,workerId]);
      else await conn.query('UPDATE workers SET contracted_company_id=?,updated_by_id=? WHERE id=?',[hiredCompanyId,actor.id,workerId]);
    }
    let problemId: string | null = null;
    if (input.action === 'report_problem') {
      problemId = crypto.randomUUID();
      await conn.query('INSERT INTO contract_problems (id,worker_id,description,supporting_notes,reported_by,reported_at) VALUES (?,?,?,?,?,?)',[problemId,workerId,input.notes!.trim(),input.supportingNotes?.trim() || null,actor.id,sqlDate(now.toISOString())]);
    }
    if (['add_note','solve','unsolved'].includes(input.action)) {
      const [problems] = await conn.query<RowDataPacket[]>('SELECT id FROM contract_problems WHERE worker_id=? AND decision IS NULL FOR UPDATE',[workerId]);
      if (problems.length !== 1) throw new LifecycleError('Exactly one open problem is required.');
      problemId = problems[0].id;
      if (input.action !== 'add_note') await conn.query('UPDATE contract_problems SET decision=?,resolved_by=?,resolved_at=?,resolution_notes=? WHERE id=?',[input.action === 'solve' ? 'solved' : 'unsolved',actor.id,sqlDate(now.toISOString()),input.notes!.trim(),problemId]);
    }
    await conn.query(`INSERT INTO worker_lifecycle (worker_id,status,contacted_at,countdown_deadline,stopped_at,completed_at,final_decision_at,version) VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status),contacted_at=VALUES(contacted_at),countdown_deadline=VALUES(countdown_deadline),stopped_at=VALUES(stopped_at),completed_at=VALUES(completed_at),final_decision_at=VALUES(final_decision_at),version=VALUES(version)`,[workerId,next.status,sqlDate(next.contactedAt),sqlDate(next.countdownDeadline),sqlDate(next.stoppedAt),sqlDate(next.completedAt),sqlDate(next.finalDecisionAt),next.version]);
    await conn.query('INSERT INTO lifecycle_events (id,worker_id,request_id,previous_status,new_status,action,actor_id,occurred_at,notes,problem_id,version) VALUES (?,?,?,?,?,?,?,?,?,?,?)',[crypto.randomUUID(),workerId,input.requestId,state.status,next.status,input.action,actor.id,sqlDate(now.toISOString()),['contact','assign_company'].includes(input.action) ? [input.notes?.trim(), `Hiring company: ${hiredCompanyName} (${hiredCompanyId}); original contact: ${next.contactedAt}; original deadline: ${next.countdownDeadline}`].filter(Boolean).join('\n') : input.notes?.trim() || null,problemId,next.version]);
    await conn.query('INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,metadata,created_at) VALUES (?,?,?,?,?,?,?)',[`aud_${crypto.randomUUID().slice(0,12)}`,actor.id,`LIFECYCLE_${input.action.toUpperCase()}`,'Worker',workerId,JSON.stringify({previousStatus:state.status,newStatus:next.status,problemId,contractedCompanyId:hiredCompanyId,contactedAt:next.contactedAt,countdownDeadline:next.countdownDeadline}),sqlDate(now.toISOString())]);
    await conn.commit();
    return next;
  } catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
}
