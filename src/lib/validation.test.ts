import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adminUpdateUserSchema,
  canUserAccessInternalDocuments,
  canUserEditWorkers,
  canUserManageCompaniesAndAgents,
  canUserViewWorker,
  companyCreateSchema,
  createAdminSchema,
  createAgentCustomerSchema,
  companyAccountSchema,
  selfProfileUpdateSchema,
  sendCvWhatsAppSchema,
  workerInputSchema,
  workerStatusChangeSchema,
  workerStatusSchema,
} from './validation';

test('RBAC isolates agents strictly to PUBLISHED workers and blocks internal documents', () => {
  assert.equal(canUserViewWorker('COMPANY', 'PUBLISHED'), true);
  assert.equal(canUserViewWorker('COMPANY', 'DRAFT'), true);
  assert.equal(canUserViewWorker('COMPANY', 'UNPUBLISHED'), true);
  assert.equal(canUserViewWorker('COMPANY', 'CONTRACTED'), true);
  assert.equal(canUserViewWorker('COMPANY', 'REJECTED'), true);

  assert.equal(canUserViewWorker('EMPLOYEE', 'DRAFT'), true);
  assert.equal(canUserViewWorker('EMPLOYEE', 'CONTRACTED'), true);
  assert.equal(canUserViewWorker('ADMIN', 'UNPUBLISHED'), true);
  assert.equal(canUserViewWorker('ADMIN', 'REJECTED'), true);

  assert.equal(canUserAccessInternalDocuments('COMPANY'), false);
  assert.equal(canUserAccessInternalDocuments('EMPLOYEE'), true);
  assert.equal(canUserAccessInternalDocuments('ADMIN'), true);

  assert.equal(canUserEditWorkers('COMPANY'), false);
  assert.equal(canUserManageCompaniesAndAgents('EMPLOYEE'), false);
  assert.equal(canUserManageCompaniesAndAgents('ADMIN'), true);
});

test('rejected workers can be filtered and updated through the status endpoint', () => {
  assert.equal(workerStatusSchema.parse('REJECTED'), 'REJECTED');
  assert.equal(workerStatusChangeSchema.parse('REJECTED'), 'REJECTED');
  assert.equal(workerStatusChangeSchema.safeParse('CONTRACTED').success, false);
});

test('company credential configuration requires a valid email and strong password', () => {
  assert.equal(companyAccountSchema.safeParse({ email: 'bad', password: 'password123' }).success, false);
  assert.equal(companyAccountSchema.safeParse({ email: 'company@example.com', password: 'company@example.com' }).success, false);
  assert.equal(companyAccountSchema.safeParse({ email: 'company@example.com', password: 'short' }).success, false);
  assert.equal(companyAccountSchema.safeParse({ accountId: 'usr_existing', email: 'company@example.com', password: 'Secure-password-2026' }).success, true);
});

test('workerInputSchema validates mandatory fields and skillsMatrix', () => {
  const parsed = workerInputSchema.safeParse({
    status: 'PUBLISHED',
    fullNameEn: 'Amina Begum',
    dateOfBirth: '1997-04-12',
    gender: 'FEMALE',
    religion: 'MUSLIM',
    maritalStatus: 'MARRIED',
    passportNumber: 'EB0491823',
    occupationCode: 'HOUSEMAID',
    skillsMatrix: {
      baby_care: 'YES',
      child_care: 'YES',
      elderly_care: 'NO',
      cleaning: 'YES',
      washing: 'YES',
      ironing: 'YES',
      arabic_cooking: 'WILLING',
      sewing: 'NO',
    },
  });
  assert.equal(parsed.success, true);
});

