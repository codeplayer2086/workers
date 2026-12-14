import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FileSpreadsheet, Search, UserPlus, UserRound } from 'lucide-react';
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PrivateImage } from '../../components/common/PrivateImage';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { useAuth } from '../../context/AuthContext';
import { apiFetch, getAuthToken } from '../../lib/api';
import { triggerBlobDownload } from '../../lib/private-file';

type LocalAgent = {
  id: string;
  fullName: string;
  phoneNumber: string;
  address: string | null;
  nidNumber: string | null;
  portraitPath: string | null;
};
type AgentResults = { agents: LocalAgent[]; total: number; pageSize: number };

const directoryPath = '/agent-list';
const apiPath = '/api/local-agents';
const fieldClass = 'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900';
const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50';
const secondaryClass = 'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50';
const panelClass = 'rounded-xl border border-slate-200 bg-white';

function Portrait({ src, large = false }: { src: string | null; large?: boolean }) {
  return (
    <div className={'flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 ' + (large ? 'h-28 w-24 sm:h-32 sm:w-28' : 'h-14 w-12')}>
      {src ? (
        <PrivateImage key={src} src={src} alt="Agent portrait" loading={large ? 'eager' : 'lazy'} className="h-full w-full object-cover object-top" />
      ) : (
        <UserRound role="img" aria-label="No portrait" className="h-6 w-6 text-slate-400" />
      )}
    </div>
  );
}

function LoadError({ message }: { message: string }) {
  return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{message}</p>;
}

