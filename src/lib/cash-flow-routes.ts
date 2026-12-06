import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, gte, isNull, like, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { auditLogs, cashFlowEntries, companies, users, workers } from '../db/schema.ts';
import {
  CASH_FLOW_CURRENCIES, cashFlowEntrySchema, cashFlowMonthComparison, cashFlowToday,
  type CashFlowCompanyTotal, type CashFlowInput, type CashFlowRange, type CashFlowSummary,
} from './cash-flow.ts';
import { requireAuth, requireRole, type AuthRequest } from './server-auth.ts';

const reportFields = {
  company: z.string().trim().min(1).max(64).optional(),
  currency: z.enum(CASH_FLOW_CURRENCIES).default('BDT'),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
};
const validRange = ({ from, to }: { from?: string; to?: string }) =>
  from && to ? from <= to : !from && !to;
const rangeError = 'Enter a start date and an end date in order.';
const reportSchema = z.object(reportFields).refine(validRange, rangeError);
const filterSchema = z.object({
  ...reportFields,
  type: z.enum(['PAYMENT', 'DEPOSIT']).optional(),
  search: z.string().trim().max(150).default(''),
  missingBankReference: z.literal('1').optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
}).refine(validRange, rangeError);
const PAGE_SIZE = 25;

// Legacy entries have only a timestamp. Convert its Unix time to a Dhaka
// calendar date without using the database session's time zone or time zone tables.
const effectiveDate = sql<string>`DATE_FORMAT(
  COALESCE(${cashFlowEntries.transactionDate}, DATE(TIMESTAMPADD(SECOND, UNIX_TIMESTAMP(${cashFlowEntries.createdAt}) + 21600, '1970-01-01 00:00:00'))),
  '%Y-%m-%d'
)`;
const missingBankReference = and(
  eq(cashFlowEntries.type, 'PAYMENT'),
  eq(cashFlowEntries.paymentMethod, 'BANK'),
  or(isNull(cashFlowEntries.transactionReference), eq(cashFlowEntries.transactionReference, '')),
);

function reportConditions(filters: z.infer<typeof reportSchema>, range: CashFlowRange) {
  return and(
    eq(cashFlowEntries.currency, filters.currency),
    filters.company === 'unassigned' ? isNull(cashFlowEntries.companyId)
      : filters.company && filters.company !== 'all' ? eq(cashFlowEntries.companyId, filters.company) : undefined,
    gte(effectiveDate, range.from),
    lte(effectiveDate, range.to),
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
function minorUnits(amount: string) {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}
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
  const staff = requireRole('ADMIN', 'EMPLOYEE');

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
        const amounts = { payments: minorUnits(row.payments), expenses: minorUnits(row.expenses) };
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
        totals({ payments: minorUnits(row.payments), expenses: minorUnits(row.expenses) });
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

  app.get('/api/cash-flow', requireAuth, staff, async (req, res) => {
    const parsed = filterSchema.safeParse(req.query);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0].message }); return; }
    const filters = parsed.data;
    const { type, search, page } = filters;
    const range = filters.from && filters.to ? { from: filters.from, to: filters.to } : cashFlowMonthComparison().current;
    const pattern = '%' + search.replace(/[\\%_]/g, '\\$&') + '%';
    const conditions = and(
      reportConditions(filters, range),
      type ? eq(cashFlowEntries.type, type) : undefined,
      filters.missingBankReference ? missingBankReference : undefined,
      search ? or(like(companies.nameEn, pattern), like(cashFlowEntries.comment, pattern), like(users.fullName, pattern),
        like(cashFlowEntries.transactionReference, pattern), like(workers.fullNameEn, pattern), like(workers.workerCode, pattern)) : undefined,
    );
    try {
      const [entries, [resultCount]] = await Promise.all([
        database.select({
          placementId: cashFlowEntries.placementId, id: cashFlowEntries.id, type: cashFlowEntries.type, workerId: cashFlowEntries.workerId,
          workerCode: workers.workerCode, workerName: workers.fullNameEn, companyId: cashFlowEntries.companyId, companyName: companies.nameEn,
          amount: cashFlowEntries.amount, currency: cashFlowEntries.currency, comment: cashFlowEntries.comment,
          transactionDate: cashFlowEntries.transactionDate, effectiveDate, transactionReference: cashFlowEntries.transactionReference,
          paymentMethod: cashFlowEntries.paymentMethod, createdById: cashFlowEntries.createdById,
          createdByName: users.fullName, createdAt: cashFlowEntries.createdAt,
        }).from(cashFlowEntries).leftJoin(workers, eq(cashFlowEntries.workerId, workers.id))
          .leftJoin(companies, eq(cashFlowEntries.companyId, companies.id)).innerJoin(users, eq(cashFlowEntries.createdById, users.id))
          .where(conditions).orderBy(desc(effectiveDate), desc(cashFlowEntries.createdAt), desc(cashFlowEntries.id))
          .limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE),
        database.select({ total: count() }).from(cashFlowEntries)
          .leftJoin(workers, eq(cashFlowEntries.workerId, workers.id))
          .leftJoin(companies, eq(cashFlowEntries.companyId, companies.id))
          .innerJoin(users, eq(cashFlowEntries.createdById, users.id)).where(conditions),
      ]);
      res.json({ entries, total: resultCount.total, page, pageSize: PAGE_SIZE });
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
    const loadPrevious = async () => (await database.select().from(cashFlowEntries).where(eq(cashFlowEntries.id, data.requestId)).limit(1))[0];
    function respondToRetry(previous: NonNullable<Awaited<ReturnType<typeof loadPrevious>>>) {
      if (matchesRetry(previous, data, actorId)) res.json({ id: previous.id });
      else res.status(409).json({ error: 'This confirmation has already been used for a different entry.' });
    }
    try {
      const previous = await loadPrevious();
      if (previous) { respondToRetry(previous); return; }
      const [company] = await database.select({ id: companies.id }).from(companies)
        .where(and(eq(companies.id, data.companyId), eq(companies.isActive, true))).limit(1);
      if (!company) { res.status(400).json({ error: 'Select an active company.' }); return; }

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
}
