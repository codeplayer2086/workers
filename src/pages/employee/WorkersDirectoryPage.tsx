import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { PrivateImage } from '../../components/common/PrivateImage';
import { WorkerExperienceBadge } from '../../components/common/WorkerExperienceBadge';
import { ContractCountdown } from '../../components/contracts/ContractLifecyclePanel';
import { FollowupSettings } from '../../components/contracts/FollowupSettings';
import { WORKER_DIRECTORY_TABS, isWorkerDirectoryTab, type WorkerDirectoryCategory, type WorkerDirectoryTab } from '../../lib/worker-directory-lifecycle';
import { calculateAge, OCCUPATIONS } from '../../lib/cv-dictionary';
import { getWorkerExperienceYears } from '../../lib/worker-experience';
import { apiFetch } from '../../lib/api';
import type { WorkerSummary } from '../../types/portal';

type DirectoryWorker = WorkerSummary & { directoryCategory: WorkerDirectoryCategory | null; currentPlacementId: string | null; companyName?: string };
type DirectoryData = { workers: DirectoryWorker[]; tabCounts: Record<WorkerDirectoryTab, number>; total: number; pageSize: number };
const legacyTabs = new Map<string, WorkerDirectoryTab>([
  ['contacted', 'contracted'], ['successful_contract', 'successful-contract'],
  ['problematic_contract', 'problems'], ['return', 'returned'],
  ['available', 'published'], ['problems', 'problems'], ['returned', 'returned'],
  ['PUBLISHED', 'published'], ['DRAFT', 'not-published'], ['UNPUBLISHED', 'not-published'],
]);
const legacySort = new Map<string, string>([
  ['deadline', 'countdownDeadline'], ['contact', 'contactedAt'], ['updated', 'updatedAt'],
]);
const cardBadges = {
  contracted: { label: 'Contracted', style: 'bg-sky-50 text-sky-800' },
  'successful-contract': { label: 'Successful Contract', style: 'bg-emerald-50 text-emerald-800' },
  problems: { label: 'Problem', style: 'bg-amber-50 text-amber-900' },
  returned: { label: 'Returned', style: 'bg-rose-50 text-rose-800' },
  draft: { label: 'Draft', style: 'bg-slate-100 text-slate-700' },
  'not-published': { label: 'Unpublished', style: 'bg-slate-100 text-slate-700' },
  published: { label: 'Published', style: 'bg-emerald-50 text-emerald-800' },
};
export function WorkersDirectoryPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const savedView = params.get('view') || '';
  const scope = params.get('scope') === 'mine' || savedView === 'mine' ? 'mine' : 'all';
  const requestedTab = params.get('tab');
  const explicitTab = isWorkerDirectoryTab(requestedTab);
  const stage = explicitTab ? '' : params.get('lifecycle') || params.get('stage') || '';
  const statusFilter = explicitTab ? '' : params.get('status') || '';
  const tab = explicitTab ? requestedTab : legacyTabs.get(stage) ?? legacyTabs.get(statusFilter) ?? legacyTabs.get(savedView) ?? 'all';
  const view = !explicitTab && (savedView === 'due' || savedView === 'incomplete') ? savedView : scope;
  const search = params.get('search') || '';
  const occupation = params.get('occupation') || '';
  const page = Math.min(100000, Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1));
  const requestedSort = params.get('sort') || '';
  const sort = ['updatedAt', 'createdAt', 'fullNameEn', 'contactedAt', 'countdownDeadline'].includes(requestedSort)
    ? requestedSort : legacySort.get(requestedSort) || 'updatedAt';
  const direction = params.get('direction') === 'asc' ? 'asc' : 'desc';
  const query = new URLSearchParams({ tab, view, scope, page: String(page), sort, direction });
  if (search) query.set('search', search);
  if (occupation) query.set('occupation', occupation);
  if (stage === 'pending_contact') query.set('stage', stage);
  if (statusFilter) query.set('status', statusFilter);
  const queryString = query.toString();
  const [searchInput, setSearchInput] = useState(search);
  const [result, setResult] = useState<{ query: string; data: DirectoryData } | null>(null);
  const data = result?.query === queryString ? result.data : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [settings, setSettings] = useState(false);
  useEffect(() => { setSearchInput(search); }, [search]);
  function filter(changes: Record<string, string>) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('page');
      for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
      return next;
    });
  }
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    setLoading(true); setError('');
    void apiFetch<DirectoryData>(`/api/worker-workspace?${queryString}`, { cache: 'no-store', signal: controller.signal })
      .then(data => { if (active) setResult({ query: queryString, data }); })
      .catch(reason => { if (active) setError(reason.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [queryString, revision]);
  useEffect(() => {
    const timer = setInterval(() => setRevision(value => value + 1), 30000);
    return () => clearInterval(timer);
  }, []);
  return <DashboardShell title={scope === 'mine' ? 'My Workers' : !explicitTab && savedView === 'available' ? 'Available Workers' : view === 'incomplete' ? 'Workers needing details' : 'Workers'} breadcrumb="Workers" primaryAction={<div className="flex flex-wrap gap-2">
    {user?.role === 'ADMIN' && <button type="button" onClick={() => setSettings(true)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600">Countdown settings</button>}
    <Link to="/employee/workers/new" className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"><UserPlus className="h-4 w-4" />Register Worker</Link>
  </div>}>
    <div className="space-y-5">
      <nav aria-label="Worker status filters" className="flex flex-wrap gap-2">
        {WORKER_DIRECTORY_TABS.map(item => (
          <button key={item.value} type="button" aria-pressed={tab === item.value}
            onClick={() => filter({ tab: item.value, scope: scope === 'mine' ? 'mine' : '', lifecycle: '', stage: '', status: '', view: '' })}
            className={`rounded-lg border px-3.5 py-2 text-sm font-medium ${tab === item.value ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
            {item.label} <span className="ml-1 opacity-70">{data?.tabCounts[item.value] ?? '…'}</span>
          </button>
        ))}
      </nav>
      <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <form className="relative min-w-0 flex-1 basis-full sm:basis-auto" onSubmit={event => { event.preventDefault(); filter({ search: searchInput.trim() }); }}>
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
          <input type="search" aria-label="Search workers" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="Search name, code or passport…" className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-20 text-sm" />
          <button className="absolute right-2 top-2 rounded px-2 py-1 text-xs font-semibold text-sky-700">Search</button>
        </form>
        <select aria-label="Profession" value={occupation} onChange={event => filter({ occupation: event.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 sm:w-auto"><option value="">All professions</option>{Object.entries(OCCUPATIONS).map(([code, labels]) => <option key={code} value={code}>{labels.en}</option>)}</select>
        {(search || occupation || tab !== 'all' || stage || statusFilter || view !== scope) && <button type="button" className="px-2 text-sm text-slate-500 underline" onClick={() => setParams(scope === 'mine' ? { scope: 'mine' } : {})}>Clear filters</button>}
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error} <button onClick={() => setRevision(value => value + 1)} className="font-semibold underline">Retry</button></p>}
      {!data && !error ? <p role="status" className="p-8 text-center text-sm text-slate-500">Loading workers…</p> : <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
        {data?.workers.map(worker => {
          const status = worker.lifecycle?.status || 'pending_contact';
          const years = getWorkerExperienceYears(worker);
          const age = calculateAge(worker.dateOfBirth);
          const category = worker.directoryCategory;
          const badge = category === 'not-published' && worker.status === 'DRAFT' ? 'draft' : category;
          const badgeKeys: (keyof typeof cardBadges)[] = badge === 'problems' ? ['contracted', 'problems'] : badge ? [badge] : [];
          const stripLeft = worker.currentPlacementId
            ? worker.companyName || 'Assigned company'
            : badge && cardBadges[badge].label;
          return <article key={worker.id} className="portal-panel flex flex-col justify-between overflow-hidden">
            <div className="flex flex-1 flex-col justify-between p-3">
              <div className="flex items-start gap-3">
                <div className="h-24 w-20 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                  {worker.facePhotoPath ? (
                    <PrivateImage src={worker.facePhotoPath} alt={worker.fullNameEn} loading="lazy" className="h-full w-full object-cover object-top" />
                  ) : (
                    <div className="flex h-full items-center justify-center px-1 text-center text-[11px] text-slate-400">No photo</div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                    <p className="font-mono-tabular text-xs font-semibold leading-tight text-sky-700">{worker.workerCode}</p>
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      <WorkerExperienceBadge years={years} />
                      {badgeKeys.map(key => (
                        <span key={key} className={`inline-flex shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold leading-tight ${cardBadges[key].style}`}>{cardBadges[key].label}</span>
                      ))}
                    </div>
                  </div>
                  <h2 className="mt-0.5 break-words font-display text-base font-bold leading-tight text-slate-900">{worker.fullNameEn}</h2>
                  <p className="mt-0.5 text-xs font-medium leading-snug text-slate-600">{OCCUPATIONS[worker.occupationCode]?.en || worker.occupationCode || 'Profession not set'}</p>
                  {age != null && <p className="mt-1.5 font-mono-tabular text-xs leading-snug text-slate-600">{age} years</p>}
                  <div className="mt-1.5">
                    <p className="text-[11px] font-medium leading-none text-slate-400">Salary</p>
                    <p className="mt-0.5 font-mono-tabular text-xs font-semibold text-slate-900">
                      {worker.expectedSalarySar != null ? `SAR ${Number(worker.expectedSalarySar).toLocaleString()} / month` : 'Not set'}
                    </p>
                  </div>
                </div>
              </div>
              {worker.currentPlacementId ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-sky-100 bg-sky-50/70 px-2.5 py-1.5 text-xs">
                  <span title={stripLeft || undefined} className="min-w-0 truncate font-semibold text-sky-950">
                    {stripLeft}
                  </span>
                  <span className="shrink-0 whitespace-nowrap">
                    {status === 'successful_contract' ? (
                      <span className="font-medium text-emerald-700">Completed</span>
                    ) : worker.lifecycle ? (
                      <ContractCountdown state={worker.lifecycle} />
                    ) : null}
                  </span>
                </div>
              ) : stripLeft ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
                  <span className="min-w-0 truncate font-semibold text-slate-700">{stripLeft}</span>
                  <span className="shrink-0 whitespace-nowrap font-medium text-slate-500">Not Contracted</span>
                </div>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2 border-t border-slate-100 bg-slate-50/50 px-3 py-2">
              <Link to={`/agent/candidates/${worker.id}`} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:text-sm">View Profile</Link>
              <Link to={`/employee/workers/${worker.id}?tab=profile`} className="rounded-lg bg-slate-900 px-3 py-1.5 text-center text-xs font-semibold text-white hover:bg-slate-800 sm:text-sm">Edit</Link>
            </div>
          </article>;
        })}
      </div>}
      {!loading && !error && data?.workers.length === 0 && <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">No workers match this view.</div>}
      {data && data.total > 0 && <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500"><span>{(page - 1) * data.pageSize + 1}–{Math.min(page * data.pageSize, data.total)} of {data.total} workers</span>{data.total > data.pageSize && <div className="flex gap-2"><button disabled={page <= 1} onClick={() => filter({ page: String(page - 1) })} className="rounded-lg border border-slate-200 bg-white px-3 py-2 disabled:opacity-40">Previous</button><button disabled={page * data.pageSize >= data.total} onClick={() => filter({ page: String(page + 1) })} className="rounded-lg border border-slate-200 bg-white px-3 py-2 disabled:opacity-40">Next</button></div>}</div>}
    </div>
    {settings && <FollowupSettings onClose={() => setSettings(false)} />}
  </DashboardShell>;
}
