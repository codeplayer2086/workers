import { workerProblemRecords } from './worker-status-history.ts';
import { resolvePrivateFilePath } from './image-storage.ts';
import type { Express, Response } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { pool } from '../db/index.ts';
import { employeeWorkerOwner, requireAuth, requireRole, requireStaffPermission, requireWorkerAccess, type AuthRequest } from './server-auth.ts';
import { hasEmployeePermission } from './employee-permissions.ts';
import { companyCanRead, companySafeProfile, workerCoreMissing } from './worker-operations-policy.ts';
import { archiveWorker, decode, initializeWorker, transaction, event, workerProfile, projectLifecycle } from './worker-operations-service.ts';
import { directoryLifecycleResults, directoryTabResults, emptyLifecycle, isWorkerDirectoryTab, workerDirectoryCategory } from './worker-directory-lifecycle.ts';
import { matchesWorkerDirectoryFilters } from './worker-directory-filters.ts';
import { LifecycleError } from './contract-lifecycle.ts';
import { resolveUploadRoot } from './runtime-config.ts';
import { changeWorkerStatus, checkWorkerContractClock, completeExpiredWorkerContracts, WORKER_STATUS_ACTIONS } from './worker-status-service.ts';
import { TtlCache } from './ttl-cache.ts';
function fail(res:Response,error:any){res.status(error instanceof LifecycleError?error.statusCode:500).json({error:error instanceof LifecycleError?error.message:'Worker operation failed. Refresh and retry.'});if(!(error instanceof LifecycleError))console.error(error);}
async function companyProfiles(companyId: string, worker?: string | string[]): Promise<Record<string, any>[]> {
  const [rows] = await pool.query<RowDataPacket[]>(`
    SELECT o.worker_id, o.published, o.archived, o.current_placement_id, p.company_id,
      CASE WHEN p.company_id=? THEN p.profile ELSE o.approved_profile END AS visible_profile
    FROM worker_operations o LEFT JOIN worker_placements p ON p.id=o.current_placement_id
    WHERE o.archived=FALSE AND ((o.published=TRUE AND o.current_placement_id IS NULL) OR p.company_id=?)
    ${Array.isArray(worker) ? 'AND o.worker_id IN (?)' : worker ? 'AND o.worker_id=?' : ''}
  `, worker ? [companyId, companyId, worker] : [companyId, companyId]);
  return rows.filter(row => row.visible_profile && companyCanRead({
    archived: !!row.archived, published: !!row.published, currentCompanyId: row.company_id || null,
  }, companyId)).map(row => ({
    ...companySafeProfile(decode(row.visible_profile)), catalogAvailable: !!row.published && !row.current_placement_id,
  }));
}

const catalogFields: Record<string, string> = {
  occupation: 'occupationCode', nationality: 'nationality', education: 'educationCode',
  religion: 'religion', maritalStatus: 'maritalStatus', gender: 'gender',
  arabicLevel: 'arabicLevel', englishLevel: 'englishLevel',
};

const catalogYearMs = 31_557_600_000;

function withCatalogAge<T extends Record<string, any>>(profile: T, now: number) {
  const dobMs = profile.dateOfBirth ? Date.parse(profile.dateOfBirth) : NaN;
  const age: number | null = profile.age ?? (Number.isFinite(dobMs) ? Math.floor((now - dobMs) / catalogYearMs) : null);
  return { ...profile, age };
}

