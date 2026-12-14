import test from 'node:test';
import assert from 'node:assert/strict';
import { directoryLifecycleResults, directoryTabResults, emptyLifecycle, workerDirectoryCategory } from './worker-directory-lifecycle';

const rows = [
  { id: 'pending', updatedAt: '2026-12-01', lifecycle: emptyLifecycle() },
  { id: 'late', updatedAt: '2026-12-02', lifecycle: { ...emptyLifecycle(), status: 'contacted' as const, contactedAt: '2026-12-02', countdownDeadline: '2026-12-22' } },
  { id: 'early', updatedAt: '2026-12-03', lifecycle: { ...emptyLifecycle(), status: 'problematic_contract' as const, contactedAt: '2026-12-01', countdownDeadline: '2026-12-15' } },
];
test('stage counts include other stages within the filtered worker scope and overlap Contracted with open Problem', () => {
  const all = directoryLifecycleResults(rows, '', 'updated', 'desc');
  assert.deepEqual(all.workers.map(row => row.id), ['early', 'late', 'pending']);
  assert.equal(all.total, 3);
  const contacted = directoryLifecycleResults(rows, 'contacted', 'updated', 'desc');
  assert.deepEqual(contacted.workers.map(row => row.id), ['early', 'late']);
  assert.equal(contacted.total, 3);
  assert.deepEqual(contacted.counts, { pending_contact: 1, contacted: 2, flight: 0, successful_contract: 0, problematic_contract: 1, return: 0 });
  const problems = directoryLifecycleResults(rows, 'problematic_contract', 'updated', 'desc');
  assert.deepEqual(problems.workers.map(row => row.id), ['early']);
  assert.equal(problems.counts.contacted, 2);
  assert.equal(problems.counts.problematic_contract, 1);
  const mine = directoryLifecycleResults(rows.slice(0, 1), '', 'updated', 'desc');
  assert.equal(mine.counts.contacted, 0);
  assert.equal(mine.total, 1);
});
test('resolved problem leaves Problem while staying Contracted, and returned worker appears only in Returned', () => {
  const resolved = rows.map(row => row.id === 'early' ? { ...row, lifecycle: { ...row.lifecycle, status: 'contacted' as const } } : row);
  assert.deepEqual(directoryLifecycleResults(resolved, 'contacted', 'updated', 'desc').workers.map(r => r.id), ['early', 'late']);
  assert.deepEqual(directoryLifecycleResults(resolved, 'problematic_contract', 'updated', 'desc').workers.map(r => r.id), []);
  assert.equal(directoryLifecycleResults(resolved, '', 'updated', 'desc').counts.contacted, 2);
  assert.equal(directoryLifecycleResults(resolved, '', 'updated', 'desc').counts.problematic_contract, 0);

  const returned = rows.map(row => row.id === 'early' ? { ...row, lifecycle: { ...emptyLifecycle(), status: 'return' as const } } : row);
  assert.deepEqual(directoryLifecycleResults(returned, 'contacted', 'updated', 'desc').workers.map(r => r.id), ['late']);
  assert.deepEqual(directoryLifecycleResults(returned, 'problematic_contract', 'updated', 'desc').workers.map(r => r.id), []);
  assert.deepEqual(directoryLifecycleResults(returned, 'return', 'updated', 'desc').workers.map(r => r.id), ['early']);
});
test('sorting supports updated/contact/deadline dates and keeps missing dates last', () => {
  assert.deepEqual(directoryLifecycleResults(rows, '', 'updated', 'desc').workers.map(row => row.id), ['early', 'late', 'pending']);
  assert.deepEqual(directoryLifecycleResults(rows, '', 'deadline', 'asc').workers.map(row => row.id), ['early', 'late', 'pending']);
  assert.deepEqual(directoryLifecycleResults(rows, '', 'contact', 'desc').workers.map(row => row.id), ['late', 'early', 'pending']);
  assert.deepEqual(directoryLifecycleResults(rows, '', 'contact', 'asc').workers.map(row => row.id), ['early', 'late', 'pending']);
  assert.equal(rows[0].id, 'pending', 'source data is not sorted in place');
});

