import { workerCoreMissing } from './worker-operations-policy';
export interface WorkerCompletionInput {
  id: string;
  workerCode: string;
  fullNameEn: string;
  fullNameAr?: string | null;
  status: string;
  dateOfBirth?: string | Date | null;
  gender?: string | null;
  nationality?: string | null;
  religion?: string | null;
  maritalStatus?: string | null;
  placeOfBirthEn?: string | null;
  heightCm?: number | null;
  weightKg?: number | null;
  phoneNumber?: string | null;
  passportNumber?: string | null;
  passportIssueDate?: string | Date | null;
  passportExpiryDate?: string | Date | null;
  occupationCode?: string | null;
  expectedSalarySar?: number | null;
  educationCode?: string | null;
  facePhotoPath?: string | null;
  fullBodyPhotoPath?: string | null;
  documentCount?: number;
  updatedAt?: string | Date | null;
}

export interface WorkerCompletionResult {
  completedFields: number;
  totalFields: number;
  percent: number;
  missingItems: string[];
  readyToPublish: boolean;
}

export interface FleetCompletionSummary {
  averageCompletedFields: number;
  totalRequiredFields: number;
  averagePercent: number;
  evaluatedWorkers: number;
  missingDocumentsCount: number;
  missingPhotosCount: number;
  readyDraftsCount: number;
  priorityWorker: {
    id: string;
    workerCode: string;
    fullNameEn: string;
    percent: number;
    missingItems: string[];
  } | null;
}

export interface EmployeeNotificationItem {
  id: string;
  severity: 'success' | 'info' | 'warning';
  kind: 'PUBLISHED' | 'READY_REVIEW' | 'MISSING_DOCS' | 'EXPIRING_PASSPORT' | 'CONTRACTED' | 'ACTIVITY';
  titleEn: string;
  titleAr: string;
  subtitle: string;
  timestamp: string;
  targetPath: string;
}

export const TOTAL_COMPLETION_FIELDS = 20;

const hasText = (val: unknown): boolean => typeof val === 'string' && val.trim().length > 0;
const hasDate = (val: unknown): boolean => {
  if (!val) return false;
  const d = val instanceof Date ? val : new Date(String(val));
  return !Number.isNaN(d.getTime());
};
const hasPositiveNumber = (val: unknown): boolean =>
  typeof val === 'number' && Number.isFinite(val) && val > 0;

export function evaluateWorkerCompletion(worker: WorkerCompletionInput): WorkerCompletionResult {
  const checks: Array<{ ok: boolean; label: string }> = [
    { ok: hasText(worker.fullNameEn), label: 'English Full Name' },
    { ok: hasText(worker.fullNameAr), label: 'Arabic Full Name' },
    { ok: hasDate(worker.dateOfBirth), label: 'Date of Birth' },
    { ok: hasText(worker.gender), label: 'Gender' },
    { ok: hasText(worker.nationality), label: 'Nationality' },
    { ok: hasText(worker.religion), label: 'Religion' },
    { ok: hasText(worker.maritalStatus), label: 'Marital Status' },
    { ok: hasText(worker.placeOfBirthEn), label: 'Place of Birth' },
    { ok: hasPositiveNumber(worker.heightCm), label: 'Height' },
    { ok: hasPositiveNumber(worker.weightKg), label: 'Weight' },
    { ok: hasText(worker.phoneNumber), label: 'Phone Number' },
    { ok: hasText(worker.passportNumber), label: 'Passport Number' },
    { ok: hasDate(worker.passportIssueDate), label: 'Passport Issue Date' },
    { ok: hasDate(worker.passportExpiryDate), label: 'Passport Expiry Date' },
    { ok: hasText(worker.occupationCode), label: 'Occupation' },
    { ok: hasPositiveNumber(worker.expectedSalarySar), label: 'Expected Salary' },
    { ok: hasText(worker.educationCode), label: 'Education Level' },
    { ok: hasText(worker.facePhotoPath), label: 'Face Portrait' },
    { ok: hasText(worker.fullBodyPhotoPath), label: 'Full-Body Photo' },
    { ok: (worker.documentCount ?? 0) > 0, label: 'Compliance Document' },
  ];

  const completedFields = checks.filter((c) => c.ok).length;
  const missingItems = checks.filter((c) => !c.ok).map((c) => c.label);
  const percent = Math.round((completedFields / TOTAL_COMPLETION_FIELDS) * 100);

  const hasMandatoryPublishCore =
    hasText(worker.fullNameEn) &&
    hasDate(worker.dateOfBirth) &&
    hasText(worker.passportNumber) &&
    hasText(worker.occupationCode) &&
    hasText(worker.facePhotoPath) &&
    hasText(worker.fullBodyPhotoPath);

  const readyToPublish =
    worker.status === 'DRAFT' && workerCoreMissing(worker as any).length === 0;

  return {
    completedFields,
    totalFields: TOTAL_COMPLETION_FIELDS,
    percent,
    missingItems,
    readyToPublish,
  };
}

