import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../lib/api';
import type { WorkerDirectoryTab } from '../../lib/worker-directory-lifecycle';

const summaryTabs = [
  { label: 'Available', tab: 'published' },
  { label: 'Contacted', tab: 'contracted' },
  { label: 'Flight', tab: 'flight' },
  { label: 'Problems', tab: 'problems' },
  { label: 'Returned', tab: 'returned' },
] as const;
type WorkerSummaryData = { tabCounts: Record<WorkerDirectoryTab, number> };

export function WorkerOperationsSummary() {
  const [data, setData] = useState<WorkerSummaryData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void apiFetch<WorkerSummaryData>('/api/worker-workspace', { cache: 'no-store' })
      .then(setData).catch(reason => setError(reason.message));
  }, []);

  return (
    <section className="mb-5 space-y-3" aria-label="Worker summary">
      <h2 className="font-semibold">Workers</h2>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {summaryTabs.map(({ label, tab }) => (
            <Link key={tab} to={'/employee/workers?tab=' + tab} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm text-slate-500">{label}</p>
              <p className="mt-2 text-2xl font-semibold">{data?.tabCounts[tab] ?? '…'}</p>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
