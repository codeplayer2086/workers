import { LIFECYCLE_STATUSES, type LifecycleState, type LifecycleStatus } from './contract-lifecycle';

export const emptyLifecycle = (): LifecycleState => ({ status: 'pending_contact', contactedAt: null, countdownDeadline: null, stoppedAt: null, completedAt: null, finalDecisionAt: null, version: 0 });
export function directoryLifecycleResults<T extends { id: string; updatedAt: string | Date; lifecycle: LifecycleState }>(rows: T[], stage: string, sort: string, direction: string) {
  const counts = Object.fromEntries(LIFECYCLE_STATUSES.map(status => [status, 0])) as Record<LifecycleStatus, number>;
  for (const row of rows) counts[row.lifecycle.status]++;
  const workers = rows.filter(row => !stage || row.lifecycle.status === stage);
  const time = (row: T) => sort === 'contact' ? row.lifecycle.contactedAt : sort === 'deadline' ? row.lifecycle.countdownDeadline : row.updatedAt;
  workers.sort((a, b) => {
    const left = time(a), right = time(b);
    if (!left && right) return 1;
    if (left && !right) return -1;
    const diff = left && right ? new Date(left).getTime() - new Date(right).getTime() : 0;
    return (direction === 'asc' ? diff : -diff) || a.id.localeCompare(b.id);
  });
  return { workers, counts, total: rows.length };
}