export function computeFleetCompletionSummary(
  workers: WorkerCompletionInput[]
): FleetCompletionSummary {
  const activeWorkers = workers.filter((w) => w.status !== 'CONTRACTED');
  const pool = activeWorkers.length > 0 ? activeWorkers : workers;

  if (pool.length === 0) {
    return {
      averageCompletedFields: 0,
      totalRequiredFields: TOTAL_COMPLETION_FIELDS,
      averagePercent: 0,
      evaluatedWorkers: 0,
      missingDocumentsCount: 0,
      missingPhotosCount: 0,
      readyDraftsCount: 0,
      priorityWorker: null,
    };
  }

  let totalFieldsSum = 0;
  let missingDocumentsCount = 0;
  let missingPhotosCount = 0;
  let readyDraftsCount = 0;

  let priorityCandidate: {
    id: string;
    workerCode: string;
    fullNameEn: string;
    percent: number;
    missingItems: string[];
    isDraft: boolean;
  } | null = null;

  for (const worker of pool) {
    const res = evaluateWorkerCompletion(worker);
    totalFieldsSum += res.completedFields;
    if ((worker.documentCount ?? 0) === 0) missingDocumentsCount += 1;
    if (!hasText(worker.facePhotoPath) || !hasText(worker.fullBodyPhotoPath)) {
      missingPhotosCount += 1;
    }
    if (res.readyToPublish) readyDraftsCount += 1;

    if (res.missingItems.length > 0) {
      const isDraft = worker.status === 'DRAFT';
      if (
        !priorityCandidate ||
        (isDraft && !priorityCandidate.isDraft) ||
        (isDraft === priorityCandidate.isDraft && res.percent < priorityCandidate.percent)
      ) {
        priorityCandidate = {
          id: worker.id,
          workerCode: worker.workerCode,
          fullNameEn: worker.fullNameEn,
          percent: res.percent,
          missingItems: res.missingItems,
          isDraft,
        };
      }
    }
  }

  const averageCompletedFields = Math.round(totalFieldsSum / pool.length);
  const averagePercent = Math.round(
    (totalFieldsSum / (pool.length * TOTAL_COMPLETION_FIELDS)) * 100
  );

  return {
    averageCompletedFields,
    totalRequiredFields: TOTAL_COMPLETION_FIELDS,
    averagePercent,
    evaluatedWorkers: pool.length,
    missingDocumentsCount,
    missingPhotosCount,
    readyDraftsCount,
    priorityWorker: priorityCandidate
      ? {
          id: priorityCandidate.id,
          workerCode: priorityCandidate.workerCode,
          fullNameEn: priorityCandidate.fullNameEn,
          percent: priorityCandidate.percent,
          missingItems: priorityCandidate.missingItems,
        }
      : null,
  };
}

