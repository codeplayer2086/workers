import test from 'node:test';
import assert from 'node:assert/strict';
import { directoryLifecycleResults, emptyLifecycle } from './worker-directory-lifecycle';

const rows = [
  { id: 'pending', updatedAt: '2026-12-01', lifecycle: emptyLifecycle() },
  { id: 'late', updatedAt: '2026-12-02', lifecycle: { ...emptyLifecycle(), status: 'contacted' as const, contactedAt: '2026-12-02', countdownDeadline: '2026-12-22' } },
  { id: 'early', updatedAt: '2026-12-03', lifecycle: { ...emptyLifecycle(), status: 'problematic_contract' as const, contactedAt: '2026-12-01', countdownDeadline: '2026-12-15' } },
];
test('stage counts include other stages within the filtered worker scope', () => {
  const result = directoryLifecycleResults(rows, 'contacted', 'updated', 'desc');
  assert.deepEqual(result.workers.map(row => row.id), ['late']);
  assert.equal(result.total, 3);
  assert.deepEqual(result.counts, { pending_contact: 1, contacted: 1, successful_contract: 0, problematic_contract: 1, return: 0 });
  const mine = directoryLifecycleResults(rows.slice(0, 1), '', 'updated', 'desc');
  assert.equal(mine.counts.contacted, 0);
  assert.equal(mine.total, 1);
});
test('sorting supports updated/contact/deadline dates and keeps missing dates last', () => {
  assert.deepEqual(directoryLifecycleResults(rows, '', 'updated', 'desc').workers.map(row => row.id), ['early', 'late', 'pending']);
  assert.deepEqual(directoryLifecycleResults(rows, '', 'deadline', 'asc').workers.map(row => row.id), ['early', 'late', 'pending']);
  assert.deepEqual(directoryLifecycleResults(rows, '', 'contact', 'desc').workers.map(row => row.id), ['late', 'early', 'pending']);
  assert.deepEqual(directoryLifecycleResults(rows, '', 'contact', 'asc').workers.map(row => row.id), ['early', 'late', 'pending']);
  assert.equal(rows[0].id, 'pending', 'source data is not sorted in place');
});
