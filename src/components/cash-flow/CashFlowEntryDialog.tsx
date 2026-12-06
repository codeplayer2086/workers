import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { formatCalendarDate } from '../../lib/date-format';
import { apiFetch } from '../../lib/api';
import {
  CASH_FLOW_CURRENCIES, CASH_FLOW_PAYMENT_METHODS, CASH_FLOW_TYPES, cashFlowEntrySchema, cashFlowToday,
  parseCashFlowDisplayDate, type CashFlowCurrency, type CashFlowOptions, type CashFlowType,
} from '../../lib/cash-flow';

const fieldClass = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900';

export function CashFlowEntryDialog({
  companies, defaultCompany, defaultCurrency, onClose, onSaved,
}: {
  companies: CashFlowOptions['companies'];
  defaultCompany: string;
  defaultCurrency: CashFlowCurrency;
  onClose: () => void;
  onSaved: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const submission = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const [type, setType] = useState<CashFlowType>('PAYMENT');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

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
      companyId: fields.get('companyId'),
      amount: fields.get('amount'),
      currency: fields.get('currency'),
      transactionReference: fields.get('transactionReference'),
      paymentMethod: type === 'PAYMENT' ? fields.get('paymentMethod') || null : null,
      comment: String(fields.get('comment') || ''),
    };
    const fingerprint = JSON.stringify(payload);
    if (submission.current?.fingerprint !== fingerprint) {
      submission.current = { fingerprint, requestId: crypto.randomUUID() };
    }
    const parsed = cashFlowEntrySchema.safeParse({ ...payload, requestId: submission.current.requestId });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check the entry.');
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      await apiFetch('/api/cash-flow', { method: 'POST', body: JSON.stringify(parsed.data) });
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the entry.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); if (!inFlight.current) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl backdrop:bg-slate-950/45 sm:p-6">
      <h2 id={titleId} className="text-lg font-semibold text-slate-900">New Cash Flow Entry</h2>
      <form onSubmit={save} className="mt-4 space-y-4">
        <fieldset disabled={saving} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <legend className="sr-only">Cash flow entry details</legend>
          <label className="text-sm font-medium text-slate-700">Entry type
            <select autoFocus value={type} onChange={event => setType(event.target.value as CashFlowType)} className={fieldClass}>
              {Object.entries(CASH_FLOW_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Company
            <select required name="companyId" defaultValue={companies.some(company => company.id === defaultCompany) ? defaultCompany : ''} className={fieldClass}>
              <option value="">Select a company</option>
              {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Amount
            <input type="text" inputMode="decimal" name="amount" required placeholder="0.00" className={fieldClass} />
          </label>
          <label className="text-sm font-medium text-slate-700">Currency
            <select name="currency" defaultValue={defaultCurrency} className={fieldClass}>
              {CASH_FLOW_CURRENCIES.map(currency => <option key={currency}>{currency}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Transaction date
            <input name="transactionDate" placeholder="DD/MM/YYYY" defaultValue={formatCalendarDate(cashFlowToday())}
              maxLength={10} className={fieldClass} />
            <span className="mt-0.5 block text-xs font-normal text-slate-500">Leave blank to use today in Dhaka.</span>
          </label>
          {type === 'PAYMENT' && (
            <label className="text-sm font-medium text-slate-700">Payment method (optional)
              <select name="paymentMethod" defaultValue="" className={fieldClass}>
                <option value="">Select a method</option>
                {Object.entries(CASH_FLOW_PAYMENT_METHODS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          )}
          <label className="text-sm font-medium text-slate-700">Transaction reference (optional)
            <input name="transactionReference" maxLength={120} className={fieldClass} />
          </label>
          <label className="text-sm font-medium text-slate-700 sm:col-span-2">Comment {type === 'PAYMENT' && '(optional)'}
            <textarea name="comment" required={type === 'DEPOSIT'} placeholder={type === 'DEPOSIT' ? 'What was this expense for?' : undefined}
              maxLength={2000} rows={2} className={fieldClass} />
          </label>
        </fieldset>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className="portal-action">Cancel</button>
          <button type="submit" disabled={saving || !companies.length} className="portal-action portal-action-primary">
            {saving ? 'Saving…' : type === 'PAYMENT' ? 'Save Payment' : 'Save Expense'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
