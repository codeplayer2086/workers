import { useSearchParams } from 'react-router-dom';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { RefreshCw, Wallet } from 'lucide-react';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { apiFetch } from '../../lib/api';
import {
  CASH_FLOW_CURRENCIES, cashFlowEntrySchema,
  type CashFlowCurrency, type CashFlowListing, type CashFlowOptions, type CashFlowType,
} from '../../lib/cash-flow';

const fieldClass = 'mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3 text-base disabled:bg-slate-100';
const emptyOptions: CashFlowOptions = { workers: [], companies: [] };

export function CashFlowPage() {
  const [type, setType] = useState<CashFlowType>('PAYMENT');
  const [params] = useSearchParams();
  const [workerId, setWorkerId] = useState(params.get('workerId') || '');
  const [placements,setPlacements]=useState<any[]>([]);
  const [placementId,setPlacementId]=useState('');
  useEffect(()=>{setPlacementId('');if(!workerId){setPlacements([]);return;}let active=true;void apiFetch<any>(`/api/worker-workspace/${workerId}`,{cache:'no-store'}).then(d=>{if(active)setPlacements(d.placements);}).catch(()=>{if(active)setPlacements([]);});return()=>{active=false;};},[workerId]);
  const [workerSearch, setWorkerSearch] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [amount, setAmount] = useState('');
  useEffect(()=>{setPlacementId('');},[type,companyId]);
  const [currency, setCurrency] = useState<CashFlowCurrency>('BDT');
  const [comment, setComment] = useState('');
  const [options, setOptions] = useState<CashFlowOptions>(emptyOptions);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [message, setMessage] = useState('');
  const [listing, setListing] = useState<CashFlowListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const submitting = useRef(false);
  const submission = useRef<{ fingerprint: string; requestId: string } | null>(null);

  const loadOptions = useCallback(async () => {
    setOptionsLoading(true); setOptionsError('');
    try { setOptions(await apiFetch<CashFlowOptions>('/api/cash-flow/options', { cache: 'no-store' })); }
    catch (error) { setOptionsError((error as Error).message); }
    finally { setOptionsLoading(false); }
  }, []);
  useEffect(() => { void loadOptions(); }, [loadOptions]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true); setListError('');
    const timer = window.setTimeout(async () => {
      try {
        const query = new URLSearchParams({ search, page: String(page) });
        if (filter) query.set('type', filter);
        const data = await apiFetch<CashFlowListing>(`/api/cash-flow?${query}`, { cache: 'no-store', signal: controller.signal });
        if (active) setListing(data);
      } catch (error) { if (active) setListError((error as Error).message); }
      finally { if (active) setLoading(false); }
    }, 200);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [search, filter, page, revision]);

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    setFormError(''); setMessage('');
    const payload = { placementId:placementId||null, type, workerId, companyId: type === 'PAYMENT' ? companyId : null, amount, currency, comment };
    const fingerprint = JSON.stringify(payload);
    if (submission.current?.fingerprint !== fingerprint) {
      submission.current = { fingerprint, requestId: crypto.randomUUID() };
    }
    const parsed = cashFlowEntrySchema.safeParse({ ...payload, requestId: submission.current.requestId });
    if (!parsed.success) { setFormError(parsed.error.issues[0]?.message || 'Check the entry.'); return; }
    submitting.current = true; setSaving(true);
    try {
      await apiFetch('/api/cash-flow', { method: 'POST', body: JSON.stringify(parsed.data) });
      submission.current = null;
      setAmount(''); setComment(''); setWorkerId(''); setCompanyId(''); setWorkerSearch('');
      setMessage(type === 'PAYMENT' ? 'Payment confirmed and saved.' : 'Deposit / money spent confirmed and saved.');
      setFilter(''); setSearch(''); setPage(1); setRevision(value => value + 1);
    } catch (error) { setFormError((error as Error).message); }
    finally { submitting.current = false; setSaving(false); }
  }

  const workerQuery = workerSearch.trim().toLocaleLowerCase();
  const workerOptions = options.workers.filter(worker => worker.id === workerId
    || `${worker.name} ${worker.workerCode}`.toLocaleLowerCase().includes(workerQuery));

  return <DashboardShell title="Cash Flow" breadcrumb="Cash Flow" description="Record company payments and money spent on workers. All staff can view confirmed records.">
    <div className="space-y-6">
      <section aria-labelledby="cash-flow-entry-title" className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-3"><Wallet className="text-sky-700" aria-hidden="true" /><h2 id="cash-flow-entry-title" className="text-lg font-semibold text-slate-900">New entry</h2></div>
        <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Entry type">
          {(['PAYMENT', 'DEPOSIT'] as const).map(value => <button key={value} type="button" disabled={saving} aria-pressed={type === value}
            onClick={() => { setType(value); setFormError(''); setMessage(''); }}
            className={`rounded-lg border px-4 py-3 text-sm font-medium disabled:opacity-50 ${type === value ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300 text-slate-700'}`}>
            {value === 'PAYMENT' ? 'Payment received' : 'Deposit / money spent'}
          </button>)}
        </div>
        <p className="mb-5 text-sm text-slate-600">{type === 'PAYMENT'
          ? 'Record money received from an international company for a worker.'
          : 'Record your own money used for a worker and explain what it paid for.'}</p>
        {optionsError && <div role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-red-700">{optionsError} <button type="button" onClick={() => void loadOptions()} className="font-medium underline">Try again</button></div>}
        {optionsLoading && <p role="status" className="mb-4 text-sm text-slate-600">Loading workers and companies…</p>}
        <form onSubmit={confirm}>
          <fieldset disabled={saving || optionsLoading || Boolean(optionsError)} className="grid min-w-0 gap-5 md:grid-cols-2">
            {type === 'PAYMENT' && <label className="text-sm font-medium text-slate-700">International company <span className="text-red-600">*</span>
              <select required value={companyId} onChange={event => setCompanyId(event.target.value)} className={fieldClass}>
                <option value="">Select the company that paid</option>
                {options.companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
              {!options.companies.length && !optionsLoading && <span className="mt-2 block text-sm text-amber-800">An admin needs to add an active company first.</span>}
            </label>}
            <div className={type === 'DEPOSIT' ? 'md:col-span-2' : ''}>
              <label htmlFor="cash-flow-worker-search" className="text-sm font-medium text-slate-700">Find worker by name or reference</label>
              <input id="cash-flow-worker-search" type="search" value={workerSearch} onChange={event => setWorkerSearch(event.target.value)} className={fieldClass} placeholder="Search workers" />
              <label className="mt-3 block text-sm font-medium text-slate-700">Worker <span className="text-red-600">*</span>
                <select required value={workerId} onChange={event => setWorkerId(event.target.value)} className={fieldClass}>
                  <option value="">Select a worker</option>
                  {workerOptions.map(worker => <option key={worker.id} value={worker.id}>{worker.name} · {worker.workerCode}</option>)}
                </select>
              </label>
              {!options.workers.length && !optionsLoading && <p className="mt-2 text-sm text-amber-800">Register a worker before adding a cash flow entry.</p>}
            </div>
            <label className="text-sm font-medium text-slate-700 md:col-span-2">Placement (optional)<select value={placementId} onChange={e=>setPlacementId(e.target.value)} className={fieldClass}><option value="">Worker only / pre-placement expense</option>{placements.filter(p=>type!=='PAYMENT'||p.company_id===companyId).map(p=><option key={p.id} value={p.id}>{p.companyName} · {p.placed_at?new Date(p.placed_at).toLocaleDateString():'Legacy date unknown'}</option>)}</select></label>
            <label className="text-sm font-medium text-slate-700">Amount <span className="text-red-600">*</span>
              <input type="number" inputMode="decimal" required min="0.01" max="999999999999.99" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} className={fieldClass} placeholder="0.00" />
            </label>
            <label className="text-sm font-medium text-slate-700">Currency
              <select value={currency} onChange={event => setCurrency(event.target.value as CashFlowCurrency)} className={fieldClass}>
                {CASH_FLOW_CURRENCIES.map(code => <option key={code} value={code}>{code === 'BDT' ? 'BDT — Bangladeshi taka' : code === 'SAR' ? 'SAR — Saudi riyal' : 'USD — US dollar'}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium text-slate-700 md:col-span-2">{type === 'DEPOSIT' ? 'Comment — what was the money used for?' : 'Comment (optional)'} {type === 'DEPOSIT' && <span className="text-red-600">*</span>}
              <textarea required={type === 'DEPOSIT'} maxLength={2000} rows={3} value={comment} onChange={event => setComment(event.target.value)} className={fieldClass} placeholder={type === 'DEPOSIT' ? 'For example: paid for the worker’s medical examination' : 'Additional payment details'} />
            </label>
            <div className="md:col-span-2">
              {formError && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{formError}</p>}
              <button disabled={saving || !options.workers.length || (type === 'PAYMENT' && !options.companies.length)} className="rounded-lg bg-sky-700 px-5 py-3 font-medium text-white hover:bg-sky-800 disabled:opacity-50">
                {saving ? 'Confirming…' : type === 'PAYMENT' ? 'Confirm payment' : 'Confirm deposit / money spent'}
              </button>
            </div>
          </fieldset>
        </form>
        {message && <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      </section>

      <section aria-labelledby="cash-flow-records-title" className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h2 id="cash-flow-records-title" className="text-lg font-semibold text-slate-900">Confirmed records</h2>
          <button type="button" onClick={() => setRevision(value => value + 1)} disabled={loading} className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50"><RefreshCw size={16} aria-hidden="true" />Refresh</button>
        </div>
        <div className="mb-5 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <input aria-label="Search cash flow records" type="search" maxLength={150} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Search worker, company, comment or staff" className="min-w-0 w-full rounded-lg border border-slate-300 p-3 text-base" />
          <select aria-label="Filter cash flow type" value={filter} onChange={event => { setFilter(event.target.value); setPage(1); }} className="w-full rounded-lg border border-slate-300 p-3 text-base sm:w-auto">
            <option value="">All entries</option><option value="PAYMENT">Payments received</option><option value="DEPOSIT">Deposits / money spent</option>
          </select>
        </div>
        {listError ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700">{listError} <button type="button" className="underline" onClick={() => setRevision(value => value + 1)}>Try again</button></p>
          : loading ? <p role="status" className="py-8 text-center text-slate-600">Loading records…</p>
          : listing?.entries.length ? <>
            <div className="space-y-3 md:hidden">{listing.entries.map(entry => <article key={entry.id} className="space-y-3 rounded-lg border border-slate-200 p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold text-slate-900">{entry.workerName}</h3><p className="text-slate-500">{entry.workerCode}</p></div><p className="font-semibold tabular-nums">{entry.currency} {entry.amount}</p></div>
              <p className={`font-medium ${entry.type === 'PAYMENT' ? 'text-emerald-800' : 'text-amber-800'}`}>{entry.type === 'PAYMENT' ? 'Payment received' : 'Deposit / money spent'}</p>
              {entry.companyName && <p><span className="text-slate-500">Paying company: </span>{entry.companyName}</p>}
              {entry.comment && <p className="whitespace-pre-wrap break-words">{entry.comment}</p>}
              <p className="text-slate-500">Recorded by {entry.createdByName}<br />{new Date(entry.createdAt).toLocaleString()}</p>
            </article>)}</div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Confirmed payments and deposits visible to all staff</caption>
                <thead className="border-b border-slate-200 text-slate-600"><tr>{['Date', 'Type', 'Worker', 'Paying company', 'Amount', 'Comment', 'Recorded by'].map(label => <th key={label} scope="col" className="whitespace-nowrap px-3 py-3 font-medium">{label}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">{listing.entries.map(entry => <tr key={entry.id}>
                  <td className="whitespace-nowrap px-3 py-4">{new Date(entry.createdAt).toLocaleString()}</td>
                  <td className="px-3 py-4"><span className={`inline-block whitespace-nowrap rounded-full px-3 py-1 font-medium ${entry.type === 'PAYMENT' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{entry.type === 'PAYMENT' ? 'Payment received' : 'Deposit / spent'}</span></td>
                  <td className="px-3 py-4"><span className="block min-w-32 font-medium text-slate-900">{entry.workerName}</span><span className="text-slate-500">{entry.workerCode}</span></td>
                  <td className="px-3 py-4">{entry.companyName || '—'}</td>
                  <td className="whitespace-nowrap px-3 py-4 font-semibold tabular-nums">{entry.currency} {entry.amount}</td>
                  <td className="min-w-48 max-w-sm whitespace-pre-wrap break-words px-3 py-4">{entry.comment || '—'}</td>
                  <td className="px-3 py-4">{entry.createdByName}</td>
                </tr>)}</tbody>
              </table>
            </div>
          </> : <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-slate-500">{search || filter ? 'No records match these filters.' : 'No cash flow records yet. Confirm an entry above to get started.'}</p>}
        <div className="mt-5 flex flex-wrap items-center gap-3 text-sm">
          <button type="button" disabled={page === 1 || loading} onClick={() => setPage(value => value - 1)} className="rounded-lg border border-slate-300 px-3 py-2 disabled:opacity-50">Previous</button>
          <span>Page {page} · {listing?.total ?? 0} records</span>
          <button type="button" disabled={loading || !listing || page * listing.pageSize >= listing.total} onClick={() => setPage(value => value + 1)} className="rounded-lg border border-slate-300 px-3 py-2 disabled:opacity-50">Next</button>
        </div>
      </section>
    </div>
  </DashboardShell>;
}
