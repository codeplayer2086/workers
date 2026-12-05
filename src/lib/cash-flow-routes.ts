import { pool } from '../db/index.ts';
import type { RowDataPacket } from 'mysql2/promise';
import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, like, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { auditLogs, cashFlowEntries, companies, users, workers } from '../db/schema.ts';
import { cashFlowEntrySchema, type CashFlowInput } from './cash-flow.ts';
import { requireAuth, requireRole, type AuthRequest } from './server-auth.ts';

const filterSchema = z.object({
  type: z.enum(['PAYMENT', 'DEPOSIT']).optional(),
  search: z.string().trim().max(150).default(''),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
const PAGE_SIZE = 25;

function matchesRetry(row: typeof cashFlowEntries.$inferSelect, data: CashFlowInput, actorId: string) {
  return (row.placementId || null) === data.placementId && row.createdById === actorId && row.type === data.type && row.workerId === data.workerId
    && row.companyId === (data.companyId || null) && row.amount === data.amount
    && row.currency === data.currency && (row.comment || '') === data.comment;
}

export function installCashFlowRoutes(app: Express, database: Pick<typeof db, 'select' | 'transaction'> = db) {
  const db = database;
  const staff = requireRole('ADMIN', 'EMPLOYEE');

  app.get('/api/cash-flow/options', requireAuth, staff, async (_req, res) => {
    try {
      const [workerOptions, companyOptions] = await Promise.all([
        db.select({ id: workers.id, workerCode: workers.workerCode, name: workers.fullNameEn })
          .from(workers).orderBy(asc(workers.fullNameEn), asc(workers.id)),
        db.select({ id: companies.id, name: companies.nameEn }).from(companies)
          .where(eq(companies.isActive, true)).orderBy(asc(companies.nameEn)),
      ]);
      res.json({ workers: workerOptions, companies: companyOptions });
    } catch (error) {
      console.error('Cash flow options failed:', error);
      res.status(500).json({ error: 'Could not load workers and companies.' });
    }
  });

  app.get('/api/cash-flow', requireAuth, staff, async (req, res) => {
    const parsed = filterSchema.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid cash flow filters.' }); return; }
    const { type, search, page } = parsed.data;
    const conditions = [];
    if (type) conditions.push(eq(cashFlowEntries.type, type));
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      conditions.push(or(like(workers.fullNameEn, pattern), like(workers.workerCode, pattern),
        like(companies.nameEn, pattern), like(cashFlowEntries.comment, pattern), like(users.fullName, pattern))!);
    }
    try {
      const query = () => db.select({
        placementId: cashFlowEntries.placementId, id: cashFlowEntries.id, type: cashFlowEntries.type, workerId: cashFlowEntries.workerId,
        workerCode: workers.workerCode, workerName: workers.fullNameEn,
        companyId: cashFlowEntries.companyId, companyName: companies.nameEn,
        amount: cashFlowEntries.amount, currency: cashFlowEntries.currency, comment: cashFlowEntries.comment,
        createdById: cashFlowEntries.createdById, createdByName: users.fullName, createdAt: cashFlowEntries.createdAt,
      }).from(cashFlowEntries).innerJoin(workers, eq(cashFlowEntries.workerId, workers.id))
        .leftJoin(companies, eq(cashFlowEntries.companyId, companies.id))
        .innerJoin(users, eq(cashFlowEntries.createdById, users.id));
      const [entries, totals] = await Promise.all([
        query().where(and(...conditions)).orderBy(desc(cashFlowEntries.createdAt), desc(cashFlowEntries.id))
          .limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
        db.select({ total: count() }).from(cashFlowEntries)
          .innerJoin(workers, eq(cashFlowEntries.workerId, workers.id))
          .leftJoin(companies, eq(cashFlowEntries.companyId, companies.id))
          .innerJoin(users, eq(cashFlowEntries.createdById, users.id)).where(and(...conditions)),
      ]);
      res.json({ entries, total: Number(totals[0].total), page, pageSize: PAGE_SIZE });
    } catch (error) {
      console.error('Cash flow listing failed:', error);
      res.status(500).json({ error: 'Could not load cash flow records.' });
    }
  });

  app.post('/api/cash-flow', requireAuth, staff, async (req: AuthRequest, res) => {
    const parsed = cashFlowEntrySchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid cash flow entry.' }); return; }
    const data = parsed.data;
    const actorId = req.currentUser!.id;
    try {
      const [previous] = await db.select().from(cashFlowEntries).where(eq(cashFlowEntries.id, data.requestId)).limit(1);
      if (previous) {
        if (!matchesRetry(previous, data, actorId)) { res.status(409).json({ error: 'This confirmation has already been used for a different entry.' }); return; }
        res.json({ id: previous.id }); return;
      }
      const [worker] = await db.select({ id: workers.id }).from(workers).where(eq(workers.id, data.workerId)).limit(1);
      if (!worker) { res.status(400).json({ error: 'Selected worker no longer exists.' }); return; }
      if (data.type === 'PAYMENT') {
        const [company] = await db.select({ id: companies.id }).from(companies)
          .where(and(eq(companies.id, data.companyId), eq(companies.isActive, true))).limit(1);
        if (!company) { res.status(400).json({ error: 'Select an active paying company.' }); return; }
      }
      if(data.placementId){const [placement]=await pool.query<RowDataPacket[]>('SELECT worker_id,company_id FROM worker_placements WHERE id=?',[data.placementId]);if(!placement.length||placement[0].worker_id!==data.workerId||(data.type==='PAYMENT'&&placement[0].company_id!==data.companyId)){res.status(400).json({error:'Placement must belong to the selected worker and paying company.'});return;}}
      await db.transaction(async tx => {
        await tx.insert(cashFlowEntries).values({
          placementId:data.placementId, id: data.requestId, type: data.type, workerId: data.workerId, companyId: data.companyId || null,
          amount: data.amount, currency: data.currency, comment: data.comment || null, createdById: actorId,
        });
        await tx.insert(auditLogs).values({
          id: `audit_${randomUUID()}`, actorId, action: `CASH_FLOW_${data.type}_CONFIRMED`,
          entityType: 'CashFlow', entityId: data.requestId,
          metadata: { type: data.type, workerId: data.workerId, companyId: data.companyId || null, amount: data.amount, currency: data.currency },
        });
      });
      res.status(201).json({ id: data.requestId });
    } catch (error) {
      const code = (error as { code?: string; cause?: { code?: string } }).cause?.code
        || (error as { code?: string }).code;
      if (code === 'ER_DUP_ENTRY') {
        try {
          const [previous] = await db.select().from(cashFlowEntries).where(eq(cashFlowEntries.id, data.requestId)).limit(1);
          if (previous && matchesRetry(previous, data, actorId)) { res.json({ id: previous.id }); return; }
          res.status(409).json({ error: 'This confirmation has already been used for a different entry.' }); return;
        } catch { /* Report the storage failure below. */ }
      }
      if (code === 'ER_NO_REFERENCED_ROW_2') { res.status(409).json({ error: 'A selected account or worker changed. Refresh and try again.' }); return; }
      console.error('Cash flow confirmation failed:', error);
      res.status(500).json({ error: 'Could not confirm the entry. Retry to check or save the same confirmation.' });
    }
  });
}
