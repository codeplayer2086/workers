import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { CvFormatSelector, useCvLayout } from './CvFormatSelector';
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
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { hasEmployeePermission } from '../../lib/employee-permissions';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/api';
import type { CvLang } from '../../lib/cv-dictionary';
import {
  buildMultiWorkerWhatsAppCaption,
  canReceiveWhatsAppCv,
  type WhatsAppDispatchStatus,
  formatNormalizedPhoneDisplay,
} from '../../lib/whatsapp-utils';
import type {
  AgentCustomerItem,
  CvRecipient,
  Company,
  CompanyCvTemplate,
  WorkerDetail,
  WorkerSummary,
} from '../../types/portal';
import { AddCustomerDialog, type SavedAgentCustomer } from '../common/AgentCustomerForm';
import { BatchCvResultsPanel } from './BatchCvResultsPanel';
import { CVDocumentA4 } from './CVDocumentA4';
import { useBatchCvDispatch } from './useBatchCvDispatch';

interface SendCvWhatsAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  worker?: WorkerDetail | null;
  preselectedWorkerIds?: string[];
  companyOverride?: Company | null;
  templateOverride?: CompanyCvTemplate | null;
  preselectedCustomerIds?: string[];
  onCustomerAdded?: (customer: AgentCustomerItem) => void;
  onSent?: () => void;
}

