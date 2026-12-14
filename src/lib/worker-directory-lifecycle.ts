import { LIFECYCLE_STATUSES, type LifecycleState, type LifecycleStatus } from './contract-lifecycle';

export const emptyLifecycle = (): LifecycleState => ({ status: 'pending_contact', contactedAt: null, countdownDeadline: null, stoppedAt: null, completedAt: null, finalDecisionAt: null, version: 0 });

export const WORKER_DIRECTORY_TABS = [
  { value: 'all', label: 'All' },
  { value: 'not-published', label: 'Not Published' },
  { value: 'published', label: 'Published' },
  { value: 'contracted', label: 'Contacted' },
  { value: 'flight', label: 'Flight' },
  { value: 'problems', label: 'Problems' },
  { value: 'successful-contract', label: 'Successful Contract' },
  { value: 'returned', label: 'Returned' },
] as const;
export type WorkerDirectoryTab = typeof WORKER_DIRECTORY_TABS[number]['value'];
export type WorkerDirectoryCategory = Exclude<WorkerDirectoryTab, 'all'>;

export function isWorkerDirectoryTab(value: unknown): value is WorkerDirectoryTab {
  return WORKER_DIRECTORY_TABS.some(tab => tab.value === value);
}

type DirectoryStatus = {
  status: string;
  published: boolean | number;
  currentPlacementId: string | null;
  lifecycle: Pick<LifecycleState, 'status'>;
  latestDirectoryStatusEvent?: string | null;
};

export function workerDirectoryCategory(worker: DirectoryStatus): WorkerDirectoryCategory | null {
  if (worker.status === 'REJECTED') return null;
  if (worker.currentPlacementId) {
    if (worker.lifecycle.status === 'problematic_contract') return 'problems';
    if (worker.lifecycle.status === 'successful_contract') return 'successful-contract';
    if (worker.lifecycle.status === 'flight') return 'flight';
    return 'contracted';
  }
  if (worker.published) return 'published';
  if (worker.latestDirectoryStatusEvent === 'CONTRACT_RETURNED' ||
      (!worker.latestDirectoryStatusEvent && worker.lifecycle.status === 'return')) return 'returned';
  if (worker.status === 'DRAFT' || worker.status === 'UNPUBLISHED') return 'not-published';
  return null;
}

export function directoryTabResults<T extends { directoryCategory: WorkerDirectoryCategory | null; lifecycle?: Pick<LifecycleState, 'flightDate'> }>(
  rows: T[], tab: WorkerDirectoryTab,
) {
  const tabCounts = Object.fromEntries(WORKER_DIRECTORY_TABS.map(({ value }) => [value, 0])) as Record<WorkerDirectoryTab, number>;
  tabCounts.all = rows.length;
  const workers = rows.filter(({ directoryCategory, lifecycle }) => {
    if (directoryCategory) tabCounts[directoryCategory]++;
    const placementTab = directoryCategory === 'problems' ? (lifecycle?.flightDate ? 'flight' : 'contracted') : null;
    if (placementTab) tabCounts[placementTab]++;
    return tab === 'all' || tab === directoryCategory || tab === placementTab;
  });
  return { workers, tabCounts };
}

export function directoryLifecycleResults<T extends { id: string; updatedAt: string | Date; lifecycle: LifecycleState }>(rows: T[], stage: string, sort: string, direction: string) {
  const counts = Object.fromEntries(LIFECYCLE_STATUSES.map(status => [status, 0])) as Record<LifecycleStatus, number>;
  for (const row of rows) {
    counts[row.lifecycle.status]++;
    if (row.lifecycle.status === 'problematic_contract') counts[row.lifecycle.flightDate ? 'flight' : 'contacted']++;
  }
  const workers = rows.filter(row => {
    if (!stage) return true;
    if (row.lifecycle.status === 'problematic_contract') {
      return stage === 'problematic_contract' || stage === (row.lifecycle.flightDate ? 'flight' : 'contacted');
    }
    return row.lifecycle.status === stage;
  });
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
