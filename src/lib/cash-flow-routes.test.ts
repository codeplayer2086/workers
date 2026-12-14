import { assertWorkerDatabaseTarget } from './worker-database-target';
import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express, RequestHandler } from 'express';
import { drizzle } from 'drizzle-orm/mysql2';
import { pool } from '../db/index.ts';
import * as schema from '../db/schema.ts';
import { installCashFlowRoutes } from './cash-flow-routes.ts';
import { cashFlowMonthComparison } from './cash-flow.ts';
import { invalidateUserAuthCache, primeUserAuthCache, signSessionToken, type AuthenticatedUser } from './server-auth.ts';

const actors: AuthenticatedUser[] = [
  { id: 'cash_employee', fullName: 'Employee', role: 'EMPLOYEE', isSuperAdmin: false },
  { id: 'cash_admin', fullName: 'Admin', role: 'ADMIN', isSuperAdmin: false },
  { id: 'cash_super', fullName: 'Super admin', role: 'ADMIN', isSuperAdmin: true },
  { id: 'cash_company', fullName: 'Company login', role: 'COMPANY', isSuperAdmin: false },
].map(actor => ({ email: `${actor.id}@example.invalid`, companyId: null, isActive: true, tokenVersion: 0, ...actor })) as AuthenticatedUser[];

function harness(database?: Parameters<typeof installCashFlowRoutes>[1]) {
  const routes = new Map<string, RequestHandler[]>();
  const app = {
    get(path: string, ...handlers: RequestHandler[]) { routes.set(`GET ${path}`, handlers); },
    post(path: string, ...handlers: RequestHandler[]) { routes.set(`POST ${path}`, handlers); },
    patch(path: string, ...handlers: RequestHandler[]) { routes.set(`PATCH ${path}`, handlers); },
    delete(path: string, ...handlers: RequestHandler[]) { routes.set(`DELETE ${path}`, handlers); },
  };
  installCashFlowRoutes(app as unknown as Express, database);
  return async (method: string, path: string, actor: AuthenticatedUser | null, body?: unknown, query = {}, params = {}) => {
    if (actor) primeUserAuthCache(actor);
    const req = {
      headers: actor ? { authorization: `Bearer ${signSessionToken(actor.id, actor.role, actor.tokenVersion)}` } : {},
      cookies: {}, body, query, params,
    };
    const res = {
      statusCode: 200, body: undefined as any,
      status(code: number) { this.statusCode = code; return this; },
      json(value: unknown) { this.body = value; return this; },
    };
    const handlers = routes.get(`${method} ${path}`);
    assert.ok(handlers, `Route exists: ${method} ${path}`);
    for (const handler of handlers) {
      let nextCalled = false;
      await handler(req as any, res as any, error => { assert.ifError(error); nextCalled = true; });
      if (!nextCalled) break;
    }
    return res;
  };
}

