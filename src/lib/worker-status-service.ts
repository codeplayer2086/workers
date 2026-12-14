import crypto from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/index.ts';
import { completeContractIfDue, LifecycleError, planLifecycleTransition, retireUnflownCountdown, type LifecycleState } from './contract-lifecycle.ts';
import { emptyLifecycle } from './worker-directory-lifecycle.ts';
import { workerCoreMissing } from './worker-operations-policy.ts';
import { decode, event, initializeWorker, projectLifecycle, snapshotVideo, transaction, workerProfile } from './worker-operations-service.ts';
import { createAsyncCache } from './async-cache.ts';

export const WORKER_STATUS_ACTIONS = ['publish', 'unpublish', 'contact', 'flight', 'report_problem', 'solve', 'return'] as const;
export interface WorkerStatusInput {
  action: typeof WORKER_STATUS_ACTIONS[number];
  requestId: string;
  expectedVersion: number;
  companyId?: string;
  flightDate?: string;
  notes?: string;
}
const sqlDate = (value: string) => new Date(value).toISOString().replace('T', ' ').replace('Z', '');

async function savePlacementState(conn: PoolConnection, workerId: string, placementId: string, state: LifecycleState) {
  await conn.query('UPDATE worker_placements SET state=? WHERE id=?', [JSON.stringify(state), placementId]);
  await projectLifecycle(conn, workerId, state);
}

async function updatePlacementClock(conn: PoolConnection, workerId: string, placement: RowDataPacket, now: Date) {
  const state: LifecycleState = decode(placement.state);
  const active = retireUnflownCountdown(state);
  const next = completeContractIfDue(active, now);
  if (next === state) return false;
  await savePlacementState(conn, workerId, placement.id, next);
  await conn.query('UPDATE worker_operations SET version=version+1,updated_at=UTC_TIMESTAMP(3) WHERE worker_id=?', [workerId]);
  await event(conn, workerId, null, active === state ? 'CONTRACT_SUCCESSFUL' : 'LEGACY_COUNTDOWN_RETIRED',
    { ...next, previousStatus: state.status }, placement.id);
  return true;
}

// Called on reads as well as by the server clock; worker locks make repeated runs safe.
export async function completeExpiredWorkerContracts(workerId?: string) {
  if (!workerId) {
    const [uninitialized] = await pool.query<RowDataPacket[]>(
      "SELECT w.id FROM workers w LEFT JOIN worker_operations o ON o.worker_id=w.id JOIN worker_lifecycle l ON l.worker_id=w.id WHERE o.worker_id IS NULL AND w.contracted_company_id IS NOT NULL AND l.status IN ('pending_contact','contacted','problematic_contract') AND l.countdown_deadline IS NOT NULL",
    );
    for (const row of uninitialized) {
      try { await transaction(conn => initializeWorker(conn, row.id)); }
      catch (error) { console.error('Failed to initialize worker with a legacy countdown:', row.id, error); }
    }
  }
  const [placements] = await pool.query<RowDataPacket[]>(
    `SELECT p.worker_id,p.state FROM worker_placements p JOIN worker_operations o ON o.current_placement_id=p.id
      WHERE (JSON_UNQUOTE(JSON_EXTRACT(p.state,'$.status'))='flight'
        OR (JSON_UNQUOTE(JSON_EXTRACT(p.state,'$.status')) IN ('pending_contact','contacted','problematic_contract')
          AND NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p.state,'$.countdownDeadline')), 'null') IS NOT NULL
          AND NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p.state,'$.flightDate')), 'null') IS NULL))` + (workerId ? ' AND p.worker_id=?' : ''),
    workerId ? [workerId] : [],
  );
  const now = new Date();
  let changed = false;
  for (const candidate of placements) {
    const state: LifecycleState = decode(candidate.state);
    if (retireUnflownCountdown(state) === state && completeContractIfDue(state, now) === state) continue;
    try {
      const updated = await transaction(async conn => {
        const { operations } = await initializeWorker(conn, candidate.worker_id);
        const [current] = await conn.query<RowDataPacket[]>('SELECT * FROM worker_placements WHERE id=? FOR UPDATE', [operations.current_placement_id]);
        return current[0] ? updatePlacementClock(conn, candidate.worker_id, current[0], now) : false;
      });
      changed ||= updated;
    } catch (error) {
      console.error('Failed to update contract countdown for worker:', candidate.worker_id, error);
    }
  }
  return changed;
}

