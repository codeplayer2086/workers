import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../lib/api';
import { lifecycleLabels } from './ContractLifecyclePanel';
import type { LifecycleStatus } from '../../lib/contract-lifecycle';
export function ContractLifecycleSummary() {
  const [counts,setCounts]=useState<Partial<Record<LifecycleStatus,number>>|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{void apiFetch<Partial<Record<LifecycleStatus,number>>>('/api/contracts/summary',{cache:'no-store'}).then(setCounts).catch(e=>setError(e.message));},[]);
  return <section className="mb-6 space-y-3" aria-label="Contract lifecycle summary"><div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold text-slate-900">Contract follow-up</h2><Link to="/employee/workers?lifecycle=pending_contact" className="text-sm font-medium text-sky-800">Mark workers Contacted →</Link></div>{error?<p role="alert" className="text-sm text-red-700">{error}</p>:<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{(['contacted','successful_contract','problematic_contract','return'] as const).map(status=><Link key={status} to={`/employee/workers?lifecycle=${status}`} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-sky-400"><p className="text-sm text-slate-600">{lifecycleLabels[status]}</p><p className="mt-2 text-2xl font-semibold">{counts?counts[status]||0:'…'}</p></Link>)}</div>}</section>;
}
