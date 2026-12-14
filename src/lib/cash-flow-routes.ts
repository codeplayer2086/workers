import type { Express, Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, gte, isNull, like, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { auditLogs, cashFlowEntries, companies, users, workers } from '../db/schema.ts';
import {
  CASH_FLOW_CURRENCIES, CASH_FLOW_CURRENCY, cashFlowDeleteSchema, cashFlowEditSchema, cashFlowEntrySchema,
  cashFlowMinorUnits, cashFlowMonthComparison, cashFlowToday,
  type CashFlowCompanyTotal, type CashFlowInput, type CashFlowRange, type CashFlowSummary, type CashFlowTransactionReport,
} from './cash-flow.ts';
import { employeeWorkerOwner, requireAuth, requireRole, requireStaffPermission, type AuthRequest } from './server-auth.ts';

const reportFields = {
  company: z.string().trim().min(1).max(64).optional(),
  currency: z.enum(CASH_FLOW_CURRENCIES).default(CASH_FLOW_CURRENCY),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
};
const validRange = ({ from, to }: { from?: string; to?: string }) =>
  from && to ? from <= to : !from && !to;
const rangeError = 'Enter a start date and an end date in order.';
const reportSchema = z.object(reportFields).refine(validRange, rangeError);
const transactionFields = {
  ...reportFields,
  type: z.enum(['PAYMENT', 'DEPOSIT']).optional(),
  search: z.string().trim().max(150).default(''),
  missingBankReference: z.literal('1').optional(),
};
const transactionReportSchema = z.object(transactionFields).refine(validRange, rangeError);
const filterSchema = z.object({
  ...transactionFields, page: z.coerce.number().int().min(1).max(100000).default(1),
}).refine(validRange, rangeError);
const PAGE_SIZE = 25;

// Bootstrap gives older rows a stored Dhaka calendar date for indexed reporting.
const effectiveDate = sql<string>`DATE_FORMAT(${cashFlowEntries.transactionDate}, '%Y-%m-%d')`;
const displayedTransactionDate = sql<string | null>`CASE WHEN ${cashFlowEntries.usesRecordedDate}
  THEN NULL ELSE ${effectiveDate} END`;
const missingBankReference = and(
  eq(cashFlowEntries.type, 'PAYMENT'),
  eq(cashFlowEntries.paymentMethod, 'BANK'),
  or(isNull(cashFlowEntries.transactionReference), eq(cashFlowEntries.transactionReference, '')),
);

function reportConditions(filters: z.infer<typeof reportSchema>, range: CashFlowRange) {
  return and(
    isNull(cashFlowEntries.deletedAt),
    eq(cashFlowEntries.currency, filters.currency),
    filters.company === 'unassigned' ? isNull(cashFlowEntries.companyId)
      : filters.company && filters.company !== 'all' ? eq(cashFlowEntries.companyId, filters.company) : undefined,
    gte(cashFlowEntries.transactionDate, range.from),
    lte(cashFlowEntries.transactionDate, range.to),
  );
}

function transactionConditions(filters: z.infer<typeof transactionReportSchema>, range: CashFlowRange) {
  const pattern = '%' + filters.search.replace(/[\\%_]/g, '\\$&') + '%';
  return and(
    reportConditions(filters, range),
    filters.type ? eq(cashFlowEntries.type, filters.type) : undefined,
    filters.missingBankReference ? missingBankReference : undefined,
    filters.search ? or(like(companies.nameEn, pattern), like(cashFlowEntries.comment, pattern), like(users.fullName, pattern),
      like(cashFlowEntries.transactionReference, pattern), like(workers.fullNameEn, pattern), like(workers.workerCode, pattern)) : undefined,
  );
}

function matchesRetry(row: typeof cashFlowEntries.$inferSelect, data: CashFlowInput, actorId: string) {
  return row.createdById === actorId && row.type === data.type && row.workerId === null && row.placementId === null
    && row.companyId === data.companyId && row.amount === data.amount && row.currency === data.currency
    && (row.comment || '') === data.comment && row.transactionReference === data.transactionReference
    && row.paymentMethod === data.paymentMethod && (!data.transactionDate || row.transactionDate === data.transactionDate);
}

type Money = { payments: bigint; expenses: bigint };
const emptyMoney = (): Money => ({ payments: 0n, expenses: 0n });
function decimal(amount: bigint) {
  const absolute = amount < 0n ? -amount : amount;
  return (amount < 0n ? '-' : '') + String(absolute / 100n) + '.' + String(absolute % 100n).padStart(2, '0');
}
function totals({ payments, expenses }: Money) {
  return { payments: decimal(payments), expenses: decimal(expenses), net: decimal(payments - expenses) };
}
function addMoney(target: Money, source: Money) {
  target.payments += source.payments;
  target.expenses += source.expenses;
}
const paymentSum = sql<string>`COALESCE(SUM(CASE WHEN ${cashFlowEntries.type} = 'PAYMENT' THEN ${cashFlowEntries.amount} ELSE 0 END), 0)`;
const expenseSum = sql<string>`COALESCE(SUM(CASE WHEN ${cashFlowEntries.type} = 'DEPOSIT' THEN ${cashFlowEntries.amount} ELSE 0 END), 0)`;

export function installCashFlowRoutes(app: Express, database: Pick<typeof db, 'select' | 'transaction'> = db) {
  const staff = requireStaffPermission('cash_flow.access');
  const admin = requireRole('ADMIN');
  const visibleWorkerJoin = (owner?: string) => and(eq(cashFlowEntries.workerId, workers.id),
    owner ? eq(workers.registeredById, owner) : undefined);
  const ledgerSelection = (owner?: string) => database.select({
    placementId: owner ? sql<string | null>`CASE WHEN ${workers.id} IS NOT NULL THEN ${cashFlowEntries.placementId} END` : cashFlowEntries.placementId,
    id: cashFlowEntries.id, version: cashFlowEntries.version,
    type: cashFlowEntries.type, workerId: owner ? workers.id : cashFlowEntries.workerId,
    workerCode: workers.workerCode, workerName: workers.fullNameEn, companyId: cashFlowEntries.companyId, companyName: companies.nameEn,
    amount: cashFlowEntries.amount, comment: cashFlowEntries.comment,
    transactionDate: displayedTransactionDate, effectiveDate, transactionReference: cashFlowEntries.transactionReference,
    paymentMethod: cashFlowEntries.paymentMethod, createdById: cashFlowEntries.createdById,
    createdByName: users.fullName, createdAt: cashFlowEntries.createdAt,
  }).from(cashFlowEntries).leftJoin(workers, visibleWorkerJoin(owner))
    .leftJoin(companies, eq(cashFlowEntries.companyId, companies.id)).innerJoin(users, eq(cashFlowEntries.createdById, users.id));

  app.get('/api/cash-flow/options', requireAuth, staff, async (_req, res) => {
    try {
      const companyOptions = await database.select({ id: companies.id, name: companies.nameEn, isActive: companies.isActive })
        .from(companies).orderBy(asc(companies.nameEn), asc(companies.id));
      res.json({ companies: companyOptions });
    } catch (error) {
      console.error('Cash flow options failed:', error);
      res.status(500).json({ error: 'Could not load companies.' });
    }
  });

  app.get('/api/cash-flow/summary', requireAuth, staff, async (req, res) => {
    const parsed = reportSchema.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0].message }); return; }

    const filters = parsed.data;
    const { current, previous } = cashFlowMonthComparison();
    const range = filters.from && filters.to ? { from: filters.from, to: filters.to } : current;
    const groupByMonth = Date.parse(range.to) - Date.parse(range.from) > 30 * 86400000;
    const period = groupByMonth ? sql<string>`LEFT(${effectiveDate}, 7)` : effectiveDate;
    try {
      const periodTotals = (dates: CashFlowRange) => database.select({ payments: paymentSum, expenses: expenseSum })
        .from(cashFlowEntries).where(reportConditions(filters, dates));
      const [rows, [currentCash], [previousCash]] = await Promise.all([
        database.select({
          companyId: cashFlowEntries.companyId, companyName: companies.nameEn, period,
          payments: paymentSum, expenses: expenseSum,
          missingReferences: sql<number>`SUM(CASE WHEN ${missingBankReference} THEN 1 ELSE 0 END)`.mapWith(Number),
        }).from(cashFlowEntries).leftJoin(companies, eq(cashFlowEntries.companyId, companies.id))
          .where(reportConditions(filters, range)).groupBy(cashFlowEntries.companyId, companies.nameEn, period),
        periodTotals(current),
        periodTotals(previous),
      ]);

      const balance = emptyMoney();
      const perCompany = new Map<string | null, Money & { companyName: string | null }>();
      const perPeriod = new Map<string, Money>();
      let missingBankReferences = 0;
      for (const row of rows) {
        const amounts = { payments: cashFlowMinorUnits(row.payments), expenses: cashFlowMinorUnits(row.expenses) };
        addMoney(balance, amounts);
        const company = perCompany.get(row.companyId) ?? { ...emptyMoney(), companyName: row.companyName };
        addMoney(company, amounts);
        perCompany.set(row.companyId, company);
        const periodTotal = perPeriod.get(row.period) ?? emptyMoney();
        addMoney(periodTotal, amounts);
        perPeriod.set(row.period, periodTotal);
        missingBankReferences += row.missingReferences;
      }

      const companyTotals: CashFlowCompanyTotal[] = [...perCompany.entries()]
        .sort(([aId, a], [bId, b]) =>
          aId === null ? 1 : bId === null ? -1 : a.payments > b.payments ? -1 : a.payments < b.payments ? 1
            : (a.companyName || '').localeCompare(b.companyName || '') || aId.localeCompare(bId))
        .map(([companyId, value]) => ({ companyId, companyName: value.companyName, ...totals(value) }));
      const comparisonTotals = (row: { payments: string; expenses: string }) =>
        totals({ payments: cashFlowMinorUnits(row.payments), expenses: cashFlowMinorUnits(row.expenses) });
      const summary: CashFlowSummary = {
        currency: filters.currency, range, totals: totals(balance), companies: companyTotals,
        topCompany: !filters.company || filters.company === 'all'
          ? companyTotals.find(company => company.companyId && company.payments !== '0.00') ?? null : null,
        trend: [...perPeriod.entries()].sort(([a], [b]) => a.localeCompare(b))
          .map(([period, value]) => ({ period, ...totals(value) })),
        missingBankReferences,
        comparison: {
          current: { ...current, ...comparisonTotals(currentCash) },
          previous: { ...previous, ...comparisonTotals(previousCash) },
        },
      };
      res.json(summary);
    } catch (error) {
      console.error('Cash flow summary failed:', error);
      res.status(500).json({ error: 'Could not load the cash flow summary.' });
    }
  });

  app.get('/api/cash-flow', requireAuth, staff, async (req: AuthRequest, res) => {
    const parsed = filterSchema.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0].message }); return; }
    const filters = parsed.data;
    const { page } = filters;
    const owner = employeeWorkerOwner(req.currentUser);
    const range = filters.from && filters.to ? { from: filters.from, to: filters.to } : cashFlowMonthComparison().current;
    const conditions = transactionConditions(filters, range);
    try {
      const [entries, [resultCount]] = await Promise.all([
        ledgerSelection(owner).where(conditions).orderBy(desc(cashFlowEntries.transactionDate), desc(cashFlowEntries.createdAt), desc(cashFlowEntries.id))
          .limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
        database.select({ total: count() }).from(cashFlowEntries)
          .leftJoin(workers, visibleWorkerJoin(owner))
          .leftJoin(companies, eq(cashFlowEntries.companyId, companies.id))
          .innerJoin(users, eq(cashFlowEntries.createdById, users.id)).where(conditions),
      ]);
      res.json({ entries: entries.map(entry => ({ ...entry, currency: filters.currency })), total: resultCount.total, page, pageSize: PAGE_SIZE });
    } catch (error) {
      console.error('Cash flow listing failed:', error);
      res.status(500).json({ error: 'Could not load cash flow records.' });
    }
  });

  app.get('/api/cash-flow/report', requireAuth, staff, async (req: AuthRequest, res) => {
    const parsed = transactionReportSchema.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0].message }); return; }
    const filters = parsed.data;
    const range = filters.from && filters.to ? { from: filters.from, to: filters.to } : cashFlowMonthComparison().current;
    const companyId = filters.company ?? 'all';
    try {
      const rows = await ledgerSelection(employeeWorkerOwner(req.currentUser)).where(transactionConditions(filters, range))
        .orderBy(asc(cashFlowEntries.transactionDate), asc(cashFlowEntries.createdAt), asc(cashFlowEntries.id));
      let companyName = companyId === 'all' ? 'All Companies' : 'Unassigned';
      if (companyId !== 'all' && companyId !== 'unassigned') {
        const [company] = await database.select({ name: companies.nameEn }).from(companies).where(eq(companies.id, companyId)).limit(1);
        companyName = company?.name ?? 'Selected company';
      }
      const balance = emptyMoney();
      const perCompany = new Map<string | null, Money & { companyName: string | null }>();
      for (const row of rows) {
        const company = perCompany.get(row.companyId) ?? { ...emptyMoney(), companyName: row.companyName };
        const key = row.type === 'PAYMENT' ? 'payments' : 'expenses';
        const amount = cashFlowMinorUnits(row.amount);
        balance[key] += amount;
        company[key] += amount;
        perCompany.set(row.companyId, company);
      }
      const report: CashFlowTransactionReport = {
        company: { id: companyId, name: companyName }, range, currency: filters.currency, totals: totals(balance),
        entries: rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), currency: filters.currency })),
        companies: [...perCompany].map(([id, value]) => ({ companyId: id, companyName: value.companyName, ...totals(value) })),
      };
      res.json(report);
    } catch (error) {
      console.error('Cash flow transaction report failed:', error);
      res.status(500).json({ error: 'Could not load the company transaction report.' });
    }
  });

  app.post('/api/cash-flow', requireAuth, staff, async (req: AuthRequest, res) => {
    const parsed = cashFlowEntrySchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid cash flow entry.' }); return; }
    const data = parsed.data;
    const actorId = req.currentUser!.id;
    const loadPrevious = async () => (await database.select().from(cashFlowEntries).where(eq(cashFlowEntries.id, data.requestId)).limit(1))[0];
    function respondToRetry(previous: NonNullable<Awaited<ReturnType<typeof loadPrevious>>>) {
      if (matchesRetry(previous, data, actorId)) res.json({ id: previous.id });
      else res.status(409).json({ error: 'This confirmation has already been used for a different entry.' });
    }
    try {
      const [company] = await database.select({ id: companies.id }).from(companies)
        .where(and(eq(companies.id, data.companyId), eq(companies.isActive, true))).limit(1);
      if (!company) {
        const previous = await loadPrevious();
        if (previous) respondToRetry(previous);
        else res.status(400).json({ error: 'Select an active company.' });
        return;
      }

      const { type, companyId, amount, currency, transactionReference, paymentMethod } = data;
      const transactionDate = data.transactionDate || cashFlowToday();
      await database.transaction(async tx => {
        await tx.insert(cashFlowEntries).values({
          id: data.requestId, type, companyId, amount, currency, comment: data.comment || null,
          transactionDate, transactionReference, paymentMethod, createdById: actorId,
        });
        await tx.insert(auditLogs).values({
          id: 'audit_' + randomUUID(), actorId, action: 'CASH_FLOW_' + type + '_CONFIRMED',
          entityType: 'CashFlow', entityId: data.requestId,
          metadata: { type, companyId, amount, currency, transactionDate, transactionReference, paymentMethod },
        });
      });
      res.status(201).json({ id: data.requestId });
    } catch (error) {
      const wrapped = error as { code?: string; cause?: { code?: string } };
      const code = wrapped.cause?.code || wrapped.code;
      if (code === 'ER_DUP_ENTRY') {
        try {
          const previous = await loadPrevious();
          if (previous) { respondToRetry(previous); return; }
        } catch { /* Report the storage failure below. */ }
      }
      if (code === 'ER_NO_REFERENCED_ROW_2') { res.status(409).json({ error: 'The company or staff account changed. Refresh and try again.' }); return; }
      console.error('Cash flow confirmation failed:', error);
      res.status(500).json({ error: 'Could not confirm the entry. Retry to check or save the same confirmation.' });
    }
  });

  async function correctEntry(req: AuthRequest, res: Response, operation: 'edit' | 'delete') {
    const id = req.params.id;
    if (typeof id !== 'string' || !id || id.length > 64) {
      res.status(400).json({ error: 'Invalid cash flow entry ID.' });
      return;
    }
    const edit = operation === 'edit' ? cashFlowEditSchema.safeParse(req.body) : null;
    const parsed = edit ?? cashFlowDeleteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid cash flow correction.' });
      return;
    }
    const data = parsed.data;
    const { requestId, expectedVersion } = data;
    const actorId = req.currentUser!.id;
    const action = operation === 'edit' ? 'CASH_FLOW_ENTRY_EDITED' : 'CASH_FLOW_ENTRY_DELETED';
    const auditId = 'cash_flow_correction_' + requestId;
    const fingerprint = createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const requestConflict = 'This request has already been used for a different cash flow correction.';
    try {
      const outcome = await database.transaction(async tx => {
        // Serialize corrections on the entry. The audit ID also protects
        // against reuse on another entry, rolling back the entire transaction.
        const [before] = await tx.select().from(cashFlowEntries)
          .where(and(eq(cashFlowEntries.id, id), eq(cashFlowEntries.currency, CASH_FLOW_CURRENCY))).for('update');
        if (!before) return { status: 404, error: 'Cash flow entry was not found.' };
        const checkForRetry = async (status: number, error: string) => {
          const [previous] = await tx.select().from(auditLogs).where(eq(auditLogs.id, auditId)).limit(1);
          if (!previous) return { status, error };
          if (previous.actorId === actorId && previous.action === action
            && previous.entityId === before.id && previous.metadata?.fingerprint === fingerprint) return null;
          return { status: 409, error: requestConflict };
        };
        if (before.deletedAt) return checkForRetry(404, 'This cash flow entry has already been deleted.');
        if (before.version !== expectedVersion) {
          return checkForRetry(409, 'This entry changed. Refresh the transactions and try again.');
        }

        const changes: Partial<typeof cashFlowEntries.$inferInsert> = { version: before.version + 1 };
        if (edit?.success) {
          const { companyId, type, amount, transactionDate, transactionReference, paymentMethod, comment } = edit.data;
          if (companyId !== before.companyId) {
            const [company] = companyId ? await tx.select({ id: companies.id }).from(companies)
              .where(and(eq(companies.id, companyId), eq(companies.isActive, true))).limit(1) : [];
            if (!company) return checkForRetry(400, 'Select an active company.');
          }
          Object.assign(changes, {
            companyId, type, amount, transactionReference, paymentMethod, comment: comment || null,
            transactionDate: transactionDate ?? cashFlowToday(before.createdAt), usesRecordedDate: transactionDate === null,
          });
        } else {
          changes.deletedAt = new Date();
        }
        await tx.update(cashFlowEntries).set(changes).where(eq(cashFlowEntries.id, before.id));
        await tx.insert(auditLogs).values({
          id: auditId, actorId, action, entityType: 'CashFlow', entityId: before.id,
          metadata: { fingerprint, before, after: { ...before, ...changes } },
        });
        return null;
      });
      if (outcome) res.status(outcome.status).json({ error: outcome.error });
      else res.json({ id });
    } catch (error) {
      const wrapped = error as { code?: string; cause?: { code?: string } };
      const code = wrapped.cause?.code || wrapped.code;
      if (code === 'ER_DUP_ENTRY') { res.status(409).json({ error: requestConflict }); return; }
      if (code === 'ER_NO_REFERENCED_ROW_2') { res.status(409).json({ error: 'The company or staff account changed. Refresh and try again.' }); return; }
      console.error('Cash flow correction failed:', error);
      res.status(500).json({ error: 'Could not confirm the correction. Retry to check or finish the same request.' });
    }
  }

  app.patch('/api/cash-flow/:id', requireAuth, admin, (req, res) => correctEntry(req, res, 'edit'));
  app.delete('/api/cash-flow/:id', requireAuth, admin, (req, res) => correctEntry(req, res, 'delete'));
}
