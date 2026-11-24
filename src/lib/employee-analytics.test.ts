import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmployeeNotifications,
  computeFleetCompletionSummary,
  evaluateWorkerCompletion,
  formatRelativeTime,
  TOTAL_COMPLETION_FIELDS,
} from './employee-analytics.ts';

test('evaluateWorkerCompletion scores complete dossier at 20/20 (100%)', () => {
  const result = evaluateWorkerCompletion({
    id: 'w1',
    workerCode: 'WKR-2026-0001',
    fullNameEn: 'Amina Begum',
    fullNameAr: 'أمينة بيجوم',
    status: 'PUBLISHED',
    dateOfBirth: '1998-04-12',
    gender: 'FEMALE',
    nationality: 'Bangladeshi',
    religion: 'MUSLIM',
    maritalStatus: 'MARRIED',
    placeOfBirthEn: 'Cumilla, Bangladesh',
    heightCm: 158,
    weightKg: 54,
    phoneNumber: '+8801711000001',
    passportNumber: 'EB0491823',
    passportIssueDate: '2023-06-15',
    passportExpiryDate: '2033-06-14',
    occupationCode: 'HOUSEMAID',
    expectedSalarySar: 1200,
    educationCode: 'SECONDARY',
    facePhotoPath: '/api/files/face/a.webp',
    fullBodyPhotoPath: '/api/files/full/a.webp',
    documentCount: 2,
  });

  assert.equal(result.completedFields, TOTAL_COMPLETION_FIELDS);
  assert.equal(result.percent, 100);
  assert.deepEqual(result.missingItems, []);
  assert.equal(result.readyToPublish, false); // Already PUBLISHED, not DRAFT
});

test('evaluateWorkerCompletion detects Ready to Publish drafts with >=16/20 fields and both photos', () => {
  const result = evaluateWorkerCompletion({
    id: 'w2',
    workerCode: 'WKR-2026-0002',
    fullNameEn: 'Rasel Ahmed',
    fullNameAr: 'راسيل أحمد',
    status: 'DRAFT',
    dateOfBirth: '1995-03-10',
    gender: 'MALE',
    nationality: 'Bangladeshi',
    religion: 'MUSLIM',
    maritalStatus: 'SINGLE',
    placeOfBirthEn: 'Dhaka',
    heightCm: 172,
    weightKg: 68,
    phoneNumber: '+8801711000002',
    passportNumber: 'EB1122334',
    passportIssueDate: '2023-01-01',
    passportExpiryDate: '2033-01-01',
    occupationCode: 'DRIVER',
    expectedSalarySar: 1800,
    educationCode: 'HIGHER_SECONDARY',
    facePhotoPath: '/api/files/face/r.webp',
    fullBodyPhotoPath: '/api/files/full/r.webp',
    documentCount: 0,
  });

  assert.equal(result.completedFields, 19);
  assert.equal(result.percent, 95);
  assert.equal(result.readyToPublish, true);
  assert.deepEqual(result.missingItems, ['Compliance Document']);
});

test('computeFleetCompletionSummary averages active workers and picks incomplete draft priority', () => {
  const summary = computeFleetCompletionSummary([
    {
      id: 'w1',
      workerCode: 'WKR-1',
      fullNameEn: 'Complete Worker',
      fullNameAr: 'عامل مكتمل',
      status: 'PUBLISHED',
      dateOfBirth: '1998-01-01',
      gender: 'FEMALE',
      nationality: 'Bangladeshi',
      religion: 'MUSLIM',
      maritalStatus: 'SINGLE',
      placeOfBirthEn: 'Dhaka',
      heightCm: 160,
      weightKg: 55,
      phoneNumber: '+8801700000000',
      passportNumber: 'P100',
      passportIssueDate: '2024-01-01',
      passportExpiryDate: '2034-01-01',
      occupationCode: 'HOUSEMAID',
      expectedSalarySar: 1200,
      educationCode: 'SECONDARY',
      facePhotoPath: '/api/files/face/1.webp',
      fullBodyPhotoPath: '/api/files/full/1.webp',
      documentCount: 1,
    },
    {
      id: 'w2',
      workerCode: 'WKR-2',
      fullNameEn: 'Draft Worker',
      status: 'DRAFT',
      dateOfBirth: '1999-02-02',
      gender: 'FEMALE',
      nationality: 'Bangladeshi',
      religion: 'MUSLIM',
      maritalStatus: 'MARRIED',
      passportNumber: 'P200',
      occupationCode: 'BABY_CARE',
      documentCount: 0,
    },
  ]);

  assert.equal(summary.evaluatedWorkers, 2);
  assert.equal(summary.missingDocumentsCount, 1);
  assert.equal(summary.missingPhotosCount, 1);
  assert.equal(summary.priorityWorker?.id, 'w2');
  assert.ok(summary.averagePercent > 50 && summary.averagePercent < 100);
});

test('buildEmployeeNotifications produces balanced published, ready-draft, and compliance alerts', () => {
  const now = new Date('2026-11-23T12:00:00Z');
  const notifications = buildEmployeeNotifications({
    now,
    workers: [
      {
        id: 'w1',
        workerCode: 'WKR-1',
        fullNameEn: 'Amina Begum',
        status: 'PUBLISHED',
        passportExpiryDate: '2027-01-15',
        documentCount: 1,
        updatedAt: '2026-11-23T10:00:00Z',
      },
      {
        id: 'w2',
        workerCode: 'WKR-2',
        fullNameEn: 'Sumaiya Akter',
        status: 'DRAFT',
        documentCount: 0,
        updatedAt: '2026-11-22T12:00:00Z',
      },
    ],
    recentAudits: [
      {
        id: 'aud1',
        action: 'WORKER_PUBLISHED',
        entityType: 'Worker',
        entityId: 'w1',
        metadata: { workerCode: 'WKR-1' },
        createdAt: '2026-11-23T10:00:00Z',
        actorName: 'Farhana Rahman',
      },
    ],
  });

  assert.equal(notifications.some((n) => n.kind === 'PUBLISHED'), true);
  assert.equal(notifications.some((n) => n.kind === 'EXPIRING_PASSPORT'), true);
  assert.equal(notifications.some((n) => n.kind === 'MISSING_DOCS'), true);
  assert.equal(formatRelativeTime('2026-11-23T10:00:00Z', 'en', now), '2 hours ago');
  assert.equal(formatRelativeTime('2026-11-23T10:00:00Z', 'ar', now), 'منذ 2 ساعات');
});
