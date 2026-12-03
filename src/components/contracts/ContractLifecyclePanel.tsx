import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { countdown, type LifecycleAction, type LifecycleState } from '../../lib/contract-lifecycle';
export const lifecycleLabels = {pending_contact:'Pending Contact',contacted:'Contacted',successful_contract:'Successful Contract',problematic_contract:'Problematic Contract',return:'Return'};
export function ContractCountdown({ state }: {state: Pick<LifecycleState,'countdownDeadline'|'stoppedAt'>}) {
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(timer);},[]);
  const value=countdown(state,now);
  if(!value.started)return <span>Not started</span>;
  if(value.stopped)return <span>Stopped · {value.expired ? 'expired at closure' : `${Math.ceil(value.remainingMs/86400000)} days remained at closure`}</span>;
  return <span className={value.expired?'font-semibold text-red-700':'font-medium text-sky-800'}>{value.expired?'Expired':`${Math.floor(value.remainingMs/86400000)}d ${Math.floor(value.remainingMs/3600000)%24}h remaining`}</span>;
}
export interface ProblemRecord {id:string;description:string;supporting_notes:string|null;reported_at:string;reportedBy:string;decision:string|null;resolution_notes:string|null;resolved_at:string|null;resolvedBy:string|null}
interface Event {id:string;previous_status?:string;new_status:string;action:string;occurred_at:string;notes?:string;actorName?:string}
interface Detail {lifecycle:LifecycleState;problems:ProblemRecord[];history:Event[]}
const actions: Record<LifecycleAction,string>={contact:'Mark Contacted',success:'Mark Successful Contract',report_problem:'Report Problem',add_note:'Add Resolution Notes',solve:'Mark as Solved',unsolved:'Mark as Unsolved'};
export const displayDate=(value:string|null|undefined)=>value?new Date(value).toLocaleString():'—';
export function ContractLifecyclePanel({workerId,onChanged,initialAction}:{workerId:string;onChanged?:()=>void;initialAction?:LifecycleAction}) {
  const [data,setData]=useState<Detail|null>(null);
  const [error,setError]=useState(''); const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(true);
  const [action,setAction]=useState<LifecycleAction|null>(initialAction||null);
  const [notes,setNotes]=useState(''); const [supporting,setSupporting]=useState(''); const [confirm,setConfirm]=useState(false);
  async function load(){try{setData(await apiFetch<Detail>(`/api/workers/${workerId}/lifecycle`,{cache:'no-store'}));}catch(e){setError((e as Error).message);}finally{setLoading(false);}}
  useEffect(()=>{void load();},[workerId]);
  async function submit(){
    if(!data||!action||busy)return;setBusy(true);setError('');setMessage('');
    try{await apiFetch(`/api/workers/${workerId}/lifecycle`,{method:'POST',body:JSON.stringify({action,notes,supportingNotes:supporting,expectedVersion:data.lifecycle.version,requestId:crypto.randomUUID()})});setMessage(`${actions[action]} saved.`);setAction(null);setNotes('');setSupporting('');setConfirm(false);await load();onChanged?.();}
    catch(e){setError((e as Error).message);await load();setConfirm(false);}finally{setBusy(false);}
  }
  const start=(next:LifecycleAction)=>{setAction(next);setNotes('');setSupporting('');setConfirm(false);setError('');setMessage('');};
  if(loading)return <p role="status">Loading contract lifecycle…</p>;
  if(!data)return <p role="alert" className="text-red-700">{error}</p>;
  const state=data.lifecycle;
  const available:LifecycleAction[]=state.status==='pending_contact'?['contact']:state.status==='contacted'?['success','report_problem']:state.status==='problematic_contract'?['add_note','solve','unsolved']:[];
  const requiresNotes=action&&['report_problem','add_note','solve','unsolved'].includes(action);
  return <section className="space-y-5 rounded-xl border border-slate-300 bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Contract lifecycle</h2><span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-sm font-semibold">{lifecycleLabels[state.status]}</span></div>
    <dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-slate-500">Original contact date</dt><dd>{displayDate(state.contactedAt)}</dd></div><div><dt className="text-slate-500">Original deadline</dt><dd>{displayDate(state.countdownDeadline)}</dd></div><div><dt className="text-slate-500">Countdown</dt><dd><ContractCountdown state={state}/></dd></div>{state.stoppedAt&&<div><dt className="text-slate-500">Closed</dt><dd>{displayDate(state.stoppedAt)}</dd></div>}</dl>
    <div className="flex flex-wrap gap-2">{available.map(a=><button key={a} type="button" disabled={busy} onClick={()=>start(a)} className={`rounded-lg border px-3 py-2 text-sm font-medium ${a==='unsolved'?'border-red-300 text-red-700':'border-slate-300 text-slate-800'}`}>{actions[a]}</button>)}</div>
    {message&&<p role="status" className="text-sm text-emerald-700">{message}</p>}{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {action&&<div role="dialog" aria-modal="false" aria-label={actions[action]} className="space-y-3 rounded-xl border-2 border-slate-300 bg-slate-50 p-4"><h3 className="font-semibold">{actions[action]}</h3><form onSubmit={e=>{e.preventDefault();if(action==='add_note')void submit();else setConfirm(true);}}>
      {(requiresNotes||action==='contact'||action==='success')&&<label className="block text-sm">{action==='report_problem'?'Problem description':requiresNotes?'Resolution notes':'Notes (optional)'}{requiresNotes?' *':''}<textarea required={!!requiresNotes} maxLength={10000} value={notes} onChange={e=>{setNotes(e.target.value);setConfirm(false);}} className="mt-1 block w-full rounded-lg border border-slate-300 p-3" rows={3}/></label>}
      {action==='report_problem'&&<label className="mt-3 block text-sm">Supporting notes (optional)<textarea maxLength={10000} value={supporting} onChange={e=>setSupporting(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 p-3"/></label>}
      {confirm?<div role="alertdialog" aria-label="Confirm lifecycle decision" className="mt-4 space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4"><p className="text-sm">Confirm “{actions[action]}”? {action==='solve'?'The original contact date and deadline will remain unchanged.':action==='unsolved'?'This closes the workflow and moves the worker to Return.':action==='success'?'This completes the workflow and stops the countdown.':action==='report_problem'?'The original countdown continues without interruption.':'The countdown will start now.'}</p><button type="button" disabled={busy} onClick={()=>void submit()} className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">{busy?'Saving…':'Confirm decision'}</button></div>:<button type="submit" disabled={busy||!!requiresNotes&&!notes.trim()} className="mt-3 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">{busy?'Saving…':action==='add_note'?'Save note':'Review and confirm'}</button>}
      <button type="button" disabled={busy} onClick={()=>{setAction(null);setConfirm(false);}} className="ml-3 mt-3 rounded-lg border border-slate-300 px-4 py-2 text-sm">Cancel</button>
    </form></div>}
    {data.problems.length>0&&<div className="space-y-3"><h3 className="font-semibold">Problem records</h3>{data.problems.map(p=><article key={p.id} className="space-y-2 rounded-lg border border-slate-200 p-4 text-sm"><p className="font-semibold">{p.decision?p.decision==='solved'?'Solved':'Unsolved — Returned':'Open problem'}</p><p className="whitespace-pre-wrap break-words">{p.description}</p><p className="text-slate-500">Reported by {p.reportedBy} · {displayDate(p.reported_at)}</p>{p.supporting_notes&&<p className="whitespace-pre-wrap break-words">Supporting notes: {p.supporting_notes}</p>}{p.resolution_notes&&<p className="whitespace-pre-wrap break-words">Resolution: {p.resolution_notes}<br/>{p.resolvedBy} · {displayDate(p.resolved_at)}</p>}</article>)}</div>}
    <details><summary className="cursor-pointer font-semibold">Chronological history ({data.history.length})</summary><ol className="mt-3 space-y-3 border-l-2 border-slate-200 pl-4">{data.history.map(e=><li key={e.id} className="text-sm"><p className="font-medium">{e.action==='worker_added'?'Worker added':actions[e.action as LifecycleAction]||e.action}</p><p>{e.previous_status&&`${lifecycleLabels[e.previous_status as keyof typeof lifecycleLabels]} → `}{lifecycleLabels[e.new_status as keyof typeof lifecycleLabels]}</p><p className="text-slate-500">{displayDate(e.occurred_at)} · {e.actorName||'Registration record'}</p>{e.notes&&<p className="whitespace-pre-wrap break-words">{e.notes}</p>}</li>)}</ol></details>
  </section>;
}
