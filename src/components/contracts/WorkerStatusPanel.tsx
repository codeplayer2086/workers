import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { ContractCountdown, lifecycleLabels } from './ContractLifecyclePanel';
import { emptyLifecycle } from '../../lib/worker-directory-lifecycle';
import type { Company } from '../../types/portal';

export function WorkerStatusPanel({ workerId, data, onChanged }: { workerId: string; data: any; onChanged: () => Promise<void> }) {
  const current = data.placements.find((placement: any) => placement.id === data.operations.current_placement_id);
  const last = data.placements[0];
  const state = current?.state || (last?.state.status === 'return' ? last.state : emptyLifecycle());
  const published = !!data.operations.published;
  const [form, setForm] = useState<'contact' | 'report_problem' | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [days, setDays] = useState<number | null>(null);
  const [companyError, setCompanyError] = useState('');
  const [customDeadline, setCustomDeadline] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => { void apiFetch<{durationDays:number}>('/api/contracts/settings', { cache: 'no-store' }).then(settings => setDays(settings.durationDays)).catch(() => {}); }, []);
  useEffect(() => {
    if (form !== 'contact') return;
    let active = true; setCompanyError('');
    void apiFetch<Company[]>('/api/admin/companies', { cache: 'no-store' }).then(result => { if (active) setCompanies(result.filter(company => company.isActive)); }).catch(reason => { if (active) setCompanyError(reason.message); });
    return () => { active = false; };
  }, [form]);
  useEffect(() => {
    if (!current || !['contacted','problematic_contract'].includes(state.status)) return;
    const timer = setInterval(() => { void onChanged().catch(() => {}); }, 15000);
    return () => clearInterval(timer);
  }, [current?.id, state.status, onChanged]);
  async function act(action: string, extra: Record<string, unknown> = {}) {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await apiFetch(`/api/worker-workspace/${workerId}/status`, { method: 'POST', body: JSON.stringify({ action, requestId: crypto.randomUUID(), expectedVersion: data.operations.version, ...extra }) });
      await onChanged(); setForm(null); setComment(''); setCustomDeadline(false);
      setMessage(({ publish: 'Published. Companies can now view this worker.', unpublish: 'Unpublished.', contact: 'Hiring company and countdown saved.', report_problem: 'Problem reported.', solve: 'Problem resolved. The original contract dates are preserved.', return: 'Worker returned. The countdown has stopped.' } as Record<string,string>)[action]);
    } catch (reason) { setError((reason as Error).message); await onChanged().catch(() => {}); if ((reason as Error).message.includes('Refresh')) setForm(null); }
    finally { setBusy(false); }
  }
  const problem = data.history.find((entry: any) => entry.placement_id === current?.id && entry.action === 'report_problem');
  const date = (value: string | null) => value ? new Date(value).toLocaleDateString() : '—';
  return <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold text-slate-900">Worker status</h2><p className="mt-1 text-sm text-slate-500">{current ? lifecycleLabels[state.status as keyof typeof lifecycleLabels] : published ? 'Published · available to companies' : state.status === 'return' ? 'Returned · unpublished' : 'Unpublished'}</p></div>{current && <span className="rounded-lg bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800">{current.companyName}</span>}</div>
    {current && <div className="grid gap-4 rounded-lg bg-slate-50 p-4 text-sm sm:grid-cols-3"><div><p className="text-xs text-slate-400">Selection date</p><p className="mt-1 font-medium">{date(state.contactedAt)}</p></div><div><p className="text-xs text-slate-400">Deadline</p><p className="mt-1 font-medium">{date(state.countdownDeadline)}</p></div><div><p className="text-xs text-slate-400">{state.status === 'successful_contract' ? 'Completed' : 'Countdown'}</p><p className="mt-1 font-medium">{state.status === 'successful_contract' ? date(state.completedAt) : <ContractCountdown state={state} />}</p></div></div>}
    {state.status === 'successful_contract' && current && <p className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">Successful contract. This worker remains hired by {current.companyName}.</p>}
    {!current && data.missingItems.length > 0 && !published && <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900"><p className="font-medium">Complete these details in Profile before publishing:</p><ul className="mt-2 list-inside list-disc space-y-1">{data.missingItems.map((item: string) => <li key={item}>{item}</li>)}</ul></div>}
    {current && state.status === 'problematic_contract' && <div className="rounded-lg border border-amber-100 bg-amber-50 p-4"><p className="text-sm font-semibold text-amber-900">Reported problem</p><p className="mt-2 whitespace-pre-wrap text-sm text-amber-900">{problem?.details?.notes || problem?.details?.input?.notes || 'See History for the reported problem.'}</p><p className="mt-3 text-xs text-amber-700">The original countdown continues. Resolve the problem to mark the worker as contacted again, or mark the worker as returned.</p><label className="mt-4 block text-sm text-slate-600">Comment (optional)<textarea aria-label="Resolution or return comment" value={comment} onChange={event => setComment(event.target.value)} maxLength={10000} rows={2} className="mt-2 block w-full rounded-lg border border-slate-200 bg-white p-3" /></label></div>}
    {!form && !data.operations.archived && <div className="flex flex-wrap gap-3">
      {!current && !published && <button type="button" disabled={busy || data.missingItems.length > 0} onClick={() => void act('publish')} className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Saving…' : 'Publish'}</button>}
      {!current && published && <><button type="button" disabled={busy} onClick={() => void act('unpublish')} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600">Unpublish</button><button type="button" disabled={busy} onClick={() => setForm('contact')} className="rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white">Mark as Contacted</button></>}
      {current && state.status === 'pending_contact' && <button type="button" disabled={busy} onClick={() => setForm('contact')} className="rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white">Mark as Contacted</button>}
      {current && state.status === 'contacted' && <button type="button" disabled={busy} onClick={() => setForm('report_problem')} className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-900">Report a Problem</button>}
      {current && state.status === 'problematic_contract' && <><button type="button" disabled={busy} onClick={() => void act('solve', { notes: comment })} className="rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white">Mark as Contacted</button><button type="button" disabled={busy} onClick={() => void act('return', { notes: comment })} className="rounded-lg border border-rose-200 bg-rose-50 px-5 py-2.5 text-sm font-semibold text-rose-800">Returned</button></>}
    </div>}
    {form && <form onSubmit={event => {
      event.preventDefault(); const values = new FormData(event.currentTarget);
      if (form === 'report_problem') { void act(form, { notes: String(values.get('notes') || '') }); return; }
      const selection = String(values.get('selectionDate') || ''); const deadline = String(values.get('deadline') || '');
      void act('contact', { companyId: current?.company_id || values.get('companyId'), ...(selection ? { contactedAt: new Date(selection + 'T00:00:00').toISOString() } : {}), ...(deadline ? { countdownDeadline: new Date(deadline + 'T23:59:59.999').toISOString() } : {}) });
    }} className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <h3 className="font-semibold text-slate-800">{form === 'contact' ? 'Mark as Contacted' : 'Report a Problem'}</h3>
      {form === 'contact' ? <>
        {current ? <p className="text-sm text-slate-600">Hiring company: <strong>{current.companyName}</strong></p> : <label className="block text-sm text-slate-600">Hiring company<select required name="companyId" aria-label="Hiring company" className="mt-2 block w-full rounded-lg border border-slate-200 bg-white p-3"><option value="">Select company</option>{companies.map(company => <option key={company.id} value={company.id}>{company.nameEn}</option>)}</select></label>}
        {companyError && <p role="alert" className="text-sm text-red-700">{companyError}</p>}
        <label className="block text-sm text-slate-600">Selection date (optional)<input type="date" name="selectionDate" aria-label="Selection date" max={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)} className="mt-2 block w-full rounded-lg border border-slate-200 bg-white p-3" /><span className="mt-1 block text-xs text-slate-400">Leave blank to use today.</span></label>
        <p className="text-sm text-slate-500">{days != null ? `The countdown is ${days} days from the selection date.` : 'The countdown uses the duration set by an admin.'}</p>
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={customDeadline} onChange={event => setCustomDeadline(event.target.checked)} />Set a custom deadline</label>
        {customDeadline && <label className="block text-sm text-slate-600">Custom deadline<input type="date" name="deadline" aria-label="Custom deadline" className="mt-2 block w-full rounded-lg border border-slate-200 bg-white p-3" /></label>}
      </> : <label className="block text-sm text-slate-600">Describe the problem<textarea required name="notes" aria-label="Problem description" rows={4} maxLength={10000} className="mt-2 block w-full rounded-lg border border-slate-200 bg-white p-3" /></label>}
      <div className="flex flex-wrap gap-3"><button disabled={busy || !!companyError} className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Saving…' : form === 'contact' ? 'Confirm' : 'Report problem'}</button><button type="button" disabled={busy} onClick={() => { setForm(null); setError(''); setCustomDeadline(false); }} className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-600">Cancel</button></div>
    </form>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
  </section>;
}
