import type { PreviousCountryExperience } from '../db/schema.ts';

export function getWorkerExperienceYears(worker: {
  experienceYears: number;
  previousCountries?: PreviousCountryExperience[] | null;
}): number {
  if (worker.experienceYears > 0) return worker.experienceYears;

  return worker.previousCountries?.reduce((total, entry) => total + entry.years, 0) ?? 0;
}
