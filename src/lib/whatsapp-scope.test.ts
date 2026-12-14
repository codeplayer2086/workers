import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessWhatsappCustomers, isStaffRole, resolveWhatsappCustomerAgentIds } from './whatsapp-scope.ts';
import { sendCvWhatsAppSchema } from './validation.ts';

test('WhatsApp customer scope isolates COMPANY users and shares staff users across ADMIN and EMPLOYEE', async () => {
  assert.equal(isStaffRole('ADMIN'), true);
  assert.equal(isStaffRole('EMPLOYEE'), true);
  assert.equal(isStaffRole('COMPANY'), false);

  assert.equal(canAccessWhatsappCustomers('ADMIN'), true);
  assert.equal(canAccessWhatsappCustomers('EMPLOYEE'), true);
  assert.equal(canAccessWhatsappCustomers('COMPANY'), true);

  let loaderCalled = false;
  const companyScope = await resolveWhatsappCustomerAgentIds(
    { id: 'comp_user_1', role: 'COMPANY' },
    async () => {
      loaderCalled = true;
      return ['admin_1', 'emp_1'];
    },
  );
  assert.equal(loaderCalled, false);
  assert.deepEqual(companyScope, ['comp_user_1']);

  const employeeScope = await resolveWhatsappCustomerAgentIds(
    { id: 'emp_2', role: 'EMPLOYEE' },
    async () => ['admin_1', 'emp_1'],
  );
  assert.deepEqual(employeeScope, ['emp_2', 'admin_1', 'emp_1']);

  const adminScope = await resolveWhatsappCustomerAgentIds(
    { id: 'admin_1', role: 'ADMIN' },
    async () => ['admin_1', 'emp_1'],
  );
  assert.deepEqual(adminScope, ['admin_1', 'emp_1']);
});

test('sendCvWhatsAppSchema accepts optional companyId for staff CV dispatch', () => {
  const base = {
    workerId: 'worker_1',
    customerIds: ['cust_1'],
    language: 'EN' as const,
    format: 'PDF' as const,
    fileBase64: 'A'.repeat(24),
    fileName: 'W001_EN.pdf',
  };
  assert.equal(sendCvWhatsAppSchema.parse(base).companyId, undefined);
  assert.equal(sendCvWhatsAppSchema.parse({ ...base, companyId: 'comp_1' }).companyId, 'comp_1');
  assert.equal(sendCvWhatsAppSchema.parse({ ...base, companyId: null }).companyId, null);
});
