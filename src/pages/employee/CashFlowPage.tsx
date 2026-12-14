import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Printer, RefreshCw } from 'lucide-react';
import { CashFlowEntryDialog } from '../../components/cash-flow/CashFlowEntryDialog';
import { CashFlowReportCards, CashFlowReports, CashFlowTransactionTable } from '../../components/cash-flow/CashFlowReports';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/api';
import { createBrowserRequestId } from '../../lib/browser-request-id';
import {
  CASH_FLOW_CURRENCY, CASH_FLOW_PAYMENT_METHODS, CASH_FLOW_TYPES, cashFlowMonthComparison,
  displayCashFlowAmount, parseCashFlowDisplayDate, type CashFlowEntry, type CashFlowListing,
  type CashFlowOptions, type CashFlowSummary, type CashFlowTransactionReport,
} from '../../lib/cash-flow';
import { formatCalendarDate, formatDateTime } from '../../lib/date-format';

const inputClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';
const panelClass = 'rounded-xl border border-slate-200 bg-white p-4 sm:p-5';

export function CashFlowPage() {
  const [params] = useSearchParams();
  return params.get('view') === 'report' ? <TransactionReportPage params={params} /> : <CashFlowOverview />;
}

function TransactionReportPage({ params }: { params: URLSearchParams }) {
  const backParams = new URLSearchParams(params);
  backParams.delete('view');
  const query = new URLSearchParams(backParams);
  query.delete('page');
  query.set('currency', CASH_FLOW_CURRENCY);
  const [revision, setRevision] = useState(0);
  const { data, error } = useCashFlowData<CashFlowTransactionReport>('/api/cash-flow/report?' + query, revision);
  const type = query.get('type');
  const search = query.get('search');
  const filters = [
    type === 'PAYMENT' || type === 'DEPOSIT' ? CASH_FLOW_TYPES[type] : '',
    search ? `Search “${search}”` : '',
    query.get('missingBankReference') === '1' ? 'Missing bank reference' : '',
  ].filter(Boolean);

  return (
    <main className="cash-flow-print-report mx-auto max-w-6xl space-y-5 bg-white p-4 text-slate-900 sm:p-8">
      <style media="print">{'@page { size: A4 portrait; margin: 12mm; }'}</style>
      <nav aria-label="Report actions" className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to={`/cash-flow?${backParams}`} className="portal-action">Back to Cash Flow</Link>
        <button type="button" disabled={!data || !!error} onClick={() => window.print()}
          className="portal-action portal-action-primary disabled:opacity-50">
          <Printer size={16} aria-hidden="true" /> Print / Save PDF
        </button>
      </nav>
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">Company Transaction Report</h1>
        {data && <p>{data.company.name} · {formatCalendarDate(data.range.from)} – {formatCalendarDate(data.range.to)} · {data.currency}</p>}
        {!!filters.length && <p className="text-sm text-slate-600">{filters.join(' · ')}</p>}
      </header>
      {error && <p role="alert" className="text-sm text-red-800">{error}{' '}
        <button type="button" className="underline" onClick={() => setRevision(value => value + 1)}>Retry</button>
      </p>}
      {!data && !error && <p role="status">Loading report…</p>}
      {data && <CashFlowTransactionTable report={data} />}
    </main>
  );
}