export function buildEmployeeNotifications(params: {
  workers: WorkerCompletionInput[];
  recentAudits: Array<{
    id: string;
    action: string;
    entityType: string;
    entityId: string | null;
    metadata: Record<string, unknown> | null;
    createdAt: string | Date;
    actorName: string | null;
  }>;
  now?: Date;
}): EmployeeNotificationItem[] {
  const now = params.now ?? new Date();
  const in180DaysMs = now.getTime() + 180 * 24 * 60 * 60 * 1000;
  const items: EmployeeNotificationItem[] = [];
  const workerMap = new Map(params.workers.map((w) => [w.id, w]));

  // 1. Recent published / contracted workflow events from audit logs
  for (const log of params.recentAudits) {
    if (items.length >= 3) break;
    const worker = log.entityId ? workerMap.get(log.entityId) : undefined;
    const labelName = worker?.fullNameEn || String(log.metadata?.workerCode || log.entityId || 'Worker');
    const ts = log.createdAt instanceof Date ? log.createdAt.toISOString() : String(log.createdAt);

    if (log.action === 'WORKER_PUBLISHED') {
      items.push({
        id: `audit_${log.id}`,
        severity: 'success',
        kind: 'PUBLISHED',
        titleEn: 'Worker profile has been published',
        titleAr: 'تم نشر ملف العامل للوكالات',
        subtitle: labelName,
        timestamp: ts,
        targetPath: log.entityId ? `/employee/workers/${log.entityId}/edit` : '/employee/workers?status=PUBLISHED',
      });
    } else if (log.action === 'WORKER_CONTRACTED') {
      items.push({
        id: `audit_${log.id}`,
        severity: 'success',
        kind: 'CONTRACTED',
        titleEn: 'Worker placement contracted',
        titleAr: 'تم التعاقد مع العامل بنجاح',
        subtitle: labelName,
        timestamp: ts,
        targetPath: log.entityId ? `/employee/workers/${log.entityId}/edit` : '/employee/workers?status=CONTRACTED',
      });
    } else if (log.action === 'WORKER_CREATED') {
      items.push({
        id: `audit_${log.id}`,
        severity: 'info',
        kind: 'ACTIVITY',
        titleEn: 'New worker dossier registered',
        titleAr: 'تم تسجيل ملف عامل جديد',
        subtitle: labelName,
        timestamp: ts,
        targetPath: log.entityId ? `/employee/workers/${log.entityId}/edit` : '/employee/workers',
      });
    }
  }

  // 2. Draft profiles ready for review / publishing
  for (const w of params.workers) {
    if (w.status !== 'DRAFT') continue;
    const evalRes = evaluateWorkerCompletion(w);
    const ts = w.updatedAt ? new Date(w.updatedAt).toISOString() : now.toISOString();
    if (evalRes.readyToPublish) {
      items.push({
        id: `ready_${w.id}`,
        severity: 'info',
        kind: 'READY_REVIEW',
        titleEn: 'Draft profile is ready for publishing',
        titleAr: 'مسودة ملف جاهزة للنشر والمراجعة',
        subtitle: w.fullNameEn,
        timestamp: ts,
        targetPath: `/employee/workers/${w.id}/edit`,
      });
    }
  }

  // 3. Expiring passports (within 180 days) & missing compliance documents
  for (const w of params.workers) {
    if (w.status === 'CONTRACTED') continue;
    const ts = w.updatedAt ? new Date(w.updatedAt).toISOString() : now.toISOString();

    if (w.passportExpiryDate) {
      const exp = new Date(w.passportExpiryDate);
      if (!Number.isNaN(exp.getTime()) && exp.getTime() <= in180DaysMs) {
        items.push({
          id: `exp_${w.id}`,
          severity: 'warning',
          kind: 'EXPIRING_PASSPORT',
          titleEn: 'Passport expires within 180 days',
          titleAr: 'جواز السفر ينتهي خلال 180 يوماً',
          subtitle: `${w.fullNameEn} (${w.workerCode})`,
          timestamp: ts,
          targetPath: `/employee/workers/${w.id}/edit`,
        });
        continue;
      }
    }

    if ((w.documentCount ?? 0) === 0) {
      items.push({
        id: `doc_${w.id}`,
        severity: 'warning',
        kind: 'MISSING_DOCS',
        titleEn: 'Document upload is required',
        titleAr: 'مطلوب رفع مستندات الامتثال',
        subtitle: w.fullNameEn,
        timestamp: ts,
        targetPath: `/employee/workers/${w.id}/edit`,
      });
    }
  }

  // Prioritize a balanced mix: keep at most 8 notifications sorted newest first within priority
  const seen = new Set<string>();
  const deduped: EmployeeNotificationItem[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    deduped.push(item);
  }
  return deduped.slice(0, 8);
}

export function formatRelativeTime(
  isoDate: string | Date,
  lang: 'en' | 'ar' = 'en',
  now: Date = new Date()
): string {
  const target = isoDate instanceof Date ? isoDate : new Date(isoDate);
  if (Number.isNaN(target.getTime())) return '';
  const diffMs = Math.max(0, now.getTime() - target.getTime());
  const mins = Math.floor(diffMs / 60_000);
  const hours = Math.floor(diffMs / 3_600_000);
  const days = Math.floor(diffMs / 86_400_000);

  if (lang === 'ar') {
    if (mins < 2) return 'الآن';
    if (mins < 60) return `منذ ${mins} دقيقة`;
    if (hours < 24) return hours === 1 ? 'منذ ساعة' : `منذ ${hours} ساعات`;
    if (days === 1) return 'منذ يوم';
    if (days < 30) return `منذ ${days} أيام`;
    return target.toLocaleDateString('ar-SA', { month: 'short', day: 'numeric' });
  }

  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  if (days === 1) return '1 day ago';
  if (days < 30) return `${days} days ago`;
  return target.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
