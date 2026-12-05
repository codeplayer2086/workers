import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../lib/api';
export function WorkerOperationsSummary() {
 const [data,setData]=useState<any>(null);const [error,setError]=useState('');
 useEffect(()=>{void apiFetch('/api/worker-workspace',{cache:'no-store'}).then(setData).catch(reason=>setError(reason.message));},[]);
 return <section className="mb-5 space-y-3" aria-label="Worker summary"><h2 className="font-semibold">Workers</h2>{error?<p role="alert" className="text-sm text-red-700">{error}</p>:<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[{label:'Available',query:'view=available',count:data?.counts.available},{label:'Contacted',query:'lifecycle=contacted',count:data?.stageCounts.contacted},{label:'Problems',query:'lifecycle=problematic_contract',count:data?.stageCounts.problematic_contract},{label:'Returned',query:'lifecycle=return',count:data?.stageCounts.return}].map(item=><Link key={item.label} to={'/employee/workers?'+item.query} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-500">{item.label}</p><p className="mt-2 text-2xl font-semibold">{item.count??'…'}</p></Link>)}</div>}</section>;
}