function CashFlowOverview() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [params, setParams] = useSearchParams();
  const monthToDate = cashFlowMonthComparison().current;
  const company = params.get('company') || 'all';
  const currency = CASH_FLOW_CURRENCY;
  const from = params.get('from') || monthToDate.from;
  const to = params.get('to') || monthToDate.to;
  const rangeLabel = formatCalendarDate(from) + ' – ' + formatCalendarDate(to);
  const type = params.get('type') || '';
  const search = params.get('search') || '';
  const missingBankReference = params.get('missingBankReference') === '1';
  const page = Math.max(1, Math.min(100000, Number.parseInt(params.get('page') || '1', 10) || 1));

  const [options, setOptions] = useState<CashFlowOptions['companies']>([]);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [optionRevision, setOptionRevision] = useState(0);
  const [entryDialog, setEntryDialog] = useState<'new' | CashFlowEntry | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const deleteInFlight = useRef(false);
  const deleteRequests = useRef(new Map<string, { expectedVersion: number; requestId: string }>());
  const [rangeError, setRangeError] = useState('');
  const [status, setStatus] = useState('');
  const [revision, setRevision] = useState(0);

  const reportQuery = new URLSearchParams({ company, currency, from, to }).toString();
  const ledgerParams = new URLSearchParams(reportQuery);
  ledgerParams.set('page', String(page));
  if (type) ledgerParams.set('type', type);
  if (search) ledgerParams.set('search', search);
  if (missingBankReference) ledgerParams.set('missingBankReference', '1');
  const ledgerQuery = ledgerParams.toString();
  const transactionReportQuery = new URLSearchParams(ledgerParams);
  transactionReportQuery.set('view', 'report');
  const summary = useCashFlowData<CashFlowSummary>('/api/cash-flow/summary?' + reportQuery, revision);
  const ledger = useCashFlowData<CashFlowListing>('/api/cash-flow?' + ledgerQuery, revision);

  const lastPage = ledger.data && !ledger.loading ? Math.max(1, Math.ceil(ledger.data.total / ledger.data.pageSize)) : page;
  useEffect(() => {
    if (page <= lastPage) return;
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (lastPage === 1) next.delete('page');
      else next.set('page', String(lastPage));
      return next;
    }, { replace: true });
  }, [lastPage, page, setParams]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    setOptionsLoading(true);
    setOptionsError('');
    void apiFetch<CashFlowOptions>('/api/cash-flow/options', { cache: 'no-store', signal: controller.signal })
      .then(data => { if (active) setOptions(data.companies); })
      .catch(error => { if (active) setOptionsError(controller.signal.aborted ? 'The company request timed out.' : error.message); })
      .finally(() => {
        window.clearTimeout(timeout);
        if (active) setOptionsLoading(false);
      });
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [optionRevision]);

  const activeCompanies = options.filter(company => company.isActive);

  function updateParams(changes: Record<string, string>) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('page');
      for (const [name, value] of Object.entries(changes)) {
        if (value) next.set(name, value);
        else next.delete(name);
      }
      return next;
    });
  }

  async function deleteEntry(entry: CashFlowEntry) {
    if (deleteInFlight.current) return;
    const amount = displayCashFlowAmount(entry.amount, entry.currency);
    const date = formatCalendarDate(entry.effectiveDate);
    if (!window.confirm(`Delete the ${amount} entry for ${entry.companyName || 'Unassigned'} dated ${date}?`)) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    deleteInFlight.current = true;
    setDeletingId(entry.id);
    setDeleteError('');
    setStatus('');
    try {
      let request = deleteRequests.current.get(entry.id);
      if (request?.expectedVersion !== entry.version) {
        request = { requestId: createBrowserRequestId(), expectedVersion: entry.version };
        deleteRequests.current.set(entry.id, request);
      }
      await apiFetch('/api/cash-flow/' + encodeURIComponent(entry.id), {
        method: 'DELETE', body: JSON.stringify(request), signal: controller.signal,
      });
      deleteRequests.current.delete(entry.id);
      setStatus('Cash flow entry deleted.');
      setRevision(value => value + 1);
    } catch (error) {
      setDeleteError(controller.signal.aborted
        ? 'The server did not confirm the deletion. Press Delete again to check or finish the same request.'
        : error instanceof Error ? error.message : 'Could not delete the entry.');
    } finally {
      window.clearTimeout(timeout);
      deleteInFlight.current = false;
      setDeletingId(null);
    }
  }

  function entryActions(entry: CashFlowEntry) {
    return (
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={deletingId !== null || ledger.loading} className="portal-action disabled:opacity-50"
          onClick={() => { setDeleteError(''); setStatus(''); setEntryDialog(entry); }}>Edit</button>
        <button type="button" disabled={deletingId !== null || ledger.loading} className="portal-action text-red-700 disabled:opacity-50"
          onClick={() => void deleteEntry(entry)}>{deletingId === entry.id ? 'Deleting…' : 'Delete'}</button>
      </div>
    );
  }

  return (
    <DashboardShell title="Cash Flow" breadcrumb="Cash Flow" description={rangeLabel}
      primaryAction={<div className="flex flex-wrap gap-2">
        <Link to={`/cash-flow?${transactionReportQuery}`} className="portal-action">Report / Export</Link>
        <button type="button" onClick={() => { setStatus(''); setEntryDialog('new'); }}
          className="portal-action portal-action-primary">
          <Plus size={16} aria-hidden="true" /> New Entry
        </button>
      </div>}>
      <div className="space-y-5">
        <section className={panelClass} aria-label="Cash flow filters">
          <div className="flex flex-wrap items-end gap-3">
            <label className="w-full text-sm font-medium text-slate-700 sm:w-52">Company
              <select value={company} onChange={event => updateParams({ company: event.target.value })} className={inputClass}>
                <option value="all">All Companies</option>
                <option value="unassigned">Unassigned</option>
                {options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <form key={from + ':' + to} className="grid w-full grid-cols-2 items-end gap-2 sm:flex sm:w-auto sm:flex-wrap" onSubmit={event => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              const start = parseCashFlowDisplayDate(String(values.get('from') || ''));
              const end = parseCashFlowDisplayDate(String(values.get('to') || ''));
              if (!start || !end || start > end) { setRangeError('Enter a valid start and end date as DD/MM/YYYY.'); return; }
              setRangeError('');
              updateParams({ from: start, to: end });
            }}>
              <label className="min-w-0 flex-1 text-sm font-medium text-slate-700 sm:w-32 sm:flex-none">From
                <input name="from" required maxLength={10} placeholder="DD/MM/YYYY" defaultValue={formatCalendarDate(from)} className={inputClass} />
              </label>
              <label className="min-w-0 flex-1 text-sm font-medium text-slate-700 sm:w-32 sm:flex-none">To
                <input name="to" required maxLength={10} placeholder="DD/MM/YYYY" defaultValue={formatCalendarDate(to)} className={inputClass} />
              </label>
              <button type="submit" className="portal-action">Apply Dates</button>
              <button type="button" className="portal-action" onClick={event => {
                event.currentTarget.form?.reset();
                setRangeError('');
                updateParams({ from: '', to: '' });
              }}>This Month to Date</button>
            </form>
          </div>
          {rangeError && <p role="alert" className="mt-3 text-sm text-red-700">{rangeError}</p>}
          {optionsError && <p role="alert" className="mt-3 text-sm text-red-700">
            {optionsError} <button type="button" className="underline" onClick={() => setOptionRevision(value => value + 1)}>Retry</button>
          </p>}
          {!optionsLoading && !optionsError && !activeCompanies.length && (
            <p className="mt-3 text-sm text-slate-600">Add an active company before creating an entry.</p>
          )}
        </section>

        {status && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{status}</p>}
        <CashFlowReportCards summary={summary.data} currency={currency} allCompanies={company === 'all'} />
        {summary.error ? (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{summary.error} <button type="button" className="underline"
            onClick={() => setRevision(value => value + 1)}>Retry</button></p>
        ) : summary.data ? <CashFlowReports summary={summary.data} /> : <p role="status" className="text-sm text-slate-600">Loading cash flow summary…</p>}

        <section className={panelClass} aria-labelledby="cash-flow-history-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="cash-flow-history-title" className="text-base font-semibold text-slate-900">Recent transactions</h2>
            <button type="button" onClick={() => setRevision(value => value + 1)} className="portal-action">
              <RefreshCw size={15} aria-hidden="true" /> Refresh
            </button>
          </div>
          <div className="my-4 flex flex-wrap items-center gap-3">
            <form key={search} className="flex flex-wrap items-center gap-2" onSubmit={event => {
              event.preventDefault();
              updateParams({ search: String(new FormData(event.currentTarget).get('search') || '').trim() });
            }}>
              <input name="search" type="search" aria-label="Search cash flow transactions" defaultValue={search} maxLength={150}
                placeholder="Search transactions" className={inputClass + ' mt-0 min-w-0 flex-1 sm:w-52 sm:flex-none'} />
              <button type="submit" className="portal-action">Search</button>
            </form>
            <select aria-label="Transaction type" value={type} onChange={event => updateParams({
              type: event.target.value, ...(event.target.value === 'DEPOSIT' ? { missingBankReference: '' } : {}),
            })}
              className={inputClass + ' mt-0 w-auto'}>
              <option value="">All types</option>
              {Object.entries(CASH_FLOW_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={missingBankReference} onChange={event => updateParams({
                missingBankReference: event.target.checked ? '1' : '',
                ...(event.target.checked && type === 'DEPOSIT' ? { type: '' } : {}),
              })} />
              Missing Bank Reference{summary.data && ' (' + summary.data.missingBankReferences + ')'}
            </label>
          </div>
          {(deleteError || ledger.error) && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{deleteError || ledger.error}</p>}
          {!ledger.data && !ledger.error && <p role="status" className="text-sm text-slate-600">Loading transactions…</p>}
          {ledger.data && ledger.data.entries.length === 0 && <p className="text-sm text-slate-500">No transactions match these filters.</p>}
          {ledger.data && ledger.data.entries.length > 0 && (
            <ul aria-label="Cash Flow transactions" className="space-y-3 md:hidden">
              {ledger.data.entries.map(entry => (
                <li key={entry.id} className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={'rounded-full px-2 py-1 text-xs font-semibold ' + (entry.type === 'PAYMENT' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>
                      {CASH_FLOW_TYPES[entry.type]}
                    </span>
                    <strong className="break-all tabular-nums">{displayCashFlowAmount(entry.amount, entry.currency)}</strong>
                  </div>
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <p className="min-w-0 [overflow-wrap:anywhere]">
                      <strong className="block">{entry.companyName || 'Unassigned'}</strong>
                      {entry.workerName && <span className="text-slate-600">{entry.workerName}</span>}
                    </p>
                    <span className="text-sm text-slate-600">{formatCalendarDate(entry.effectiveDate)}{!entry.transactionDate && ' · Recorded date'}</span>
                  </div>
                  {(entry.paymentMethod || entry.transactionReference) && <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">
                    {[entry.paymentMethod && CASH_FLOW_PAYMENT_METHODS[entry.paymentMethod], entry.transactionReference].filter(Boolean).join(' · ')}
                  </p>}
                  {entry.comment && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{entry.comment}</p>}
                  <p className="text-xs text-slate-500 [overflow-wrap:anywhere]">{entry.createdByName} · {formatDateTime(entry.createdAt)}</p>
                  {isAdmin && <div className="pt-1">{entryActions(entry)}</div>}
                </li>
              ))}
            </ul>
          )}
          {ledger.data && ledger.data.entries.length > 0 && (
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600">
                  <tr>{['Date', 'Type', 'Company', 'Amount', 'Reference', 'Comment', 'Recorded by', ...(isAdmin ? ['Actions'] : [])].map(label => (
                    <th scope="col" key={label} className="whitespace-nowrap px-3 py-2 font-semibold">{label}</th>
                  ))}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.data.entries.map(entry => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap px-3 py-3">
                        {formatCalendarDate(entry.effectiveDate)}
                        {!entry.transactionDate && <span className="block text-xs text-slate-500">Recorded date</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-700">{CASH_FLOW_TYPES[entry.type]}</td>
                      <td className="min-w-28 px-3 py-3 font-medium text-slate-900">{entry.companyName || 'Unassigned'}</td>
                      <td className="whitespace-nowrap px-3 py-3 font-semibold tabular-nums">{displayCashFlowAmount(entry.amount, entry.currency)}</td>
                      <td className="max-w-44 break-words px-3 py-3">
                        {entry.transactionReference || '—'}
                        {entry.paymentMethod && <span className="block text-xs text-slate-500">{CASH_FLOW_PAYMENT_METHODS[entry.paymentMethod]}</span>}
                      </td>
                      <td className="min-w-40 max-w-64 whitespace-pre-wrap break-words px-3 py-3 text-slate-700">{entry.comment || '—'}</td>
                      <td className="min-w-28 px-3 py-3">
                        {entry.createdByName}
                        <span className="block whitespace-nowrap text-xs text-slate-500">{formatDateTime(entry.createdAt)}</span>
                      </td>
                      {isAdmin && <td className="whitespace-nowrap px-3 py-3">{entryActions(entry)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {ledger.data && (page > 1 || ledger.data.total > ledger.data.pageSize) && (
            <nav aria-label="Transaction pages" className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              <button type="button" disabled={page === 1} className="portal-action disabled:opacity-50"
                onClick={() => updateParams({ page: String(page - 1) })}>Previous</button>
              <span className="text-slate-600">Page {page} · {ledger.data.total} transactions</span>
              <button type="button" disabled={page * ledger.data.pageSize >= ledger.data.total} className="portal-action disabled:opacity-50"
                onClick={() => updateParams({ page: String(page + 1) })}>Next</button>
            </nav>
          )}
        </section>
      </div>
      {entryDialog && <CashFlowEntryDialog key={entryDialog === 'new' ? 'new' : entryDialog.id}
        companies={activeCompanies} companiesLoading={optionsLoading} companiesError={optionsError}
        onRetryCompanies={() => setOptionRevision(value => value + 1)} defaultCompany={company}
        entry={entryDialog === 'new' ? undefined : entryDialog}
        onClose={() => setEntryDialog(null)} onSaved={() => {
          setEntryDialog(null);
          setStatus(entryDialog === 'new' ? 'Cash flow entry saved.' : 'Cash flow entry updated.');
          setRevision(value => value + 1);
        }} />}
    </DashboardShell>
  );
}

function useCashFlowData<T>(url: string, revision: number) {
  const [result, setResult] = useState<{ url: string; revision: number; data: T | null; error: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<T>(url, { cache: 'no-store', signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult({ url, revision, data, error: '' }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ url, revision, data: null, error: error.message }); });
    return () => controller.abort();
  }, [url, revision]);

  return result?.url === url ? { ...result, loading: result.revision !== revision } : { data: null, error: '', loading: true };
}
