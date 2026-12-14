import { formatDate, formatDateTime } from '../../lib/date-format';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { WorkerMultiStepForm } from '../../components/forms/WorkerMultiStepForm';
import { WorkerVideo } from '../../components/common/WorkerVideo';
import { WorkerStatusPanel } from '../../components/contracts/WorkerStatusPanel';
import { lifecycleLabels } from '../../components/contracts/ContractLifecyclePanel';
import { useAuth } from '../../context/AuthContext';
import { hasEmployeePermission } from '../../lib/employee-permissions';
import { apiFetch } from '../../lib/api';
import { DOC_TYPES } from '../../lib/cv-dictionary';

const tabs = ['profile', 'history'] as const;
const eventLabels: Record<string, string> = { PROFILE_PUBLISHED: 'Profile published', PROFILE_UNPUBLISHED: 'Profile unpublished', CONTRACT_STARTED: 'Marked as Contacted', FLIGHT_RECORDED: 'Flight recorded', LEGACY_COUNTDOWN_RETIRED: 'Previous countdown retired', PASSPORT_SCAN_SAVED: 'Passport scan saved', CONTRACT_SUCCESSFUL: 'Successful contract', CONTRACT_RETURNED: 'Worker returned', report_problem: 'Problem reported', solve: 'Problem resolved', contact: 'Marked as Contacted', success: 'Successful contract', unsolved: 'Worker returned', add_note: 'Comment added', WORKER_UPDATED: 'Profile updated', WORKER_CREATED: 'Worker registered', WORKER_PHOTOS_UPDATED: 'Photos updated', WORKER_DOCUMENT_UPLOADED: 'Document uploaded', WORKER_DOCUMENT_DELETED: 'Document removed', WORKER_ARCHIVED: 'Worker archived', VISIBILITY_CHANGED: 'Publication status changed' };
export function WorkerWorkspacePage() {
  const { id } = useParams(); const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const canEdit = hasEmployeePermission(user, 'workers.edit');
  const canManageDocuments = hasEmployeePermission(user, 'documents.manage');
  const canExportCv = hasEmployeePermission(user, 'cv.export_send');
  const navigate = useNavigate();
  const requested = params.get('tab');
  const tab = requested === 'history' ? 'history' : 'profile';
  const [data, setData] = useState<any>(null); const [dirty, setDirty] = useState(false); const [profileRevision, setProfileRevision] = useState(0);
  const [error, setError] = useState(''); const [notice, setNotice] = useState(''); const [busy, setBusy] = useState(false); const [statusBusy, setStatusBusy] = useState(false);
  const saveInFlight = useRef(false);
  const actionQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const serialize = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = actionQueueRef.current.then(task, task);
    actionQueueRef.current = next.catch(() => {});
    return next;
  }, []);
  const anyBusy = busy || statusBusy;
  const loadSequence = useRef(0);
  const load = useCallback(async (signal?: AbortSignal) => {
    const sequence = ++loadSequence.current;
    const fresh = await apiFetch(`/api/worker-workspace/${id}`, { cache: 'no-store', signal });
    if (sequence === loadSequence.current) setData(fresh);
    return fresh;
  }, [id]);
  useEffect(() => { setData(null); setDirty(false); setProfileRevision(0); void load().catch(reason => setError(reason.message)); }, [id, load, user?.permissions]);
  useEffect(() => { const before = (event: BeforeUnloadEvent) => { if (dirty || anyBusy) { event.preventDefault(); event.returnValue = ''; } }; window.addEventListener('beforeunload', before); return () => window.removeEventListener('beforeunload', before); }, [dirty, anyBusy]);
  async function run(action: () => Promise<unknown>, options?: { resetProfileForm?: boolean }) {
    if (saveInFlight.current) return;
    saveInFlight.current = true;
    setBusy(true); setError(''); setNotice('');
    try {
      await serialize(async () => {
        await action();
        setNotice('Saved.');
        if (options?.resetProfileForm) setDirty(false);
        try {
          await load(AbortSignal.timeout(15_000));
        } catch {
          setError('Your changes were saved. Refresh the page to reload the latest worker details.');
          return;
        }
        if (options?.resetProfileForm) setProfileRevision(value => value + 1);
      });
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      saveInFlight.current = false;
      setBusy(false);
    }
  }
  const passportScan = data?.documents.find((document: { docType: string }) => document.docType === 'PASSPORT_SCAN');
  const passportScanEditor = canManageDocuments ? (
    <div className="space-y-3 border-t border-slate-100 pt-3">
      {passportScan && <a href={passportScan.filePath} target="_blank" rel="noreferrer"
        className="text-sm font-medium text-sky-700 underline">View current passport scan</a>}
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
        event.preventDefault();
        if (anyBusy || !canManageDocuments) return;
        const form = event.currentTarget;
        const body = new FormData(form);
        void run(async () => {
          await apiFetch(`/api/worker-workspace/${id}/passport-scan`, { method: 'PUT', body });
          form.reset();
        });
      }}>
        <label className="block space-y-1 text-sm font-medium text-slate-700">
          Passport scan
          <input name="file" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" required disabled={anyBusy}
            className="block w-full max-w-xs text-sm" />
        </label>
        <button type="submit" disabled={anyBusy}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">
          {passportScan ? 'Replace passport scan' : 'Upload passport scan'}
        </button>
      </form>
    </div>
  ) : null;
  const canDelete = user?.role === 'ADMIN' && data && !data.operations.archived;
  async function deleteWorker() {
    if (!canDelete || anyBusy) return;
    const confirmation = `Delete ${data.worker.fullNameEn}? The worker will be archived and removed from active lists. Their records will be kept.`;
    if (!window.confirm(dirty ? `${confirmation}\n\nUnsaved profile changes will be discarded.` : confirmation)) return;

    setBusy(true);
    setError('');
    setNotice('');
    try {
      await serialize(() => apiFetch(`/api/worker-workspace/${id}`, { method: 'DELETE' }));
      navigate('/employee/workers', { replace: true });
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const history = data?.history.filter((item: any) => !item.action.includes('APPROVAL') && item.action !== 'WORKER_CHANGE_STARTED') || [];
  const backToWorkers = user?.role === 'ADMIN' && data?.operations.archived ? '/employee/workers?view=archived' : '/employee/workers';
  return <DashboardShell title={data ? data.worker.fullNameEn : canEdit ? 'Edit worker' : 'Worker profile'} breadcrumb={canEdit ? 'Workers / Edit' : 'Workers / Profile'} primaryAction={<div className="flex flex-wrap gap-2">
    <Link to={backToWorkers} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">Back to Workers</Link>
    {canExportCv && <Link to={`/agent/candidates/${id}`} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">Open CV</Link>}
    {canDelete && <button type="button" onClick={() => void deleteWorker()} disabled={anyBusy} className="rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Delete worker</button>}
  </div>}>
    <nav aria-label="Worker sections" className="mb-5 flex gap-2 border-b border-slate-200">{tabs.map(item => <button key={item} type="button" disabled={anyBusy} aria-pressed={tab === item} onClick={() => { if (!dirty || window.confirm('Discard unsaved profile changes?')) { setDirty(false); setParams({ tab: item }); setNotice(''); setError(''); } }} className={`border-b-2 px-5 py-3 text-sm font-semibold capitalize ${tab === item ? 'border-sky-700 text-sky-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{item}</button>)}</nav>
    {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}{notice && <p role="status" className="mb-4 text-sm text-emerald-700">{notice}</p>}
    {!data ? (!error && <p role="status" className="p-8 text-sm text-slate-500">Loading worker…</p>) : <div className="space-y-5">
      {tab === 'profile' && (
        <>
          <WorkerStatusPanel workerId={id!} data={data} onChanged={load} disabled={busy} serialize={serialize} onBusyChange={setStatusBusy} />
          {data.operations.archived ? <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">This archived profile is read-only.</p> : <>
            <WorkerMultiStepForm key={`${id}:${profileRevision}`} readOnly={!canEdit} passportScan={canEdit ? passportScanEditor : null} saveOnly onDirtyChange={setDirty} initialWorker={data.worker} submitting={anyBusy} onSubmit={async (payload, photos) => { await run(async () => {
              const profile = JSON.stringify({ ...payload, heightCm: payload.heightCm ? Number(payload.heightCm) : null, weightKg: payload.weightKg ? Number(payload.weightKg) : null, expectedSalarySar: payload.expectedSalarySar ? Number(payload.expectedSalarySar) : null });
              let body: BodyInit = profile;
              if (photos.faceFile || photos.fullBodyFile) {
                const form = new FormData();
                form.set('profile', profile);
                if (photos.faceFile) form.set('facePhoto', photos.faceFile);
                if (photos.fullBodyFile) form.set('fullBodyPhoto', photos.fullBodyFile);
                body = form;
              }
              await apiFetch(`/api/workers/${id}`, { method: 'PUT', body });
            }, { resetProfileForm: true }); }} />
            {!canEdit && passportScanEditor && (
              <section aria-label="Passport scan" className="rounded-xl border border-slate-200 bg-white p-5">{passportScanEditor}</section>
            )}
            <details className="rounded-xl border border-slate-200 bg-white p-5"><summary className="cursor-pointer font-semibold text-slate-700">{canManageDocuments ? 'Documents and video' : 'Video'}</summary><div className="mt-5 space-y-5">
              {canManageDocuments && <>
              <p className="text-sm text-slate-500">Compliance documents are visible only to staff.</p>
              <form className="flex flex-wrap gap-3" onSubmit={event => { event.preventDefault(); const formEl = event.currentTarget; const body = new FormData(formEl); void run(async () => { await apiFetch(`/api/workers/${id}/documents`, { method: 'POST', body }); formEl.reset(); }); }}><select name="docType" aria-label="Document type" className="rounded-lg border border-slate-200 p-2 text-sm">{Object.entries(DOC_TYPES).filter(([key]) => key !== 'PASSPORT_SCAN').map(([key, label]) => <option key={key} value={key}>{label.en}</option>)}</select><input type="date" name="expiryDate" aria-label="Document expiry" className="max-w-full rounded-lg border border-slate-200 p-2 text-sm" /><input type="file" name="file" required aria-label="Choose document" className="max-w-full text-sm" /><button disabled={anyBusy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">Upload document</button></form>
              {data.documents.filter((document: { docType: string }) => document.docType !== 'PASSPORT_SCAN').map((document: any) => <div key={document.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-sm"><a href={document.filePath} target="_blank" rel="noreferrer" className="text-sky-700 underline">{document.fileName}</a><button disabled={anyBusy} onClick={() => void run(() => apiFetch(`/api/workers/${id}/documents/${document.id}`, { method: 'DELETE' }))} className="text-rose-700 disabled:opacity-50">Remove document</button></div>)}
              </>}
              <WorkerVideo workerId={id!} readOnly={!canEdit} />
            </div></details>
          </>}
        </>
      )}
      {tab === 'history' && <>
        {data.placements.length > 0 && <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-800">Contracts</h2><div className="mt-3 divide-y divide-slate-100">{data.placements.map((placement: any) => <div key={placement.id} className="py-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><p className="font-semibold text-slate-800">{placement.companyName}</p><span className="text-slate-500">{lifecycleLabels[placement.state.status as keyof typeof lifecycleLabels]}</span></div><p className="mt-1 text-slate-500">Selected {formatDate(placement.state.contactedAt || placement.placed_at)}{placement.state.flightDate && ` · Flight ${formatDate(placement.state.flightDate)}`}{placement.state.countdownDeadline && ` · Deadline ${formatDate(placement.state.countdownDeadline)}`}{placement.state.legacyCountdownDeadline && ` · Previous deadline ${formatDate(placement.state.legacyCountdownDeadline)}`}{placement.ended_at && ` · Ended ${formatDate(placement.ended_at)}`}</p>{placement.end_reason && <p className="mt-2 text-slate-600">{placement.end_reason}</p>}</div>)}</div></section>}
        <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-800">History</h2>{history.length === 0 && <p className="mt-3 text-sm text-slate-500">No status changes recorded yet.</p>}<ol className="mt-4 space-y-5 border-l border-slate-200 pl-5">{history.map((entry: any) => { const notes = entry.details?.notes || entry.details?.input?.notes || entry.details?.description; return <li key={entry.id} className="text-sm"><p className="font-semibold text-slate-800">{eventLabels[entry.action] || entry.action.replaceAll('_', ' ').toLowerCase()}</p><p className="mt-1 text-xs text-slate-400">{entry.actorName || (entry.actor_id ? 'Staff' : 'System')} · {formatDateTime(entry.occurred_at)}</p>{entry.details?.companyName && <p className="mt-2 text-slate-600">Hired by {entry.details.companyName}</p>}{notes && <p className="mt-2 whitespace-pre-wrap text-slate-600">{notes}</p>}</li>; })}</ol></section>
        {canManageDocuments && data.documentVersions?.length > 0 && <details className="rounded-xl border border-slate-200 bg-white p-5"><summary className="cursor-pointer text-sm font-semibold text-slate-600">Document history</summary>{data.documentVersions.map((version: any) => <p key={version.id} className="mt-3 text-sm"><a href={`/api/worker-workspace/${id}/document-versions/${version.id}`} target="_blank" rel="noreferrer" className="text-sky-700 underline">{version.document.file_name}</a><span className="ml-2 text-slate-400">Retired {formatDate(version.removed_at)}</span></p>)}</details>}
      </>}
    </div>}
  </DashboardShell>;
}
