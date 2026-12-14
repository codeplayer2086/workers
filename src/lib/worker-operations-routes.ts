import { workerProblemRecords } from './worker-status-history.ts';
import { resolvePrivateFilePath } from './image-storage.ts';
import type { Express, Response } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { pool } from '../db/index.ts';
import { requireAuth, requireRole, type AuthRequest } from './server-auth.ts';
import { companyCanRead, companySafeProfile, workerCoreMissing } from './worker-operations-policy.ts';
import { archiveWorker, decode, initializeWorker, transaction, event, workerProfile, projectLifecycle } from './worker-operations-service.ts';
import { directoryLifecycleResults, directoryTabResults, emptyLifecycle, isWorkerDirectoryTab, workerDirectoryCategory } from './worker-directory-lifecycle.ts';
import { matchesWorkerDirectoryFilters } from './worker-directory-filters.ts';
import { LifecycleError } from './contract-lifecycle.ts';
import { resolveUploadRoot } from './runtime-config.ts';
import { changeWorkerStatus, completeExpiredWorkerContracts, WORKER_STATUS_ACTIONS } from './worker-status-service.ts';
function fail(res:Response,error:any){res.status(error instanceof LifecycleError?error.statusCode:500).json({error:error instanceof LifecycleError?error.message:'Worker operation failed. Refresh and retry.'});if(!(error instanceof LifecycleError))console.error(error);}
async function initializeAll(){const [rows]=await pool.query<RowDataPacket[]>('SELECT w.id FROM workers w LEFT JOIN worker_operations o ON o.worker_id=w.id WHERE o.worker_id IS NULL');for(const row of rows)await transaction(conn=>initializeWorker(conn,row.id));await completeExpiredWorkerContracts();}
async function companyProfiles(companyId:string):Promise<Record<string,any>[]>{
 await initializeAll();const [rows]=await pool.query<RowDataPacket[]>('SELECT o.*,p.company_id,p.profile AS placement_profile FROM worker_operations o LEFT JOIN worker_placements p ON p.id=o.current_placement_id');
 return rows.filter(r=>companyCanRead({archived:!!r.archived,published:!!r.published,currentCompanyId:r.company_id||null},companyId)).map(r=>({...companySafeProfile(decode(r.company_id===companyId?r.placement_profile:r.approved_profile)),catalogAvailable:!r.current_placement_id&&!r.archived&&!!r.published}));
}
export function installWorkerOperations(app:Express){
 app.delete('/api/admin/companies/:id',requireAuth,requireRole('ADMIN'),async(req,res,next)=>{try{const [placements]=await pool.query<RowDataPacket[]>('SELECT id FROM worker_placements WHERE company_id=? LIMIT 1',[String(req.params.id)]);if(placements.length)throw new LifecycleError('This company has placement history. Deactivate it instead of deleting it.');next();}catch(e){fail(res,e);}});
 app.get('/api/worker-approvals/:id/video',requireAuth,requireRole('ADMIN','EMPLOYEE'),async(req,res)=>{try{const [rows]=await pool.query<RowDataPacket[]>('SELECT payload FROM worker_approvals WHERE id=?',[String(req.params.id)]);const snapshot=rows[0]?decode(rows[0].payload).profileSnapshot?.videoSnapshot:null;if(!snapshot){res.sendStatus(404);return;}const file=path.join(resolveUploadRoot(process.env),'worker-videos','snapshots',path.basename(snapshot));if(!fs.existsSync(file)){res.sendStatus(404);return;}const handle=fs.openSync(file,'r');const magic=Buffer.alloc(4);try{fs.readSync(handle,magic,0,4,0);}finally{fs.closeSync(handle);}res.setHeader('Cache-Control','private, no-store');res.type(magic.toString('hex')==='1a45dfa3'?'webm':'mp4').sendFile(file);}catch(e){fail(res,e);}});
 app.use('/api/files/docs/:filename',requireAuth,async(req,res,next)=>{try{const [docs]=await pool.query<RowDataPacket[]>('SELECT id FROM worker_documents WHERE file_path=?',['/api/files/docs/'+req.params.filename]);if(!docs.length){res.sendStatus(404);return;}next();}catch(e){fail(res,e);}});
 const staff=requireRole('ADMIN','EMPLOYEE');
 app.get('/api/worker-workspace/:id/document-versions/:version',requireAuth,staff,async(req,res)=>{try{const [rows]=await pool.query<RowDataPacket[]>('SELECT document FROM worker_document_versions WHERE worker_id=? AND id=?',[String(req.params.id),String(req.params.version)]);if(!rows.length){res.sendStatus(404);return;}const doc=decode(rows[0].document);const file=resolvePrivateFilePath('docs',path.basename(doc.file_path));if(!file||!fs.existsSync(file)){res.sendStatus(404);return;}res.setHeader('Cache-Control','private, no-store');res.sendFile(file);}catch(e){fail(res,e);}});
 app.get('/api/worker-workspace',requireAuth,staff,async(req:AuthRequest,res)=>{try{
  const q=req.query;
  const tab=q.tab ?? 'all';
  if (!isWorkerDirectoryTab(tab)) throw new LifecycleError('Invalid worker tab',400);
  const view=String(q.view||'all');
  if (view === 'archived' && req.currentUser!.role !== 'ADMIN') {
    throw new LifecycleError('Only admins can list archived workers.', 403);
  }
  await initializeAll();
  const [rows]=await pool.query<RowDataPacket[]>(`
    SELECT w.*,o.version AS operations_version,o.published,o.archived,o.current_placement_id,
      p.placed_at AS placement_started_at,p.company_id AS placement_company,p.state AS placement_state,
      l.status AS last_contract_status,u.full_name AS registering_employee,c.name_en AS company_name,
      CASE WHEN o.current_placement_id IS NULL AND o.published=FALSE AND l.status='return' THEN (
        SELECT e.action FROM worker_operation_events e
        WHERE e.worker_id=w.id AND e.action IN ('CONTRACT_RETURNED','PROFILE_PUBLISHED','PROFILE_UNPUBLISHED')
        ORDER BY e.occurred_at DESC, CAST(JSON_UNQUOTE(JSON_EXTRACT(e.details,'$.input.expectedVersion')) AS UNSIGNED) DESC, e.id DESC
        LIMIT 1
      ) END AS latest_directory_status_event
    FROM workers w JOIN worker_operations o ON o.worker_id=w.id
    LEFT JOIN worker_placements p ON p.id=o.current_placement_id
    LEFT JOIN worker_lifecycle l ON l.worker_id=w.id
    LEFT JOIN users u ON u.id=w.registered_by_id LEFT JOIN companies c ON c.id=p.company_id
    ORDER BY w.updated_at DESC
  `);
  const [docStats]=await pool.query<RowDataPacket[]>('SELECT worker_id,COUNT(*) AS count,MIN(expiry_date) AS expiry FROM worker_documents GROUP BY worker_id');
  const [requests]=await pool.query<RowDataPacket[]>("SELECT * FROM worker_approvals WHERE status IN ('pending','changes_requested') ORDER BY requested_at DESC");
  let workers:any[]=rows.map(r=>{const w=workerProfile(r);return {...w,placedAt:r.placement_started_at?new Date(r.placement_started_at).toISOString():null,missingItems:workerCoreMissing(w),lifecycle:decode(r.placement_state)||(r.last_contract_status==='return'?{...emptyLifecycle(),status:'return'}:emptyLifecycle()),documentCount:Number(docStats.find(d=>d.worker_id===r.id)?.count||0),documentWarning:!docStats.some(d=>d.worker_id===r.id)||(!!r.passport_expiry_date&&new Date(r.passport_expiry_date).getTime()<Date.now()+180*86400000)||docStats.some(d=>d.worker_id===r.id&&d.expiry&&new Date(d.expiry).getTime()<Date.now()+30*86400000),pendingApprovals:requests.filter(a=>a.worker_id===r.id&&a.status==='pending'&&(req.currentUser!.role==='ADMIN'||a.requested_by===req.currentUser!.id)).length};});
  const [returned]=await pool.query<RowDataPacket[]>("SELECT DISTINCT worker_id FROM worker_placements WHERE JSON_UNQUOTE(JSON_EXTRACT(state,'$.status'))='return'");workers=workers.map(w=>({...w,hasReturnedPlacement:returned.some(r=>r.worker_id===w.id)}));
  const search=String(q.search||'').toLowerCase();
  const filterCriteria = {
    nationality: String(q.nationality || ''),
    education: String(q.education || ''),
    religion: String(q.religion || ''),
    maritalStatus: String(q.maritalStatus || ''),
    gender: String(q.gender || ''),
    arabicLevel: String(q.arabicLevel || ''),
    englishLevel: String(q.englishLevel || ''),
    minExp: String(q.minExp || ''),
    minAge: String(q.minAge || ''),
    maxAge: String(q.maxAge || ''),
    skill: String(q.skill || ''),
  };
  workers=workers.filter((w:any)=>(!search||[w.fullNameEn,w.fullNameAr,w.workerCode,w.passportNumber].some(v=>String(v||'').toLowerCase().includes(search)))&&(!q.status||w.status===q.status)&&(!q.occupation||w.occupationCode===q.occupation)&&(!q.company||w.placementCompany===q.company)&&(!q.employee||w.registeredById===q.employee)&&matchesWorkerDirectoryFilters(w,filterCriteria));
  const views:Record<string,(w:any)=>boolean>={all:()=>true,mine:w=>w.registeredById===req.currentUser!.id,incomplete:w=>w.missingItems.length>0||w.documentWarning,approvals:w=>w.pendingApprovals>0,available:w=>!!w.published&&!w.currentPlacementId,placed:w=>!!w.currentPlacementId,due:w=>!!w.currentPlacementId&&!w.lifecycle.stoppedAt&&!!w.lifecycle.countdownDeadline&&Date.parse(w.lifecycle.countdownDeadline)<=Date.now()+7*86400000,problems:w=>w.lifecycle.status==='problematic_contract',returned:w=>!!w.hasReturnedPlacement};
  if(q.scope==='mine')workers=workers.filter(views.mine);
  if(q.documentWarning==='1')workers=workers.filter(w=>w.documentWarning);
  if(q.dateFrom||q.dateTo){const field=['createdAt','contactedAt','countdownDeadline','placedAt'].includes(String(q.dateField))?String(q.dateField):'createdAt';const from=q.dateFrom?Date.parse(String(q.dateFrom)):0;const to=q.dateTo?Date.parse(String(q.dateTo))+86400000:Infinity;if(Number.isNaN(from)||Number.isNaN(to))throw new LifecycleError('Invalid date range',400);workers=workers.filter(w=>{const value=w[field]||w.lifecycle[field];return value&&Date.parse(value)>=from&&Date.parse(value)<to;});}
  const activeWorkers = workers.filter(worker => !worker.archived);
  const counts = {
    ...Object.fromEntries(Object.entries(views).map(([key, predicate]) => [key, activeWorkers.filter(predicate).length])),
    archived: workers.length - activeWorkers.length,
  };
  workers = view === 'archived'
    ? workers.filter(worker => worker.archived)
    : activeWorkers.filter(Object.hasOwn(views, view) ? views[view] : views.all);
  const stages=directoryLifecycleResults(workers,String(q.stage||''),'updated','desc');
  const stageTotal=stages.total,stageCounts=stages.counts;
  const tabResults=directoryTabResults(stages.workers.map(worker => ({
    ...worker, directoryCategory: workerDirectoryCategory(worker),
  })),tab);
  workers=tabResults.workers;
  const sort=String(q.sort||'updatedAt');const allowed=['updatedAt','createdAt','fullNameEn','contactedAt','countdownDeadline'];if(!allowed.includes(sort))throw new LifecycleError('Invalid sort',400);
  workers.sort((a:any,b:any)=>{const av=a[sort]||a.lifecycle[sort],bv=b[sort]||b.lifecycle[sort];if(!av)return bv?1:0;if(!bv)return -1;return String(av).localeCompare(String(bv))*(q.direction==='asc'?1:-1);});
  const page=Math.max(1,Math.min(100000,Number.parseInt(String(q.page),10)||1));res.json({serverTime:new Date().toISOString(),employees:rows.map(r=>({id:r.registered_by_id,name:r.registering_employee})).filter((r,i,a)=>a.findIndex(x=>x.id===r.id)===i),companies:rows.filter(r=>r.placement_company).map(r=>({id:r.placement_company,name:r.company_name})).filter((r,i,a)=>a.findIndex(x=>x.id===r.id)===i),workers:workers.slice((page-1)*25,page*25),total:workers.length,page,pageSize:25,counts,stageCounts,stageTotal,tabCounts:tabResults.tabCounts,requests:req.currentUser!.role==='ADMIN'?requests:requests.filter(r=>r.requested_by===req.currentUser!.id)});
 }catch(e){fail(res,e);}});
 app.get('/api/worker-workspace/:id',requireAuth,staff,async(req,res)=>{try{
  const id=String(req.params.id);await transaction(conn=>initializeWorker(conn,id));await completeExpiredWorkerContracts(id);const state=await transaction(conn=>initializeWorker(conn,id));
  const [placements]=await pool.query<RowDataPacket[]>('SELECT p.*,c.name_en AS companyName FROM worker_placements p LEFT JOIN companies c ON c.id=p.company_id WHERE p.worker_id=? ORDER BY p.placed_at DESC',[id]);
  const [approvals]=await pool.query<RowDataPacket[]>('SELECT a.*,u.full_name AS requestedByName FROM worker_approvals a LEFT JOIN users u ON u.id=a.requested_by WHERE worker_id=? ORDER BY requested_at DESC',[id]);
  const [history]=await pool.query<RowDataPacket[]>('SELECT e.*,u.full_name AS actorName FROM worker_operation_events e LEFT JOIN users u ON u.id=e.actor_id WHERE worker_id=? ORDER BY occurred_at DESC,id',[id]);
  const [documents]=await pool.query<RowDataPacket[]>('SELECT d.*,u.full_name AS uploaded_by_name FROM worker_documents d LEFT JOIN users u ON u.id=d.uploaded_by_id WHERE d.worker_id=? ORDER BY d.created_at DESC,d.id DESC',[id]);
  const [documentVersions]=await pool.query<RowDataPacket[]>('SELECT * FROM worker_document_versions WHERE worker_id=? ORDER BY removed_at DESC',[id]);
  const [cashFlow]=await pool.query<RowDataPacket[]>('SELECT f.*,u.full_name AS createdByName,c.name_en AS companyName FROM cash_flow_entries f LEFT JOIN users u ON u.id=f.created_by_id LEFT JOIN companies c ON c.id=f.company_id WHERE f.worker_id=? AND f.deleted_at IS NULL ORDER BY f.created_at DESC',[id]);
  const [audits]=await pool.query<RowDataPacket[]>("SELECT a.id,a.actor_id,a.action,a.metadata AS details,a.created_at AS occurred_at,u.full_name AS actorName FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE a.entity_id=? OR JSON_UNQUOTE(JSON_EXTRACT(a.metadata,'$.workerId'))=? ORDER BY a.created_at DESC",[id,id]);
  const w=workerProfile(state.worker);res.json({serverTime:new Date().toISOString(),worker:w,operations:state.operations,missingItems:workerCoreMissing(w),placements:placements.map(p=>({...p,state:decode(p.state),profile:decode(p.profile)})),approvals,history:[...history,...audits].map(h=>({...h,details:decode(h.details)})).sort((a:any,b:any)=>new Date(b.occurred_at).getTime()-new Date(a.occurred_at).getTime()),documents:documents.map(workerProfile),documentVersions:documentVersions.map(v=>({...v,document:decode(v.document)})),cashFlow});
 }catch(e){fail(res,e);}});
 app.delete('/api/worker-workspace/:id', requireAuth, requireRole('ADMIN'), async (req: AuthRequest, res) => {
  try {
   await archiveWorker(String(req.params.id), req.currentUser!.id);
   res.status(204).end();
  } catch (error) {
   fail(res, error);
  }
 });
 const statusInput=z.strictObject({action:z.enum(WORKER_STATUS_ACTIONS),requestId:z.string().uuid(),expectedVersion:z.number().int().min(0),companyId:z.string().trim().min(1).max(64).optional(),flightDate:z.iso.date().optional(),notes:z.string().trim().max(10000).optional()})
  .refine(input => (input.action === 'flight') === !!input.flightDate && (!input.companyId || input.action === 'contact'));
 app.post('/api/worker-workspace/:id/status',requireAuth,staff,async(req:AuthRequest,res)=>{const parsed=statusInput.safeParse(req.body);if(!parsed.success){res.status(400).json({error:'Check the status action, hiring company, flight date, and comment.'});return;}try{res.json(await changeWorkerStatus(String(req.params.id),req.currentUser!.id,parsed.data));}catch(error){fail(res,error);}});
 // Old approvals are retained as history; all new work uses the Status tab directly.
 app.post('/api/worker-workspace/:id/requests',requireAuth,staff,(_req,res)=>{res.status(410).json({error:'Use the worker Status tab. Approval requests are no longer needed.'});});
 app.post('/api/worker-approvals/:id/decision',requireAuth,requireRole('ADMIN'),(_req,res)=>{res.status(410).json({error:'Use the worker Status tab. Approval requests are no longer needed.'});});
 // Keep old clients on the same direct status workflow.
 app.use('/api/workers/:id',requireAuth,async(req:AuthRequest,res,next)=>{if(req.currentUser!.role==='COMPANY'||['GET','HEAD','OPTIONS'].includes(req.method)){next();return;}try{
  const id=String(req.params.id);const suffix=req.path;
  if(suffix==='/contract'||suffix==='/status'||suffix==='/lifecycle')throw new LifecycleError('Use the worker Status tab for this action.',403);
  await transaction(async conn=>{const {worker,operations:o}=await initializeWorker(conn,id);if(req.method==='PUT'&&(suffix==='/'||suffix===''))req.body.status=worker.status;if(o.archived)throw new LifecycleError('Archived workers are read-only.');
   if(req.method==='DELETE'&&suffix.startsWith('/documents/')){const [docs]=await conn.query<RowDataPacket[]>('SELECT * FROM worker_documents WHERE id=? AND worker_id=?',[suffix.split('/').pop(),id]);if(docs.length)await conn.query('INSERT INTO worker_document_versions VALUES (?,?,?,?,UTC_TIMESTAMP(3))',[cryptoId(),id,JSON.stringify(docs[0]),req.currentUser!.id]);}
   await conn.query('UPDATE worker_operations SET version=version+1,updated_at=UTC_TIMESTAMP(3) WHERE worker_id=?',[id]);await event(conn,id,req.currentUser!.id,'WORKER_CHANGE_STARTED',{method:req.method,path:suffix,reason:req.body?.reason||null,before:workerProfile(worker)});});next();
 }catch(e){fail(res,e);}});
 app.get('/api/workers/:id/lifecycle',requireAuth,staff,async(req,res)=>{try{
  const id=String(req.params.id);await transaction(conn=>initializeWorker(conn,id));await completeExpiredWorkerContracts(id);const {operations}=await transaction(conn=>initializeWorker(conn,id));
  const [placements]=await pool.query<RowDataPacket[]>('SELECT p.*,c.name_en AS companyName FROM worker_placements p LEFT JOIN companies c ON c.id=p.company_id WHERE p.id=?',[operations.current_placement_id]);const placement=placements[0];
  const [rows]=await pool.query<RowDataPacket[]>('SELECT e.*,u.full_name AS actorName FROM worker_operation_events e LEFT JOIN users u ON u.id=e.actor_id WHERE e.worker_id=? AND e.placement_id=? ORDER BY occurred_at,id',[id,operations.current_placement_id]);
  const history=rows.map(row=>({id:row.id,action:row.action,occurred_at:row.occurred_at,actorName:row.actorName,details:decode(row.details)}));
  res.json({hiringCompany:{id:placement?.company_id||null,name:placement?.companyName||null},lifecycle:placement?decode(placement.state):emptyLifecycle(),problems:workerProblemRecords(history),history:history.map(entry=>({id:entry.id,action:entry.action,occurred_at:entry.occurred_at,actorName:entry.actorName,new_status:entry.details.status||'pending_contact',notes:entry.details.notes}))});
 }catch(error){fail(res,error);}});
 app.post('/api/workers/:id/lifecycle',requireAuth,staff,(_req,res)=>{res.status(410).json({error:'Use the worker Status tab.'});});
 // A single company visibility policy covers lists, direct profiles, media, CV logging and dispatch.
 app.use('/api',requireAuth,async(req:AuthRequest,res,next)=>{if(req.currentUser!.role!=='COMPANY'){next();return;}try{
  const companyId=req.currentUser!.companyId;if(!companyId)throw new LifecycleError('Company account has no company.',403);const pathname=req.path;
  if(/^\/workers\/[^/]+\/video$/.test(pathname)&&!['GET','HEAD'].includes(req.method))throw new LifecycleError('Companies cannot upload or remove worker media.',403);
  if(!(/^\/agent\/overview|^\/candidates|^\/files|^\/workers\/[^/]+\/video|^\/cv\/log|^\/whatsapp\/send-cv/.test(pathname))){next();return;}
  let profiles=await companyProfiles(companyId);
  const [past]=await pool.query<RowDataPacket[]>('SELECT id,worker_id,profile FROM worker_placements WHERE company_id=?',[companyId]);
  const selectedPlacement=req.query.placement||req.body?.placementId;
  if(selectedPlacement){const selected=past.find(p=>p.id===selectedPlacement);if(!selected)throw new LifecycleError('Placement unavailable.',404);profiles=[{...companySafeProfile(decode(selected.profile)),placementId:selected.id}];}
  if(pathname==='/agent/overview'){const available=profiles.filter(w=>w.catalogAvailable);const [customers]=await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count,SUM(whatsapp_status='VERIFIED') AS verified FROM agent_customers WHERE agent_id=?",[req.currentUser!.id]);const [downloads]=await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS count FROM cv_download_logs WHERE agent_id=?',[req.currentUser!.id]);const [shares]=await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM cv_share_logs WHERE agent_id=? AND status='SENT'",[req.currentUser!.id]);const [recent]=await pool.query<RowDataPacket[]>('SELECT id,worker_id,language,format,downloaded_at FROM cv_download_logs WHERE agent_id=? ORDER BY downloaded_at DESC LIMIT 20',[req.currentUser!.id]);const known=[...profiles,...past.map(p=>companySafeProfile(decode(p.profile)))];res.json({publishedCount:available.length,byOccupation:Object.fromEntries(available.map(w=>[w.occupationCode,available.filter(p=>p.occupationCode===w.occupationCode).length])),recentlyAddedCount:available.filter(w=>Date.parse(w.createdAt)>Date.now()-7*86400000).length,totalDownloads:Number(downloads[0].count),customerCount:Number(customers[0].count),verifiedCustomerCount:Number(customers[0].verified||0),whatsappSentCount:Number(shares[0].count),recentDownloads:recent.filter(r=>known.some(w=>w.id===r.worker_id)).map(r=>{const worker=known.find(w=>w.id===r.worker_id)!;return {id:r.id,workerId:r.worker_id,workerCode:worker.workerCode,fullNameEn:worker.fullNameEn,occupationCode:worker.occupationCode,language:r.language,format:r.format,downloadedAt:r.downloaded_at};})});return;}
  if(pathname==='/candidates'&&req.method==='GET'){
   const q=req.query;let rows=profiles.filter(w=>w.catalogAvailable).filter(w=>!q.search||[w.fullNameEn,w.fullNameAr,w.workerCode].some(v=>String(v||'').toLowerCase().includes(String(q.search).toLowerCase())));
   for(const field of ['occupation','nationality','education','religion','maritalStatus','gender','arabicLevel','englishLevel'])if(q[field])rows=rows.filter(w=>String(w[({occupation:'occupationCode',education:'educationCode'} as any)[field]||field]||'').toLowerCase().includes(String(q[field]).toLowerCase()));
   rows=rows.filter(w=>{const age=Math.floor((Date.now()-Date.parse(w.dateOfBirth))/31557600000);return (!q.minAge||age>=Number(q.minAge))&&(!q.maxAge||age<=Number(q.maxAge))&&(!q.minExp||w.experienceYears>=Number(q.minExp))&&(!q.skill||w.skillsMatrix?.[String(q.skill)]==='YES');});res.json(rows);return;
  }
  const match=pathname.match(/^\/candidates\/([^/]+)$/)||pathname.match(/^\/workers\/([^/]+)\/video$/);
  const workerId=match?.[1]||req.body?.workerId;
  if(workerId){const profile=profiles.find(w=>w.id===workerId);if(!profile)throw new LifecycleError('Worker is unavailable to this company.',404);
   if(pathname.startsWith('/candidates/')){const [companies]=await pool.query<RowDataPacket[]>('SELECT * FROM companies WHERE id=?',[companyId]);const [templates]=await pool.query<RowDataPacket[]>('SELECT * FROM company_cv_templates WHERE company_id=?',[companyId]);res.json({candidate:profile,company:profile.companySnapshot||workerProfile(companies[0]),template:profile.templateSnapshot||(templates[0]?workerProfile(templates[0]):null)});return;}
   if(pathname.endsWith('/video')){if(!profile.videoSnapshot){res.sendStatus(404);return;}const file=path.join(resolveUploadRoot(process.env),'worker-videos','snapshots',path.basename(profile.videoSnapshot));if(!fs.existsSync(file)){res.sendStatus(404);return;}const handle=fs.openSync(file,'r');const magic=Buffer.alloc(4);try{fs.readSync(handle,magic,0,4,0);}finally{fs.closeSync(handle);}res.setHeader('Cache-Control','private, no-store');res.type(magic.toString('hex')==='1a45dfa3'?'webm':'mp4').sendFile(file);return;}
  }
  if(pathname.startsWith('/files/')){const allowed=[...profiles,...past.map(p=>companySafeProfile(decode(p.profile)))].some(w=>[w.facePhotoPath,w.fullBodyPhotoPath,w.companySnapshot?.logoPath,w.companySnapshot?.cvHeaderPath].includes('/api'+pathname));const [branding]=await pool.query<RowDataPacket[]>('SELECT logo_path,cv_header_path FROM companies WHERE id=?',[companyId]);if(!allowed&&!branding.some(c=>[c.logo_path,c.cv_header_path].includes('/api'+pathname)))throw new LifecycleError('File unavailable.',403);}
  if(pathname==='/cv/log'||pathname==='/whatsapp/send-cv')req.body.companyId=companyId;
  next();
 }catch(e){fail(res,e);}});
 app.get('/api/company-placements',requireAuth,requireRole('COMPANY'),async(req:AuthRequest,res)=>{try{await initializeAll();const [rows]=await pool.query<RowDataPacket[]>('SELECT id,worker_id,profile,state,placed_at,ended_at FROM worker_placements WHERE company_id=? ORDER BY placed_at DESC',[req.currentUser!.companyId]);res.json(rows.map(r=>({...r,profile:companySafeProfile(decode(r.profile)),state:decode(r.state)})));}catch(e){fail(res,e);}});
}
function cryptoId(){return globalThis.crypto.randomUUID();}