test('directory tabs count each worker once in All and share active problems with Contracted', () => {
  const base = { published: false, currentPlacementId: null, lifecycle: emptyLifecycle() };
  const workers = [
    { ...base, id: 'draft', status: 'DRAFT' },
    { ...base, id: 'unpublished', status: 'UNPUBLISHED' },
    { ...base, id: 'published', status: 'PUBLISHED', published: true },
    { ...base, id: 'pending', status: 'CONTRACTED', currentPlacementId: 'old-placement' },
    { ...base, id: 'active', status: 'CONTRACTED', currentPlacementId: 'active-placement', lifecycle: rows[1].lifecycle },
    { ...base, id: 'problem', status: 'CONTRACTED', currentPlacementId: 'problem-placement', lifecycle: rows[2].lifecycle },
    { ...base, id: 'flight', status: 'CONTRACTED', currentPlacementId: 'flight-placement', lifecycle: { status: 'flight' as const } },
    { ...base, id: 'completed', status: 'CONTRACTED', currentPlacementId: 'completed-placement', lifecycle: { status: 'successful_contract' as const } },
    { ...base, id: 'legacy-return', status: 'UNPUBLISHED', lifecycle: { status: 'return' as const } },
    { ...base, id: 'rejected', status: 'REJECTED' },
  ].map(worker => ({ id: worker.id, directoryCategory: workerDirectoryCategory(worker) }));

  const all = directoryTabResults(workers, 'all');
  assert.equal(new Set(all.workers.map(worker => worker.id)).size, workers.length);
  assert.deepEqual(all.tabCounts, {
    all: 10, 'not-published': 2, published: 1, contracted: 3, flight: 1, problems: 1, 'successful-contract': 1, returned: 1,
  });
  assert.deepEqual(directoryTabResults(workers, 'contracted').workers.map(worker => worker.id), ['pending', 'active', 'problem']);
  assert.deepEqual(directoryTabResults(workers, 'flight').workers.map(worker => worker.id), ['flight']);
  assert.deepEqual(directoryTabResults(workers, 'problems').workers.map(worker => worker.id), ['problem']);
  assert.deepEqual(directoryTabResults(workers, 'successful-contract').workers.map(worker => worker.id), ['completed']);
  assert.deepEqual(directoryTabResults(workers, 'returned').workers.map(worker => worker.id), ['legacy-return']);
  assert.deepEqual(directoryTabResults(workers, 'not-published').workers.map(worker => worker.id), ['draft', 'unpublished']);
  assert.deepEqual(directoryTabResults(workers, 'published').workers.map(worker => worker.id), ['published']);
});

test('republishing a returned worker clears the current return without losing its history', () => {
  const unplaced = { status: 'UNPUBLISHED', published: false, currentPlacementId: null, lifecycle: { status: 'return' as const } };
  assert.equal(workerDirectoryCategory({ ...unplaced, latestDirectoryStatusEvent: 'CONTRACT_RETURNED' }), 'returned');
  assert.equal(workerDirectoryCategory({ ...unplaced, published: true, status: 'PUBLISHED' }), 'published');
  assert.equal(workerDirectoryCategory({ ...unplaced, latestDirectoryStatusEvent: 'PROFILE_UNPUBLISHED' }), 'not-published');
  assert.equal(workerDirectoryCategory({ ...unplaced, latestDirectoryStatusEvent: 'PROFILE_PUBLISHED' }), 'not-published');
  assert.equal(workerDirectoryCategory({
    ...unplaced, currentPlacementId: 'new-placement', lifecycle: { status: 'contacted' },
    latestDirectoryStatusEvent: 'CONTRACT_RETURNED',
  }), 'contracted');
});

test('a problem after a recorded flight appears under Flight and Problems', () => {
  const lifecycle = { ...emptyLifecycle(), status: 'problematic_contract' as const, flightDate: '2026-12-10' };
  const worker = { id: 'flight-problem', updatedAt: '2026-12-12', directoryCategory: 'problems' as const, lifecycle };
  assert.deepEqual(directoryTabResults([worker], 'flight').workers, [worker]);
  assert.deepEqual(directoryTabResults([worker], 'contracted').workers, []);
  assert.deepEqual(directoryTabResults([worker], 'problems').workers, [worker]);
  assert.deepEqual(directoryLifecycleResults([worker], 'flight', 'updated', 'desc').workers, [worker]);
});
