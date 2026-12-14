import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesWorkerDirectoryFilters } from './worker-directory-filters.ts';

const sampleWorker = {
  nationality: 'Bangladeshi',
  educationCode: 'HIGH_SCHOOL',
  religion: 'MUSLIM',
  maritalStatus: 'MARRIED',
  gender: 'FEMALE',
  arabicLevel: 'BASIC',
  englishLevel: 'FLUENT',
  experienceYears: 3,
  dateOfBirth: '1996-05-10',
  skillsMatrix: { cleaning: 'YES', cooking: 'NO', baby_care: 'YES' },
};

const refDate = new Date('2026-12-13T00:00:00Z'); // age = 30

test('matchesWorkerDirectoryFilters evaluates all candidate criteria accurately', () => {
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, {}, refDate), true);
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { nationality: 'bangla' }, refDate), true);
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { nationality: 'filipino' }, refDate), false);

  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { education: 'HIGH_SCHOOL', gender: 'FEMALE' }, refDate), true);
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { education: 'PRIMARY' }, refDate), false);

  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { religion: 'MUSLIM', maritalStatus: 'MARRIED' }, refDate), true);
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { maritalStatus: 'SINGLE' }, refDate), false);

  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { arabicLevel: 'BASIC', englishLevel: 'FLUENT' }, refDate), true);
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { arabicLevel: 'FLUENT' }, refDate), false);

  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { minExp: '2' }, refDate), true);
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { minExp: '4' }, refDate), false);

  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { minAge: '25', maxAge: '35' }, refDate), true);
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { minAge: '31' }, refDate), false);
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { maxAge: '29' }, refDate), false);

  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { skill: 'cleaning' }, refDate), true);
  assert.equal(matchesWorkerDirectoryFilters(sampleWorker, { skill: 'cooking' }, refDate), false);
});