function AgentDirectory() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [params, setParams] = useSearchParams();
  const search = params.get('search') || '';
  const page = Math.min(100000, Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1));
  const query = new URLSearchParams({ search, page: String(page) }).toString();
  const [searchInput, setSearchInput] = useState(search);
  const [result, setResult] = useState<AgentResults | null>(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError('');
    void apiFetch<AgentResults>(apiPath + '?' + query, { cache: 'no-store', signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
        if (page > lastPage) {
          setParams((previous) => {
            const next = new URLSearchParams(previous);
            if (lastPage > 1) next.set('page', String(lastPage));
            else next.delete('page');
            return next;
          }, { replace: true });
          return;
        }
        setResult(data);
      })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [query, revision, page, setParams]);

  function filter(changes: Record<string, string>) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('page');
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    });
  }

  async function handleExportExcel() {
    if (exporting) return;
    setExporting(true);
    setExportError('');
    try {
      const token = getAuthToken();
      const exportUrl = apiPath + '/export' + (search ? '?' + new URLSearchParams({ search }).toString() : '');
      const res = await fetch(exportUrl, {
        headers: {
          'X-Requested-With': 'portal',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null) as { error?: string } | null;
        throw new Error(body?.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') || '';
      const match = /filename="([^"]+)"/i.exec(disposition);
      triggerBlobDownload(blob, match?.[1] || 'agent-list.xlsx');
    } catch (reason) {
      setExportError(reason instanceof Error ? reason.message : 'Could not export the agent list.');
    } finally {
      setExporting(false);
    }
  }

  async function handleDeleteAgent(agent: LocalAgent) {
    if (!isAdmin || deletingId || !window.confirm(`Permanently delete ${agent.fullName} from the Agent List?`)) return;
    setDeletingId(agent.id);
    setDeleteError('');
    setNotice('');
    try {
      await apiFetch(apiPath + '/' + encodeURIComponent(agent.id), { method: 'DELETE' });
      setNotice(`Deleted ${agent.fullName}.`);
      setRevision((value) => value + 1);
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : 'Could not delete the agent.');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <DashboardShell title="Agent List" breadcrumb="Agent List" primaryAction={
      <div className="flex flex-wrap gap-2">
        {isAdmin && (
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            {exporting ? 'Exporting…' : 'Export Excel'}
          </button>
        )}
        <Link className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800" to={directoryPath + '/new'}>
          <UserPlus className="h-4 w-4" aria-hidden="true" />Add Agent
        </Link>
      </div>
    }>
      <div className="space-y-5">
        {exportError && <LoadError message={exportError} />}
        {deleteError && <LoadError message={deleteError} />}
        {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
        <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-3">
          <form className="relative min-w-0 flex-1 basis-full sm:basis-auto" onSubmit={(event) => {
            event.preventDefault();
            filter({ search: searchInput.trim() });
          }}>
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search agents by name, phone or NID"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search name, phone or NID…"
              maxLength={150}
              className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-20 text-sm"
            />
            <button type="submit" className="absolute right-2 top-2 rounded px-2 py-1 text-xs font-semibold text-sky-700">Search</button>
          </form>
          {search && (
            <button type="button" className="px-2 text-sm text-slate-500 underline" onClick={() => setParams({})}>
              Clear filters
            </button>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">
            {error}{' '}
            <button type="button" onClick={() => setRevision((value) => value + 1)} className="font-semibold underline">
              Retry
            </button>
          </p>
        )}

        {!result && !error ? (
          <p role="status" className="p-8 text-center text-sm text-slate-500">Loading agents…</p>
        ) : result && result.agents.length > 0 ? (
          <div className="grid gap-3.5 grid-cols-[repeat(auto-fill,minmax(265px,1fr))]">
            {result.agents.map((agent) => (
              <article key={agent.id} className="portal-panel flex flex-col justify-between overflow-hidden">
                <div className="flex flex-1 flex-col justify-between p-3.5">
                  <div className="flex items-start gap-3.5">
                    <div className="h-32 w-24 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                      {agent.portraitPath ? (
                        <PrivateImage key={agent.portraitPath} src={agent.portraitPath} alt={agent.fullName} loading="lazy" className="h-full w-full object-cover object-top" />
                      ) : (
                        <div className="flex h-full items-center justify-center px-1 text-center text-xs text-slate-400">No photo</div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-x-1.5 gap-y-1">
                        <p className="font-mono-tabular text-xs font-semibold leading-tight text-sky-700">Local Agent</p>
                      </div>
                      <h2 className="mt-0.5 break-words font-display text-base font-bold leading-snug text-slate-900">{agent.fullName}</h2>
                      <div className="mt-2">
                        <p className="text-[11px] font-medium leading-none text-slate-400">Phone</p>
                        <p className="mt-0.5 break-words font-mono-tabular text-sm font-semibold text-slate-900">{agent.phoneNumber}</p>
                      </div>
                      <div className="mt-2">
                        <p className="text-[11px] font-medium leading-none text-slate-400">NID</p>
                        <p className={`mt-0.5 break-words font-mono-tabular text-sm font-semibold ${agent.nidNumber ? 'text-slate-900' : 'text-slate-400'}`}>
                          {agent.nidNumber || 'Not set'}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 flex items-start justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <span className="text-[11px] font-medium text-slate-400">Address: </span>
                      <span className={`whitespace-pre-wrap break-words font-medium ${agent.address ? 'text-slate-700' : 'text-slate-400'}`}>
                        {agent.address || 'Not set'}
                      </span>
                    </div>
                  </div>
                </div>
                <div className={`grid gap-2 border-t border-slate-100 bg-slate-50/50 px-3.5 py-2.5 ${isAdmin ? 'grid-cols-[1.25fr_1fr_1fr]' : 'grid-cols-2'}`}>
                  <Link to={directoryPath + '/' + agent.id} className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-2 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:text-sm">View Profile</Link>
                  <Link to={directoryPath + '/' + agent.id + '/edit'} className="whitespace-nowrap rounded-lg bg-slate-900 px-2 py-2 text-center text-xs font-semibold text-white hover:bg-slate-800 sm:text-sm">Edit</Link>
                  {isAdmin && (
                    <button type="button" aria-label={`Delete ${agent.fullName}`} disabled={deletingId !== null}
                      onClick={() => void handleDeleteAgent(agent)}
                      className="rounded-lg border border-rose-200 bg-white px-2 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 sm:text-sm">
                      {deletingId === agent.id ? 'Deleting…' : 'Delete'}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : result ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
            {search ? 'No agents match your search.' : 'No agents to show.'}
          </div>
        ) : null}

        {result && result.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
            <span>{(page - 1) * result.pageSize + 1}–{Math.min(page * result.pageSize, result.total)} of {result.total} agents</span>
            {result.total > result.pageSize && (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => filter({ page: String(page - 1) })}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page * result.pageSize >= result.total}
                  onClick={() => filter({ page: String(page + 1) })}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </DashboardShell>
  );
}

function AgentForm({ agent }: { agent?: LocalAgent }) {
  const navigate = useNavigate();
  const id = useRef<string | null>(null);
  const saving = useRef(false);
  const [portrait, setPortrait] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const recordPath = agent ? directoryPath + '/' + agent.id : directoryPath;

  useEffect(() => {
    if (!portrait) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(portrait);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [portrait]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const body = new FormData(event.currentTarget);
    if (!portrait) body.delete('portrait');
    if (!agent) {
      id.current ??= crypto.randomUUID();
      body.set('id', id.current);
    }
    saving.current = true;
    setSubmitting(true);
    setError('');
    try {
      const { id: savedId } = await apiFetch<{ id: string }>(apiPath + (agent ? '/' + agent.id : ''), {
        method: agent ? 'PUT' : 'POST',
        body,
      });
      navigate(directoryPath + '/' + savedId, { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the agent.');
    } finally {
      saving.current = false;
      setSubmitting(false);
    }
  }

  return (
    <DashboardShell title={agent ? 'Edit Agent' : 'Add Agent'} breadcrumb="Agent List" primaryAction={
      <Link className={secondaryClass} to={recordPath}>{agent ? 'Back to Agent' : 'Back to Agent List'}</Link>
    }>
      <form onSubmit={save} className={panelClass + ' mx-auto max-w-3xl space-y-5 p-4 sm:p-6'}>
        {error && <LoadError message={error} />}
        <fieldset disabled={submitting} className="min-w-0 space-y-5">
          <div className="flex items-center gap-4">
            <Portrait src={preview || agent?.portraitPath || null} large />
            <label className="min-w-0 flex-1 space-y-1.5 text-sm font-medium text-slate-700">
              <span className="block">Passport-size portrait</span>
              <input name="portrait" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setPortrait(event.target.files?.[0] || null)} className="block w-full min-w-0 text-sm file:mr-2 file:rounded-md file:border-0 file:bg-slate-100 file:px-2 file:py-2" />
              <span className="block text-xs font-normal text-slate-500">JPG, PNG, or WebP up to 5 MB.</span>
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm font-medium text-slate-700">
              <span className="block">Full name</span>
              <input name="fullName" className={fieldClass} required maxLength={255} defaultValue={agent?.fullName} />
            </label>
            <label className="space-y-1.5 text-sm font-medium text-slate-700">
              <span className="block">Phone number</span>
              <input name="phoneNumber" type="tel" className={fieldClass} required maxLength={64} defaultValue={agent?.phoneNumber} />
            </label>
            <label className="space-y-1.5 text-sm font-medium text-slate-700">
              <span className="block">NID number</span>
              <input name="nidNumber" autoComplete="off" className={fieldClass} maxLength={64} defaultValue={agent?.nidNumber || ''} />
            </label>
            <label className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
              <span className="block">Address</span>
              <textarea name="address" rows={3} className={fieldClass} maxLength={1000} defaultValue={agent?.address || ''} />
            </label>
          </div>
        </fieldset>
        <div className="flex justify-end border-t border-slate-100 pt-4">
          <button className={buttonClass} type="submit" disabled={submitting}>{submitting ? 'Saving…' : 'Save Agent'}</button>
        </div>
      </form>
    </DashboardShell>
  );
}

function AgentRecord({ edit = false }: { edit?: boolean }) {
  const { id } = useParams();
  const [loadedAgent, setAgent] = useState<LocalAgent | null>(null);
  const [error, setError] = useState('');
  const agent = loadedAgent?.id === id ? loadedAgent : null;

  useEffect(() => {
    const controller = new AbortController();
    setAgent(null);
    setError('');
    void apiFetch<LocalAgent>(apiPath + '/' + encodeURIComponent(id || ''), { cache: 'no-store', signal: controller.signal })
      .then((record) => { if (!controller.signal.aborted) setAgent(record); })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [id, edit]);

  if (edit && agent) return <AgentForm key={id} agent={agent} />;

  return (
    <DashboardShell title={edit ? 'Edit Agent' : 'Agent Details'} breadcrumb="Agent List" primaryAction={
      <div className="flex flex-wrap gap-2">
        <Link className={secondaryClass} to={directoryPath}>Back to Agent List</Link>
        {agent && <Link className={buttonClass} to={directoryPath + '/' + id + '/edit'}>Edit Agent</Link>}
      </div>
    }>
      <div className="mx-auto max-w-3xl">
        {error ? <LoadError message={error} /> : !agent ? (
          <p role="status" className="p-4 text-sm text-slate-500">Loading agent…</p>
        ) : (
          <section className={panelClass + ' p-4 sm:p-6'}>
            <div className="flex flex-wrap items-center gap-4">
              <Portrait src={agent.portraitPath} large />
              <h2 className="min-w-0 break-words text-xl font-semibold text-slate-900">{agent.fullName}</h2>
            </div>
            <dl className="mt-5 grid gap-4 border-t border-slate-100 pt-4 text-sm sm:grid-cols-2">
              <div><dt className="text-slate-500">Phone number</dt><dd className="mt-1 break-words font-medium text-slate-900">{agent.phoneNumber}</dd></div>
              <div><dt className="text-slate-500">NID number</dt><dd className="mt-1 break-words font-medium text-slate-900">{agent.nidNumber || '—'}</dd></div>
              <div className="sm:col-span-2"><dt className="text-slate-500">Address</dt><dd className="mt-1 whitespace-pre-wrap break-words text-slate-900">{agent.address || '—'}</dd></div>
            </dl>
          </section>
        )}
      </div>
    </DashboardShell>
  );
}

export function AgentListPage() {
  return (
    <Routes>
      <Route index element={<AgentDirectory />} />
      <Route path="new" element={<AgentForm />} />
      <Route path=":id" element={<AgentRecord />} />
      <Route path=":id/edit" element={<AgentRecord edit />} />
      <Route path="*" element={<Navigate to={directoryPath} replace />} />
    </Routes>
  );
}