test('cash flow endpoints enforce staff access and reject malformed entries before storage', async () => {
  const original = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET ||= 'cash-flow-test-secret-0123456789abcdef0123456789abcdef';
  try {
    const call = harness();
    const restricted = { ...actors[0], permissions: [] };
    for (const [method, path] of [['GET', '/api/cash-flow'], ['GET', '/api/cash-flow/options'], ['GET', '/api/cash-flow/summary'], ['GET', '/api/cash-flow/report'], ['POST', '/api/cash-flow']]) {
      assert.equal((await call(method, path, null)).statusCode, 401);
      assert.equal((await call(method, path, actors[3])).statusCode, 403);
      assert.equal((await call(method, path, restricted)).statusCode, 403);
    }
    for (const actor of actors.slice(0, 3)) {
      assert.equal((await call('GET', '/api/cash-flow/report', actor, undefined, { from: '2026-01-02', to: '2026-01-01' })).statusCode, 400);
      for (const currency of ['BDT', 'SAR']) {
        assert.equal((await call('GET', '/api/cash-flow/report', actor, undefined, { currency })).statusCode, 400);
      }
      assert.equal((await call('POST', '/api/cash-flow', actor, {})).statusCode, 400);
      assert.equal((await call('GET', '/api/cash-flow', actor, undefined, { page: '-1' })).statusCode, 400);
      assert.equal((await call('GET', '/api/cash-flow/summary', actor, undefined, { from: '2026-01-01' })).statusCode, 400);
    }
    for (const method of ['PATCH', 'DELETE']) {
      const path = '/api/cash-flow/:id';
      const target = { id: 'cash_entry' };
      assert.equal((await call(method, path, null, {}, {}, target)).statusCode, 401);
      for (const actor of [actors[0], actors[3]]) {
        assert.equal((await call(method, path, actor, {}, {}, target)).statusCode, 403);
      }
      assert.equal((await call(method, path, actors[1], {}, {}, target)).statusCode, 400);
    }
  } finally {
    invalidateUserAuthCache();
    if (original === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = original;
  }
});

// Opt in with RUN_CASH_FLOW_MYSQL_TESTS=1. All fixtures use connection-local
// TEMPORARY tables that shadow real names; no persistent tables or rows change.
test('cash flow persists company payments and expenses, shares staff history, and safely retries confirmations', {
  skip: process.env.RUN_CASH_FLOW_MYSQL_TESTS !== '1',
}, async () => {
  assertWorkerDatabaseTarget(process.env);
  const connection = await pool.getConnection();
  try {
    for (const ddl of [
      'users (id VARCHAR(64) PRIMARY KEY, full_name VARCHAR(255) NOT NULL)',
      'workers (id VARCHAR(64) PRIMARY KEY, worker_code VARCHAR(64) NOT NULL, full_name_en VARCHAR(255) NOT NULL, registered_by_id VARCHAR(64) NOT NULL)',
      'companies (id VARCHAR(64) PRIMARY KEY, name_en VARCHAR(255) NOT NULL, is_active BOOLEAN NOT NULL)',
      `cash_flow_entries (id VARCHAR(64) PRIMARY KEY, type ENUM('PAYMENT','DEPOSIT') NOT NULL, worker_id VARCHAR(64) NULL,
        company_id VARCHAR(64) NULL, placement_id VARCHAR(64) NULL, amount DECIMAL(14,2) NOT NULL, currency VARCHAR(3) NOT NULL, comment TEXT NULL,
        transaction_date DATE NULL, uses_recorded_date BOOLEAN NOT NULL DEFAULT FALSE,
        transaction_reference VARCHAR(120) NULL, payment_method ENUM('CASH','BANK','OTHER') NULL,
        created_by_id VARCHAR(64) NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        version INT NOT NULL DEFAULT 0, deleted_at DATETIME(3) NULL)`,
      'audit_logs (id VARCHAR(64) PRIMARY KEY, actor_id VARCHAR(64), action VARCHAR(120), entity_type VARCHAR(64), entity_id VARCHAR(64), worker_id VARCHAR(64), metadata JSON, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)',
    ]) await connection.query(`CREATE TEMPORARY TABLE ${ddl}`);
    for (const actor of actors) await connection.query('INSERT INTO users VALUES (?,?)', [actor.id, actor.fullName]);
    await connection.query("INSERT INTO workers VALUES ('cash_worker','W-001','Test Worker','cash_admin')");
    await connection.query("INSERT INTO companies VALUES ('cash_payer','International Company',TRUE),('cash_inactive','Inactive Company',FALSE)");
    const database = drizzle(connection, { schema, mode: 'default' });
    const call = harness(database);
    const { current, previous } = cashFlowMonthComparison();
    const payment = { requestId: crypto.randomUUID(), type: 'PAYMENT', companyId: 'cash_payer', amount: '1234.50', currency: 'USD', paymentMethod: 'BANK' };
    const expense = { requestId: crypto.randomUUID(), type: 'DEPOSIT', companyId: 'cash_payer', amount: '850.25', currency: 'USD', comment: 'Paid for airfare', transactionDate: current.from, transactionReference: 'RCPT-1' };
    assert.equal((await call('POST', '/api/cash-flow', actors[0], payment)).statusCode, 201);
    assert.equal((await call('POST', '/api/cash-flow', actors[1], expense)).statusCode, 201);
    assert.equal((await call('POST', '/api/cash-flow', actors[0], payment)).statusCode, 200);
    assert.equal((await call('POST', '/api/cash-flow', actors[0], { ...payment, amount: '1235' })).statusCode, 409);
    assert.equal((await call('POST', '/api/cash-flow', actors[0], { ...payment, transactionReference: 'changed' })).statusCode, 409);
    assert.equal((await call('POST', '/api/cash-flow', actors[1], payment)).statusCode, 409);
    assert.equal((await call('POST', '/api/cash-flow', actors[0], { ...payment, requestId: crypto.randomUUID(), workerId: 'missing' })).statusCode, 400);
    assert.equal((await call('POST', '/api/cash-flow', actors[0], { ...payment, requestId: crypto.randomUUID(), companyId: 'cash_inactive' })).statusCode, 400);
    assert.equal((await call('POST', '/api/cash-flow', actors[0], { ...expense, requestId: crypto.randomUUID(), comment: ' ' })).statusCode, 400);
    await connection.query("INSERT INTO cash_flow_entries (id,type,worker_id,amount,currency,created_by_id,transaction_date,uses_recorded_date) VALUES ('cash_legacy','DEPOSIT','cash_worker','25.00','USD','cash_admin',?,TRUE)", [current.to]);
    await connection.query("INSERT INTO cash_flow_entries (id,type,company_id,amount,currency,created_by_id,transaction_date) VALUES ('cash_previous','PAYMENT','cash_payer','100.00','USD','cash_admin',?),('cash_sar','PAYMENT','cash_payer','5.50','SAR','cash_admin',?)", [previous.from, current.from]);
    for (const actor of actors.slice(0, 3)) {
      const result = await call('GET', '/api/cash-flow', actor);
      assert.equal(result.statusCode, 200);
      assert.equal(result.body.total, 3);
      const savedPayment = result.body.entries.find((entry: any) => entry.type === 'PAYMENT');
      const savedExpense = result.body.entries.find((entry: any) => entry.id === expense.requestId);
      const legacy = result.body.entries.find((entry: any) => entry.id === 'cash_legacy');
      assert.equal(savedPayment.amount, '1234.50');
      assert.equal(savedPayment.workerId, null);
      assert.equal(savedPayment.companyName, 'International Company');
      assert.equal(savedPayment.createdByName, 'Employee');
      assert.equal(savedPayment.transactionDate, current.to);
      assert.equal(savedExpense.amount, '850.25');
      assert.equal(savedExpense.transactionReference, 'RCPT-1');
      assert.equal(savedExpense.companyId, 'cash_payer');
      assert.equal(legacy.transactionDate, null);
      assert.equal(legacy.effectiveDate, current.to);
      assert.equal(legacy.companyId, null);
      assert.equal(legacy.workerId, 'cash_worker');
    }
    const accountant = { ...actors[0], permissions: ['cash_flow.access'] } satisfies AuthenticatedUser;
    const restrictedList = await call('GET', '/api/cash-flow', accountant);
    assert.equal(restrictedList.statusCode, 200);
    assert.equal(restrictedList.body.total, 3);
    const restrictedLegacy = restrictedList.body.entries.find((entry: any) => entry.id === 'cash_legacy');
    assert.equal(restrictedLegacy.workerId, null);
    assert.equal(restrictedLegacy.workerName, null);
    assert.equal(restrictedLegacy.workerCode, null);
    assert.equal(restrictedLegacy.amount, '25.00');
    const hiddenWorkerSearch = await call('GET', '/api/cash-flow', accountant, undefined, { search: 'W-001' });
    assert.equal(hiddenWorkerSearch.body.total, 0);
    const filtered = await call('GET', '/api/cash-flow', actors[2], undefined, { type: 'DEPOSIT', search: 'RCPT-1' });
    assert.equal(filtered.body.total, 1);
    const bank = await call('GET', '/api/cash-flow', actors[2], undefined, { missingBankReference: '1' });
    assert.equal(bank.body.total, 1);
    assert.equal(bank.body.entries[0].id, payment.requestId);
    const emptyPage = await call('GET', '/api/cash-flow', actors[2], undefined, { page: '2' });
    assert.equal(emptyPage.body.entries.length, 0);
    assert.equal(emptyPage.body.total, 3);
    const options = await call('GET', '/api/cash-flow/options', actors[0]);
    assert.deepEqual(options.body.companies, [
      { id: 'cash_inactive', name: 'Inactive Company', isActive: false },
      { id: 'cash_payer', name: 'International Company', isActive: true },
    ]);
    const report = await call('GET', '/api/cash-flow/summary', actors[2]);
    assert.equal(report.statusCode, 200, JSON.stringify(report.body));
    assert.deepEqual(report.body.totals, { payments: '1234.50', expenses: '875.25', net: '359.25' });
    assert.deepEqual(report.body.companies.map((company: any) => company.companyId), ['cash_payer', null]);
    assert.equal(report.body.topCompany.companyId, 'cash_payer');
    assert.equal(report.body.comparison.previous.payments, '100.00');
    assert.equal(report.body.missingBankReferences, 1);
    assert.ok(report.body.trend.some((period: any) => period.period === current.to));
    const scoped = await call('GET', '/api/cash-flow/summary', actors[2], undefined, { company: 'cash_payer' });
    assert.deepEqual(scoped.body.totals, { payments: '1234.50', expenses: '850.25', net: '384.25' });
    const sar = await call('GET', '/api/cash-flow/summary', actors[2], undefined, { currency: 'SAR' });
    assert.equal(sar.statusCode, 400);
    const transactions = await call('GET', '/api/cash-flow/report', actors[0], undefined, current);
    assert.equal(transactions.statusCode, 200, JSON.stringify(transactions.body));
    assert.equal(transactions.body.currency, 'USD');
    assert.deepEqual(transactions.body.company, { id: 'all', name: 'All Companies' });
    assert.deepEqual(transactions.body.totals, report.body.totals);
    assert.deepEqual(transactions.body.entries.map((entry: any) => entry.effectiveDate),
      [current.from, current.to, current.to]);
    assert.equal(transactions.body.companies.length, 2);
    const scopedReport = await call('GET', '/api/cash-flow/report', actors[1], undefined,
      { ...current, company: 'cash_payer', type: 'DEPOSIT', search: 'RCPT-1' });
    assert.deepEqual(scopedReport.body.company, { id: 'cash_payer', name: 'International Company' });
    assert.deepEqual(scopedReport.body.entries.map((entry: any) => entry.id), [expense.requestId]);
    assert.deepEqual(scopedReport.body.totals, { payments: '0.00', expenses: '850.25', net: '-850.25' });
    const unassigned = await call('GET', '/api/cash-flow/report', actors[1], undefined, { ...current, company: 'unassigned' });
    assert.equal(unassigned.body.company.name, 'Unassigned');
    assert.deepEqual(unassigned.body.entries.map((entry: any) => entry.id), ['cash_legacy']);
    const prior = await call('GET', '/api/cash-flow/summary', actors[2], undefined, previous);
    assert.deepEqual(prior.body.totals, { payments: '100.00', expenses: '0.00', net: '100.00' });
    const [audits] = await connection.query<any[]>('SELECT * FROM audit_logs');
    assert.equal(audits.length, 2, 'each confirmation has exactly one audit event');
    // Inject an audit outage inside a real transaction and verify its rollback.
    const failAuditDatabase = Object.create(database) as typeof database;
    failAuditDatabase.transaction = ((callback: any) => database.transaction(async tx => {
      const insert = tx.insert.bind(tx);
      tx.insert = ((table: any) => {
        if (table === schema.auditLogs) throw new Error('Simulated audit outage');
        return insert(table);
      }) as typeof tx.insert;
      return callback(tx);
    })) as typeof database.transaction;
    const errorLog = test.mock.method(console, 'error', () => {});
    try {
      const failed = await harness(failAuditDatabase)('POST', '/api/cash-flow', actors[0], { ...expense, requestId: crypto.randomUUID() });
      assert.equal(failed.statusCode, 500);
    } finally { errorLog.mock.restore(); }
    const afterFailure = await call('GET', '/api/cash-flow', actors[0]);
    assert.equal(afterFailure.body.total, 3, 'audit failure leaves no partial financial record');
    for (let index = 0; index < 26; index++) {
      await connection.query("INSERT INTO cash_flow_entries (id,type,company_id,amount,currency,created_by_id,transaction_date,created_at) VALUES (?,'PAYMENT','cash_inactive','0.01','USD','cash_admin',?,'2026-01-01 12:00:00')",
        ['cash_page_' + String(index).padStart(2, '0'), current.from]);
    }
    const fullReport = await call('GET', '/api/cash-flow/report', actors[2], undefined, { ...current, company: 'cash_inactive', page: '2' });
    assert.equal(fullReport.statusCode, 200);
    assert.deepEqual(fullReport.body.entries.map((entry: any) => entry.id),
      Array.from({ length: 26 }, (_, index) => 'cash_page_' + String(index).padStart(2, '0')));
    assert.deepEqual(fullReport.body.totals, { payments: '0.26', expenses: '0.00', net: '0.26' });

    const correctionPath = '/api/cash-flow/:id';
    const target = { id: payment.requestId };
    const edit = { ...expense, requestId: crypto.randomUUID(), expectedVersion: 0, amount: '72.15' };
    assert.equal((await call('PATCH', correctionPath, actors[1], { ...edit, comment: ' ' }, {}, target)).statusCode, 400);
    assert.equal((await call('PATCH', correctionPath, actors[1], { ...edit, companyId: 'cash_inactive' }, {}, target)).statusCode, 400);
    assert.equal((await call('PATCH', correctionPath, actors[1], edit, {}, target)).statusCode, 200);
    assert.equal((await call('PATCH', correctionPath, actors[1], edit, {}, target)).statusCode, 200);
    assert.equal((await call('PATCH', correctionPath, actors[1], { ...edit, amount: '0.01' }, {}, target)).statusCode, 409);
    assert.equal((await call('PATCH', correctionPath, actors[2], { ...edit, requestId: crypto.randomUUID() }, {}, target)).statusCode, 409);
    assert.equal((await call('PATCH', correctionPath, actors[1], { ...edit, expectedVersion: 1, amount: '0.01' }, {}, target)).statusCode, 409);
    assert.equal((await call('PATCH', correctionPath, actors[1], edit, {}, { id: expense.requestId })).statusCode, 409);
    const editedReport = await call('GET', '/api/cash-flow/report', actors[0], undefined, { ...current, company: 'cash_payer' });
    assert.deepEqual(editedReport.body.totals, { payments: '0.00', expenses: '922.40', net: '-922.40' });
    const updated = editedReport.body.entries.find((entry: any) => entry.id === payment.requestId);
    assert.equal(updated.version, 1);
    assert.equal(updated.type, 'DEPOSIT');
    assert.equal(updated.paymentMethod, null);
    assert.equal(updated.createdById, actors[0].id);
    assert.equal(updated.transactionDate, current.from);
    assert.equal(updated.transactionReference, edit.transactionReference);

    const removal = { requestId: crypto.randomUUID(), expectedVersion: 1 };
    const correctionErrorLog = test.mock.method(console, 'error', () => {});
    try {
      const failed = await harness(failAuditDatabase)('DELETE', correctionPath, actors[1], removal, {}, target);
      assert.equal(failed.statusCode, 500);
    } finally { correctionErrorLog.mock.restore(); }
    assert.equal((await call('DELETE', correctionPath, actors[1], { ...removal, expectedVersion: 0 }, {}, target)).statusCode, 409);
    assert.equal((await call('DELETE', correctionPath, actors[1], removal, {}, target)).statusCode, 200);
    assert.equal((await call('DELETE', correctionPath, actors[1], removal, {}, target)).statusCode, 200);
    assert.equal((await call('PATCH', correctionPath, actors[1], edit, {}, target)).statusCode, 200, 'an edit retry succeeds even after deletion');
    assert.equal((await call('POST', '/api/cash-flow', actors[0], payment)).statusCode, 409);
    const scopedQuery = { ...current, company: 'cash_payer' };
    for (const endpoint of ['summary', 'report']) {
      const result = await call('GET', '/api/cash-flow/' + endpoint, actors[0], undefined, scopedQuery);
      assert.deepEqual(result.body.totals, { payments: '0.00', expenses: '850.25', net: '-850.25' });
    }
    const ledger = await call('GET', '/api/cash-flow', actors[1], undefined, scopedQuery);
    assert.deepEqual(ledger.body.entries.map((entry: any) => entry.id), [expense.requestId]);
    const [corrections] = await connection.query<any[]>(
      "SELECT action,actor_id,metadata FROM audit_logs WHERE entity_id=? AND action IN ('CASH_FLOW_ENTRY_EDITED','CASH_FLOW_ENTRY_DELETED') ORDER BY action DESC",
      [payment.requestId]);
    assert.deepEqual(corrections.map(event => [event.action, event.actor_id]),
      [['CASH_FLOW_ENTRY_EDITED', actors[1].id], ['CASH_FLOW_ENTRY_DELETED', actors[1].id]]);
    const [editAudit, deleteAudit] = corrections.map(event => typeof event.metadata === 'string' ? JSON.parse(event.metadata) : event.metadata);
    assert.equal(editAudit.before.amount, payment.amount);
    assert.equal(editAudit.after.amount, edit.amount);
    assert.equal(editAudit.before.paymentMethod, 'BANK');
    assert.equal(editAudit.after.paymentMethod, null);
    assert.equal(deleteAudit.before.deletedAt, null);
    assert.ok(deleteAudit.after.deletedAt);
    assert.equal(deleteAudit.after.version, 2);

    await connection.query("UPDATE cash_flow_entries SET placement_id='legacy_placement' WHERE id='cash_legacy'");
    const legacyTarget = { id: 'cash_legacy' };
    const legacyEdit = { ...edit, requestId: crypto.randomUUID(), companyId: null, transactionDate: null };
    assert.equal((await call('PATCH', correctionPath, actors[1], legacyEdit, {}, legacyTarget)).statusCode, 200);
    const [legacyRows] = await connection.query<any[]>("SELECT worker_id,placement_id,DATE_FORMAT(transaction_date,'%Y-%m-%d') AS transaction_date,uses_recorded_date FROM cash_flow_entries WHERE id='cash_legacy'");
    assert.deepEqual(legacyRows, [{ worker_id: 'cash_worker', placement_id: 'legacy_placement', transaction_date: current.to, uses_recorded_date: 1 }]);
  } finally {
    invalidateUserAuthCache();
    // Destroy this connection so temporary tables cannot leak to later pool users.
    connection.destroy();
    await pool.end();
  }
});
