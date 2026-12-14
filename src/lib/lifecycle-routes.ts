import { checkWorkerContractClock } from './worker-status-service.ts';
import type { Express } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { pool } from '../db/index.ts';
import { requireAuth, requireRole, requireStaffPermission, requireWorkerAccess, employeeWorkerOwner, type AuthRequest } from './server-auth.ts';
import { LifecycleError, LIFECYCLE_STATUSES } from './contract-lifecycle.ts';
import { stateFromRow, transitionLifecycle } from './lifecycle-service.ts';
const inputSchema = z.object({ action: z.enum(['contact','success','report_problem','add_note','solve','unsolved','assign_company']), notes: z.string().trim().max(10000).optional(), supportingNotes: z.string().trim().max(10000).optional(), contractedCompanyId: z.string().trim().min(1).max(64).optional(), contactedAt: z.string().datetime({offset:true}).optional(), countdownDeadline: z.string().datetime({offset:true}).optional(), expectedVersion: z.number().int().min(0), requestId: z.string().uuid() });
const activeWorkerFilter = 'NOT EXISTS (SELECT 1 FROM worker_operations o WHERE o.worker_id=w.id AND o.archived=TRUE)';
export function installLifecycleRoutes(app: Express) {
  const staff = requireStaffPermission('contracts.manage');
  app.get('/api/contracts/summary', requireAuth, staff, async (req: AuthRequest,res,next) => {
    try {
      await checkWorkerContractClock();
      const owner = employeeWorkerOwner(req.currentUser);
      const [rows] = await pool.query<RowDataPacket[]>(`SELECT COALESCE(l.status,'pending_contact') AS status,COUNT(*) AS count FROM workers w LEFT JOIN worker_lifecycle l ON l.worker_id=w.id WHERE ${activeWorkerFilter}${owner ? " AND w.registered_by_id=?" : ""} GROUP BY COALESCE(l.status,'pending_contact')`, owner ? [owner] : []);
      res.json(Object.fromEntries(rows.map(row => [row.status, row.count])));
    } catch (error) { next(error); }
  });
  app.get('/api/contracts/settings', requireAuth, staff, async (_req,res,next) => {
    try { const [rows] = await pool.query<RowDataPacket[]>('SELECT duration_days AS durationDays FROM contract_settings WHERE id=1'); res.json(rows[0] || { durationDays: 90 }); } catch(e) {next(e);}
  });
  app.put('/api/contracts/settings', requireAuth, requireRole('ADMIN'), async (req: AuthRequest,res,next) => {
    const parsed = z.object({durationDays:z.number().int().min(1).max(3650)}).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({error:'Duration must be an integer from 1 to 3650 days.'});return; }
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('INSERT INTO contract_settings (id,duration_days,updated_by,updated_at) VALUES (1,?,?,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE duration_days=VALUES(duration_days),updated_by=VALUES(updated_by),updated_at=VALUES(updated_at)',[parsed.data.durationDays,req.currentUser!.id]);
      await conn.query("INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,metadata) VALUES (UUID(),?,'CONTRACT_DURATION_CHANGED','Settings','contract_duration',?)",[req.currentUser!.id,JSON.stringify(parsed.data)]);
      await conn.commit(); res.json(parsed.data);
    } catch(e) {await conn.rollback();next(e);} finally {conn.release();}
  });
  app.get('/api/contracts', requireAuth, staff, async (req: AuthRequest,res,next) => {
    const parsed = z.object({status:z.enum(LIFECYCLE_STATUSES).default('contacted'),search:z.string().max(150).default(''),sort:z.enum(['contact','deadline']).default('deadline'),direction:z.enum(['asc','desc']).default('asc'),page:z.coerce.number().int().min(1).max(100000).default(1)}).safeParse(req.query);
    if (!parsed.success) {res.status(400).json({error:'Invalid lifecycle filters.'});return;}
    const {status,search,sort,direction,page}=parsed.data;
    const owner = employeeWorkerOwner(req.currentUser);
    const owned = owner ? " AND w.registered_by_id=?" : "";
    const where = `${activeWorkerFilter}${owned} AND COALESCE(l.status,'pending_contact')=? AND (w.full_name_en LIKE ? OR w.worker_code LIKE ? OR w.full_name_ar LIKE ?)`;
    const values = [...(owner ? [owner] : []), status,`%${search}%`,`%${search}%`,`%${search}%`];
    try {
      await checkWorkerContractClock();
      const [rows] = await pool.query<RowDataPacket[]>(`SELECT w.id,w.worker_code AS workerCode,w.full_name_en AS fullNameEn,w.contracted_company_id AS hiringCompanyId,h.name_en AS hiringCompanyName,l.*,
        p.description,p.supporting_notes AS supportingNotes,p.reported_at AS reportedAt,p.resolution_notes AS resolutionNotes,p.resolved_at AS resolvedAt,p.decision,u.full_name AS reportedBy
        FROM workers w LEFT JOIN worker_lifecycle l ON l.worker_id=w.id
        LEFT JOIN companies h ON h.id=w.contracted_company_id
        LEFT JOIN contract_problems p ON p.worker_id=w.id
        LEFT JOIN contract_problems newer ON newer.worker_id=p.worker_id AND (newer.reported_at>p.reported_at OR (newer.reported_at=p.reported_at AND newer.id>p.id))
        LEFT JOIN users u ON u.id=p.reported_by
        WHERE newer.id IS NULL AND ${where} ORDER BY ${sort === 'contact' ? 'l.contacted_at' : 'l.countdown_deadline'} ${direction.toUpperCase()},w.id LIMIT 50 OFFSET ?`,[...values,(page-1)*50]);
      const [totals] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM workers w LEFT JOIN worker_lifecycle l ON l.worker_id=w.id WHERE ${where}`, values);
      const [counts] = await pool.query<RowDataPacket[]>(`SELECT COALESCE(l.status,'pending_contact') AS status, COUNT(*) AS count FROM workers w LEFT JOIN worker_lifecycle l ON l.worker_id=w.id WHERE ${activeWorkerFilter}${owned} GROUP BY COALESCE(l.status,'pending_contact')`, owner ? [owner] : []);
      res.json({workers:rows.map(r=>({...r,lifecycle:stateFromRow(r)})),total:totals[0].total,counts:Object.fromEntries(counts.map(r=>[r.status,r.count])),page});
    }catch(e){next(e);}
  });
  app.get('/api/workers/:id/lifecycle',requireAuth,staff,requireWorkerAccess(),async (req,res,next)=>{
    try {
      const id=String(req.params.id);
      const [workers]=await pool.query<RowDataPacket[]>('SELECT w.id,w.worker_code,w.full_name_en,w.created_at,w.registered_by_id,u.full_name AS registeredBy,h.id AS hiringCompanyId,h.name_en AS hiringCompanyName FROM workers w LEFT JOIN users u ON u.id=w.registered_by_id LEFT JOIN companies h ON h.id=w.contracted_company_id WHERE w.id=?',[id]);
      if(!workers.length){res.status(404).json({error:'Worker not found'});return;}
      const [states]=await pool.query<RowDataPacket[]>('SELECT * FROM worker_lifecycle WHERE worker_id=?',[id]);
      const [problems]=await pool.query<RowDataPacket[]>('SELECT p.*,u.full_name AS reportedBy,r.full_name AS resolvedBy FROM contract_problems p LEFT JOIN users u ON u.id=p.reported_by LEFT JOIN users r ON r.id=p.resolved_by WHERE p.worker_id=? ORDER BY p.reported_at,p.id',[id]);
      const [history]=await pool.query<RowDataPacket[]>('SELECT e.*,u.full_name AS actorName FROM lifecycle_events e LEFT JOIN users u ON u.id=e.actor_id WHERE worker_id=? ORDER BY e.occurred_at,e.version,e.id',[id]);
      res.json({hiringCompany:{id:workers[0].hiringCompanyId,name:workers[0].hiringCompanyName},lifecycle:stateFromRow(states[0]),problems,history:[{id:'registration',action:'worker_added',occurred_at:workers[0].created_at,actor_id:workers[0].registered_by_id,actorName:workers[0].registeredBy,new_status:'pending_contact'},...history]});
    }catch(e){next(e);}
  });
  app.post('/api/workers/:id/lifecycle',requireAuth,staff,requireWorkerAccess(),async(req:AuthRequest,res,next)=>{
    const parsed=inputSchema.safeParse(req.body);
    if(!parsed.success){res.status(400).json({error:'Invalid lifecycle action, version, request ID, or notes.'});return;}
    try {res.json(await transitionLifecycle(pool,String(req.params.id),req.currentUser!,parsed.data));}
    catch(e){if(e instanceof LifecycleError){res.status(e.statusCode).json({error:e.message});return;}next(e);}
  });
}