let clock: ReturnType<typeof setInterval> | undefined;
const clockCheck = createAsyncCache<void>(30_000);

export function checkWorkerContractClock(): Promise<void> {
  return clockCheck.get(async () => {
    try { await completeExpiredWorkerContracts(); }
    catch (error) { console.error('Contract countdown update failed:', error); }
  });
}

export function startWorkerContractClock() {
  if (clock) return;
  const tick = () => { void checkWorkerContractClock(); };
  clock = setInterval(() => { void tick(); }, 30000);
  clock.unref();
  void tick();
}

export async function changeWorkerStatus(workerId: string, actorId: string, input: WorkerStatusInput) {
  return transaction(async conn => {
    const { worker, operations } = await initializeWorker(conn, workerId);
    const [prior] = await conn.query<RowDataPacket[]>('SELECT * FROM worker_operation_events WHERE id=?', [input.requestId]);
    if (prior[0]) {
      const original = decode(prior[0].details).input;
      if (prior[0].worker_id !== workerId || prior[0].actor_id !== actorId || JSON.stringify(original) !== JSON.stringify(input)) throw new LifecycleError('This confirmation was already used for another change.');
      return { ok: true };
    }
    if (operations.archived) throw new LifecycleError('This worker is archived.');
    if (operations.version !== input.expectedVersion) throw new LifecycleError('This worker changed. Refresh and try again.');
    const now = new Date();
    const [placements] = await conn.query<RowDataPacket[]>('SELECT * FROM worker_placements WHERE id=? FOR UPDATE', [operations.current_placement_id]);
    let placement = placements[0];
    const profile = workerProfile(worker);
    let details: Record<string, any> = { input };
    let action: string = input.action;
    let state: LifecycleState | undefined;
    let completed: LifecycleState | undefined;

    if (input.action === 'publish') {
      if (placement) throw new LifecycleError('A hired worker cannot be published as available.');
      const missing = workerCoreMissing(profile);
      if (missing.length) throw new LifecycleError('Complete these details before publishing: ' + missing.join(', '), 400);
      const snapshot = await snapshotVideo({ ...profile, status: 'PUBLISHED' }, workerId);
      await conn.query('UPDATE worker_operations SET published=TRUE,approved_profile=? WHERE worker_id=?', [JSON.stringify(snapshot), workerId]);
      await conn.query("UPDATE workers SET status='PUBLISHED',updated_by_id=?,updated_at=UTC_TIMESTAMP() WHERE id=?", [actorId, workerId]);
      action = 'PROFILE_PUBLISHED';
    } else if (input.action === 'unpublish') {
      if (placement || !operations.published) throw new LifecycleError('This worker is not in the available published list.');
      await conn.query('UPDATE worker_operations SET published=FALSE WHERE worker_id=?', [workerId]);
      await conn.query("UPDATE workers SET status='UNPUBLISHED',updated_by_id=?,updated_at=UTC_TIMESTAMP() WHERE id=?", [actorId, workerId]);
      action = 'PROFILE_UNPUBLISHED';
    } else if (input.action === 'contact') {
      if (!placement && !operations.published) throw new LifecycleError('Publish this worker before recording the hiring company.');
      if (placement && decode(placement.state).status !== 'pending_contact') throw new LifecycleError('This worker already has an active contract.');
      const companyId = placement?.company_id || input.companyId;
      if (!companyId || (placement && input.companyId && input.companyId !== placement.company_id)) throw new LifecycleError('Select the hiring company.', 400);
      const [companies] = await conn.query<RowDataPacket[]>('SELECT * FROM companies WHERE id=? AND is_active=TRUE', [companyId]);
      if (!companies[0]) throw new LifecycleError('Select an active hiring company.', 400);
      state = planLifecycleTransition(placement ? decode(placement.state) : emptyLifecycle(), 'contact', '', 0, now);
      if (!placement) {
        const [templates] = await conn.query<RowDataPacket[]>('SELECT * FROM company_cv_templates WHERE company_id=?', [companyId]);
        const snapshot = await snapshotVideo({ ...profile, status: 'CONTRACTED', contractedCompanyId: companyId, contractedCompanyName: companies[0].name_en, contractedAt: state.contactedAt, companySnapshot: workerProfile(companies[0]), templateSnapshot: templates[0] ? workerProfile(templates[0]) : null }, workerId);
        const placementId = crypto.randomUUID();
        await conn.query('INSERT INTO worker_placements (id,worker_id,company_id,profile,state,placed_at,placed_by) VALUES (?,?,?,?,?,?,?)', [placementId, workerId, companyId, JSON.stringify(snapshot), JSON.stringify(state), sqlDate(state.contactedAt!), actorId]);
        placement = { id: placementId, company_id: companyId } as RowDataPacket;
      } else {
        await conn.query('UPDATE worker_placements SET placed_at=COALESCE(placed_at,?) WHERE id=?', [sqlDate(state.contactedAt!), placement.id]);
      }
      await conn.query('UPDATE worker_operations SET current_placement_id=?,published=FALSE WHERE worker_id=?', [placement.id, workerId]);
      await conn.query("UPDATE workers SET status='CONTRACTED',contracted_company_id=?,contracted_at=?,updated_by_id=?,updated_at=UTC_TIMESTAMP() WHERE id=?", [companyId, sqlDate(state.contactedAt!), actorId, workerId]);
      details = { ...details, companyId, companyName: companies[0].name_en };
      action = 'CONTRACT_STARTED';
    } else {
      if (!placement) throw new LifecycleError('This worker has no active contract.');
      const previous: LifecycleState = decode(placement.state);
      if (input.action === 'flight') {
        const [settings] = await conn.query<RowDataPacket[]>('SELECT duration_days FROM contract_settings WHERE id=1');
        state = planLifecycleTransition(previous, 'flight', '', Number(settings[0]?.duration_days ?? 90), now, input.flightDate);
        action = 'FLIGHT_RECORDED';
      } else if (input.action === 'report_problem') {
        if (!previous.flightDate) throw new LifecycleError('Record the flight date before reporting a problem.');
        if (!input.notes?.trim()) throw new LifecycleError('Describe the problem.', 400);
        if (completeContractIfDue(previous, now) !== previous) throw new LifecycleError('This contract has completed. Refresh the worker.');
        state = planLifecycleTransition(previous, 'report_problem', input.notes, 90, now);
        action = 'report_problem';
      } else {
        const notes = input.notes?.trim() || (input.action === 'solve' ? 'Problem resolved' : 'Worker returned');
        state = planLifecycleTransition(previous, input.action === 'return' ? 'unsolved' : 'solve', notes, 90, now);
        details.notes = notes;
        action = input.action === 'return' ? 'CONTRACT_RETURNED' : 'solve';
        if (input.action === 'return') {
          await conn.query('UPDATE worker_placements SET ended_at=?,end_reason=? WHERE id=?', [sqlDate(now.toISOString()), notes, placement.id]);
          await conn.query('UPDATE worker_operations SET current_placement_id=NULL,published=FALSE WHERE worker_id=?', [workerId]);
          await conn.query("UPDATE workers SET status='UNPUBLISHED',contracted_company_id=NULL,contracted_at=NULL,updated_by_id=?,updated_at=UTC_TIMESTAMP() WHERE id=?", [actorId, workerId]);
        }
      }
      details = { ...details, notes: details.notes || input.notes, previousStatus: previous.status };
    }
    if (state && placement) {
      completed = completeContractIfDue(state, now);
      await savePlacementState(conn, workerId, placement.id, completed);
      details = { ...details, ...state };
    }
    // Retain old requests as history, while preventing a stale request from changing this worker later.
    await conn.query("UPDATE worker_approvals SET status='changes_requested',decided_by=?,decided_at=UTC_TIMESTAMP(3),decision_notes='Replaced by direct status controls' WHERE worker_id=? AND status='pending'", [actorId, workerId]);
    await conn.query('UPDATE worker_operations SET version=version+1,updated_at=UTC_TIMESTAMP(3) WHERE worker_id=?', [workerId]);
    await conn.query('INSERT INTO worker_operation_events VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(3))', [input.requestId, workerId, placement?.id || null, actorId, action, JSON.stringify(details)]);
    if (completed && state && completed !== state) await event(conn, workerId, null, 'CONTRACT_SUCCESSFUL', { ...completed, previousStatus: state.status }, placement!.id);
    return { ok: true };
  });
}
