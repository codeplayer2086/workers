import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/index.ts';
import { resolveUploadRoot } from './runtime-config.ts';
import { emptyLifecycle } from './worker-directory-lifecycle.ts';
import { planLifecycleTransition, LifecycleError } from './contract-lifecycle.ts';
import { workerCoreMissing, availableWorkerRequests, type ApprovalKind } from './worker-operations-policy.ts';
export const decode = (v: any): any => typeof v === 'string' ? JSON.parse(v) : v;
export function workerProfile(row: Record<string, any>) {
  return Object.fromEntries(Object.entries(row).map(([key,value]) => [key.replace(/_([a-z])/g,(_,c)=>c.toUpperCase()), value instanceof Date ? value.toISOString() : ['skills_matrix','previous_countries','visible_fields'].includes(key) && typeof value==='string' ? decode(value) : value]));
}
export async function event(conn: PoolConnection, workerId: string, actor: string | null, action: string, details: any, placementId: string | null = null) {
  await conn.query('INSERT INTO worker_operation_events VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(3))',[crypto.randomUUID(),workerId,placementId,actor,action,JSON.stringify(details)]);
}
export function profileFingerprint(profile:Record<string,any>){
 const ignored=new Set(['status','updatedAt','updatedById','registeredById','createdAt','contractedAt','contractedCompanyId','contractedNotes']);
 const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 return crypto.createHash('sha256').update(JSON.stringify(canonical(Object.fromEntries(Object.entries(profile).filter(([key])=>!ignored.has(key)))))).digest('hex');
}
function workerVideoPath(workerId: string) {
  return path.join(resolveUploadRoot(process.env), 'worker-videos', crypto.createHash('sha256').update(workerId).digest('hex') + '.mp4');
}

