import { calculateAge } from './cv-dictionary.ts';

export const WORKER_WORKSPACE_FILTER_KEYS = [
  'nationality',
  'education',
  'religion',
  'maritalStatus',
  'gender',
  'arabicLevel',
  'englishLevel',
  'minExp',
  'minAge',
  'maxAge',
  'skill',
] as const;

export type WorkerWorkspaceFilterKey = (typeof WORKER_WORKSPACE_FILTER_KEYS)[number];

export interface WorkerDirectoryFilterCriteria {
  nationality?: string;
  education?: string;
  religion?: string;
  maritalStatus?: string;
  gender?: string;
  arabicLevel?: string;
  englishLevel?: string;
  minExp?: string;
  minAge?: string;
  maxAge?: string;
  skill?: string;
}

function parseOptionalInt(value: string | undefined): number | null {
  if (!value || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function matchesWorkerDirectoryFilters(
  worker: Record<string, any>,
  criteria: WorkerDirectoryFilterCriteria,
  referenceDate: Date = new Date(),
): boolean {
  const nationality = (criteria.nationality || '').trim().toLowerCase();
  if (nationality && !String(worker.nationality || '').toLowerCase().includes(nationality)) {
    return false;
  }
  if (criteria.education && worker.educationCode !== criteria.education) return false;
  if (criteria.religion && worker.religion !== criteria.religion) return false;
  if (criteria.maritalStatus && worker.maritalStatus !== criteria.maritalStatus) return false;
  if (criteria.gender && worker.gender !== criteria.gender) return false;
  if (criteria.arabicLevel && worker.arabicLevel !== criteria.arabicLevel) return false;
  if (criteria.englishLevel && worker.englishLevel !== criteria.englishLevel) return false;

  const minExp = parseOptionalInt(criteria.minExp);
  if (minExp !== null && Number(worker.experienceYears ?? 0) < minExp) return false;

  const minAge = parseOptionalInt(criteria.minAge);
  const maxAge = parseOptionalInt(criteria.maxAge);
  if (minAge !== null || maxAge !== null) {
    const age = calculateAge(worker.dateOfBirth ?? null, referenceDate);
    if (minAge !== null && age < minAge) return false;
    if (maxAge !== null && age > maxAge) return false;
  }

  const skill = (criteria.skill || '').trim();
  if (skill && worker.skillsMatrix?.[skill] !== 'YES') return false;

  return true;
}
