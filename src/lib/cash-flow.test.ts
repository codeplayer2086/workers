import test from 'node:test';
import assert from 'node:assert/strict';
import { cashFlowAmountSchema, cashFlowEntrySchema, cashFlowMonthComparison, cashFlowToday, displayCashFlowAmount, parseCashFlowDisplayDate } from './cash-flow.ts';

const common = {
  requestId: '21df2e38-60a9-4c21-8d96-2334f0b52254',
  companyId: 'company_1', amount: '1200.50', currency: 'BDT',
};

test('money stays exact and accepts only positive amounts with at most two decimal places', () => {
  assert.equal(cashFlowAmountSchema.parse(' 00012.3 '), '12.30');
  assert.equal(cashFlowAmountSchema.parse('0.01'), '0.01');
  assert.equal(cashFlowAmountSchema.parse('999999999999.99'), '999999999999.99');
  for (const value of ['0', '000.00', '-1', '1.001', '1e3', 'NaN', 'Infinity', '1,000', '', '1000000000000', '.50']) {
    assert.equal(cashFlowAmountSchema.safeParse(value).success, false, value);
  }
  assert.equal(cashFlowAmountSchema.safeParse(0.1 + 0.2).success, false);
});

test('payments and expenses require a company and leave worker and placement links out', () => {
  const payment = { ...common, type: 'PAYMENT' };
  assert.equal(cashFlowEntrySchema.parse(payment).comment, '');
  assert.equal(cashFlowEntrySchema.parse({ ...payment, transactionReference: ' BANK-42 ' }).transactionReference, 'BANK-42');
  assert.equal(cashFlowEntrySchema.parse({ ...payment, paymentMethod: 'BANK', transactionDate: '' }).transactionDate, null);
  for (const change of [{ companyId: '' }, { companyId: null }, { workerId: 'worker_1' }, { placementId: 'placement_1' }, { requestId: 'invalid' }, { currency: 'invalid' }, { transactionDate: '2026-02-30' }]) {
    assert.equal(cashFlowEntrySchema.safeParse({ ...payment, ...change }).success, false);
  }

  const expense = { ...common, type: 'DEPOSIT', comment: '  Paid invoice  ' };
  assert.equal(cashFlowEntrySchema.parse(expense).comment, 'Paid invoice');
  for (const change of [{ comment: '' }, { comment: '   ' }, { companyId: null }, { paymentMethod: 'BANK' }, { createdById: 'someone_else' }]) {
    assert.equal(cashFlowEntrySchema.safeParse({ ...expense, ...change }).success, false);
  }
});

test('office dates and month-to-date comparisons use Dhaka calendar boundaries', () => {
  assert.equal(cashFlowToday(new Date('2026-12-01T17:59:59Z')), '2026-12-01');
  assert.equal(cashFlowToday(new Date('2026-12-01T18:00:00Z')), '2026-12-02');
  assert.deepEqual(cashFlowMonthComparison('2026-03-31'), {
    current: { from: '2026-03-01', to: '2026-03-31' },
    previous: { from: '2026-02-01', to: '2026-02-28' },
  });
  assert.deepEqual(cashFlowMonthComparison('2026-01-17').previous, { from: '2025-12-01', to: '2025-12-17' });
  assert.equal(parseCashFlowDisplayDate('29/02/2024'), '2024-02-29');
  assert.equal(parseCashFlowDisplayDate('29/02/2026'), null);
  assert.equal(displayCashFlowAmount('-9007199254740993.12', 'BDT'), '−BDT 9,007,199,254,740,993.12');
});
