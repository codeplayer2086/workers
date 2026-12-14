import { formatDate, formatDateTime } from '../../lib/date-format';
import { Link } from 'react-router-dom';
import type { Company } from '../../types/portal';
import { useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { countdown, formatCountdownRemaining, type LifecycleAction, type LifecycleState, type LifecycleStatus } from '../../lib/contract-lifecycle';
export const lifecycleLabels = {pending_contact:'Not contacted',contacted:'Contacted',flight:'Flight',successful_contract:'Successful Contract',problematic_contract:'Problem',return:'Returned'};
export function ContractCountdown({
  state,
  serverTime,
  onExpired,
}: {
  state: Pick<LifecycleState, 'countdownDeadline' | 'stoppedAt' | 'flightDate'> & { status?: LifecycleStatus };
  serverTime?: string | null;
  onExpired?: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  const clockOffset = useMemo(() => {
    if (!serverTime) return 0;
    const parsed = Date.parse(serverTime);
    return Number.isFinite(parsed) ? parsed - Date.now() : 0;
  }, [serverTime]);
  const effectiveNow = now + clockOffset;
  const value = countdown(state, effectiveNow);
  const scheduled = !!state.flightDate && !state.stoppedAt && Date.parse(state.flightDate) > effectiveNow;
  const lastExpiredNotifyRef = useRef<{ deadline: string | null; at: number }>({ deadline: null, at: 0 });
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;

  useEffect(() => {
    if ((!value.started && !scheduled) || value.stopped) return;
    const intervalMs = value.remainingMs > 0 && value.remainingMs < 3600000 ? 15000 : 30000;
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    let edgeTimer: ReturnType<typeof setTimeout> | undefined;
    if (value.remainingMs > 0 && value.remainingMs <= 60000) {
      edgeTimer = setTimeout(() => setNow(Date.now()), value.remainingMs + 50);
    }
    return () => {
      clearInterval(timer);
      if (edgeTimer) clearTimeout(edgeTimer);
    };
  }, [scheduled, value.started, value.stopped, value.remainingMs > 0 && value.remainingMs < 3600000, value.remainingMs > 0 && value.remainingMs <= 60000, state.countdownDeadline]);

  useEffect(() => {
    if (!value.started || value.stopped || !value.expired || state.status !== 'flight' || !onExpiredRef.current) return;
    const currentTime = Date.now();
    const last = lastExpiredNotifyRef.current;
    if (last.deadline === state.countdownDeadline && currentTime - last.at < 10000) return;
    lastExpiredNotifyRef.current = { deadline: state.countdownDeadline, at: currentTime };
    onExpiredRef.current();
  }, [value.started, value.stopped, value.expired, state.status, state.countdownDeadline, effectiveNow]);

  if (scheduled) return <span className="font-medium text-sky-800">Starts {formatDate(state.flightDate)}</span>;
  if (!value.started) return <span>Not started</span>;
  if (value.stopped) {
    const daysLeft = Math.ceil(value.remainingMs / 86400000);
    return <span>Stopped · {value.expired ? 'expired at closure' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} remained at closure`}</span>;
  }
  if (value.expired) {
    if (state.status === 'flight') {
      return <span className="font-medium text-emerald-700">Completing…</span>;
    }
    return <span className="font-semibold text-red-700">Expired</span>;
  }
  return <span className="font-medium text-sky-800">{formatCountdownRemaining(value.remainingMs)}</span>;
}
export interface ProblemRecord {id:string;description:string;supporting_notes:string|null;reported_at:string;reportedBy:string;decision:string|null;resolution_notes:string|null;resolved_at:string|null;resolvedBy:string|null}
interface Event {id:string;previous_status?:string;new_status:string;action:string;occurred_at:string;notes?:string;actorName?:string}
interface Detail {hiringCompany:{id:string|null;name:string|null};lifecycle:LifecycleState;problems:ProblemRecord[];history:Event[]}
const actions: Record<LifecycleAction,string>={contact:'Mark Contacted',flight:'Mark as Flight',success:'Mark Successful Contract',report_problem:'Report Problem',add_note:'Add Resolution Notes',solve:'Mark as Solved',unsolved:'Mark as Unsolved',assign_company:'Set Hiring Company'};
export function ContractLifecyclePanel({workerId,onChanged,initialAction,onBusyChange}:{workerId:string;onChanged?:()=>void;initialAction?:LifecycleAction;onBusyChange?:(busy:boolean)=>void}) {
  const [data,setData]=useState<Detail|null>(null);
  const [error,setError]=useState(''); const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(true);
  useEffect(()=>{onBusyChange?.(busy);},[busy,onBusyChange]);
  const [action,setAction]=useState<LifecycleAction|null>(initialAction||null);
  const [companies,setCompanies]=useState<Company[]>([]);
  const [companyId,setCompanyId]=useState('');
  const [companyError,setCompanyError]=useState('');
  useEffect(()=>{if(action==='contact'||action==='assign_company')void apiFetch<Company[]>('/api/admin/companies',{cache:'no-store'}).then(setCompanies).catch(e=>setCompanyError(e.message));},[action]);
  const [customDates,setCustomDates]=useState(false);
  const [contactDate,setContactDate]=useState('');
  const [deadlineDate,setDeadlineDate]=useState('');
  const [notes,setNotes]=useState(''); const [supporting,setSupporting]=useState(''); const [confirm,setConfirm]=useState(false);
  async function load(){try{const detail=await apiFetch<Detail>(`/api/workers/${workerId}/lifecycle`,{cache:'no-store'});setData(detail);setCompanyId(detail.hiringCompany.id||'');}catch(e){setError((e as Error).message);}finally{setLoading(false);}}
  useEffect(()=>{void load();},[workerId]);
  async function submit(){
    if(!data||!action||busy)return;
    if(['success','unsolved','assign_company'].includes(action)){setError('Use the worker Overview approval workflow for this decision.');return;}setBusy(true);setError('');setMessage('');
    try{await apiFetch(`/api/workers/${workerId}/lifecycle`,{method:'POST',body:JSON.stringify({action,notes,supportingNotes:supporting,...(['contact','assign_company'].includes(action)?{contractedCompanyId:companyId}:{}),...(action==='contact'&&customDates?{...(contactDate?{contactedAt:new Date(contactDate).toISOString()}:{}),...(deadlineDate?{countdownDeadline:new Date(deadlineDate).toISOString()}:{} )}:{}),expectedVersion:data.lifecycle.version,requestId:crypto.randomUUID()})});setMessage(`${actions[action]} saved.`);setAction(null);setNotes('');setSupporting('');setConfirm(false);await load();onChanged?.();}
    catch(e){setError((e as Error).message);await load();setConfirm(false);}finally{setBusy(false);}
  }
  const start=(next:LifecycleAction)=>{setAction(next);setCustomDates(false);setContactDate('');setDeadlineDate('');setNotes('');setSupporting('');setConfirm(false);setError('');setMessage('');};
  if(loading)return <p role="status">Loading contract lifecycle…</p>;
  if(!data)return <p role="alert" className="text-red-700">{error}</p>;
  const state=data.lifecycle;
  const available:LifecycleAction[]=!data.hiringCompany.id?[]:state.status==='pending_contact'?['contact']:state.status==='flight'?['report_problem']:state.status==='problematic_contract'?['add_note','solve']:[];
  const requiresNotes=action&&['report_problem','add_note','solve','unsolved'].includes(action);
  return <section className="space-y-5 rounded-xl border border-slate-300 bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Contract lifecycle</h2><span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-sm font-semibold">{lifecycleLabels[state.status]}</span></div>
    <p className="text-sm"><span className="text-slate-500">Hiring company: </span><strong>{data.hiringCompany.name||'Not assigned'}</strong></p>
    <dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-slate-500">Original contact date</dt><dd>{formatDateTime(state.contactedAt)}</dd></div><div><dt className="text-slate-500">Original deadline</dt><dd>{formatDateTime(state.countdownDeadline)}</dd></div><div><dt className="text-slate-500">Countdown</dt><dd><ContractCountdown state={state} onExpired={() => void load()}/></dd></div>{state.stoppedAt&&<div><dt className="text-slate-500">Closed</dt><dd>{formatDateTime(state.stoppedAt)}</dd></div>}</dl>
    {!action&&<div className="flex flex-wrap gap-2">{available.map(a=><button key={a} type="button" disabled={busy} onClick={()=>start(a)} className={`rounded-lg border px-3 py-2 text-sm font-medium ${a==='unsolved'?'border-red-300 text-red-700':'border-slate-300 text-slate-800'}`}>{actions[a]}</button>)}</div>}
    {!data.hiringCompany.id&&<p className="text-sm">A company placement must be approved before contact starts. <Link className="text-sky-800 underline" to={`/employee/workers/${workerId}?tab=overview&request=place`}>Request placement</Link></p>}
    {['contacted','problematic_contract','successful_contract'].includes(state.status)&&<Link className="inline-block rounded-lg border border-slate-300 px-3 py-2 text-sm" to={`/employee/workers/${workerId}?tab=overview&request=${state.status==='contacted'?'success':state.status==='problematic_contract'?'return':'release'}`}>Request {state.status==='contacted'?'successful follow-up':state.status==='problematic_contract'?'return':'placement release'} approval</Link>}
    {message&&<p role="status" className="text-sm text-emerald-700">{message}</p>}{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {action&&<div role="dialog" aria-modal="false" aria-label={actions[action]} className="space-y-3 rounded-xl border-2 border-slate-300 bg-slate-50 p-4"><h3 className="font-semibold">{actions[action]}</h3><form onSubmit={e=>{e.preventDefault();if(action==='add_note'||action==='contact')void submit();else setConfirm(true);}}>
      {action==='assign_company'&&<div className="mb-4"><label className="block text-sm font-medium">Hiring company *<select required value={companyId} onChange={e=>{setCompanyId(e.target.value);setConfirm(false);}} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-3"><option value="">Select hiring company</option>{companies.filter(c=>c.isActive).map(c=><option key={c.id} value={c.id}>{c.nameEn}</option>)}</select></label>{companyError&&<p role="alert" className="text-sm text-red-700">{companyError}</p>}{!companyError&&companies.length===0&&<p className="text-xs text-slate-500">No companies loaded. An admin can add companies under Companies &amp; CV.</p>}</div>}
      {action==='contact'&&<fieldset className="mb-4 space-y-3"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={customDates} onChange={e=>{setCustomDates(e.target.checked);setConfirm(false);}}/>Set custom contact date and deadline (optional)</label><p className="text-xs text-slate-500">Without custom dates, contact starts now and the deadline uses the configured follow-up duration.</p>{customDates&&<div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Contact date and time<input type="datetime-local" value={contactDate} onChange={e=>{setContactDate(e.target.value);setConfirm(false);}} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2"/><span className="text-xs text-slate-500">Leave blank to use the current server time.</span></label><label className="text-sm">Countdown deadline<input type="datetime-local" value={deadlineDate} onChange={e=>{setDeadlineDate(e.target.value);setConfirm(false);}} className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2"/><span className="text-xs text-slate-500">Leave blank to use the configured duration after contact.</span></label><p className="text-xs text-slate-500 sm:col-span-2">Times use your device timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Past deadlines are allowed and will display as expired.</p></div>}</fieldset>}
      {(requiresNotes||action==='success')&&<label className="block text-sm">{action==='report_problem'?'Problem description':requiresNotes?'Resolution notes':'Notes (optional)'}{requiresNotes?' *':''}<textarea required={!!requiresNotes} maxLength={10000} value={notes} onChange={e=>{setNotes(e.target.value);setConfirm(false);}} className="mt-1 block w-full rounded-lg border border-slate-300 p-3" rows={3}/></label>}
      {action==='report_problem'&&<label className="mt-3 block text-sm">Supporting notes (optional)<textarea maxLength={10000} value={supporting} onChange={e=>setSupporting(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 p-3"/></label>}
      {confirm?<div role="alertdialog" aria-label="Confirm lifecycle decision" className="mt-4 space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4"><p className="text-sm">Confirm “{actions[action]}”? {action==='solve'?'The original contact date and deadline will remain unchanged.':action==='unsolved'?'This closes the workflow and moves the worker to Return.':action==='success'?'This completes the workflow and stops the countdown.':action==='assign_company'?'Only the hiring company will change. Original contact dates and deadline remain unchanged.':action==='report_problem'?'The original countdown continues without interruption.':'The countdown will use the selected contact date and deadline, or the default server time and configured duration.'}</p>{(action==='contact'||action==='assign_company')&&<p className="text-sm">Hiring company: {companies.find(c=>c.id===companyId)?.nameEn||'Not selected'}</p>}{action==='contact'&&customDates&&<p className="text-sm">Contact: {contactDate?formatDateTime(new Date(contactDate).toISOString()):'Current server time'}<br/>Deadline: {deadlineDate?formatDateTime(new Date(deadlineDate).toISOString()):'Configured duration after contact'}</p>}<button type="button" disabled={busy} onClick={()=>void submit()} className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">{busy?'Saving…':'Confirm decision'}</button></div>:<button type="submit" disabled={busy||!!requiresNotes&&!notes.trim()} className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">{busy?'Saving…':action==='contact'?'Mark Contacted':action==='add_note'?'Save note':'Review and confirm'}</button>}
      <button type="button" disabled={busy} onClick={()=>{setAction(null);setConfirm(false);}} className="ml-3 mt-3 rounded-lg border border-slate-300 px-4 py-2 text-sm">Cancel</button>
    </form></div>}
    {data.problems.length>0&&<div className="space-y-3"><h3 className="font-semibold">Problem records</h3>{data.problems.map(p=><article key={p.id} className="space-y-2 rounded-lg border border-slate-200 p-4 text-sm"><p className="font-semibold">{p.decision?p.decision==='solved'?'Solved':'Unsolved — Returned':'Open problem'}</p><p className="whitespace-pre-wrap break-words">{p.description}</p><p className="text-slate-500">Reported by {p.reportedBy} · {formatDateTime(p.reported_at)}</p>{p.supporting_notes&&<p className="whitespace-pre-wrap break-words">Supporting notes: {p.supporting_notes}</p>}{p.resolution_notes&&<p className="whitespace-pre-wrap break-words">Resolution: {p.resolution_notes}<br/>{p.resolvedBy} · {formatDateTime(p.resolved_at)}</p>}</article>)}</div>}
    <details><summary className="cursor-pointer font-semibold">Chronological history ({data.history.length})</summary><ol className="mt-3 space-y-3 border-l-2 border-slate-200 pl-4">{data.history.map(e=><li key={e.id} className="text-sm"><p className="font-medium">{e.action==='worker_added'?'Worker added':actions[e.action as LifecycleAction]||e.action}</p><p>{e.previous_status&&`${lifecycleLabels[e.previous_status as keyof typeof lifecycleLabels]} → `}{lifecycleLabels[e.new_status as keyof typeof lifecycleLabels]}</p><p className="text-slate-500">{formatDateTime(e.occurred_at)} · {e.actorName||'Registration record'}</p>{e.notes&&<p className="whitespace-pre-wrap break-words">{e.notes}</p>}</li>)}</ol></details>
  </section>;
}
