import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { MessageCircle } from 'lucide-react';
import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { apiFetch } from '../../lib/api';
import {
  formatNormalizedPhoneDisplay,
  normalizeWhatsAppPhone,
  WHATSAPP_COUNTRY_CODES,
  type WhatsAppVerificationStatus,
} from '../../lib/whatsapp-utils';
import type { AgentCustomerItem } from '../../types/portal';

export type SavedAgentCustomer = {
  customer: AgentCustomerItem;
  whatsappStatus: WhatsAppVerificationStatus;
  gatewayWarning: string | null;
};

type FormProps = {
  canVerifyNumbers?: boolean;
  onSaved: (result: SavedAgentCustomer) => void;
  onSubmitStart?: () => void;
  onCancel?: () => void;
  onBusyChange?: (busy: boolean) => void;
};

const fieldClass = 'mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:opacity-60';

export function AgentCustomerForm({ onSaved, onSubmitStart, onCancel, onBusyChange, canVerifyNumbers = true }: FormProps) {
  const { t } = useCompanyLocale();
  const fieldId = useId();
  const [fullName, setFullName] = useState('');
  const [countryCode, setCountryCode] = useState('+966');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  let normalizedPreview: string | null = null;
  if (phoneNumber.trim()) {
    try {
      normalizedPreview = formatNormalizedPhoneDisplay(countryCode, normalizeWhatsAppPhone(countryCode, phoneNumber));
    } catch {
      // Wait for a complete number before showing the preview.
    }
  }

  const phoneExample = WHATSAPP_COUNTRY_CODES.find(option => option.code === countryCode)?.example;
  const fieldLayout = onCancel ? '' : 'md:col-span-3';

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setSubmitting(true);
    onSubmitStart?.();
    onBusyChange?.(true);
    try {
      const result = await apiFetch<SavedAgentCustomer>('/api/whatsapp/customers', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          countryCode,
          phoneNumber: phoneNumber.trim(),
          notes: notes.trim() || null,
        }),
      });
      setFullName('');
      setPhoneNumber('');
      setNotes('');
      onSaved(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Failed to save customer'));
    } finally {
      inFlight.current = false;
      setSubmitting(false);
      onBusyChange?.(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className={onCancel ? 'mt-4 grid grid-cols-1 gap-4' : 'mt-4 grid grid-cols-1 gap-4 md:grid-cols-12'}>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 md:col-span-full">{error}</p>}
      <div className={fieldLayout}>
        <label htmlFor={fieldId + '-name'} className="block text-xs font-semibold text-slate-700">{t('Householder Full Name *')}</label>
        <input id={fieldId + '-name'} autoFocus={Boolean(onCancel)} required type="text" minLength={2} maxLength={200}
          value={fullName} onChange={event => setFullName(event.target.value)} disabled={submitting}
          placeholder={t('e.g. Abdullah Al-Mansoor')} className={fieldClass} />
      </div>

      <div className={fieldLayout}>
        <label htmlFor={fieldId + '-country'} className="block text-xs font-semibold text-slate-700">{t('Country Code *')}</label>
        <select id={fieldId + '-country'} value={countryCode} onChange={event => setCountryCode(event.target.value)}
          disabled={submitting} className={fieldClass + ' font-mono-tabular'}>
          {WHATSAPP_COUNTRY_CODES.map(({ code, country }) => <option key={code} value={code}>{code} · {country}</option>)}
        </select>
      </div>

      <div className={fieldLayout}>
        <label htmlFor={fieldId + '-phone'} className="block text-xs font-semibold text-slate-700">{t('WhatsApp Number *')}</label>
        <input id={fieldId + '-phone'} required type="tel" minLength={6} maxLength={32} dir="ltr"
          value={phoneNumber} onChange={event => setPhoneNumber(event.target.value)} disabled={submitting}
          placeholder={phoneExample} className={fieldClass + ' font-mono-tabular'} />
        {normalizedPreview && <p dir="ltr" className="mt-1 font-mono-tabular text-[11px] text-slate-500">{normalizedPreview}</p>}
      </div>

      <div className={fieldLayout}>
        <label htmlFor={fieldId + '-notes'} className="block text-xs font-semibold text-slate-700">{t('Family / Visa Notes (Optional)')}</label>
        <input id={fieldId + '-notes'} type="text" maxLength={1000} value={notes}
          onChange={event => setNotes(event.target.value)} disabled={submitting}
          placeholder={t('e.g. Riyadh villa, baby care')} className={fieldClass} />
      </div>

      <div className="flex flex-wrap justify-end gap-2 md:col-span-full">
        {onCancel && <button type="button" disabled={submitting} onClick={onCancel}
          className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50">{t('Cancel')}</button>}
        <button type="submit" disabled={submitting} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
          {submitting ? t(canVerifyNumbers ? 'Verifying & Saving...' : 'Saving…') : t(canVerifyNumbers && !onCancel ? 'Add & Verify on WhatsApp' : 'Save Customer')}
        </button>
      </div>
    </form>
  );
}

export function AddCustomerDialog({ onClose, onSaved, canVerifyNumbers }: Pick<FormProps, 'onSaved' | 'canVerifyNumbers'> & { onClose: () => void }) {
  const { t, isAr } = useCompanyLocale();
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={ref} dir={isAr ? 'rtl' : 'ltr'} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/40 sm:p-6">
      <h2 id={titleId} className="text-lg font-semibold">{t('Add Customer')}</h2>
      <AgentCustomerForm canVerifyNumbers={canVerifyNumbers} onSaved={onSaved} onCancel={onClose} onBusyChange={setBusy} />
    </dialog>
  );
}
