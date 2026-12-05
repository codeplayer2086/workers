import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { WorkerMultiStepForm } from '../../components/forms/WorkerMultiStepForm';
import { WorkerVideo } from '../../components/common/WorkerVideo';
import { WorkerStatusPanel } from '../../components/contracts/WorkerStatusPanel';
import { lifecycleLabels } from '../../components/contracts/ContractLifecyclePanel';
import { apiFetch } from '../../lib/api';
import { DOC_TYPES } from '../../lib/cv-dictionary';

const tabs = ['profile', 'status', 'history'] as const;
const eventLabels: Record<string, string> = { PROFILE_PUBLISHED: 'Profile published', PROFILE_UNPUBLISHED: 'Profile unpublished', CONTRACT_STARTED: 'Marked as contacted', CONTRACT_SUCCESSFUL: 'Successful contract', CONTRACT_RETURNED: 'Worker returned', report_problem: 'Problem reported', solve: 'Problem resolved · marked as contacted', contact: 'Marked as contacted', success: 'Successful contract', unsolved: 'Worker returned', add_note: 'Comment added', WORKER_UPDATED: 'Profile updated', WORKER_CREATED: 'Worker registered', WORKER_PHOTOS_UPDATED: 'Photos updated', WORKER_DOCUMENT_UPLOADED: 'Document uploaded', WORKER_DOCUMENT_DELETED: 'Document removed', VISIBILITY_CHANGED: 'Publication status changed' };
const date = (value: string | null) => value ? new Date(value).toLocaleDateString() : '—';
export function WorkerWorkspacePage() {
  const { id } = useParams(); const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab = tabs.includes(requested as typeof tabs[number]) ? requested! : ['overview','placements'].includes(requested || '') ? 'status' : 'profile';
  const [data, setData] = useState<any>(null); const [dirty, setDirty] = useState(false);
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { setData(await apiFetch(`/api/worker-workspace/${id}`, { cache: 'no-store' })); }, [id]);
  useEffect(() => { setData(null); void load().catch(reason => setError(reason.message)); }, [load]);
  useEffect(() => { const before = (event: BeforeUnloadEvent) => { if (dirty || busy) { event.preventDefault(); event.returnValue = ''; } }; window.addEventListener('beforeunload', before); return () => window.removeEventListener('beforeunload', before); }, [dirty, busy]);
  async function run(action: () => Promise<unknown>) { setBusy(true); setError(''); setNotice(''); try { await action(); await load(); setNotice('Saved.'); } catch (reason) { setError((reason as Error).message); } finally { setBusy(false); } }
  const history = data?.history.filter((item: any) => !item.action.includes('APPROVAL') && item.action !== 'WORKER_CHANGE_STARTED') || [];
  return <DashboardShell title={data ? data.worker.fullNameEn : 'Edit worker'} breadcrumb="Workers / Edit" primaryAction={<div className="flex flex-wrap gap-2"><Link to="/employee/workers" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">Back to Workers</Link><Link to={`/agent/candidates/${id}`} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">View Profile</Link></div>}>
    <nav aria-label="Worker sections" className="mb-5 flex gap-2 border-b border-slate-200">{tabs.map(item => <button key={item} type="button" disabled={busy} aria-pressed={tab === item} onClick={() => { if (!dirty || window.confirm('Discard unsaved profile changes?')) { setDirty(false); setParams({ tab: item }); setNotice(''); setError(''); } }} className={`border-b-2 px-5 py-3 text-sm font-semibold capitalize ${tab === item ? 'border-sky-700 text-sky-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{item}</button>)}</nav>
    {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}{notice && <p role="status" className="mb-4 text-sm text-emerald-700">{notice}</p>}
    {!data ? <p role="status" className="p-8 text-sm text-slate-500">Loading worker…</p> : <div className="space-y-5">
      {tab === 'profile' && (data.operations.archived ? <p className="rounded-xl border border-slate-200 bg-white p-5">This archived profile is read-only.</p> : <>
        <WorkerMultiStepForm key={data.worker.updatedAt} saveOnly onDirtyChange={setDirty} initialWorker={data.worker} submitting={busy} onSubmit={async (payload, photos) => { await run(async () => {
          if (photos.faceFile || photos.fullBodyFile) { const body = new FormData(); if (photos.faceFile) body.append('facePhoto', photos.faceFile); if (photos.fullBodyFile) body.append('fullBodyPhoto', photos.fullBodyFile); await apiFetch(`/api/workers/${id}/photos`, { method: 'POST', body }); }
          await apiFetch(`/api/workers/${id}`, { method: 'PUT', body: JSON.stringify({ ...payload, heightCm: payload.heightCm ? Number(payload.heightCm) : null, weightKg: payload.weightKg ? Number(payload.weightKg) : null, expectedSalarySar: payload.expectedSalarySar ? Number(payload.expectedSalarySar) : null }) });
          setDirty(false);
          // Published available profiles update directly; no review request is introduced.
          if (data.operations.published && !data.operations.current_placement_id) { const fresh = await apiFetch<any>(`/api/worker-workspace/${id}`, { cache: 'no-store' }); if (!fresh.missingItems.length) await apiFetch(`/api/worker-workspace/${id}/status`, { method: 'POST', body: JSON.stringify({ action: 'publish', requestId: crypto.randomUUID(), expectedVersion: fresh.operations.version }) }); }
        }); }} />
        <details className="rounded-xl border border-slate-200 bg-white p-5"><summary className="cursor-pointer font-semibold text-slate-700">Documents and video</summary><div className="mt-5 space-y-5">
          <p className="text-sm text-slate-500">Compliance documents are visible only to staff.</p>
          <form className="flex flex-wrap gap-3" onSubmit={event => { event.preventDefault(); const body = new FormData(event.currentTarget); void run(() => apiFetch(`/api/workers/${id}/documents`, { method: 'POST', body })); }}><select name="docType" aria-label="Document type" className="rounded-lg border border-slate-200 p-2 text-sm">{Object.entries(DOC_TYPES).map(([key, label]) => <option key={key} value={key}>{label.en}</option>)}</select><input type="date" name="expiryDate" aria-label="Document expiry" className="max-w-full rounded-lg border border-slate-200 p-2 text-sm" /><input type="file" name="file" required aria-label="Choose document" className="max-w-full text-sm" /><button disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">Upload document</button></form>
          {data.documents.map((document: any) => <div key={document.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-sm"><a href={document.filePath} target="_blank" rel="noreferrer" className="text-sky-700 underline">{document.fileName}</a><button disabled={busy} onClick={() => void run(() => apiFetch(`/api/workers/${id}/documents/${document.id}`, { method: 'DELETE' }))} className="text-rose-700">Remove document</button></div>)}
          <WorkerVideo workerId={id!} />
        </div></details>
        <Link to={`/cash-flow?workerId=${id}`} className="inline-block text-sm text-sky-700 underline">Worker cash flow</Link>
      </>)}
      {tab === 'status' && <WorkerStatusPanel workerId={id!} data={data} onChanged={load} />}
      {tab === 'history' && <>
        {data.placements.length > 0 && <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-800">Contracts</h2><div className="mt-3 divide-y divide-slate-100">{data.placements.map((placement: any) => <div key={placement.id} className="py-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><p className="font-semibold text-slate-800">{placement.companyName}</p><span className="text-slate-500">{lifecycleLabels[placement.state.status as keyof typeof lifecycleLabels]}</span></div><p className="mt-1 text-slate-500">Selected {date(placement.state.contactedAt || placement.placed_at)} · Deadline {date(placement.state.countdownDeadline)}{placement.ended_at && ` · Ended ${date(placement.ended_at)}`}</p>{placement.end_reason && <p className="mt-2 text-slate-600">{placement.end_reason}</p>}</div>)}</div></section>}
        <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-800">History</h2>{history.length === 0 && <p className="mt-3 text-sm text-slate-500">No status changes recorded yet.</p>}<ol className="mt-4 space-y-5 border-l border-slate-200 pl-5">{history.map((entry: any) => { const notes = entry.details?.notes || entry.details?.input?.notes || entry.details?.description; return <li key={entry.id} className="text-sm"><p className="font-semibold text-slate-800">{eventLabels[entry.action] || entry.action.replaceAll('_', ' ').toLowerCase()}</p><p className="mt-1 text-xs text-slate-400">{entry.actorName || (entry.actor_id ? 'Staff' : 'System')} · {new Date(entry.occurred_at).toLocaleString()}</p>{entry.details?.companyName && <p className="mt-2 text-slate-600">Hired by {entry.details.companyName}</p>}{notes && <p className="mt-2 whitespace-pre-wrap text-slate-600">{notes}</p>}</li>; })}</ol></section>
        {data.documentVersions?.length > 0 && <details className="rounded-xl border border-slate-200 bg-white p-5"><summary className="cursor-pointer text-sm font-semibold text-slate-600">Document history</summary>{data.documentVersions.map((version: any) => <p key={version.id} className="mt-3 text-sm"><a href={`/api/worker-workspace/${id}/document-versions/${version.id}`} target="_blank" rel="noreferrer" className="text-sky-700 underline">{version.document.file_name}</a><span className="ml-2 text-slate-400">Retired {date(version.removed_at)}</span></p>)}</details>}
      </>}
    </div>}
  </DashboardShell>;
}