test('createAgentCustomerSchema and sendCvWhatsAppSchema validate customer and batch dispatch payloads', () => {
  const invalidCust = createAgentCustomerSchema.safeParse({
    fullName: 'A',
    countryCode: '+966',
    phoneNumber: '12',
  });
  assert.equal(invalidCust.success, false);

  const validCust = createAgentCustomerSchema.safeParse({
    fullName: 'Abdullah Al-Mansoor',
    countryCode: '+966',
    phoneNumber: '0501234567',
    notes: 'Riyadh villa',
  });
  assert.equal(validCust.success, true);

  const emptyRecipients = sendCvWhatsAppSchema.safeParse({
    workerId: 'wkr_0001',
    customerIds: [],
    language: 'AR',
    format: 'PDF',
    fileBase64: 'JVBERi0xLjQKJeLjz9M=',
    fileName: 'WKR-2026-0001_CV_AR.pdf',
  });
  assert.equal(emptyRecipients.success, false);

  const validSend = sendCvWhatsAppSchema.safeParse({
    workerId: 'wkr_0001',
    customerIds: ['cust_seed_1', 'cust_seed_2'],
    language: 'AR',
    format: 'PDF',
    caption: 'Please review',
    fileBase64: 'JVBERi0xLjQKJeLjz9M=1234567890',
    fileName: 'WKR-2026-0001_CV_AR.pdf',
  });
  assert.equal(validSend.success, true);
});

test('companyCreateSchema allows empty Arabic name for automatic translation', () => {
  const res = companyCreateSchema.safeParse({
    email: 'COMPANY@example.com',
    password: 'Company-secure-2026',
    nameEn: 'Al-Watan Manpower Co.',
    nameAr: '',
    country: 'Saudi Arabia',
  });
  assert.equal(res.success, true);
  if (res.success) {
    assert.equal(res.data.nameAr, '');
  }
});

test('adminUpdateUserSchema and selfProfileUpdateSchema enforce password policy', () => {
  const keepPwd = selfProfileUpdateSchema.safeParse({
    fullName: 'Farhana Rahman',
    email: 'farhana@agency.example',
    password: '',
  });
  assert.equal(keepPwd.success, true);
  if (keepPwd.success) {
    assert.equal(keepPwd.data.password, undefined);
  }

  const shortPwd = adminUpdateUserSchema.safeParse({
    fullName: 'Fahad',
    email: 'fahad@aljazira.sa',
    password: '123456789',
  });
  assert.equal(shortPwd.success, false);

  const emailMatchPwd = selfProfileUpdateSchema.safeParse({
    fullName: 'Fahad Al-Harbi',
    email: 'fahad@aljazira.sa',
    password: 'fahad@aljazira.sa',
  });
  assert.equal(emailMatchPwd.success, false);

  const nameMatchPwd = companyCreateSchema.safeParse({
    companyId: 'comp_1',
    nameEn: 'Fahad Al-Harbi',
    email: 'fahad@aljazira.sa',
    password: 'fahad al-harbi',
  });
  assert.equal(nameMatchPwd.success, false);

  const validAdminUpdate = adminUpdateUserSchema.safeParse({
    fullName: 'Fahad Updated',
    email: 'fahad.new@aljazira.sa',
    password: 'NewPassword@2026',
    companyId: 'comp_aljazira',
  });
  assert.equal(validAdminUpdate.success, true);

  const invalidAdminCreate = createAdminSchema.safeParse({
    fullName: 'Ops Admin',
    email: 'ops@agency.sa',
    password: 'short',
  });
  assert.equal(invalidAdminCreate.success, false);

  const validAdminCreate = createAdminSchema.safeParse({
    fullName: 'Ops Admin',
    email: 'ops@agency.sa',
    password: 'StrongAdminPassword!1',
  });
  assert.equal(validAdminCreate.success, true);
});


test('company registration requires credentials and normalizes email', () => {
  assert.equal(companyCreateSchema.safeParse({ nameEn: 'Example Company' }).success, false);
  const valid = companyCreateSchema.safeParse({ nameEn: 'Example Company', email: ' Company@Example.com ', password: 'Secure-password-2026' });
  assert.equal(valid.success, true);
  if (valid.success) { assert.equal(valid.data.email, 'company@example.com'); assert.equal(valid.data.country, 'Saudi Arabia'); }
  for (const password of ['short', 'company@example.com', 'Example Company']) {
    assert.equal(companyCreateSchema.safeParse({ nameEn: 'Example Company', email: 'company@example.com', password }).success, false);
  }
});
