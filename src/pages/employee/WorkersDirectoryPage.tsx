import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, Send, UserPlus, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { PrivateImage } from '../../components/common/PrivateImage';
import { WorkerExperienceBadge } from '../../components/common/WorkerExperienceBadge';
import { ContractCountdown } from '../../components/contracts/ContractLifecyclePanel';
import { FollowupSettings } from '../../components/contracts/FollowupSettings';
import { SendCvWhatsAppModal } from '../../components/cv/SendCvWhatsAppModal';
import { WORKER_DIRECTORY_TABS, isWorkerDirectoryTab, type WorkerDirectoryCategory, type WorkerDirectoryTab } from '../../lib/worker-directory-lifecycle';
import { WORKER_WORKSPACE_FILTER_KEYS, type WorkerWorkspaceFilterKey } from '../../lib/worker-directory-filters';
import { calculateAge, EDUCATION_LEVELS, OCCUPATIONS, SKILL_LABELS } from '../../lib/cv-dictionary';
import { getWorkerExperienceYears } from '../../lib/worker-experience';
import { apiFetch } from '../../lib/api';
import { formatDate } from '../../lib/date-format';
import type { WorkerSummary } from '../../types/portal';

type DirectoryWorker = WorkerSummary & { directoryCategory: WorkerDirectoryCategory | null; currentPlacementId: string | null; companyName?: string };
type DirectoryData = { workers: DirectoryWorker[]; tabCounts: Record<WorkerDirectoryTab, number>; total: number; pageSize: number; serverTime?: string };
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
  contracted: { label: 'Contacted', style: 'bg-sky-50 text-sky-800' },
  flight: { label: 'Flight', style: 'bg-indigo-50 text-indigo-800' },
  'successful-contract': { label: 'Successful Contract', style: 'bg-emerald-50 text-emerald-800' },
  problems: { label: 'Problem', style: 'bg-amber-50 text-amber-900' },
  returned: { label: 'Returned', style: 'bg-rose-50 text-rose-800' },
  draft: { label: 'New', style: 'bg-slate-100 text-slate-700' },
  'not-published': { label: 'Unpublished', style: 'bg-slate-100 text-slate-700' },
  published: { label: 'Published', style: 'bg-emerald-50 text-emerald-800' },
};
export function WorkersDirectoryPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const savedView = params.get('view') || '';
  const showingArchived = user?.role === 'ADMIN' && savedView === 'archived';
  const scope = !showingArchived && (params.get('scope') === 'mine' || savedView === 'mine') ? 'mine' : 'all';
  const requestedTab = params.get('tab');
  const explicitTab = isWorkerDirectoryTab(requestedTab);
  const stage = showingArchived || explicitTab ? '' : params.get('lifecycle') || params.get('stage') || '';
  const statusFilter = showingArchived || explicitTab ? '' : params.get('status') || '';
  const tab = showingArchived ? 'all' : explicitTab ? requestedTab : legacyTabs.get(stage) ?? legacyTabs.get(statusFilter) ?? legacyTabs.get(savedView) ?? 'all';
  const view = showingArchived || (!explicitTab && (savedView === 'due' || savedView === 'incomplete')) ? savedView : scope;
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
  const activeAdvancedCount = WORKER_WORKSPACE_FILTER_KEYS.reduce((count, key) => {
    const val = params.get(key) || '';
    if (val) {
      query.set(key, val);
      return count + 1;
    }
    return count;
  }, 0);
  const queryString = query.toString();
  const [searchInput, setSearchInput] = useState(search);
  const [nationalityInput, setNationalityInput] = useState(params.get('nationality') || '');
  const [minAgeInput, setMinAgeInput] = useState(params.get('minAge') || '');
  const [maxAgeInput, setMaxAgeInput] = useState(params.get('maxAge') || '');
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>([]);
  const [sendCvWorkerIds, setSendCvWorkerIds] = useState<string[] | null>(null);
  const [result, setResult] = useState<{ query: string; data: DirectoryData } | null>(null);
  const data = result?.query === queryString ? result.data : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [settings, setSettings] = useState(false);
  useEffect(() => { setSearchInput(search); }, [search]);
  useEffect(() => {
    setNationalityInput(params.get('nationality') || '');
    setMinAgeInput(params.get('minAge') || '');
    setMaxAgeInput(params.get('maxAge') || '');
  }, [params]);
  const filterValue = (key: WorkerWorkspaceFilterKey) => params.get(key) || '';
  const toggleWorkerSelection = (workerId: string) => {
    setSelectedWorkerIds(prev => prev.includes(workerId) ? prev.filter(id => id !== workerId) : [...prev, workerId]);
  };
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
  return <DashboardShell title={showingArchived ? 'Archived Workers' : scope === 'mine' ? 'My Workers' : !explicitTab && savedView === 'available' ? 'Available Workers' : view === 'incomplete' ? 'Workers needing details' : 'Workers'} breadcrumb="Workers" primaryAction={<div className="flex flex-wrap gap-2">
    <Link to="/agent/send-cv" className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Send className="h-4 w-4" />Send CV</Link>
    {user?.role === 'ADMIN' && <button type="button" onClick={() => setSettings(true)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600">Countdown settings</button>}
    <Link to="/employee/workers/new" className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"><UserPlus className="h-4 w-4" />Register Worker</Link>
  </div>}>
    <div className="space-y-5">
      <nav aria-label="Worker status filters" className="flex flex-wrap gap-2">
        {WORKER_DIRECTORY_TABS.map(item => (
          <button key={item.value} type="button" aria-pressed={!showingArchived && tab === item.value}
            onClick={() => filter({ tab: item.value, scope: scope === 'mine' ? 'mine' : '', lifecycle: '', stage: '', status: '', view: '' })}
            className={`rounded-lg border px-3.5 py-2 text-sm font-medium ${!showingArchived && tab === item.value ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
            {item.label}{!showingArchived && <span className="ml-1 opacity-70">{data?.tabCounts[item.value] ?? '…'}</span>}
          </button>
        ))}
        {user?.role === 'ADMIN' && <button type="button" aria-pressed={showingArchived}
          onClick={() => filter({ view: 'archived', tab: '', scope: '', lifecycle: '', stage: '', status: '' })}
          className={`rounded-lg border px-3.5 py-2 text-sm font-medium ${showingArchived ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
          Archived
        </button>}
      </nav>
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-3">
          <form className="relative min-w-0 flex-1 basis-full sm:basis-auto" onSubmit={event => {
            event.preventDefault();
            filter({
              search: searchInput.trim(),
              nationality: nationalityInput.trim(),
              minAge: minAgeInput.trim(),
              maxAge: maxAgeInput.trim(),
            });
          }}>
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input type="search" aria-label="Search workers" value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="Search name, code or passport…" className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-20 text-sm" />
            <button className="absolute right-2 top-2 rounded px-2 py-1 text-xs font-semibold text-sky-700">Search</button>
          </form>
          <select aria-label="Profession" value={occupation} onChange={event => filter({ occupation: event.target.value })} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 sm:w-auto"><option value="">All professions</option>{Object.entries(OCCUPATIONS).map(([code, labels]) => <option key={code} value={code}>{labels.en}</option>)}</select>
          {(search || occupation || activeAdvancedCount > 0 || tab !== 'all' || stage || statusFilter || (!showingArchived && view !== scope)) && <button type="button" className="px-2 text-sm text-slate-500 underline" onClick={() => setParams(showingArchived ? { view: 'archived' } : scope === 'mine' ? { scope: 'mine' } : {})}>Clear filters</button>}
        </div>
        <form
          aria-label="Advanced worker filters"
          onSubmit={event => {
            event.preventDefault();
            filter({
              nationality: nationalityInput.trim(),
              minAge: minAgeInput.trim(),
              maxAge: maxAgeInput.trim(),
            });
          }}
          className="grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3 sm:grid-cols-3 lg:grid-cols-6"
        >
            <input
              type="text"
              aria-label="Nationality filter"
              placeholder="Any Nationality"
              value={nationalityInput}
              onChange={event => setNationalityInput(event.target.value)}
              className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700"
            />
            <select aria-label="Education filter" value={filterValue('education')} onChange={event => filter({ education: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
              <option value="">Any Education</option>
              {Object.entries(EDUCATION_LEVELS).map(([code, labels]) => <option key={code} value={code}>{labels.en}</option>)}
            </select>
            <select aria-label="Gender filter" value={filterValue('gender')} onChange={event => filter({ gender: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
              <option value="">Any Gender</option>
              <option value="FEMALE">Female</option>
              <option value="MALE">Male</option>
            </select>
            <select aria-label="Arabic proficiency filter" value={filterValue('arabicLevel')} onChange={event => filter({ arabicLevel: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
              <option value="">Any Arabic Level</option>
              <option value="FLUENT">Fluent Arabic</option>
              <option value="BASIC">Basic Arabic</option>
              <option value="NO">No Prior Arabic</option>
            </select>
            <select aria-label="English proficiency filter" value={filterValue('englishLevel')} onChange={event => filter({ englishLevel: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
              <option value="">Any English Level</option>
              <option value="FLUENT">Fluent English</option>
              <option value="BASIC">Basic English</option>
              <option value="NO">No Prior English</option>
            </select>
            <select aria-label="Experience years filter" value={filterValue('minExp')} onChange={event => filter({ minExp: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
              <option value="">Any Experience</option>
              <option value="1">1+ Years Abroad</option>
              <option value="2">2+ Years Abroad</option>
              <option value="4">4+ Years Abroad</option>
            </select>
            <select aria-label="Religion filter" value={filterValue('religion')} onChange={event => filter({ religion: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
              <option value="">Any Religion</option>
              <option value="MUSLIM">Muslim</option>
              <option value="NON_MUSLIM">Non-Muslim</option>
            </select>
            <select aria-label="Marital status filter" value={filterValue('maritalStatus')} onChange={event => filter({ maritalStatus: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
              <option value="">Any Marital Status</option>
              <option value="SINGLE">Single</option>
              <option value="MARRIED">Married</option>
            </select>
            <select aria-label="Domestic skill filter" value={filterValue('skill')} onChange={event => filter({ skill: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
              <option value="">Any Specific Skill</option>
              {SKILL_LABELS.map(s => <option key={s.key} value={s.key}>Has Skill: {s.en}</option>)}
            </select>
            <input
              type="number"
              min={18}
              max={60}
              aria-label="Minimum age"
              placeholder="Min age"
              value={minAgeInput}
              onChange={event => setMinAgeInput(event.target.value)}
              className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700"
            />
            <input
              type="number"
              min={18}
              max={60}
              aria-label="Maximum age"
              placeholder="Max age"
              value={maxAgeInput}
              onChange={event => setMaxAgeInput(event.target.value)}
              className="min-w-0 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700"
            />
            <button type="submit" className="rounded-lg bg-sky-700 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-800">
              Apply Filters
            </button>
          </form>
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error} <button onClick={() => setRevision(value => value + 1)} className="font-semibold underline">Retry</button></p>}
      {!data && !error ? <p role="status" className="p-8 text-center text-sm text-slate-500">Loading workers…</p> : <div className="grid gap-3.5 grid-cols-[repeat(auto-fill,minmax(265px,1fr))]">
        {data?.workers.map(worker => {
          const status = worker.lifecycle?.status || 'pending_contact';
          const years = getWorkerExperienceYears(worker);
          const age = calculateAge(worker.dateOfBirth);
          const category = showingArchived ? null : worker.directoryCategory;
          const badge = category === 'not-published' && worker.status === 'DRAFT' ? 'draft' : category;
          const flightDate = worker.lifecycle?.flightDate;
          const badgeKeys: (keyof typeof cardBadges)[] = badge === 'problems' ? [flightDate ? 'flight' : 'contracted', 'problems'] : badge ? [badge] : [];
          const stripLeft = worker.currentPlacementId
            ? worker.companyName || 'Assigned company'
            : badge && cardBadges[badge].label;
          return <article key={worker.id} className="portal-panel flex flex-col justify-between overflow-hidden">
            <div className="flex flex-1 flex-col justify-between p-3.5">
              <div className="flex items-start gap-3.5">
                <div className="h-32 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                  {worker.facePhotoPath ? (
                    <PrivateImage src={worker.facePhotoPath} alt={worker.fullNameEn} loading="lazy" className="h-full w-full object-cover object-top" />
                  ) : (
                    <div className="flex h-full items-center justify-center px-1 text-center text-xs text-slate-400">No photo</div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-x-1.5 gap-y-1">
                    <p className="font-mono-tabular text-xs font-semibold leading-tight text-sky-700">{worker.workerCode}</p>
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      {!showingArchived && worker.status === 'PUBLISHED' && (
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100">
                          <input
                            type="checkbox"
                            checked={selectedWorkerIds.includes(worker.id)}
                            onChange={() => toggleWorkerSelection(worker.id)}
                            aria-label={`Select ${worker.workerCode} for Send CV`}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-sky-700"
                          />
                          <span>Select</span>
                        </label>
                      )}
                      <WorkerExperienceBadge years={years} />
                      {showingArchived && <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">Archived</span>}
                      {badgeKeys.map(key => (
                        <span key={key} className={`inline-flex shrink-0 rounded-md px-2 py-0.5 font-semibold leading-tight ${['draft', 'contracted', 'flight'].includes(key) ? 'text-sm' : 'text-[11px]'} ${cardBadges[key].style}`}>{cardBadges[key].label}</span>
                      ))}
                    </div>
                  </div>
                  <h2 className="mt-0.5 break-words font-display text-base font-bold leading-snug text-slate-900">{worker.fullNameEn}</h2>
                  <p className="mt-0.5 text-xs font-medium leading-snug text-slate-600">{OCCUPATIONS[worker.occupationCode]?.en || worker.occupationCode || 'Profession not set'}</p>
                  {age != null && <p className="mt-1.5 font-mono-tabular text-xs leading-snug text-slate-600">{age} years</p>}
                  <div className="mt-2">
                    <p className="text-[11px] font-medium leading-none text-slate-400">Salary</p>
                    <p className="mt-0.5 font-mono-tabular text-sm font-semibold text-slate-900">
                      {worker.expectedSalarySar != null ? `SAR ${Number(worker.expectedSalarySar).toLocaleString()} / month` : 'Not set'}
                    </p>
                  </div>
                </div>
              </div>
              {worker.currentPlacementId ? (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-sky-100 bg-sky-50/70 px-3 py-2 text-xs">
                  <span title={stripLeft || undefined} className="min-w-0 truncate font-semibold text-sky-950">
                    {stripLeft}
                  </span>
                  <span className="shrink-0 whitespace-nowrap text-right">
                    {flightDate && <span className="block font-medium">Flight {formatDate(flightDate)}</span>}
                    {status === 'successful_contract' ? (
                      <span className="font-medium text-emerald-700">Completed</span>
                    ) : flightDate && worker.lifecycle ? (
                      <ContractCountdown
                        state={worker.lifecycle}
                        serverTime={data?.serverTime}
                        onExpired={() => setRevision(value => value + 1)}
                      />
                    ) : null}
                  </span>
                </div>
              ) : stripLeft ? (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <span className="min-w-0 truncate font-semibold text-slate-700">{stripLeft}</span>
                  <span className="shrink-0 whitespace-nowrap font-medium text-slate-500">Not Contracted</span>
                </div>
              ) : null}
            </div>
            <div className={`grid gap-2 border-t border-slate-100 bg-slate-50/50 px-3.5 py-2.5 ${!showingArchived && worker.status === 'PUBLISHED' ? 'grid-cols-3' : 'grid-cols-2'}`}>
              <Link to={`/agent/candidates/${worker.id}`} className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:text-sm">Open CV</Link>
              {!showingArchived && worker.status === 'PUBLISHED' && (
                <button
                  type="button"
                  onClick={() => setSendCvWorkerIds([worker.id])}
                  className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-center text-xs font-semibold text-emerald-800 hover:bg-emerald-100 sm:text-sm"
                >
                  <Send className="h-3.5 w-3.5 shrink-0" />
                  <span>Send CV</span>
                </button>
              )}
              <Link to={`/employee/workers/${worker.id}?tab=${showingArchived ? 'history' : 'profile'}`} className="whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-2 text-center text-xs font-semibold text-white hover:bg-slate-800 sm:text-sm">{showingArchived ? 'View History' : 'Edit'}</Link>
            </div>
          </article>;
        })}
      </div>}
      {!loading && !error && data?.workers.length === 0 && <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">No workers match this view.</div>}
      {data && data.total > 0 && <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500"><span>{(page - 1) * data.pageSize + 1}–{Math.min(page * data.pageSize, data.total)} of {data.total} workers</span>{data.total > data.pageSize && <div className="flex gap-2"><button disabled={page <= 1} onClick={() => filter({ page: String(page - 1) })} className="rounded-lg border border-slate-200 bg-white px-3 py-2 disabled:opacity-40">Previous</button><button disabled={page * data.pageSize >= data.total} onClick={() => filter({ page: String(page + 1) })} className="rounded-lg border border-slate-200 bg-white px-3 py-2 disabled:opacity-40">Next</button></div>}</div>}
      {selectedWorkerIds.length > 0 && (
        <div
          role="region"
          aria-label="Selected workers batch actions"
          className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-white shadow-lg"
        >
          <span className="font-mono-tabular text-xs font-bold text-white">
            {selectedWorkerIds.length} {selectedWorkerIds.length === 1 ? 'worker' : 'workers'} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedWorkerIds([])}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5" />
              <span>Clear</span>
            </button>
            <button
              type="button"
              onClick={() => setSendCvWorkerIds([...selectedWorkerIds])}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Send CV to Clients</span>
            </button>
          </div>
        </div>
      )}
    </div>
    {settings && <FollowupSettings onClose={() => setSettings(false)} />}
    {sendCvWorkerIds !== null && (
      <SendCvWhatsAppModal
        isOpen={true}
        onClose={() => setSendCvWorkerIds(null)}
        preselectedWorkerIds={sendCvWorkerIds}
      />
    )}
  </DashboardShell>;
}
