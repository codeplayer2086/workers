import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Search, UserPlus, UserRound } from 'lucide-react';
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PrivateImage } from '../../components/common/PrivateImage';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { apiFetch } from '../../lib/api';

type AgentSummary = {
  id: string;
  fullName: string;
  phoneNumber: string;
  portraitPath: string | null;
};
type LocalAgent = AgentSummary & { address: string | null; nidNumber: string | null };
type AgentResults = { agents: AgentSummary[]; total: number; pageSize: number };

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
  const [params, setParams] = useSearchParams();
  const search = params.get('search') || '';
  const page = Math.min(100000, Math.max(1, Number.parseInt(params.get('page') || '1', 10) || 1));
  const query = new URLSearchParams({ search, page: String(page) }).toString();
  const [result, setResult] = useState<AgentResults | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    setError('');
    void apiFetch<AgentResults>(apiPath + '?' + query, { cache: 'no-store', signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult(data); })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [query]);

  const pageLink = (target: number) => directoryPath + '?' + new URLSearchParams({
    ...(search ? { search } : {}),
    page: String(target),
  });

  return (
    <DashboardShell title="Agent List" breadcrumb="Agent List" primaryAction={
      <Link className={buttonClass} to={directoryPath + '/new'}><UserPlus size={16} aria-hidden="true" />Add Agent</Link>
    }>
      <div className="mx-auto max-w-4xl space-y-4">
        <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => {
          event.preventDefault();
          const next = String(new FormData(event.currentTarget).get('search') || '').trim();
          setParams(next ? { search: next } : {});
        }}>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-3 text-slate-400" size={16} aria-hidden="true" />
            <input key={search} name="search" type="search" aria-label="Search agents by name or phone" placeholder="Search name or phone" defaultValue={search} maxLength={150} className={fieldClass + ' pl-9'} />
          </div>
          <button className={secondaryClass} type="submit">Search</button>
          {search && <Link className="text-sm font-medium text-slate-600 underline" to={directoryPath}>Clear</Link>}
        </form>
        {error && <LoadError message={error} />}
        {!result && !error && <p role="status" className="p-4 text-sm text-slate-500">Loading agents…</p>}
        {result && (
          <div className={panelClass}>
            {result.agents.length ? (
              <ul className="divide-y divide-slate-100">
                {result.agents.map((agent) => (
                  <li key={agent.id}>
                    <Link className="flex items-center gap-3 rounded-lg px-3 py-3 hover:bg-slate-50 sm:px-5" to={directoryPath + '/' + agent.id}>
                      <Portrait src={agent.portraitPath} />
                      <div className="min-w-0">
                        <p className="break-words font-semibold text-slate-900">{agent.fullName}</p>
                        <p className="mt-0.5 break-words text-sm text-slate-500">{agent.phoneNumber}</p>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="p-5 text-sm text-slate-500">{search ? 'No agents match your search.' : 'No agents to show.'}</p>}
          </div>
        )}
        {result && (page > 1 || result.total > result.pageSize) && (
          <nav aria-label="Agent list pages" className="flex flex-wrap items-center justify-end gap-2">
            {page > 1 && <Link className={secondaryClass} to={pageLink(page - 1)}>Previous</Link>}
            {page * result.pageSize < result.total && <Link className={secondaryClass} to={pageLink(page + 1)}>Next</Link>}
          </nav>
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
