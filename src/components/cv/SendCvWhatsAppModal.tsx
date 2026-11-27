import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  MessageCircle,
  Search,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/api';
import type { CvLang } from '../../lib/cv-dictionary';
import {
  buildMultiWorkerWhatsAppCaption,
  formatNormalizedPhoneDisplay,
} from '../../lib/whatsapp-utils';
import type {
  AgentCustomerItem,
  Company,
  CompanyCvTemplate,
  WorkerDetail,
  WorkerSummary,
} from '../../types/portal';
import { BatchCvResultsPanel } from './BatchCvResultsPanel';
import { CVDocumentA4 } from './CVDocumentA4';
import { useBatchCvDispatch } from './useBatchCvDispatch';

interface SendCvWhatsAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  worker?: WorkerDetail | null;
  companyOverride?: Company | null;
  templateOverride?: CompanyCvTemplate | null;
  initialLanguage?: CvLang;
  preselectedCustomerIds?: string[];
  onSent?: () => void;
}

export function SendCvWhatsAppModal({
  isOpen,
  onClose,
  worker = null,
  companyOverride = null,
  templateOverride = null,
  initialLanguage = 'AR',
  preselectedCustomerIds = [],
  onSent,
}: SendCvWhatsAppModalProps) {
  const { user, company: authCompany, template: authTemplate } = useAuth();
  const effectiveCompany = companyOverride ?? authCompany;
  const effectiveTemplate = templateOverride ?? authTemplate;

  const [customers, setCustomers] = useState<AgentCustomerItem[]>([]);
  const [gatewayConfigured, setGatewayConfigured] = useState<boolean>(true);
  const [loadingCustomers, setLoadingCustomers] = useState(false);

  const [publishedWorkers, setPublishedWorkers] = useState<WorkerSummary[]>([]);
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>(
    worker?.id ? [worker.id] : []
  );
  const [workerSearch, setWorkerSearch] = useState('');

  const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>(preselectedCustomerIds);
  const [customerSearch, setCustomerSearch] = useState('');
  const [language, setLanguage] = useState<CvLang>(initialLanguage);
  const [format, setFormat] = useState<'PDF' | 'PNG'>('PDF');
  const [caption, setCaption] = useState('');
  const [copiedCaption, setCopiedCaption] = useState(false);

  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  const {
    offscreenCvRef,
    renderTargetWorker,
    renderLanguage,
    sending,
    progress,
    error,
    setError,
    workerResults,
    directShareState,
    seedWorkerDetail,
    executeDispatch,
    resetOutputs,
  } = useBatchCvDispatch({
    gatewayConfigured,
    agentName: user?.fullName || 'Agent',
    companyId: effectiveCompany?.id,
    companyName: effectiveCompany?.nameEn || 'Recruitment Partner',
    onCompleted: onSent,
  });

  useEffect(() => {
    if (directShareState || workerResults) {
      bodyScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [directShareState, workerResults]);

  useEffect(() => {
    if (!isOpen) return;
    resetOutputs();
    setCopiedCaption(false);
    setLanguage(initialLanguage);
    setSelectedCustomerIds(preselectedCustomerIds);

    setLoadingCustomers(true);
    apiFetch<{
      gateway: { configured: boolean };
      customers: AgentCustomerItem[];
    }>('/api/whatsapp/customers')
      .then((res) => {
        setCustomers(res.customers);
        setGatewayConfigured(res.gateway.configured);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load householder contacts');
      })
      .finally(() => setLoadingCustomers(false));

    if (worker) {
      seedWorkerDetail(worker);
      setSelectedWorkerIds([worker.id]);
    } else {
      apiFetch<WorkerSummary[]>('/api/candidates')
        .then((list) => {
          setPublishedWorkers(list);
          if (list.length > 0) {
            setSelectedWorkerIds((prev) => (prev.length > 0 ? prev : [list[0].id]));
          }
        })
        .catch(() => {});
    }
  }, [isOpen, worker?.id]);

  const activeWorkersList = useMemo(() => {
    if (worker) {
      return [
        {
          id: worker.id,
          workerCode: worker.workerCode,
          fullNameEn: worker.fullNameEn,
          fullNameAr: worker.fullNameAr,
        },
      ];
    }
    const byId = new Map(publishedWorkers.map((w) => [w.id, w]));
    return selectedWorkerIds
      .map((id) => byId.get(id))
      .filter((w): w is WorkerSummary => Boolean(w));
  }, [worker, publishedWorkers, selectedWorkerIds]);

  const filteredPublishedWorkers = useMemo(() => {
    const q = workerSearch.trim().toLowerCase();
    if (!q) return publishedWorkers;
    return publishedWorkers.filter(
      (w) =>
        w.fullNameEn.toLowerCase().includes(q) ||
        (w.fullNameAr || '').toLowerCase().includes(q) ||
        w.workerCode.toLowerCase().includes(q)
    );
  }, [publishedWorkers, workerSearch]);

  const eligibleCustomers = useMemo(
    () =>
      gatewayConfigured
        ? customers.filter((c) => c.whatsappStatus === 'VERIFIED')
        : customers.filter((c) => c.whatsappStatus !== 'NOT_REGISTERED'),
    [customers, gatewayConfigured]
  );

  const filteredEligibleCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return eligibleCustomers;
    return eligibleCustomers.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        c.phoneNumber.includes(q) ||
        (c.notes || '').toLowerCase().includes(q)
    );
  }, [eligibleCustomers, customerSearch]);

  const selectedCustomers = useMemo(
    () => eligibleCustomers.filter((c) => selectedCustomerIds.includes(c.id)),
    [eligibleCustomers, selectedCustomerIds]
  );

  const toggleWorker = (id: string) => {
    setSelectedWorkerIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleCustomer = (id: string) => {
    setSelectedCustomerIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllVisible = () => {
    const ids = filteredEligibleCustomers.map((c) => c.id);
    setSelectedCustomerIds((prev) => Array.from(new Set([...prev, ...ids])));
  };

  const clearSelection = () => setSelectedCustomerIds([]);

  const previewSignedCaption = useMemo(() => {
    if (activeWorkersList.length === 0) return '';
    return buildMultiWorkerWhatsAppCaption({
      customCaption: caption,
      agentName: user?.fullName || 'Agent',
      companyName: effectiveCompany?.nameEn || 'Recruitment Partner',
      workers: activeWorkersList.map((w) => ({
        workerCode: w.workerCode,
        workerName: language === 'AR' ? w.fullNameAr || w.fullNameEn : w.fullNameEn,
      })),
      language,
    });
  }, [activeWorkersList, caption, user?.fullName, effectiveCompany?.nameEn, language]);

  const handleCopyCaption = async () => {
    if (!previewSignedCaption) return;
    try {
      await navigator.clipboard.writeText(previewSignedCaption);
      setCopiedCaption(true);
      setTimeout(() => setCopiedCaption(false), 2000);
    } catch {
      // Ignore clipboard permissions error
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeDispatch({
      workers: activeWorkersList,
      customers: selectedCustomers,
      language,
      format,
      customCaption: caption,
    });
  };

  const handleRetryFailedWorker = async (workerId: string, failedCustomerIds: string[]) => {
    const targetWorker = activeWorkersList.find((w) => w.id === workerId);
    const failedCustomers = eligibleCustomers.filter((c) => failedCustomerIds.includes(c.id));
    if (!targetWorker || failedCustomers.length === 0) return;
    await executeDispatch({
      workers: [targetWorker],
      customers: failedCustomers,
      language,
      format,
      customCaption: caption,
    });
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Send Branded CV via WhatsApp"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <MessageCircle className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Send Branded CV via WhatsApp
              </h2>
              <p className="text-xs text-slate-500">
                {gatewayConfigured
                  ? `Dispatched via platform central sender on behalf of ${effectiveCompany?.nameEn || 'your agency'}`
                  : `Direct WhatsApp share & branded CV export for ${effectiveCompany?.nameEn || 'your agency'}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Send CV modal"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body + Pinned Footer */}
        <form onSubmit={handleSend} className="flex min-h-0 flex-1 flex-col">
          <div ref={bodyScrollRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {!gatewayConfigured && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold">Direct WhatsApp Share Mode Active</p>
                  <p className="mt-0.5">
                    Central automated dispatch is currently offline. Click{' '}
                    <span className="font-semibold">Download &amp; Open WhatsApp</span> below to save
                    a separate branded CV file per candidate and open your householder&apos;s
                    WhatsApp chat with the signed greeting pre-filled.
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800"
              >
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            <BatchCvResultsPanel
              directShareState={directShareState}
              workerResults={workerResults}
              onRetryFailedWorker={handleRetryFailedWorker}
              retrying={sending}
            />

            {/* Candidate Selection (either locked to current worker or multi-picker) */}
            {worker ? (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-xs text-slate-500">Selected Candidate</p>
                  <p className="text-sm font-bold text-slate-900">
                    {worker.fullNameEn}{' '}
                    <span className="font-mono-tabular text-xs font-semibold text-sky-700">
                      ({worker.workerCode})
                    </span>
                  </p>
                </div>
                <span className="text-xs font-medium text-slate-600">
                  Branded for {effectiveCompany?.nameEn || 'Agency'}
                </span>
              </div>
            ) : (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Published Candidates ({activeWorkersList.length} selected)
                  </span>
                  <Link
                    to="/agent/send-cv"
                    onClick={onClose}
                    className="text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap"
                  >
                    Open full Send CV workspace
                  </Link>
                </div>
                <div className="mt-2 space-y-2 rounded-lg border border-slate-200 p-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={workerSearch}
                      onChange={(e) => setWorkerSearch(e.target.value)}
                      placeholder="Filter published candidates..."
                      className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs"
                    />
                  </div>
                  <div className="max-h-36 divide-y divide-slate-100 overflow-y-auto">
                    {filteredPublishedWorkers.length === 0 ? (
                      <p className="py-3 text-center text-xs text-slate-500">
                        No published candidates found.
                      </p>
                    ) : (
                      filteredPublishedWorkers.map((w) => {
                        const checked = selectedWorkerIds.includes(w.id);
                        return (
                          <label
                            key={w.id}
                            className="flex cursor-pointer items-center justify-between gap-2 px-1 py-2 hover:bg-slate-50"
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleWorker(w.id)}
                                className="h-4 w-4 rounded border-slate-300 text-slate-900"
                              />
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-slate-900">
                                  {w.fullNameEn}
                                </span>
                                <span className="font-mono-tabular block text-[11px] text-slate-500">
                                  {w.workerCode} · {w.occupationCode}
                                </span>
                              </span>
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Language & File Format Controls */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <span className="block text-xs font-semibold text-slate-700">CV Language</span>
                <div
                  role="group"
                  aria-label="WhatsApp CV Language"
                  className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
                >
                  <button
                    type="button"
                    onClick={() => setLanguage('EN')}
                    className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      language === 'EN'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    English (EN)
                  </button>
                  <button
                    type="button"
                    onClick={() => setLanguage('AR')}
                    className={`font-arabic rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      language === 'AR'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span dir="rtl">العربية</span> <span dir="ltr">(AR)</span>
                  </button>
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-700">
                  Attachment Format
                </span>
                <div
                  role="group"
                  aria-label="WhatsApp CV Format"
                  className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
                >
                  <button
                    type="button"
                    onClick={() => setFormat('PDF')}
                    className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      format === 'PDF'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    PDF Document
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormat('PNG')}
                    className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      format === 'PNG'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    PNG Image
                  </button>
                </div>
              </div>
            </div>

            {/* Householder Recipients Selector */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  {gatewayConfigured ? 'Verified Householder Recipients' : 'Householder Recipients'}{' '}
                  ({selectedCustomerIds.length} selected)
                </span>
                {eligibleCustomers.length > 0 && (
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={selectAllVisible}
                      className="font-medium text-sky-700 hover:underline"
                    >
                      Select visible
                    </button>
                    {selectedCustomerIds.length > 0 && (
                      <button
                        type="button"
                        onClick={clearSelection}
                        className="font-medium text-slate-500 hover:text-slate-800"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}
              </div>

              {loadingCustomers ? (
                <div className="mt-2 rounded-lg border border-slate-200 p-4 text-xs text-slate-500">
                  Loading your householder contacts...
                </div>
              ) : eligibleCustomers.length === 0 ? (
                <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                  <p className="font-semibold text-slate-800">
                    {gatewayConfigured
                      ? 'No WhatsApp-verified householders in your directory yet.'
                      : 'No eligible householders in your directory yet.'}
                  </p>
                  <p className="mt-1">
                    {gatewayConfigured
                      ? 'Only contacts with status Verified on WhatsApp can receive automated CV dispatches.'
                      : 'Add a householder contact in My Customers to share candidate CVs via WhatsApp.'}
                  </p>
                  <Link
                    to="/agent/customers"
                    onClick={onClose}
                    className="mt-2.5 inline-block rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Manage My Customers
                  </Link>
                </div>
              ) : (
                <div className="mt-2 space-y-2 rounded-lg border border-slate-200 p-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder="Filter householders..."
                      className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs"
                    />
                  </div>
                  <div className="max-h-44 divide-y divide-slate-100 overflow-y-auto">
                    {filteredEligibleCustomers.length === 0 ? (
                      <p className="py-3 text-center text-xs text-slate-500">
                        No matching householders found.
                      </p>
                    ) : (
                      filteredEligibleCustomers.map((c) => {
                        const checked = selectedCustomerIds.includes(c.id);
                        return (
                          <label
                            key={c.id}
                            className="flex cursor-pointer items-center justify-between gap-3 px-1 py-2 hover:bg-slate-50"
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleCustomer(c.id)}
                                className="h-4 w-4 rounded border-slate-300 text-slate-900"
                              />
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-slate-900">
                                  {c.fullName}
                                </span>
                                <span className="font-mono-tabular block text-[11px] text-slate-500">
                                  {formatNormalizedPhoneDisplay(c.countryCode, c.phoneNumber)}
                                </span>
                              </span>
                            </span>
                            {c.whatsappStatus === 'VERIFIED' ? (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-emerald-700 whitespace-nowrap">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Verified
                              </span>
                            ) : (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                                <AlertCircle className="h-3.5 w-3.5" />
                                Unverified
                              </span>
                            )}
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Greeting Message + Appended Signature Preview */}
            <div>
              <label
                htmlFor="wa-caption-input"
                className="block text-xs font-semibold text-slate-700"
              >
                Greeting Message (Optional)
              </label>
              <textarea
                id="wa-caption-input"
                rows={2}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Write a personal note for the family (leave blank for standard greeting)..."
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
              {previewSignedCaption && (
                <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-slate-700">WhatsApp Caption Preview:</p>
                    <button
                      type="button"
                      onClick={handleCopyCaption}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-100/70"
                    >
                      {copiedCaption ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Copy text</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p
                    dir={language === 'AR' ? 'rtl' : 'ltr'}
                    className={`mt-1 whitespace-pre-line ${
                      language === 'AR' ? 'font-arabic text-right' : ''
                    }`}
                  >
                    {previewSignedCaption}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Pinned Footer Actions */}
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-slate-200 bg-white px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={sending || activeWorkersList.length === 0 || selectedCustomerIds.length === 0}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap ${
                gatewayConfigured
                  ? 'bg-slate-900 hover:bg-slate-800'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {sending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>
                    {progress
                      ? `${gatewayConfigured ? 'Sending' : 'Generating'} ${progress.current}/${progress.total}...`
                      : gatewayConfigured
                        ? 'Generating & Sending...'
                        : 'Generating CV...'}
                  </span>
                </>
              ) : gatewayConfigured ? (
                <>
                  <Send className="h-3.5 w-3.5" />
                  <span>
                    {workerResults
                      ? 'Send Again'
                      : `Send ${activeWorkersList.length} ${
                          activeWorkersList.length === 1 ? 'CV' : 'CVs'
                        } (${language}) to ${selectedCustomerIds.length || 0}`}
                  </span>
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    Download {activeWorkersList.length}{' '}
                    {activeWorkersList.length === 1 ? 'CV' : 'CVs'} ({format} · {language}) &amp;
                    Open WhatsApp ({selectedCustomerIds.length || 0})
                  </span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Offscreen A4 Branded CV Generator Target */}
        {renderTargetWorker && (
          <div
            className="pointer-events-none fixed -left-[9999px] top-0 opacity-100"
            aria-hidden="true"
          >
            <CVDocumentA4
              ref={offscreenCvRef}
              candidate={renderTargetWorker}
              company={effectiveCompany}
              template={effectiveTemplate}
              language={renderLanguage}
            />
          </div>
        )}
      </div>
    </div>
  );
}
