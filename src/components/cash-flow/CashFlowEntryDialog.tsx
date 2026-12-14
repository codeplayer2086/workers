import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { formatCalendarDate } from '../../lib/date-format';
import { apiFetch } from '../../lib/api';
import { createBrowserRequestId } from '../../lib/browser-request-id';
import {
  CASH_FLOW_CURRENCY, CASH_FLOW_PAYMENT_METHODS, CASH_FLOW_TYPES, cashFlowEditSchema, cashFlowEntrySchema, cashFlowToday,
  parseCashFlowDisplayDate, type CashFlowEntry, type CashFlowOptions, type CashFlowType,
} from '../../lib/cash-flow';

const fieldClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900';
const saveTimeoutMs = 15_000;

export function CashFlowEntryDialog({
  companies, companiesLoading, companiesError, onRetryCompanies, defaultCompany, entry, onClose, onSaved,
}: {
  companies: CashFlowOptions['companies'];
  companiesLoading: boolean;
  companiesError: string;
  onRetryCompanies: () => void;
  defaultCompany: string;
  entry?: CashFlowEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const submission = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const [type, setType] = useState<CashFlowType>(entry?.type ?? 'PAYMENT');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const companyUnavailable = !entry && companies.length === 0;
  const inactiveCompany = entry?.companyId && !companies.some(company => company.id === entry.companyId)
    ? { id: entry.companyId, name: entry.companyName || 'Current company' } : null;
  const companyDefault = entry ? entry.companyId ?? '' : companies.some(company => company.id === defaultCompany) ? defaultCompany : '';
  const canKeepUnassigned = entry?.companyId === null;

  useEffect(() => {
    const dialog = dialogRef.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    setError('');
    const fields = new FormData(event.currentTarget);
    const dateText = String(fields.get('transactionDate') || '').trim();
    const transactionDate = dateText ? parseCashFlowDisplayDate(dateText) : null;
    if (dateText && !transactionDate) {
      setError('Enter the transaction date as DD/MM/YYYY.');
      return;
    }
    const payload = {
      type, transactionDate,
      companyId: canKeepUnassigned ? fields.get('companyId') || null : fields.get('companyId'),
      amount: fields.get('amount'),
      currency: CASH_FLOW_CURRENCY,
      transactionReference: fields.get('transactionReference'),
      paymentMethod: type === 'PAYMENT' ? fields.get('paymentMethod') || null : null,
      comment: String(fields.get('comment') || ''),
    };
    const fingerprint = JSON.stringify(payload);
    const controller = new AbortController();
    let timeout: number | undefined;
    try {
      if (submission.current?.fingerprint !== fingerprint) {
        submission.current = { fingerprint, requestId: createBrowserRequestId() };
      }
      const confirmation = { ...payload, requestId: submission.current.requestId };
      const parsed = entry
        ? cashFlowEditSchema.safeParse({ ...confirmation, expectedVersion: entry.version })
        : cashFlowEntrySchema.safeParse(confirmation);
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message || 'Check the entry.');
        return;
      }
      inFlight.current = true;
      setSaving(true);
      timeout = window.setTimeout(() => controller.abort(), saveTimeoutMs);
      await apiFetch(entry ? '/api/cash-flow/' + encodeURIComponent(entry.id) : '/api/cash-flow', {
        method: entry ? 'PATCH' : 'POST', body: JSON.stringify(parsed.data), signal: controller.signal,
      });
      onSaved();
    } catch (reason) {
      setError(controller.signal.aborted
        ? 'The server did not confirm the save. Press Save again to check or finish saving this entry.'
        : reason instanceof Error ? reason.message : 'Could not save the entry.');
    } finally {
      if (timeout !== undefined) window.clearTimeout(timeout);
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); if (!inFlight.current) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl backdrop:bg-slate-950/45 sm:p-6">
      <h2 id={titleId} className="text-lg font-semibold text-slate-900">{entry ? 'Edit Cash Flow Entry' : 'New Cash Flow Entry'}</h2>
      {companyUnavailable && (
        <div className="mt-3 rounded-lg bg-slate-100 p-3 text-sm text-slate-700">
          {companiesLoading ? <p role="status">Loading companies…</p> : companiesError ? (
            <p role="alert">Could not load companies. {companiesError}{' '}
              <button type="button" className="font-semibold underline" onClick={onRetryCompanies}>Retry loading companies</button>
            </p>
          ) : <p role="status">Add an active company before saving a cash flow entry.</p>}
        </div>
      )}
      <form onSubmit={save} className="mt-4 space-y-4">
        <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <legend className="sr-only">Cash flow entry details</legend>
          <fieldset className="min-w-0 sm:col-span-2">
            <legend className="text-sm font-medium text-slate-700">Entry type</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {(Object.keys(CASH_FLOW_TYPES) as CashFlowType[]).map(value => (
                <label key={value} className="cursor-pointer">
                  <input type="radio" name="entryType" value={value} checked={type === value}
                    onChange={() => { setType(value); setError(''); }} className="peer sr-only" />
                  <span className="block rounded-lg border border-slate-300 px-2 py-2 text-center text-sm font-semibold text-slate-700 peer-checked:border-sky-700 peer-checked:bg-sky-50 peer-checked:text-sky-900 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sky-700 peer-disabled:opacity-50">
                    {CASH_FLOW_TYPES[value]}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="text-sm font-medium text-slate-700">Company
            <select key={companyUnavailable ? 'waiting' : 'ready'} required={!canKeepUnassigned} disabled={companyUnavailable} name="companyId"
              defaultValue={companyDefault} className={fieldClass}>
              <option value="">{canKeepUnassigned ? 'Unassigned' : 'Select a company'}</option>
              {inactiveCompany && <option value={inactiveCompany.id}>{inactiveCompany.name}</option>}
              {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Amount (USD)
            <input type="text" inputMode="decimal" name="amount" required placeholder="0.00" defaultValue={entry?.amount} className={fieldClass} />
          </label>
          <label className="text-sm font-medium text-slate-700">Transaction date
            <input name="transactionDate" placeholder="DD/MM/YYYY" defaultValue={formatCalendarDate(entry ? entry.transactionDate : cashFlowToday(), '')}
              maxLength={10} className={fieldClass} />
            <span className="mt-0.5 block text-xs font-normal text-slate-500">
              {entry ? 'Leave blank to use the original recorded date.' : 'Leave blank to use today in Dhaka.'}
            </span>
          </label>
          {type === 'PAYMENT' && (
            <label className="text-sm font-medium text-slate-700">Payment method (optional)
              <select name="paymentMethod" defaultValue={entry?.paymentMethod ?? ''} className={fieldClass}>
                <option value="">Select a method</option>
                {Object.entries(CASH_FLOW_PAYMENT_METHODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          )}
          <label className="text-sm font-medium text-slate-700">Transaction reference (optional)
            <input name="transactionReference" maxLength={120} defaultValue={entry?.transactionReference ?? ''} className={fieldClass} />
          </label>
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">Comment {type === 'PAYMENT' && '(optional)'}
            <textarea name="comment" required={type === 'DEPOSIT'} placeholder={type === 'DEPOSIT' ? 'What was this flight expense for?' : undefined}
              maxLength={2000} rows={2} defaultValue={entry?.comment ?? ''} className={fieldClass} />
          </label>
        </fieldset>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className="portal-action">Cancel</button>
          <button type="submit" disabled={saving || companyUnavailable} className="portal-action portal-action-primary">
            {saving ? 'Saving…' : entry ? 'Save Changes' : type === 'PAYMENT' ? 'Save Payment' : 'Save Flight Expense'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
