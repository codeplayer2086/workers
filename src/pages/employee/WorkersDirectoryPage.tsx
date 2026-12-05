import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { PrivateImage } from '../../components/common/PrivateImage';
import { WorkerExperienceBadge } from '../../components/common/WorkerExperienceBadge';
import { ContractCountdown, lifecycleLabels } from '../../components/contracts/ContractLifecyclePanel';
import { FollowupSettings } from '../../components/contracts/FollowupSettings';
import { LIFECYCLE_STATUSES, type LifecycleStatus } from '../../lib/contract-lifecycle';
import { calculateAge, OCCUPATIONS } from '../../lib/cv-dictionary';
import { getWorkerExperienceYears } from '../../lib/worker-experience';
import { apiFetch } from '../../lib/api';
import type { WorkerSummary } from '../../types/portal';

type DirectoryWorker = WorkerSummary & { published: boolean; currentPlacementId: string | null; companyName?: string };
type DirectoryData = { workers: DirectoryWorker[]; stageCounts: Partial<Record<LifecycleStatus, number>>; stageTotal: number; total: number; pageSize: number };
const stageStyle: Record<LifecycleStatus, string> = {
  pending_contact: 'bg-slate-100 text-slate-600', contacted: 'bg-sky-50 text-sky-800', successful_contract: 'bg-emerald-50 text-emerald-800', problematic_contract: 'bg-amber-50 text-amber-900', return: 'bg-rose-50 text-rose-800',
};
export function WorkersDirectoryPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const scope = params.get('scope') === 'mine' || params.get('view') === 'mine' ? 'mine' : 'all';
  const stage = params.get('lifecycle') || params.get('stage') || '';
  const search = params.get('search') || '';
  const occupation = params.get('occupation') || '';
  const page = Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1);
  const [searchInput, setSearchInput] = useState(search);
  const [data, setData] = useState<DirectoryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [settings, setSettings] = useState(false);
  const view = ['available','due','problems','returned','incomplete'].includes(params.get('view') || '') ? params.get('view')! : scope;
  useEffect(() => { setSearchInput(search); }, [search]);
  function filter(changes: Record<string, string>) {
    setParams(previous => {
      const next = new URLSearchParams(previous); next.delete('page'); if (next.get('stage') && !next.get('lifecycle')) next.set('lifecycle', next.get('stage')!); next.delete('stage');
      for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
      return next;
    });
  }
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    setLoading(true); setError('');
    const query = new URLSearchParams({ view, page: String(page), sort: 'updatedAt', direction: 'desc' });
    if (search) query.set('search', search);
    if (occupation) query.set('occupation', occupation);
    if (LIFECYCLE_STATUSES.includes(stage as LifecycleStatus)) query.set('stage', stage);
    void apiFetch<DirectoryData>(`/api/worker-workspace?${query}`, { cache: 'no-store', signal: controller.signal })
      .then(result => { if (active) setData(result); })
      .catch(reason => { if (active) setError(reason.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [view, search, occupation, stage, page, revision]);
  useEffect(() => {
    const timer = setInterval(() => setRevision(value => value + 1), 30000);
    return () => clearInterval(timer);
  }, []);
  return <DashboardShell title={scope === 'mine' ? 'My Workers' : view === 'available' ? 'Available Workers' : view === 'incomplete' ? 'Workers needing details' : 'Workers'} breadcrumb="Workers" primaryAction={<div className="flex flex-wrap gap-2">
    {user?.role === 'ADMIN' && <button type="button" onClick={() => setSettings(true)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600">Countdown settings</button>}
    <Link to="/employee/workers/new" className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"><UserPlus className="h-4 w-4" />Register Worker</Link>
  </div>}>
    <div className="space-y-5">
      <nav aria-label="Contract stages" className="flex flex-wrap gap-2">
        {[{ value: '', label: 'All workers', count: data?.stageTotal }, ...LIFECYCLE_STATUSES.map(value => ({ value, label: lifecycleLabels[value], count: data?.stageCounts[value] || 0 }))].map(item => <button key={item.value} type="button" aria-pressed={stage === item.value} onClick={() => filter({ lifecycle: item.value, view: scope === 'mine' ? 'mine' : '' })} className={`rounded-lg border px-3.5 py-2 text-sm font-medium ${stage === item.value ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>{item.label} <span className="ml-1 opacity-70">{item.count ?? '…'}</span></button>)}
      </nav>
      <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <form className="relative min-w-0 flex-1 basis-full sm:basis-auto" onSubmit={event => { event.preventDefault(); filter({ search: searchInput.trim() }); }}>
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input type="search" aria-label="Search workers" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="Search name, code or passport…" className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-20 text-sm" />
          <button className="absolute right-2 top-2 rounded px-2 py-1 text-xs font-semibold text-sky-700">Search</button>
        </form>
        <select aria-label="Profession" value={occupation} onChange={event => filter({ occupation: event.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 sm:w-auto"><option value="">All professions</option>{Object.entries(OCCUPATIONS).map(([code, labels]) => <option key={code} value={code}>{labels.en}</option>)}</select>
        {(search || occupation || stage || view !== scope) && <button type="button" className="px-2 text-sm text-slate-500 underline" onClick={() => setParams(scope === 'mine' ? { scope: 'mine' } : {})}>Clear filters</button>}
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error} <button onClick={() => setRevision(value => value + 1)} className="font-semibold underline">Retry</button></p>}
      {loading && !data ? <p role="status" className="p-8 text-center text-sm text-slate-500">Loading workers…</p> : <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {data?.workers.map(worker => {
          const status = worker.lifecycle?.status || 'pending_contact';
          const years = getWorkerExperienceYears(worker);
          const age = calculateAge(worker.dateOfBirth);
          return <article key={worker.id} className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex-1 p-4">
              <div className="flex gap-3.5">
                <div className="h-28 w-22 shrink-0 overflow-hidden rounded-lg border border-slate-100 bg-slate-50">{worker.facePhotoPath ? <PrivateImage src={worker.facePhotoPath} alt={worker.fullNameEn} loading="lazy" className="h-full w-full object-cover object-top" /> : <div className="flex h-full items-center justify-center text-xs text-slate-400">No photo</div>}</div>
                <div className="min-w-0 flex-1"><p className="text-xs font-medium text-slate-400">{worker.workerCode}</p><h2 className="mt-1 break-words text-base font-bold leading-snug text-slate-900">{worker.fullNameEn}</h2><p className="mt-1 text-sm text-slate-500">{OCCUPATIONS[worker.occupationCode]?.en || worker.occupationCode || 'Profession not set'}</p><div className="mt-2 flex flex-wrap items-center gap-2"><WorkerExperienceBadge years={years} /><span className="text-xs text-slate-500">{years} {years === 1 ? 'year' : 'years'} experience</span></div></div>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3"><div><dt className="text-xs text-slate-400">Age</dt><dd className="mt-1 text-sm font-semibold text-slate-800">{age ? `${age} years` : '—'}</dd></div><div><dt className="text-xs text-slate-400">Salary</dt><dd className="mt-1 text-sm font-semibold text-slate-800">{worker.expectedSalarySar != null ? `SAR ${Number(worker.expectedSalarySar).toLocaleString()}` : 'Not set'}</dd></div></dl>
              <div className="mt-4 flex flex-wrap items-center gap-2"><span className={`rounded-md px-2.5 py-1 text-xs font-semibold ${stageStyle[status]}`}>{lifecycleLabels[status]}</span>{!worker.currentPlacementId && <span className={`text-xs ${worker.published ? 'text-emerald-700' : 'text-slate-400'}`}>{worker.published ? 'Published' : 'Unpublished'}</span>}</div>
              {['contacted','problematic_contract'].includes(status) && worker.lifecycle && <p className="mt-2 text-xs"><ContractCountdown state={worker.lifecycle} /></p>}
              {worker.currentPlacementId && worker.companyName && <div className="mt-4 rounded-lg border border-sky-100 bg-sky-50 p-3"><p className="text-xs font-medium text-sky-600">Hired by</p><p className="mt-1 break-words text-lg font-bold leading-snug text-sky-950">{worker.companyName}</p></div>}
            </div>
            <div className="grid grid-cols-2 gap-2 border-t border-slate-100 bg-slate-50/50 p-3"><Link to={`/agent/candidates/${worker.id}`} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-center text-sm font-semibold text-slate-600">View Profile</Link><Link to={`/employee/workers/${worker.id}?tab=profile`} className="rounded-lg bg-slate-900 px-3 py-2 text-center text-sm font-semibold text-white">Edit</Link></div>
          </article>;
        })}
      </div>}
      {!loading && !error && data?.workers.length === 0 && <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">No workers match this view.</div>}
      {data && data.total > 0 && <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500"><span>{(page - 1) * data.pageSize + 1}–{Math.min(page * data.pageSize, data.total)} of {data.total} workers</span>{data.total > data.pageSize && <div className="flex gap-2"><button disabled={page <= 1} onClick={() => filter({ page: String(page - 1) })} className="rounded-lg border border-slate-200 bg-white px-3 py-2 disabled:opacity-40">Previous</button><button disabled={page * data.pageSize >= data.total} onClick={() => filter({ page: String(page + 1) })} className="rounded-lg border border-slate-200 bg-white px-3 py-2 disabled:opacity-40">Next</button></div>}</div>}
    </div>
    {settings && <FollowupSettings onClose={() => setSettings(false)} />}
  </DashboardShell>;
}