async function companyCatalogPage(query: Record<string, unknown>) {
  const page = Math.max(1, Math.min(100000, Number.parseInt(String(query.page), 10) || 1));
  const pageSize = 25;
  const clauses = ['o.archived=FALSE', 'o.published=TRUE', 'o.current_placement_id IS NULL', 'o.approved_profile IS NOT NULL'];
  const values: (string | number)[] = [];
  const field = (name: string) => `NULLIF(JSON_UNQUOTE(JSON_EXTRACT(o.approved_profile, '$.${name}')), 'null')`;
  if (query.search) {
    clauses.push('(' + ['fullNameEn', 'fullNameAr', 'workerCode'].map(name =>
      `LOCATE(LOWER(?),LOWER(${field(name)}))>0`,
    ).join(' OR ') + ')');
    values.push(...Array<string>(3).fill(String(query.search)));
  }
  for (const [filter, name] of Object.entries(catalogFields)) {
    if (!query[filter]) continue;
    clauses.push(`LOCATE(LOWER(?),LOWER(${field(name)}))>0`);
    values.push(String(query[filter]));
  }
  const now = Date.now();
  for (const [filter, comparison, offset] of [['minAge', '<=', 0], ['maxAge', '>', 1]] as const) {
    if (!query[filter]) continue;
    const value = Number(query[filter]);
    const cutOff = now - (value + offset) * catalogYearMs;
    if (!Number.isFinite(cutOff) || Math.abs(cutOff) > 8.64e15) { clauses.push('FALSE'); continue; }
    clauses.push(`REPLACE(LEFT(${field('dateOfBirth')},23),'T',' ') ${comparison} ?`);
    values.push(new Date(cutOff).toISOString().slice(0, 23).replace('T', ' '));
  }
  if (query.minExp) {
    const minExp = Number(query.minExp);
    if (Number.isFinite(minExp)) {
      clauses.push(`CAST(${field('experienceYears')} AS SIGNED)>=?`);
      values.push(minExp);
    } else clauses.push('FALSE');
  }
  if (query.skill) {
    clauses.push("JSON_UNQUOTE(JSON_EXTRACT(o.approved_profile, ?))='YES'");
    values.push('$.skillsMatrix.' + JSON.stringify(String(query.skill)));
  }
  const where = 'FROM worker_operations o WHERE ' + clauses.join(' AND ');
  const [[rows], [counts]] = await Promise.all([
    pool.query<RowDataPacket[]>(`SELECT o.approved_profile ${where} ORDER BY o.worker_id LIMIT ? OFFSET ?`,
      [...values, pageSize, (page - 1) * pageSize]),
    pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total ${where}`, values),
  ]);
  return { candidates: rows.map(row => ({ ...withCatalogAge(companySafeProfile(decode(row.approved_profile)), now), catalogAvailable: true })),
    total: Number(counts[0].total), page, pageSize };
}

async function loadWorkerState(id: string) {
  const [rows] = await pool.query<RowDataPacket[]>(`
    SELECT w.*,o.worker_id AS operation_worker_id,o.version AS operation_version,
      o.published AS operation_published,o.archived AS operation_archived,o.approved_profile AS operation_profile,
      o.current_placement_id AS operation_placement_id,o.updated_at AS operation_updated
    FROM workers w LEFT JOIN worker_operations o ON o.worker_id=w.id WHERE w.id=?
  `, [id]);
  if (!rows[0]) throw new LifecycleError('Worker not found', 404);
  const {
    operation_worker_id: worker_id, operation_version: version, operation_published: published,
    operation_archived: archived, operation_profile: approved_profile, operation_placement_id: current_placement_id,
    operation_updated: updated_at, ...worker
  } = rows[0];
  if (!worker_id) return transaction(conn => initializeWorker(conn, id));
  return { worker, operations: { worker_id, version, published, archived, approved_profile, current_placement_id, updated_at } };
}

async function serveSnapshotVideo(res: Response, snapshot: unknown) {
  if (typeof snapshot !== 'string' || !snapshot) { res.sendStatus(404); return; }
  const file = path.join(resolveUploadRoot(process.env), 'worker-videos', 'snapshots', path.basename(snapshot));
  const handle = await fs.promises.open(file, 'r').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!handle) { res.sendStatus(404); return; }
  const magic = Buffer.alloc(4);
  try { await handle.read(magic, 0, magic.length, 0); }
  finally { await handle.close(); }
  res.setHeader('Cache-Control', 'private, no-store');
  res.type(magic.toString('hex') === '1a45dfa3' ? 'webm' : 'mp4').sendFile(file);
}

export async function companyCanReadFile(companyId: string, bucket: string, filename: string) {
  const file = `/api/files/${bucket}/${filename}`;
  const photoField = bucket === 'face' ? 'facePhotoPath' : 'fullBodyPhotoPath';
  const pathKey = bucket === 'face' ? 'face_key' : 'full_key';
  if (bucket === 'face' || bucket === 'full') {
    const [rows] = await pool.query<RowDataPacket[]>(`
      SELECT 1 FROM worker_operations
        WHERE archived=FALSE AND published=TRUE AND current_placement_id IS NULL
          AND approved_${pathKey}=SHA2(?,256)
          AND BINARY JSON_UNQUOTE(JSON_EXTRACT(approved_profile, '$.${photoField}'))=BINARY ?
      UNION ALL
      SELECT 1 FROM worker_placements
        WHERE company_id=? AND profile_${pathKey}=SHA2(?,256)
          AND BINARY JSON_UNQUOTE(JSON_EXTRACT(profile, '$.${photoField}'))=BINARY ?
      LIMIT 1
    `, [file, file, companyId, file, file]);
    return rows.length > 0;
  }
  const brandColumn = bucket === 'logos' ? 'logo_path' : 'cv_header_path';
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT 1 FROM companies WHERE id=? AND BINARY ${brandColumn}=BINARY ?`, [companyId, file]);
  return rows.length > 0;
}

export function installWorkerOperations(app:Express){
 const directorySources = new TtlCache<Promise<readonly [
   [RowDataPacket[], unknown], [RowDataPacket[], unknown], [RowDataPacket[], unknown], [RowDataPacket[], unknown],
   RowDataPacket[], RowDataPacket[],
 ]>>({ ttlMs: 8_000, maxEntries: 24, leastRecentlyUsed: true });
 app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && /^\/(workers|worker-workspace|admin|worker-approvals)(\/|$)/i.test(req.path)) {
    res.once('finish', () => { if (res.statusCode < 400) directorySources.clear(); });
  }
  next();
 });
 app.delete('/api/admin/companies/:id',requireAuth,requireRole('ADMIN'),async(req,res,next)=>{try{const [placements]=await pool.query<RowDataPacket[]>('SELECT id FROM worker_placements WHERE company_id=? LIMIT 1',[String(req.params.id)]);if(placements.length)throw new LifecycleError('This company has placement history. Deactivate it instead of deleting it.');next();}catch(e){fail(res,e);}});
 const workerAccess = requireWorkerAccess();
 app.get('/api/worker-approvals/:id/video', requireAuth, requireRole('ADMIN','EMPLOYEE'), async (req: AuthRequest, res) => {
  try {
    const owner = employeeWorkerOwner(req.currentUser);
    const [rows] = await pool.query<RowDataPacket[]>(`SELECT a.payload FROM worker_approvals a JOIN workers w ON w.id=a.worker_id
      WHERE a.id=?${owner ? ' AND w.registered_by_id=?' : ''}`, owner ? [String(req.params.id), owner] : [String(req.params.id)]);
    await serveSnapshotVideo(res, rows[0] ? decode(rows[0].payload).profileSnapshot?.videoSnapshot : null);
  } catch (error) { fail(res, error); }
 });
 app.use('/api/files/docs/:filename', requireAuth, requireStaffPermission('documents.manage'), async (req: AuthRequest, res, next) => {
  try {
    const owner = employeeWorkerOwner(req.currentUser);
    const url = '/api/files/docs/' + req.params.filename;
    const [docs] = await pool.query<RowDataPacket[]>(`SELECT d.id FROM worker_documents d JOIN workers w ON w.id=d.worker_id
      WHERE d.file_path=?${owner ? ' AND w.registered_by_id=?' : ''} LIMIT 1`, owner ? [url, owner] : [url]);
    if (!docs.length) { res.sendStatus(owner ? 403 : 404); return; }
    next();
  } catch (error) { fail(res, error); }
 });
 const staff=requireRole('ADMIN','EMPLOYEE');
 app.get('/api/worker-workspace/:id/document-versions/:version',requireAuth,requireStaffPermission('documents.manage'),workerAccess,async(req,res)=>{try{const [rows]=await pool.query<RowDataPacket[]>('SELECT document FROM worker_document_versions WHERE worker_id=? AND id=?',[String(req.params.id),String(req.params.version)]);if(!rows.length){res.sendStatus(404);return;}const doc=decode(rows[0].document);const file=resolvePrivateFilePath('docs',path.basename(doc.file_path));if(!file||!await fs.promises.access(file).then(()=>true,()=>false)){res.sendStatus(404);return;}res.setHeader('Cache-Control','private, no-store');res.sendFile(file);}catch(e){fail(res,e);}});
 app.get('/api/worker-workspace',requireAuth,staff,async(req:AuthRequest,res)=>{try{
  const q=req.query;
  const tab=q.tab ?? 'all';
  if (!isWorkerDirectoryTab(tab)) throw new LifecycleError('Invalid worker tab',400);
  const owner = employeeWorkerOwner(req.currentUser);
  const view = String(q.view || (owner ? 'mine' : 'all'));
  if (view === 'archived' && req.currentUser!.role !== 'ADMIN') {
    throw new LifecycleError('Only admins can list archived workers.', 403);
  }
  await checkWorkerContractClock();
  const indexFilters: [string, unknown][] = [
    ['w.status', q.status], ['w.occupation_code', q.occupation],
    ['p.company_id', q.company], ['w.registered_by_id', q.employee],
    ['w.registered_by_id', owner || (q.scope === 'mine' ? req.currentUser!.id : undefined)],
  ];
  const indexed = indexFilters.filter((pair): pair is [string, string] => typeof pair[1] === 'string' && !!pair[1]);
  const where = indexed.length ? 'WHERE ' + indexed.map(([column]) => column + '=?').join(' AND ') : '';
  const sourceKey = JSON.stringify({ indexed, owner });
  let sources = directorySources.get(sourceKey);
  if (!sources) {
    const loadOptions = async (sql: string) => indexed.length && !owner ? (await pool.query<RowDataPacket[]>(sql))[0] : [];
    sources = Promise.all([
    pool.query<RowDataPacket[]>(`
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
    ${where}
    ORDER BY w.updated_at DESC
  `, indexed.map(([, value]) => value)),
    pool.query<RowDataPacket[]>('SELECT worker_id,COUNT(*) AS count,MIN(expiry_date) AS expiry FROM worker_documents GROUP BY worker_id'),
    pool.query<RowDataPacket[]>("SELECT * FROM worker_approvals WHERE status IN ('pending','changes_requested') ORDER BY requested_at DESC"),
    pool.query<RowDataPacket[]>("SELECT DISTINCT worker_id FROM worker_placements WHERE JSON_UNQUOTE(JSON_EXTRACT(state,'$.status'))='return'"),
    loadOptions(`
      SELECT u.id,u.full_name AS name FROM workers w JOIN users u ON u.id=w.registered_by_id
      GROUP BY u.id,u.full_name ORDER BY MAX(w.updated_at) DESC
    `),
    loadOptions(`
      SELECT c.id,c.name_en AS name FROM worker_operations o JOIN workers w ON w.id=o.worker_id
      JOIN worker_placements p ON p.id=o.current_placement_id JOIN companies c ON c.id=p.company_id
      GROUP BY c.id,c.name_en ORDER BY MAX(w.updated_at) DESC
    `),
    ] as const);
    directorySources.set(sourceKey, sources);
    const pending = sources;
    void pending.catch(() => {
      if (directorySources.get(sourceKey) === pending) directorySources.delete(sourceKey);
    });
  }
  const [[rows], [docStats], [requests], [returned], employeeOptions, companyOptions] = await sources;
  const actor = req.currentUser!;
  const visibleRequests = actor.role === 'ADMIN' ? requests : requests.filter(row => row.requested_by === actor.id);
  const documentsByWorker = new Map(docStats.map(row => [row.worker_id, row]));
  const returnedWorkers = new Set(returned.map(row => row.worker_id));
  const pendingApprovals = new Map<string, number>();
  for (const request of visibleRequests) {
    if (request.status === 'pending') pendingApprovals.set(request.worker_id, (pendingApprovals.get(request.worker_id) || 0) + 1);
  }
  const employees = new Map<string, { id: string; name: string }>();
  const companies = new Map<string, { id: string; name: string }>();
  const now = Date.now();
  let workers = rows.map(row => {
    const worker = workerProfile(row);
    const docs = documentsByWorker.get(row.id);
    employees.set(row.registered_by_id, { id: row.registered_by_id, name: row.registering_employee });
    if (row.placement_company) companies.set(row.placement_company, { id: row.placement_company, name: row.company_name });
    return {
      ...worker, placedAt: row.placement_started_at ? new Date(row.placement_started_at).toISOString() : null,
      missingItems: workerCoreMissing(worker),
      lifecycle: decode(row.placement_state) || (row.last_contract_status === 'return' ? { ...emptyLifecycle(), status: 'return' } : emptyLifecycle()),
      documentCount: Number(docs?.count || 0),
      documentWarning: !docs || (!!row.passport_expiry_date && new Date(row.passport_expiry_date).getTime() < now + 180 * 86400000)
        || (!!docs.expiry && new Date(docs.expiry).getTime() < now + 30 * 86400000),
      pendingApprovals: pendingApprovals.get(row.id) || 0,
      hasReturnedPlacement: returnedWorkers.has(row.id),
    };
  }) as any[];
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
  const workerIds = owner ? new Set(rows.map(row => row.id)) : null;
  const page=Math.max(1,Math.min(100000,Number.parseInt(String(q.page),10)||1));res.json({serverTime:new Date().toISOString(),employees:indexed.length&&!owner?employeeOptions:[...employees.values()],companies:indexed.length&&!owner?companyOptions:[...companies.values()],workers:workers.slice((page-1)*25,page*25),total:workers.length,page,pageSize:25,counts,stageCounts,stageTotal,tabCounts:tabResults.tabCounts,requests:workerIds?visibleRequests.filter(r=>workerIds.has(r.worker_id)):visibleRequests});
 }catch(e){fail(res,e);}});
 app.get('/api/worker-workspace/:id',requireAuth,staff,workerAccess,async(req:AuthRequest,res)=>{try{
  const id = String(req.params.id);
  const canManageDocuments = hasEmployeePermission(req.currentUser, 'documents.manage');
  const canAccessCashFlow = hasEmployeePermission(req.currentUser, 'cash_flow.access');
  let state = await loadWorkerState(id);
  if (state.operations.current_placement_id && await completeExpiredWorkerContracts(id)) {
    state = await loadWorkerState(id);
  }
  const [[placements], [approvals], [history], [documents], [documentVersions], [cashFlow], [audits]] = await Promise.all([
    pool.query<RowDataPacket[]>('SELECT p.*,c.name_en AS companyName FROM worker_placements p LEFT JOIN companies c ON c.id=p.company_id WHERE p.worker_id=? ORDER BY p.placed_at DESC', [id]),
    pool.query<RowDataPacket[]>('SELECT a.*,u.full_name AS requestedByName FROM worker_approvals a LEFT JOIN users u ON u.id=a.requested_by WHERE worker_id=? ORDER BY requested_at DESC', [id]),
    pool.query<RowDataPacket[]>('SELECT e.*,u.full_name AS actorName FROM worker_operation_events e LEFT JOIN users u ON u.id=e.actor_id WHERE worker_id=? ORDER BY occurred_at DESC,id', [id]),
    canManageDocuments ? pool.query<RowDataPacket[]>('SELECT d.*,u.full_name AS uploaded_by_name FROM worker_documents d LEFT JOIN users u ON u.id=d.uploaded_by_id WHERE d.worker_id=? ORDER BY d.created_at DESC,d.id DESC', [id]) : [[]],
    canManageDocuments ? pool.query<RowDataPacket[]>('SELECT * FROM worker_document_versions WHERE worker_id=? ORDER BY removed_at DESC', [id]) : [[]],
    canAccessCashFlow ? pool.query<RowDataPacket[]>('SELECT f.*,u.full_name AS createdByName,c.name_en AS companyName FROM cash_flow_entries f LEFT JOIN users u ON u.id=f.created_by_id LEFT JOIN companies c ON c.id=f.company_id WHERE f.worker_id=? AND f.deleted_at IS NULL ORDER BY f.created_at DESC', [id]) : [[]],
    pool.query<RowDataPacket[]>(`
      SELECT a.id,a.actor_id,a.action,a.metadata AS details,a.created_at AS occurred_at,u.full_name AS actorName
      FROM (
        SELECT id,actor_id,action,metadata,created_at FROM audit_logs WHERE entity_id=?
        UNION ALL
        SELECT id,actor_id,action,metadata,created_at FROM audit_logs WHERE worker_id=? AND (entity_id IS NULL OR entity_id<>?)
      ) a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC
    `, [id,id,id]),
  ]);
  const events = [...history, ...audits]
    .filter(entry => canManageDocuments || (
      !entry.action.includes('DOCUMENT_') && entry.action !== 'PASSPORT_SCAN_SAVED'
      && !(entry.action === 'WORKER_CHANGE_STARTED' && /^\/documents(?:\/|$)/i.test(decode(entry.details)?.path))
    ))
    .sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime())
    .map(entry => ({ ...entry, details: decode(entry.details) }));
  const worker = workerProfile(state.worker);
  res.json({
    serverTime: new Date().toISOString(), worker, operations: state.operations, missingItems: workerCoreMissing(worker),
    placements: placements.map(p => ({ ...p, state: decode(p.state), profile: decode(p.profile) })),
    approvals, history: events, documents: documents.map(workerProfile),
    documentVersions: documentVersions.map(v => ({ ...v, document: decode(v.document) })), cashFlow,
  });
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
 app.post('/api/worker-workspace/:id/status',requireAuth,staff,(req:AuthRequest,res,next)=>{
  const parsed = statusInput.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({error:'Check the status action, hiring company, flight date, and comment.'}); return; }
  const { action } = parsed.data;
  req.body = parsed.data;
  requireStaffPermission(action === 'publish' || action === 'unpublish' ? 'workers.publish' : 'contracts.manage')(req,res,next);
 },workerAccess,async(req:AuthRequest,res)=>{try{res.json(await changeWorkerStatus(String(req.params.id),req.currentUser!.id,req.body));}catch(error){fail(res,error);}});
 // Old approvals are retained as history; all new work uses the Status tab directly.
 app.post('/api/worker-workspace/:id/requests',requireAuth,staff,(_req,res)=>{res.status(410).json({error:'Use the worker Status tab. Approval requests are no longer needed.'});});
 app.post('/api/worker-approvals/:id/decision',requireAuth,requireRole('ADMIN'),(_req,res)=>{res.status(410).json({error:'Use the worker Status tab. Approval requests are no longer needed.'});});
 // Keep old clients on the same direct status workflow.
 app.use('/api/workers/:id',requireAuth,(req:AuthRequest,res,next)=>{
  const suffix = req.path.replace(/\/$/, '').toLowerCase();
  if (req.currentUser!.role === 'COMPANY' || req.method === 'OPTIONS' || (!suffix && String(req.params.id).toLowerCase() === 'translate-preview')) { next(); return; }
  void workerAccess(req,res,next);
 },(req:AuthRequest,res,next)=>{
  if (req.currentUser!.role === 'COMPANY' || ['GET','HEAD','OPTIONS'].includes(req.method)) { next(); return; }
  const suffix = req.path.replace(/\/$/, '').toLowerCase();
  if (suffix === '/photos' || suffix === '/video') { requireStaffPermission('workers.edit')(req,res,next); return; }
  if (suffix === '/documents' || suffix.startsWith('/documents/')) { requireStaffPermission('documents.manage')(req,res,next); return; }
  next();
 },async(req:AuthRequest,res,next)=>{if(req.currentUser!.role==='COMPANY'||['GET','HEAD','OPTIONS'].includes(req.method)){next();return;}try{
  const id=String(req.params.id);const suffix=req.path.replace(/\/$/, '');
  if(['/contract','/status','/lifecycle'].includes(suffix.toLowerCase()))throw new LifecycleError('Use the worker Status tab for this action.',403);
  if (!['/photos','/video','/documents'].includes(suffix.toLowerCase()) && !(req.method === 'DELETE' && /^\/documents\/[^/]+$/i.test(suffix))) { next(); return; }
  await transaction(async conn=>{const {worker,operations:o}=await initializeWorker(conn,id);if(o.archived)throw new LifecycleError('Archived workers are read-only.');
   if(req.method==='DELETE'&&suffix.startsWith('/documents/')){const [docs]=await conn.query<RowDataPacket[]>('SELECT * FROM worker_documents WHERE id=? AND worker_id=?',[suffix.split('/').pop(),id]);if(docs.length)await conn.query('INSERT INTO worker_document_versions VALUES (?,?,?,?,UTC_TIMESTAMP(3))',[cryptoId(),id,JSON.stringify(docs[0]),req.currentUser!.id]);}
   await conn.query('UPDATE worker_operations SET version=version+1,updated_at=UTC_TIMESTAMP(3) WHERE worker_id=?',[id]);await event(conn,id,req.currentUser!.id,'WORKER_CHANGE_STARTED',{method:req.method,path:suffix,reason:req.body?.reason||null,before:workerProfile(worker)});});next();
 }catch(e){fail(res,e);}});
 app.get('/api/workers/:id/lifecycle',requireAuth,requireStaffPermission('contracts.manage'),async(req,res)=>{try{
  const id = String(req.params.id);
  let { operations } = await loadWorkerState(id);
  if (operations.current_placement_id && await completeExpiredWorkerContracts(id)) ({ operations } = await loadWorkerState(id));
  const [placements]=await pool.query<RowDataPacket[]>('SELECT p.*,c.name_en AS companyName FROM worker_placements p LEFT JOIN companies c ON c.id=p.company_id WHERE p.id=?',[operations.current_placement_id]);const placement=placements[0];
  const [rows]=await pool.query<RowDataPacket[]>('SELECT e.*,u.full_name AS actorName FROM worker_operation_events e LEFT JOIN users u ON u.id=e.actor_id WHERE e.worker_id=? AND e.placement_id=? ORDER BY occurred_at,id',[id,operations.current_placement_id]);
  const history=rows.map(row=>({id:row.id,action:row.action,occurred_at:row.occurred_at,actorName:row.actorName,details:decode(row.details)}));
  res.json({hiringCompany:{id:placement?.company_id||null,name:placement?.companyName||null},lifecycle:placement?decode(placement.state):emptyLifecycle(),problems:workerProblemRecords(history),history:history.map(entry=>({id:entry.id,action:entry.action,occurred_at:entry.occurred_at,actorName:entry.actorName,new_status:entry.details.status||'pending_contact',notes:entry.details.notes}))});
 }catch(error){fail(res,error);}});
 app.post('/api/workers/:id/lifecycle',requireAuth,staff,(_req,res)=>{res.status(410).json({error:'Use the worker Status tab.'});});
 // Authorize each media or worker request against the relevant available or company-owned snapshot.
 app.use('/api', requireAuth, async (req: AuthRequest, res, next) => {
  if (req.currentUser!.role !== 'COMPANY') { next(); return; }
  try {
    const companyId = req.currentUser!.companyId;
    if (!companyId) throw new LifecycleError('Company account has no company.', 403);
    const pathname = req.path.replace(/\/$/, '');
    const endpoint = pathname.toLowerCase();
    const candidate = pathname.match(/^\/candidates\/([^/]+)$/i);
    const video = pathname.match(/^\/workers\/([^/]+)\/video$/i);
    const cvAction = endpoint === '/cv/log' || endpoint === '/whatsapp/send-cv';
    if (video && !['GET', 'HEAD'].includes(req.method)) throw new LifecycleError('Companies cannot upload or remove worker media.', 403);
    if (endpoint === '/agent/overview') {
      await checkWorkerContractClock();
      const agentId = req.currentUser!.id;
      const [[catalog], [customers], [downloads], [shares], [recent]] = await Promise.all([
        pool.query<RowDataPacket[]>(`
          SELECT JSON_UNQUOTE(JSON_EXTRACT(o.approved_profile,'$.occupationCode')) AS occupationCode,
            COUNT(*) AS count, SUM(w.created_at>?) AS recent
          FROM worker_operations o JOIN workers w ON w.id=o.worker_id
          WHERE o.archived=FALSE AND o.published=TRUE AND o.current_placement_id IS NULL AND o.approved_profile IS NOT NULL
          GROUP BY occupationCode
        `, [new Date(Date.now() - 7 * 86400000)]),
        pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count,SUM(whatsapp_status='VERIFIED') AS verified FROM agent_customers WHERE agent_id=?", [agentId]),
        pool.query<RowDataPacket[]>('SELECT COUNT(*) AS count FROM cv_download_logs WHERE agent_id=?', [agentId]),
        pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM cv_share_logs WHERE agent_id=? AND status='SENT'", [agentId]),
        pool.query<RowDataPacket[]>('SELECT id,worker_id,language,format,downloaded_at FROM cv_download_logs WHERE agent_id=? ORDER BY downloaded_at DESC LIMIT 20', [agentId]),
      ]);
      const profiles = recent.length ? await companyProfiles(companyId, [...new Set<string>(recent.map(row => row.worker_id))]) : [];
      const known = new Map(profiles.map(profile => [profile.id, profile]));
      const missing = [...new Set(recent.map(row => row.worker_id).filter(id => !known.has(id)))];
      if (missing.length) {
        const [snapshots] = await pool.query<RowDataPacket[]>(
          'SELECT worker_id,profile FROM worker_placements WHERE company_id=? AND worker_id IN (?) ORDER BY placed_at DESC',
          [companyId, missing],
        );
        for (const snapshot of snapshots) {
          if (!known.has(snapshot.worker_id)) known.set(snapshot.worker_id, companySafeProfile(decode(snapshot.profile)));
        }
      }
      res.json({
        publishedCount: catalog.reduce((sum, row) => sum + Number(row.count), 0),
        byOccupation: Object.fromEntries(catalog.map(row => [row.occupationCode, Number(row.count)])),
        recentlyAddedCount: catalog.reduce((sum, row) => sum + Number(row.recent), 0),
        totalDownloads: Number(downloads[0].count), customerCount: Number(customers[0].count),
        verifiedCustomerCount: Number(customers[0].verified || 0), whatsappSentCount: Number(shares[0].count),
        recentDownloads: recent.flatMap(row => {
          const worker = known.get(row.worker_id);
          return worker ? [{ id: row.id, workerId: row.worker_id, workerCode: worker.workerCode,
            fullNameEn: worker.fullNameEn, occupationCode: worker.occupationCode, language: row.language,
            format: row.format, downloadedAt: row.downloaded_at }] : [];
        }),
      });
      return;
    }
    if (endpoint === '/candidates' && req.method === 'GET') {
      await checkWorkerContractClock();
      const q = req.query;
      if (q.page !== undefined) { res.json(await companyCatalogPage(q)); return; }
      const profiles = await companyProfiles(companyId);
      let rows = profiles.filter(w => w.catalogAvailable).filter(w => !q.search || [w.fullNameEn,w.fullNameAr,w.workerCode].some(v => String(v || '').toLowerCase().includes(String(q.search).toLowerCase())));
      for (const [filter, field] of Object.entries(catalogFields)) {
        if (q[filter]) rows = rows.filter(w => String(w[field] || '').toLowerCase().includes(String(q[filter]).toLowerCase()));
      }
      const now = Date.now();
      res.json(rows.map(worker => withCatalogAge(worker, now)).filter(w =>
        (!q.minAge || (w.age != null && w.age >= Number(q.minAge))) &&
        (!q.maxAge || (w.age != null && w.age <= Number(q.maxAge))) &&
        (!q.minExp || w.experienceYears >= Number(q.minExp)) &&
        (!q.skill || w.skillsMatrix?.[String(q.skill)] === 'YES'),
      ));
      return;
    }
    if (!candidate && !video && !cvAction) { next(); return; }
    const workerId = candidate || video ? decodeURIComponent((candidate || video)![1]) : req.body?.workerId;
    if (typeof workerId !== 'string' || !workerId) {
      next();
      return;
    }
    const placement = req.query.placement || (cvAction ? req.body?.placementId : undefined);
    let profile: Record<string, any> | undefined;
    if (placement) {
      if (typeof placement !== 'string') throw new LifecycleError('Placement unavailable.', 404);
      const [rows] = await pool.query<RowDataPacket[]>(
        'SELECT id,profile FROM worker_placements WHERE id=? AND worker_id=? AND company_id=?',
        [placement, workerId, companyId],
      );
      if (rows[0]) profile = { ...companySafeProfile(decode(rows[0].profile)), placementId: rows[0].id };
    } else [profile] = await companyProfiles(companyId, workerId);
    if (!profile) throw new LifecycleError('Worker is unavailable to this company.', 404);
    if (candidate) {
      const [[companies], [templates]] = await Promise.all([
        profile.companySnapshot ? Promise.resolve([[]]) : pool.query<RowDataPacket[]>('SELECT * FROM companies WHERE id=?', [companyId]),
        profile.templateSnapshot ? Promise.resolve([[]]) : pool.query<RowDataPacket[]>('SELECT * FROM company_cv_templates WHERE company_id=?', [companyId]),
      ]);
      res.json({ candidate: profile, company: profile.companySnapshot || workerProfile(companies[0]), template: profile.templateSnapshot || (templates[0] ? workerProfile(templates[0]) : null) });
      return;
    }
    if (video) {
      await serveSnapshotVideo(res, profile.videoSnapshot);
      return;
    }
    req.body.companyId = companyId;
    next();
  } catch (error) { fail(res, error); }
 });
 app.get('/api/company-placements',requireAuth,requireRole('COMPANY'),async(req:AuthRequest,res)=>{try{await checkWorkerContractClock();const [rows]=await pool.query<RowDataPacket[]>('SELECT id,worker_id,profile,state,placed_at,ended_at FROM worker_placements WHERE company_id=? ORDER BY placed_at DESC',[req.currentUser!.companyId]);res.json(rows.map(r=>({...r,profile:companySafeProfile(decode(r.profile)),state:decode(r.state)})));}catch(e){fail(res,e);}});
}
function cryptoId(){return globalThis.crypto.randomUUID();}
