import test from 'node:test';
import assert from 'node:assert/strict';
import { cashFlowAmountSchema, cashFlowEntrySchema } from './cash-flow.ts';

const common = {
  requestId: '21df2e38-60a9-4c21-8d96-2334f0b52254',
  workerId: 'worker_1', amount: '1200.50', currency: 'BDT',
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

test('payments require a paying company and worker, with an optional comment', () => {
  const payment = { ...common, type: 'PAYMENT', companyId: 'company_1' };
  assert.equal(cashFlowEntrySchema.parse(payment).comment, '');
  for (const change of [{ companyId: '' }, { companyId: null }, { workerId: '' }, { requestId: 'invalid' }, { currency: 'invalid' }]) {
    assert.equal(cashFlowEntrySchema.safeParse({ ...payment, ...change }).success, false);
  }
});

test('deposits require an explanation and never attach an unrelated paying company', () => {
  const deposit = { ...common, type: 'DEPOSIT', comment: '  Worker medical examination  ' };
  const parsed = cashFlowEntrySchema.parse(deposit);
  assert.equal(parsed.comment, 'Worker medical examination');
  assert.equal(parsed.companyId, null);
  for (const change of [{ comment: '' }, { comment: '   ' }, { comment: 'x'.repeat(2001) }, { companyId: 'company_1' }, { createdById: 'someone_else' }]) {
    assert.equal(cashFlowEntrySchema.safeParse({ ...deposit, ...change }).success, false);
  }
});
