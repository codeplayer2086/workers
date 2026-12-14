import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { CashFlowReportCards, CashFlowReports, CashFlowTransactionTable } from './CashFlowReports';
import type { CashFlowSummary, CashFlowTransactionReport } from '../../lib/cash-flow';

function buildSummary(overrides?: Partial<CashFlowSummary>): CashFlowSummary {
  return {
    currency: 'USD',
    range: { from: '2026-12-01', to: '2026-12-13' },
    totals: { payments: '1500.00', expenses: '1000.00', net: '500.00' },
    companies: [
      { companyId: 'co_owe', companyName: 'Al Jazira', payments: '1000.00', expenses: '400.00', net: '600.00' },
      { companyId: 'co_owed', companyName: 'Riyadh Care', payments: '300.00', expenses: '500.00', net: '-200.00' },
      { companyId: 'co_even', companyName: 'Jeddah Co', payments: '200.00', expenses: '200.00', net: '0.00' },
    ],
    topCompany: { companyId: 'co_owe', companyName: 'Al Jazira', payments: '1000.00', expenses: '400.00', net: '600.00' },
    trend: [
      { period: '2026-12-10', payments: '1000.00', expenses: '400.00', net: '600.00' },
    ],
    missingBankReferences: 0,
    comparison: {
      current: { from: '2026-12-01', to: '2026-12-13', payments: '1500.00', expenses: '1000.00', net: '500.00' },
      previous: { from: '2026-11-01', to: '2026-11-13', payments: '200.00', expenses: '500.00', net: '-300.00' },
    },
    ...overrides,
  };
}

test('CashFlowReportCards shows deep red and warning for positive net and green for negative net', () => {
  const oweHtml = renderToStaticMarkup(
    <CashFlowReportCards summary={buildSummary()} currency="USD" allCompanies />,
  );
  assert.ok(oweHtml.includes('portal-metric-red'));
  assert.ok(oweHtml.includes('I owe company'));
  assert.ok(oweHtml.includes('Payments Received'));
  assert.ok(oweHtml.includes('Flight Expenses Paid'));

  const owedHtml = renderToStaticMarkup(
    <CashFlowReportCards
      summary={buildSummary({ totals: { payments: '300.00', expenses: '500.00', net: '-200.00' } })}
      currency="USD"
      allCompanies={false}
    />,
  );
  assert.ok(owedHtml.includes('portal-metric-green'));
  assert.ok(owedHtml.includes('Company owes me'));
  assert.ok(!owedHtml.includes('portal-metric-red'));

  const settledHtml = renderToStaticMarkup(
    <CashFlowReportCards
      summary={buildSummary({ totals: { payments: '200.00', expenses: '200.00', net: '0.00' } })}
      currency="USD"
      allCompanies={false}
    />,
  );
  assert.ok(settledHtml.includes('portal-metric-cyan'));
  assert.ok(settledHtml.includes('Settled'));
});

test('CashFlowReports replaces Profit margin with Balance status and applies red/warning vs green styling', () => {
  const html = renderToStaticMarkup(<CashFlowReports summary={buildSummary()} />);

  assert.ok(!html.includes('Profit margin'));
  assert.ok(html.includes('Balance status'));
  assert.ok(html.includes('Warning: I owe company'));
  assert.ok(html.includes('text-red-800'));
  assert.ok(html.includes('bg-red-100 text-red-900'));
  assert.ok(html.includes('Company owes me'));
  assert.ok(html.includes('text-emerald-700'));
  assert.ok(html.includes('bg-emerald-50 text-emerald-800'));
  assert.ok(html.includes('Settled'));
  assert.ok(html.includes('Flight Expenses'));
});

test('transaction reports render the requested columns, description, and signed balance', () => {
  const { currency, range, companies } = buildSummary();
  const report: CashFlowTransactionReport = {
    company: { id: 'co_owe', name: 'Al Jazira' }, currency, range, companies,
    totals: { payments: '115.25', expenses: '20.50', net: '94.75' },
    entries: [
      { id: 'payment', version: 0, type: 'PAYMENT', amount: '115.25', currency, comment: 'Deposit',
        workerId: null, workerCode: null, workerName: null, companyId: 'co_owe', companyName: 'Al Jazira',
        effectiveDate: '2026-12-01', transactionDate: '2026-12-01', transactionReference: 'BOOK-42', paymentMethod: 'BANK',
        createdById: 'employee', createdByName: 'Staff', createdAt: '2026-12-01T00:00:00.000Z' },
    ],
  };
  report.entries.push({
    ...report.entries[0], id: 'expense', type: 'DEPOSIT', amount: '20.50', paymentMethod: null,
    transactionReference: null, comment: 'Flight to Riyadh',
  });
  const columnNames = (html: string) => [...html.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map(match => match[1]);
  const one = renderToStaticMarkup(<CashFlowTransactionTable report={report} />);
  assert.deepEqual(columnNames(one), ['Date', 'Type', 'Description', 'Amount']);
  assert.match(one, /<colgroup><col style="width:104px"\/><col style="width:120px"\/>/);
  assert.match(one, /<tfoot[^>]*><tr><th scope="row" colSpan="3"[^>]*>Total Balance<\/th><td[^>]*>.*USD 94\.75<\/td><\/tr><\/tfoot>/);
  for (const value of ['01/12/2026', '+USD 115.25', '−USD 20.50', 'Flight Expense', 'Flight to Riyadh', 'Reference BOOK-42',
    'Bank / wire', 'Total Balance', 'USD 94.75', 'Positive balance', 'text-red-800']) assert.ok(one.includes(value), value);
  assert.ok(!one.includes('I owe company'));
  const all = renderToStaticMarkup(<CashFlowTransactionTable report={{
    ...report, company: { id: 'all', name: 'All Companies' }, totals: { ...report.totals, net: '-94.75' },
  }} />);
  assert.deepEqual(columnNames(all), ['Date', 'Type', 'Company', 'Description', 'Amount']);
  assert.ok(all.includes('Al Jazira'));
  assert.ok(!all.includes('Company owes me'));
  assert.ok(all.includes('text-emerald-700'));
  assert.ok(!all.includes('Warning: I owe company'));
  const empty = renderToStaticMarkup(<CashFlowTransactionTable report={{
    ...report, entries: [], totals: { payments: '0.00', expenses: '0.00', net: '0.00' },
  }} />);
  assert.ok(empty.includes('No matching transactions.'));
  assert.ok(empty.includes('USD 0.00'));
});