const noSelection: string[] = [];
export function SendCvWhatsAppModal({
  isOpen,
  onClose,
  worker = null,
  preselectedWorkerIds = noSelection,
  companyOverride = null,
  templateOverride = null,
  preselectedCustomerIds = noSelection,
  onCustomerAdded,
  onSent,
}: SendCvWhatsAppModalProps) {
  const { t } = useCompanyLocale();
  const [cvLayout, setCvLayout] = useCvLayout();
  const { user, company: authCompany, template: authTemplate } = useAuth();
  const canManageCustomers = user?.role === 'COMPANY' || hasEmployeePermission(user, 'customers.manage');
  const recipientsUrl = canManageCustomers ? '/api/whatsapp/customers' : '/api/whatsapp/recipients';
  const isStaff = user?.role === 'ADMIN' || user?.role === 'EMPLOYEE';
  const [staffCompanies, setStaffCompanies] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const selectedStaffCompany = useMemo(
    () => staffCompanies.find((c) => c.id === selectedCompanyId) ?? null,
    [staffCompanies, selectedCompanyId]
  );
  const effectiveCompany = companyOverride ?? (isStaff ? selectedStaffCompany : authCompany);
  const effectiveTemplate = templateOverride ?? (isStaff ? (selectedStaffCompany?.template ?? null) : authTemplate);

  const [customers, setCustomers] = useState<CvRecipient[]>([]);
  const [gateway, setGateway] = useState<WhatsAppDispatchStatus | null>(null);
  const [loadingCustomers, setLoadingCustomers] = useState(false);

  const [multiWorkerMode, setMultiWorkerMode] = useState<boolean>(!worker);
  const [publishedWorkers, setPublishedWorkers] = useState<WorkerSummary[]>([]);
  const [loadingWorkers, setLoadingWorkers] = useState(false);
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>(() =>
    worker?.id ? [worker.id] : preselectedWorkerIds
  );
  const [workerSearch, setWorkerSearch] = useState('');

  const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>(preselectedCustomerIds);
  const [customerSearch, setCustomerSearch] = useState('');
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [addedCustomer, setAddedCustomer] = useState<AgentCustomerItem | null>(null);
  const [language, setLanguage] = useState<CvLang>('EN');
  const [format, setFormat] = useState<'PDF' | 'PNG'>('PDF');
  const gatewayConfigured = gateway?.automatedFormats.includes(format) ?? false;
  const cloudDispatch = gateway?.provider === 'cloud' && gatewayConfigured;
  const requiresVerification = gateway?.provider === 'gateway';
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
    cloudDispatch,
    agentName: user?.fullName || t("Company"),
    companyId: effectiveCompany?.id,
    companyName: effectiveCompany?.nameEn || 'Recruitment Partner',
    onCompleted: onSent,
  });

  useEffect(() => {
    if (directShareState || workerResults) {
      bodyScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [directShareState, workerResults]);

  const loadPublishedWorkers = (fallbackIds: string[]) => {
    setLoadingWorkers(true);
    apiFetch<WorkerSummary[]>('/api/candidates')
      .then((list) => {
        setPublishedWorkers(list);
        const validIds = new Set(list.map((w) => w.id));
        setSelectedWorkerIds((prev) => {
          const base = prev.length > 0 ? prev : fallbackIds;
          const filtered = base.filter((id) => validIds.has(id));
          if (filtered.length > 0) return filtered;
          return list.length > 0 ? [list[0].id] : [];
        });
      })
      .catch(() => {})
      .finally(() => setLoadingWorkers(false));
  };

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    resetOutputs();
    setCopiedCaption(false);
    setSelectedCustomerIds(preselectedCustomerIds);
    setWorkerSearch('');
    setCustomerSearch('');
    setAddingCustomer(false);
    setAddedCustomer(null);

    setLoadingCustomers(true);
    apiFetch<{
      gateway: WhatsAppDispatchStatus;
      customers: CvRecipient[];
    }>(recipientsUrl)
      .then((res) => {
        if (!active) return;
        setCustomers(res.customers);
        setGateway(res.gateway);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load householder contacts');
      })
      .finally(() => { if (active) setLoadingCustomers(false); });

    if (isStaff && !companyOverride) {
      apiFetch<Company[]>('/api/admin/companies')
        .then((list) => {
          if (!active) return;
          setStaffCompanies(list);
          setSelectedCompanyId((prev) => {
            if (prev && list.some((c) => c.id === prev)) return prev;
            return (list.find((c) => c.isActive) ?? list[0])?.id ?? '';
          });
        })
        .catch(() => {});
    }

    if (worker) {
      seedWorkerDetail(worker);
      setMultiWorkerMode(false);
      setSelectedWorkerIds([worker.id]);
    } else {
      setMultiWorkerMode(true);
      setSelectedWorkerIds(preselectedWorkerIds);
      loadPublishedWorkers(preselectedWorkerIds);
    }
    return () => { active = false; };
  }, [isOpen, worker?.id, preselectedWorkerIds, preselectedCustomerIds, recipientsUrl]);

  const handleEnableMultiWorkerMode = () => {
    setMultiWorkerMode(true);
    const initialIds = worker?.id ? [worker.id] : selectedWorkerIds;
    setSelectedWorkerIds(initialIds);
    if (publishedWorkers.length === 0) {
      loadPublishedWorkers(initialIds);
    }
  };

  const activeWorkersList = useMemo(() => {
    if (worker && !multiWorkerMode) {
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
    if (worker && !byId.has(worker.id)) {
      byId.set(worker.id, {
        id: worker.id,
        workerCode: worker.workerCode,
        status: worker.status,
        fullNameEn: worker.fullNameEn,
        fullNameAr: worker.fullNameAr,
        dateOfBirth: worker.dateOfBirth,
        age: worker.age ?? 0,
        gender: worker.gender,
        religion: worker.religion,
        maritalStatus: worker.maritalStatus,
        passportNumber: worker.passportNumber,
        occupationCode: worker.occupationCode,
        expectedSalarySar: worker.expectedSalarySar,
        experienceYears: worker.experienceYears,
        facePhotoPath: worker.facePhotoPath,
        fullBodyPhotoPath: worker.fullBodyPhotoPath,
        contractedCompanyId: worker.contractedCompanyId ?? null,
        contractedAt: worker.contractedAt ?? null,
        updatedAt: '',
      });
    }
    return selectedWorkerIds
      .map((id) => byId.get(id))
      .filter((w): w is WorkerSummary => Boolean(w));
  }, [worker, multiWorkerMode, publishedWorkers, selectedWorkerIds]);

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
    () => customers.filter(customer => canReceiveWhatsAppCv(customer.whatsappStatus, requiresVerification)),
    [customers, requiresVerification]
  );

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        c.phoneNumber.includes(q) ||
        (c.notes || '').toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  const selectedCustomers = useMemo(
    () => eligibleCustomers.filter((c) => selectedCustomerIds.includes(c.id)),
    [eligibleCustomers, selectedCustomerIds]
  );
  const visibleEligibleCustomers = filteredCustomers.filter(customer => canReceiveWhatsAppCv(customer.whatsappStatus, requiresVerification));

  function handleCustomerAdded({ customer }: SavedAgentCustomer) {
    setCustomers(prev => [customer, ...prev.filter(entry => entry.id !== customer.id)]);
    setCustomerSearch('');
    if (canReceiveWhatsAppCv(customer.whatsappStatus, requiresVerification)) {
      setSelectedCustomerIds(prev => prev.includes(customer.id) ? prev : [...prev, customer.id]);
    }
    setAddedCustomer(customer);
    setAddingCustomer(false);
    onCustomerAdded?.(customer);
  }

  const toggleWorker = (id: string) => {
    setSelectedWorkerIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllVisibleWorkers = () => {
    const ids = filteredPublishedWorkers.map((w) => w.id);
    setSelectedWorkerIds((prev) => Array.from(new Set([...prev, ...ids])));
  };

  const clearWorkerSelection = () => setSelectedWorkerIds([]);

  const toggleCustomer = (id: string) => {
    setSelectedCustomerIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllVisible = () => {
    const ids = visibleEligibleCustomers.map((c) => c.id);
    setSelectedCustomerIds((prev) => Array.from(new Set([...prev, ...ids])));
  };

  const clearSelection = () => setSelectedCustomerIds([]);

  const previewSignedCaption = useMemo(() => {
    if (activeWorkersList.length === 0) return '';
    return buildMultiWorkerWhatsAppCaption({
      customCaption: caption,
      agentName: user?.fullName || t("Company"),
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
      preserveExistingResults: true,
    });
  };

  if (!isOpen) return null;

  return (
    <>
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Send Branded CV via WhatsApp")}
      className="portal-sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 p-4"
      onClick={onClose}
    >
      <div
        className="portal-sheet-panel flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 px-4 pt-2 sm:contents"><CvFormatSelector value={cvLayout} onChange={setCvLayout} /></div>
        {/* Header */}
        <div className="portal-sheet-heading flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <MessageCircle className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">{t("Send Branded CV via WhatsApp")}</h2>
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
            className="grid rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 max-sm:min-w-11 max-sm:place-items-center"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body + Pinned Footer */}
        <form onSubmit={handleSend} className="flex min-h-0 flex-1 flex-col">
          <div ref={bodyScrollRef} className="portal-sheet-body min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {gateway && !gatewayConfigured && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold">{t("Direct WhatsApp Share Mode Active")}</p>
                  <p className="mt-0.5">
                    {gateway.provider === 'cloud' ? t("This file format uses direct WhatsApp sharing.") : <>
                      Central automated dispatch is currently offline. Click{' '}
                      <span className="font-semibold">{t("Download & Open WhatsApp")}</span>{t("below to save a separate branded CV file per candidate and open your householder's WhatsApp chat with the signed greeting pre-filled.")}
                    </>}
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
            {worker && !multiWorkerMode ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-xs text-slate-500">{t("Selected Candidate")}</p>
                  <p className="text-sm font-bold text-slate-900">
                    {worker.fullNameEn}{' '}
                    <span className="font-mono-tabular text-xs font-semibold text-sky-700">
                      ({worker.workerCode})
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-medium text-slate-600">
                    Branded for {effectiveCompany?.nameEn || 'Agency'}
                  </span>
                  <button
                    type="button"
                    onClick={handleEnableMultiWorkerMode}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-sky-700 hover:bg-slate-100 whitespace-nowrap"
                  >{t("+ Select more CVs")}</button>
                </div>
              </div>
            ) : (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Published Candidates ({activeWorkersList.length} selected)
                  </span>
                  <div className="flex items-center gap-3 text-xs">
                    {publishedWorkers.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={selectAllVisibleWorkers}
                          className="font-medium text-sky-700 hover:underline"
                        >{t("Select visible")}</button>
                        {selectedWorkerIds.length > 0 && (
                          <button
                            type="button"
                            onClick={clearWorkerSelection}
                            className="font-medium text-slate-500 hover:text-slate-800"
                          >{t("Clear")}</button>
                        )}
                      </>
                    )}
                    <Link
                      to="/agent/send-cv"
                      onClick={onClose}
                      className="font-semibold text-sky-700 hover:underline whitespace-nowrap"
                    >{t("Open full workspace")}</Link>
                  </div>
                </div>
                {activeWorkersList.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {activeWorkersList.map((w) => (
                      <span
                        key={w.id}
                        className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-900"
                      >
                        <span className="font-mono-tabular">{w.workerCode}</span>
                        <span className="max-w-[120px] truncate font-normal text-sky-700">
                          {w.fullNameEn}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleWorker(w.id)}
                          aria-label={`Remove ${w.workerCode}`}
                          className="rounded text-sky-600 hover:text-sky-900"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="mt-2 space-y-2 rounded-lg border border-slate-200 p-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={workerSearch}
                      onChange={(e) => setWorkerSearch(e.target.value)}
                      placeholder="Filter published candidates by name or code..."
                      className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs"
                    />
                  </div>
                  <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto">
                    {loadingWorkers ? (
                      <p className="py-3 text-center text-xs text-slate-500">{t("Loading published candidates...")}</p>
                    ) : filteredPublishedWorkers.length === 0 ? (
                      <p className="py-3 text-center text-xs text-slate-500">{t("No published candidates found.")}</p>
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

            {/* Company header selector (for staff without fixed override) + Bilingual format controls */}
            {isStaff && !companyOverride && staffCompanies.length > 0 && (
              <div>
                <label htmlFor="wa-company-header" className="block text-xs font-semibold text-slate-700">
                  Company CV Header
                </label>
                <select
                  id="wa-company-header"
                  value={selectedCompanyId}
                  onChange={(e) => setSelectedCompanyId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
                >
                  {staffCompanies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nameEn}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <span className="block text-xs font-semibold text-slate-700">{t("CV Language")}</span>
                <div role="group" aria-label="WhatsApp CV Language" className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                  {(['EN', 'AR'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setLanguage(lang)}
                      className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                        language === lang ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {lang === 'EN' ? 'English' : 'العربية'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="block text-xs font-semibold text-slate-700">{t("Attachment Format")}</span>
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
                  >{t("PDF Document")}</button>
                  <button
                    type="button"
                    onClick={() => setFormat('PNG')}
                    className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      format === 'PNG'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >{t("PNG Image")}</button>
                </div>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">
                  {t('Customers')} ({selectedCustomers.length} {t('selected')})
                </span>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  {visibleEligibleCustomers.length > 0 && (
                    <button
                      type="button"
                      onClick={selectAllVisible}
                      className="font-medium text-sky-700 hover:underline"
                    >{t("Select visible")}</button>
                  )}
                  {selectedCustomers.length > 0 && (
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="font-medium text-slate-500 hover:text-slate-800"
                    >{t("Clear")}</button>
                  )}
                  {canManageCustomers && <button type="button" disabled={loadingCustomers || sending} onClick={() => setAddingCustomer(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">
                    <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />{t('Add Customer')}
                  </button>}
                </div>
              </div>

              {addedCustomer && (
                <p role="status" className="mt-2 text-xs text-slate-600">
                  {addedCustomer.fullName} · {canReceiveWhatsAppCv(addedCustomer.whatsappStatus, requiresVerification)
                    ? t('Saved and selected')
                    : addedCustomer.whatsappStatus === 'NOT_REGISTERED'
                      ? t('Saved. This number is not registered on WhatsApp.')
                      : t('Saved. WhatsApp verification is required before sending.')}
                </p>
              )}
              {loadingCustomers ? (
                <div className="mt-2 rounded-lg border border-slate-200 p-4 text-xs text-slate-500">{t("Loading your householder contacts...")}</div>
              ) : customers.length === 0 ? (
                <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                  {canManageCustomers ? t('Add a customer to send a CV.') : 'No eligible recipients.'}
                </div>
              ) : (
                <div className="mt-2 space-y-2 rounded-lg border border-slate-200 p-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      aria-label={t('Search customers')}
                      placeholder={t(canManageCustomers ? 'Search name, phone, notes...' : 'Search by name or phone')}
                      className="w-full rounded-lg border border-slate-200 py-1.5 ps-8 pe-3 text-xs"
                    />
                  </div>
                  <div className="max-h-44 divide-y divide-slate-100 overflow-y-auto">
                    {filteredCustomers.length === 0 ? (
                      <p className="py-3 text-center text-xs text-slate-500">{t("No matching householders found.")}</p>
                    ) : (
                      filteredCustomers.map((c) => {
                        const eligible = canReceiveWhatsAppCv(c.whatsappStatus, requiresVerification);
                        return (
                          <label
                            key={c.id}
                            className={`flex items-center justify-between gap-2 px-1 py-2 max-sm:min-h-11 sm:gap-3 ${eligible ? 'cursor-pointer hover:bg-slate-50' : 'cursor-default'}`}
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={eligible && selectedCustomerIds.includes(c.id)}
                                disabled={!eligible}
                                onChange={() => toggleCustomer(c.id)}
                                className="h-4 w-4 rounded border-slate-300 text-slate-900"
                              />
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-slate-900">
                                  {c.fullName}
                                </span>
                                <span className="font-mono-tabular block break-all text-[11px] text-slate-500 sm:break-normal">
                                  {formatNormalizedPhoneDisplay(c.countryCode, c.phoneNumber)}
                                </span>
                              </span>
                            </span>
                            {c.whatsappStatus === 'VERIFIED' ? (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-emerald-700 whitespace-nowrap">
                                <CheckCircle2 className="h-3.5 w-3.5" />{t("Verified")}</span>
                            ) : c.whatsappStatus === 'NOT_REGISTERED' ? (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-red-700">
                                <XCircle className="h-3.5 w-3.5" />{t('Not Registered')}</span>
                            ) : (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                                <AlertCircle className="h-3.5 w-3.5" />{t("Unverified")}</span>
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
              >{t("Greeting Message (Optional)")}</label>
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
                    <p className="font-semibold text-slate-700">{t("WhatsApp Caption Preview:")}</p>
                    <button
                      type="button"
                      onClick={handleCopyCaption}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-100/70"
                    >
                      {copiedCaption ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" />
                          <span>{t("Copied")}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>{t("Copy text")}</span>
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
            {activeWorkersList.length > 0 && selectedCustomers.length > 0 && (
              <div className="rounded-lg border border-sky-200 bg-sky-50/80 px-3.5 py-2.5 text-xs text-sky-950">
                {gatewayConfigured ? (
                  <p>
                    <span className="font-semibold">{t("Batch Dispatch Summary:")}</span>{' '}
                    <span className="font-mono-tabular font-semibold">
                      {activeWorkersList.length}{' '}
                      {activeWorkersList.length === 1 ? 'CV' : 'CVs'} ×{' '}
                      {selectedCustomers.length}{' '}
                      {selectedCustomers.length === 1 ? 'recipient' : 'recipients'}
                    </span>{' '}
                    ={' '}
                    <span className="font-mono-tabular font-bold">
                      {activeWorkersList.length * selectedCustomers.length}
                    </span>{' '}
                    total WhatsApp deliveries
                  </p>
                ) : (
                  <p>
                    <span className="font-semibold">{t("Direct Share Summary:")}</span>{' '}
                    <span className="font-mono-tabular font-semibold">
                      {activeWorkersList.length}{' '}
                      {activeWorkersList.length === 1 ? 'CV file' : 'CV files'}
                    </span>{' '}
                    will be downloaded for{' '}
                    <span className="font-mono-tabular font-semibold">
                      {selectedCustomers.length}{' '}
                      {selectedCustomers.length === 1 ? 'WhatsApp chat' : 'WhatsApp chats'}
                    </span>
                    .
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Pinned Footer Actions */}
          <div className="portal-sheet-footer flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white px-6 py-4 sm:gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >{t("Close")}</button>
            <button
              type="submit"
              disabled={sending || activeWorkersList.length === 0 || selectedCustomers.length === 0}
              className={`inline-flex min-w-0 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 max-sm:flex-1 sm:px-4 sm:whitespace-nowrap ${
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
                      ? `${
                          progress.phase === 'sending'
                            ? 'Sending'
                            : progress.phase === 'downloading'
                              ? 'Downloading'
                              : 'Generating'
                        } ${progress.current}/${progress.total} (${progress.workerCode})...`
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
                        } (${language}) to ${selectedCustomers.length || 0}`}
                  </span>
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    Download {activeWorkersList.length}{' '}
                    {activeWorkersList.length === 1 ? 'CV' : 'CVs'} ({format} · {language}) &amp;
                    Open WhatsApp ({selectedCustomers.length || 0})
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
              hideSensitiveDetails={cloudDispatch}
                  layout={cvLayout}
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
    {canManageCustomers && addingCustomer && <AddCustomerDialog canVerifyNumbers={gateway?.canVerifyNumbers === true} onClose={() => setAddingCustomer(false)} onSaved={handleCustomerAdded} />}
    </>
  );
}