export async function currentVideoRevision(workerId: string) {
  try {
    const stat = await fs.promises.stat(workerVideoPath(workerId));
    return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export async function snapshotVideo(profile: Record<string, any>, workerId: string) {
  const source = workerVideoPath(workerId);
  const revision = await currentVideoRevision(workerId);
  if (!revision) return { ...profile, videoSnapshot: null, videoRevision: null };
  const id = crypto.randomUUID() + '.mp4';
  const dir = path.join(path.dirname(source), 'snapshots');
  await fs.promises.mkdir(dir, { recursive: true });
  const snapshot = path.join(dir, id);
  try {
    await fs.promises.copyFile(source, snapshot);
    if (revision !== await currentVideoRevision(workerId)) throw new LifecycleError('Video changed during review preparation. Retry.');
  } catch (error) {
    await fs.promises.rm(snapshot, { force: true }).catch(() => {});
    throw error;
  }
  return { ...profile, videoSnapshot: id, videoRevision: revision };
}
export async function projectLifecycle(conn:PoolConnection,id:string,state:any){
 const date=(v:any)=>v?new Date(v).toISOString().replace('T',' ').replace('Z',''):null;
 await conn.query('INSERT INTO worker_lifecycle (worker_id,status,contacted_at,countdown_deadline,stopped_at,completed_at,final_decision_at,version) VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status),contacted_at=VALUES(contacted_at),countdown_deadline=VALUES(countdown_deadline),stopped_at=VALUES(stopped_at),completed_at=VALUES(completed_at),final_decision_at=VALUES(final_decision_at),version=VALUES(version)',[id,state.status,date(state.contactedAt),date(state.countdownDeadline),date(state.stoppedAt),date(state.completedAt),date(state.finalDecisionAt),state.version]);
}
export async function initializeWorker(conn: PoolConnection, id: string) {
  const [rows]=await conn.query<RowDataPacket[]>('SELECT * FROM workers WHERE id=? FOR UPDATE',[id]);
  if (!rows.length) throw new LifecycleError('Worker not found',404);
  const w=rows[0];
  const [existing]=await conn.query<RowDataPacket[]>('SELECT * FROM worker_operations WHERE worker_id=? FOR UPDATE',[id]);
  if(existing.length)return {worker:w,operations:existing[0]};
  // Backfill on first access, retaining the source facts and explicitly marking legacy placement history.
  let placementId:string|null=null;
  if(w.contracted_company_id){
    placementId='legacy_'+crypto.createHash('sha256').update(id).digest('hex').slice(0,40);
    const [states]=await conn.query<RowDataPacket[]>('SELECT * FROM worker_lifecycle WHERE worker_id=?',[id]);
    const raw=states[0];const state=raw?{status:raw.status,contactedAt:raw.contacted_at,countdownDeadline:raw.countdown_deadline,stoppedAt:raw.stopped_at,completedAt:raw.completed_at,finalDecisionAt:raw.final_decision_at,version:raw.version}:emptyLifecycle();
    await conn.query('INSERT IGNORE INTO worker_placements (id,worker_id,company_id,profile,state,placed_at,ended_at,end_reason,legacy) VALUES (?,?,?,?,?,?,?, ?,TRUE)',[placementId,id,w.contracted_company_id,JSON.stringify(await snapshotVideo(workerProfile(w),id)),JSON.stringify(state),w.contracted_at||null,state.status==='return' ? raw?.final_decision_at || null:null,state.status==='return'?'Legacy return':null]);
    await conn.query("INSERT IGNORE INTO worker_operation_events (id,worker_id,placement_id,actor_id,action,details,occurred_at) SELECT e.id,e.worker_id,?,e.actor_id,e.action,JSON_OBJECT('notes',e.notes,'status',e.new_status,'previousStatus',e.previous_status,'supportingNotes',p.supporting_notes,'description',p.description,'resolution',p.resolution_notes),e.occurred_at FROM lifecycle_events e LEFT JOIN contract_problems p ON p.id=e.problem_id WHERE e.worker_id=?",[placementId,id]);
    if(state.status==='return')placementId=null;
  }
  const [unlinked]=w.contracted_company_id?[[]]:await conn.query<RowDataPacket[]>("SELECT worker_id FROM worker_lifecycle WHERE worker_id=? AND status<>'pending_contact'",[id]);
  const published=w.status==='PUBLISHED'&&!unlinked.length;
  if(unlinked.length)await event(conn,id,w.registered_by_id,'MIGRATION_REVIEW_REQUIRED',{reason:'Legacy follow-up has no confirmed company; catalog visibility held for admin review.'});
  await conn.query('INSERT INTO worker_operations (worker_id,version,published,archived,approved_profile,current_placement_id,updated_at) VALUES (?,0,?,FALSE,?,?,UTC_TIMESTAMP(3))',[id,published,JSON.stringify(await snapshotVideo(workerProfile(w),id)),placementId]);
  if(w.status==='CONTRACTED'&&!placementId)await event(conn,id,w.registered_by_id,'MIGRATION_REVIEW_REQUIRED',{reason:'Contracted worker has no confirmed current company'});
  const [result]=await conn.query<RowDataPacket[]>('SELECT * FROM worker_operations WHERE worker_id=? FOR UPDATE',[id]);
  return {worker:w,operations:result[0]};
}
export async function transaction<T>(run:(conn:PoolConnection)=>Promise<T>) {
  const conn=await pool.getConnection();try {await conn.beginTransaction();const result=await run(conn);await conn.commit();return result;}catch(error){await conn.rollback();throw error;}finally{conn.release();}
}

export async function backfillWorkerOperations() {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT w.id FROM workers w LEFT JOIN worker_operations o ON o.worker_id=w.id WHERE o.worker_id IS NULL',
  );
  for (const { id } of rows) await transaction(conn => initializeWorker(conn, id));
}

export async function archiveWorker(workerId: string, actorId: string) {
  await transaction(async conn => {
    const { operations } = await initializeWorker(conn, workerId);
    if (operations.archived) return;
    if (operations.current_placement_id) {
      throw new LifecycleError('End the current placement before deleting this worker.');
    }
    await conn.query(
      'UPDATE worker_operations SET archived=TRUE, published=FALSE, version=version+1, updated_at=UTC_TIMESTAMP(3) WHERE worker_id=?',
      [workerId],
    );
    await event(conn, workerId, actorId, 'WORKER_ARCHIVED', {});
  });
}

export async function requestApproval(id:string,actor:string,input:{requestId:string;kind:ApprovalKind;notes:string;companyId?:string;placementId?:string;expectedVersion:number}) {
  return transaction(async conn=>{
    const {worker,operations:o}=await initializeWorker(conn,id);
    const [prior]=await conn.query<RowDataPacket[]>('SELECT * FROM worker_approvals WHERE id=?',[input.requestId]);
    if(prior.length){if(prior[0].requested_by!==actor||prior[0].worker_id!==id||!['requestId','kind','notes','companyId','placementId','expectedVersion'].every(key=>(decode(prior[0].payload)[key]??null)===((input as any)[key]??null)))throw new LifecycleError('Confirmation ID already used');return prior[0];}
    if(o.version!==input.expectedVersion)throw new LifecycleError('Worker changed. Refresh before submitting.');
    if(o.archived)throw new LifecycleError('Archived worker cannot be changed');
    const [active]=await conn.query<RowDataPacket[]>('SELECT state FROM worker_placements WHERE id=?',[o.current_placement_id]);
    if(!availableWorkerRequests(o,workerProfile(worker),active[0]?decode(active[0].state).status:undefined).includes(input.kind))throw new LifecycleError('This action is not available for the current worker and placement.');
    if(input.kind==='publish'&&workerCoreMissing(workerProfile(worker)).length)throw new LifecycleError('Complete required profile fields and both photos before publication.',400);
    if(input.kind==='place'&&(!o.published||o.current_placement_id))throw new LifecycleError('Only published available workers can be placed.');
    if(['success','return','release'].includes(input.kind)&&!o.current_placement_id)throw new LifecycleError('No current placement.');
    const [pending]=await conn.query<RowDataPacket[]>("SELECT id FROM worker_approvals WHERE worker_id=? AND kind=? AND status='pending'",[id,input.kind]);if(pending.length)throw new LifecycleError('An approval request is already pending.');
    await conn.query('INSERT INTO worker_approvals (id,worker_id,placement_id,kind,expected_version,payload,requested_by,requested_at) VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP(3))',[input.requestId,id,o.current_placement_id,input.kind,o.version,JSON.stringify(input.kind==='publish'?{...input,profileSnapshot:await snapshotVideo(workerProfile(worker),id),profileFingerprint:profileFingerprint(workerProfile(worker))}:input),actor]);
    await event(conn,id,actor,'APPROVAL_REQUESTED',input,o.current_placement_id);return {id:input.requestId};
  });
}
export async function decideApproval(requestId:string,actor:string,approve:boolean,notes:string) {
 return transaction(async conn=>{
  const [initial]=await conn.query<RowDataPacket[]>('SELECT * FROM worker_approvals WHERE id=?',[requestId]);if(!initial.length)throw new LifecycleError('Request not found',404);
  const id=initial[0].worker_id;const {worker,operations:o}=await initializeWorker(conn,id);
  const [locked]=await conn.query<RowDataPacket[]>('SELECT * FROM worker_approvals WHERE id=? FOR UPDATE',[requestId]);const r=locked[0];if(r.status!=='pending')throw new LifecycleError('Request already decided.');
  const data=decode(r.payload);
  if(approve){
   if(r.expected_version!==o.version)throw new LifecycleError('Worker changed since submission. Request changes and resubmit.');
   if(r.kind==='publish'){
    if(!data.profileSnapshot||data.profileFingerprint!==profileFingerprint(workerProfile(worker))||data.profileSnapshot.videoRevision!==await currentVideoRevision(id))throw new LifecycleError('Submitted profile or video changed. Request changes and resubmit.');
    const missing=workerCoreMissing(data.profileSnapshot);if(missing.length)throw new LifecycleError(missing.join(', '),400);
    await conn.query('UPDATE worker_operations SET published=TRUE,approved_profile=? WHERE worker_id=?',[JSON.stringify({...data.profileSnapshot,status:'PUBLISHED'}),id]);await conn.query("UPDATE workers SET status=? WHERE id=?",[o.current_placement_id?'CONTRACTED':'PUBLISHED',id]);
   }else if(r.kind==='place'){
    if(!o.published||o.current_placement_id)throw new LifecycleError('Worker is not available.');
    const [companies]=await conn.query<RowDataPacket[]>('SELECT * FROM companies WHERE id=? AND is_active=TRUE',[data.companyId]);if(!companies.length)throw new LifecycleError('Select an active company.',400);
    const [templates]=await conn.query<RowDataPacket[]>('SELECT * FROM company_cv_templates WHERE company_id=?',[data.companyId]);
    const frozen={...decode(o.approved_profile),status:'CONTRACTED',contractedCompanyId:data.companyId,contractedCompanyName:companies[0].name_en,companySnapshot:workerProfile(companies[0]),templateSnapshot:templates[0]?workerProfile(templates[0]):null};
    const pid=crypto.randomUUID();await projectLifecycle(conn,id,emptyLifecycle());await conn.query('INSERT INTO worker_placements (id,worker_id,company_id,profile,state,placed_at,placed_by) VALUES (?,?,?,?,?,UTC_TIMESTAMP(3),?)',[pid,id,data.companyId,JSON.stringify(frozen),JSON.stringify(emptyLifecycle()),actor]);
    await conn.query('UPDATE worker_operations SET current_placement_id=?,published=FALSE WHERE worker_id=?',[pid,id]);await conn.query("UPDATE workers SET status='CONTRACTED',contracted_company_id=?,contracted_at=UTC_TIMESTAMP() WHERE id=?",[data.companyId,id]);
   }else if(r.kind==='archive'){
    if(o.current_placement_id)throw new LifecycleError('End the current placement before archiving.');await conn.query('UPDATE worker_operations SET archived=TRUE,published=FALSE WHERE worker_id=?',[id]);
   }else{
    if(!o.current_placement_id||r.placement_id!==o.current_placement_id)throw new LifecycleError('The placement changed.');
    const [placements]=await conn.query<RowDataPacket[]>('SELECT * FROM worker_placements WHERE id=? FOR UPDATE',[o.current_placement_id]);const placement=placements[0];let state=decode(placement.state);
    if(r.kind==='release'){
     if(state.status!=='successful_contract')throw new LifecycleError('Release requires completed successful follow-up.');
    }else state=planLifecycleTransition(state,r.kind==='return'?'unsolved':'success',data.notes,90,new Date());
    await projectLifecycle(conn,id,state);
    const ended=r.kind==='return'||r.kind==='release';
    await conn.query('UPDATE worker_placements SET state=?,ended_at=IF(?,UTC_TIMESTAMP(3),ended_at),end_reason=IF(?,?,end_reason) WHERE id=?',[JSON.stringify(state),ended,ended,data.notes,placement.id]);
    if(ended){await conn.query('UPDATE worker_operations SET current_placement_id=NULL,published=FALSE WHERE worker_id=?',[id]);await conn.query("UPDATE workers SET status='UNPUBLISHED',contracted_company_id=NULL WHERE id=?",[id]);}
   }
   await conn.query('UPDATE worker_operations SET version=version+1,updated_at=UTC_TIMESTAMP(3) WHERE worker_id=?',[id]);
  }
  await conn.query('UPDATE worker_approvals SET status=?,decided_by=?,decided_at=UTC_TIMESTAMP(3),decision_notes=? WHERE id=?',[approve?'approved':'changes_requested',actor,notes,requestId]);await event(conn,id,actor,approve?'APPROVAL_APPROVED':'APPROVAL_CHANGES_REQUESTED',{requestId,kind:r.kind,notes},r.placement_id);return {ok:true};
 });
}
