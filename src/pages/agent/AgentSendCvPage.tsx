import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { CvFormatSelector, useCvLayout } from '../../components/cv/CvFormatSelector';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { AddCustomerDialog, type SavedAgentCustomer } from '../../components/common/AgentCustomerForm';
import { PrivateImage } from '../../components/common/PrivateImage';
import { BatchCvResultsPanel } from '../../components/cv/BatchCvResultsPanel';
import { CVDocumentA4 } from '../../components/cv/CVDocumentA4';
import { useBatchCvDispatch } from '../../components/cv/useBatchCvDispatch';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { useAuth } from '../../context/AuthContext';
import { hasEmployeePermission } from '../../lib/employee-permissions';
import { apiFetch } from '../../lib/api';
import { OCCUPATIONS, type CvLang } from '../../lib/cv-dictionary';
import {
  buildMultiWorkerWhatsAppCaption,
  canReceiveWhatsAppCv,
  type WhatsAppDispatchStatus,
  formatNormalizedPhoneDisplay,
  parseSelectedWorkerIdsQuery,
  serializeWorkerIdsQuery,
} from '../../lib/whatsapp-utils';
import type { CvRecipient, Company, WorkerSummary } from '../../types/portal';

export function AgentSendCvPage() {
  const { t, isAr } = useCompanyLocale();
  const [cvLayout, setCvLayout] = useCvLayout();
  const { user, company, template } = useAuth();
  const isStaff = user?.role === 'ADMIN' || user?.role === 'EMPLOYEE';
  const canManageCustomers = user?.role === 'COMPANY' || hasEmployeePermission(user, 'customers.manage');
  const recipientsUrl = canManageCustomers ? '/api/whatsapp/customers' : '/api/whatsapp/recipients';
  const [searchParams, setSearchParams] = useSearchParams();

  const [staffCompanies, setStaffCompanies] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const selectedStaffCompany = useMemo(
    () => staffCompanies.find((c) => c.id === selectedCompanyId) ?? null,
    [staffCompanies, selectedCompanyId]
  );
  const effectiveCompany = isStaff ? selectedStaffCompany : company;
  const effectiveTemplate = isStaff ? (selectedStaffCompany?.template ?? null) : template;

  const [workers, setWorkers] = useState<WorkerSummary[]>([]);
  const [loadingWorkers, setLoadingWorkers] = useState(true);
  const [workersError, setWorkersError] = useState<string | null>(null);

  const [customers, setCustomers] = useState<CvRecipient[]>([]);
  const [gateway, setGateway] = useState<WhatsAppDispatchStatus | null>(null);
  const [loadingCustomers, setLoadingCustomers] = useState(true);
  const [customersError, setCustomersError] = useState<string | null>(null);
  const [addingCustomer, setAddingCustomer] = useState(false);

  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>(() =>
    parseSelectedWorkerIdsQuery(searchParams.get('workers'))
  );
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>([]);

  const [workerSearch, setWorkerSearch] = useState('');
  const [occupationFilter, setOccupationFilter] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');

  const [language, setLanguage] = useState<CvLang>('EN');
  const [format, setFormat] = useState<'PDF' | 'PNG'>('PDF');
  const gatewayConfigured = gateway?.automatedFormats.includes(format) ?? false;
  const cloudDispatch = gateway?.provider === 'cloud' && gatewayConfigured;
  const requiresVerification = gateway?.provider === 'gateway';
  const [caption, setCaption] = useState('');
  const [copiedCaption, setCopiedCaption] = useState(false);

  const resultsRef = useRef<HTMLDivElement | null>(null);

  const loadDirectoryData = async () => {
    setLoadingWorkers(true);
    setLoadingCustomers(true);
    setWorkersError(null);
    setCustomersError(null);

    const [workersRes, customersRes] = await Promise.allSettled([
      apiFetch<WorkerSummary[]>('/api/candidates'),
      apiFetch<{ gateway: WhatsAppDispatchStatus; customers: CvRecipient[] }>(
        recipientsUrl
      ),
    ]);

    if (workersRes.status === 'fulfilled') {
      const list = workersRes.value;
      setWorkers(list);
      const validIds = new Set(list.map((w) => w.id));
      setSelectedWorkerIds((prev) => prev.filter((id) => validIds.has(id)));
    } else {
      setWorkersError(
        workersRes.reason instanceof Error
          ? workersRes.reason.message
          : 'Failed to load published workers'
      );
    }
    setLoadingWorkers(false);

    if (customersRes.status === 'fulfilled') {
      setCustomers(customersRes.value.customers);
      setGateway(customersRes.value.gateway);
    } else {
      setCustomersError(
        customersRes.reason instanceof Error
          ? customersRes.reason.message
          : 'Failed to load householder contacts'
      );
    }
    setLoadingCustomers(false);
  };

  useEffect(() => {
    void loadDirectoryData();
    if (isStaff) {
      apiFetch<Company[]>('/api/admin/companies')
        .then((list) => {
          setStaffCompanies(list);
          setSelectedCompanyId((prev) => {
            if (prev && list.some((c) => c.id === prev)) return prev;
            return (list.find((c) => c.isActive) ?? list[0])?.id ?? '';
          });
        })
        .catch(() => {});
    }
  }, [isStaff, recipientsUrl]);

  // Keep URL ?workers=... synced cleanly when agent modifies worker selection
  useEffect(() => {
    const serialized = serializeWorkerIdsQuery(selectedWorkerIds);
    const current = searchParams.get('workers') ?? '';
    if (serialized === current) return;
    const next = new URLSearchParams(searchParams);
    if (serialized) next.set('workers', serialized);
    else next.delete('workers');
    setSearchParams(next, { replace: true });
  }, [selectedWorkerIds, searchParams, setSearchParams]);

  const refreshCustomersOnly = async () => {
    try {
      const res = await apiFetch<{
        gateway: WhatsAppDispatchStatus;
        customers: CvRecipient[];
      }>(recipientsUrl);
      setCustomers(res.customers);
      setGateway(res.gateway);
    } catch {
      // Ignore silent post-send refresh error
    }
  };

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
    executeDispatch,
  } = useBatchCvDispatch({
    gatewayConfigured,
    cloudDispatch,
    agentName: user?.fullName || t("Company"),
    companyId: effectiveCompany?.id,
    companyName: effectiveCompany?.nameEn || 'Recruitment Partner',
    onCompleted: () => {
      void refreshCustomersOnly();
    },
  });

  useEffect(() => {
    if (directShareState || workerResults) {
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [directShareState, workerResults]);

  const workerMap = useMemo(() => new Map(workers.map((w) => [w.id, w])), [workers]);

  const selectedWorkers = useMemo(
    () =>
      selectedWorkerIds
        .map((id) => workerMap.get(id))
        .filter((w): w is WorkerSummary => Boolean(w)),
    [selectedWorkerIds, workerMap]
  );

  const filteredWorkers = useMemo(() => {
    const q = workerSearch.trim().toLowerCase();
    return workers.filter((w) => {
      if (occupationFilter && w.occupationCode !== occupationFilter) return false;
      if (!q) return true;
      return (
        w.fullNameEn.toLowerCase().includes(q) ||
        (w.fullNameAr || '').toLowerCase().includes(q) ||
        w.workerCode.toLowerCase().includes(q) ||
        (OCCUPATIONS[w.occupationCode]?.en || w.occupationCode).toLowerCase().includes(q)
      );
    });
  }, [workers, workerSearch, occupationFilter]);

  const eligibleCustomers = useMemo(
    () =>
      customers.filter(customer => canReceiveWhatsAppCv(customer.whatsappStatus, requiresVerification)),
    [customers, requiresVerification]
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

  const selectAllVisibleWorkers = () => {
    const visibleIds = filteredWorkers.map((w) => w.id);
    setSelectedWorkerIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
  };

  const toggleCustomer = (id: string) => {
    setSelectedCustomerIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllVisibleCustomers = () => {
    const visibleIds = filteredEligibleCustomers.map((c) => c.id);
    setSelectedCustomerIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
  };

  const previewSignedCaption = useMemo(() => {
    if (selectedWorkers.length === 0) return '';
    return buildMultiWorkerWhatsAppCaption({
      customCaption: caption,
      agentName: user?.fullName || t("Company"),
      companyName: effectiveCompany?.nameEn || 'Recruitment Partner',
      workers: selectedWorkers.map((w) => ({
        workerCode: w.workerCode,
        workerName: language === 'AR' ? w.fullNameAr || w.fullNameEn : w.fullNameEn,
      })),
      language,
    });
  }, [selectedWorkers, caption, user?.fullName, effectiveCompany?.nameEn, language]);

  const handleCustomerAdded = ({ customer }: SavedAgentCustomer) => {
    setCustomers((prev) => [customer, ...prev.filter((c) => c.id !== customer.id)]);
    const eligible = canReceiveWhatsAppCv(customer.whatsappStatus, requiresVerification);
    if (eligible) {
      setSelectedCustomerIds((prev) => Array.from(new Set([...prev, customer.id])));
    }
    setAddingCustomer(false);
  };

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    await executeDispatch({
      workers: selectedWorkers,
      customers: selectedCustomers,
      language,
      format,
      customCaption: caption,
    });
  };

  const handleRetryFailedWorker = async (workerId: string, failedCustomerIds: string[]) => {
    const workerSummary = workerMap.get(workerId);
    const failedCustomers = eligibleCustomers.filter((c) => failedCustomerIds.includes(c.id));
    if (!workerSummary || failedCustomers.length === 0) return;
    await executeDispatch({
      workers: [workerSummary],
      customers: failedCustomers,
      language,
      format,
      customCaption: caption,
    });
  };

  const totalDeliveries = selectedWorkers.length * selectedCustomers.length;

  return (
    <DashboardShell
      title={t("Send Worker CVs to Clients")}
      breadcrumb={isStaff ? 'Staff / Send CV' : t("Company / Send CV")}
      description={t("Select one or more published workers and householder clients to send separate branded CVs.")}
      primaryAction={
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Link to={isStaff ? '/employee/workers' : '/agent/candidates'} className="portal-action whitespace-nowrap shrink-0">{t("Browse Workers")}</Link>
          {canManageCustomers && <Link to="/agent/customers" className="portal-action whitespace-nowrap shrink-0">{isStaff ? 'Customers' : t("My Customers")}</Link>}
        </div>
      }
    >
      <div className="space-y-5">
        <CvFormatSelector value={cvLayout} onChange={setCvLayout} />
        {gateway && !gatewayConfigured && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3.5 text-xs text-amber-950"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">{t("Direct WhatsApp Share Mode Active")}</p>
              <p className="mt-0.5 text-amber-900">{gateway.provider === 'cloud' ? t("This file format uses direct WhatsApp sharing.") : <>{t("Central automated WhatsApp dispatch is offline. Submitting downloads a separate branded CV file for each selected worker, copies your signed summary greeting, and provides")}<span className="font-semibold">{t("Open WhatsApp")}</span>{t("chat links per client.")}</>}</p>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
          >
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
        )}

        <div ref={resultsRef} className="scroll-mt-20">
          <BatchCvResultsPanel
            directShareState={directShareState}
            workerResults={workerResults}
            onRetryFailedWorker={handleRetryFailedWorker}
            retrying={sending}
          />
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Primary Column: Step 1 (Workers) + Step 2 (Customers) */}
          <div className="space-y-5 lg:col-span-7">
            {/* Step 1: Select Workers */}
            <section className="portal-panel overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="portal-panel-heading">
                    <Users className="h-4 w-4" aria-hidden="true" />
                    <span>{t("1. Select Workers")}</span>
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">{t("Each chosen candidate generates a separate branded CV attachment.")}</p>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span className="font-mono-tabular font-semibold text-slate-800">
                    {selectedWorkers.length} selected
                  </span>
                  {filteredWorkers.length > 0 && (
                    <button
                      type="button"
                      onClick={selectAllVisibleWorkers}
                      className="font-semibold text-sky-700 hover:underline whitespace-nowrap"
                    >{t("Select visible")}</button>
                  )}
                  {selectedWorkerIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedWorkerIds([])}
                      className="font-semibold text-slate-500 hover:text-slate-800 whitespace-nowrap"
                    >{t("Clear")}</button>
                  )}
                </div>
              </div>

              {selectedWorkers.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/75 px-5 py-3">
                  {selectedWorkers.map((w) => (
                    <span
                      key={w.id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-sky-200 bg-white px-2.5 py-1 text-xs text-slate-800"
                    >
                      <span className="font-mono-tabular font-semibold text-sky-700">
                        {w.workerCode}
                      </span>
                      <span className="max-w-36 truncate font-medium">{w.fullNameEn}</span>
                      <button
                        type="button"
                        onClick={() => toggleWorker(w.id)}
                        aria-label={`Remove ${w.fullNameEn}`}
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 border-b border-slate-100 px-5 py-3 sm:grid-cols-12">
                <div className="relative sm:col-span-7">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={workerSearch}
                    onChange={(e) => setWorkerSearch(e.target.value)}
                    placeholder={t("Search worker name, code, or occupation...")}
                    aria-label={t("Search published workers")}
                    className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs text-slate-900"
                  />
                </div>
                <div className="sm:col-span-5">
                  <select
                    value={occupationFilter}
                    onChange={(e) => setOccupationFilter(e.target.value)}
                    aria-label={t("Filter workers by occupation")}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="">{t("All Occupations")}</option>
                    {Object.entries(OCCUPATIONS).map(([code, labels]) => (
                      <option key={code} value={code}>
                        {isAr ? labels.ar : labels.en}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {workersError ? (
                <div role="alert" className="p-5 text-xs text-red-700">
                  {workersError}
                </div>
              ) : loadingWorkers ? (
                <div className="space-y-2 p-5">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-100" />
                  ))}
                </div>
              ) : filteredWorkers.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">{t("No published workers match your search criteria.")}</div>
              ) : (
                <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
                  {filteredWorkers.map((w) => {
                    const checked = selectedWorkerIds.includes(w.id);
                    return (
                      <label
                        key={w.id}
                        className={`flex cursor-pointer items-center justify-between gap-3 px-5 py-2.5 transition-colors ${
                          checked ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleWorker(w.id)}
                            className="h-4 w-4 shrink-0 rounded border-slate-300 text-sky-700"
                          />
                          <span className="h-10 w-9 shrink-0 overflow-hidden rounded border border-slate-200 bg-slate-100">
                            {w.facePhotoPath ? (
                              <PrivateImage
                                src={w.facePhotoPath}
                                alt={w.fullNameEn}
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span className="flex h-full w-full items-center justify-center text-[10px] text-slate-400">
                                —
                              </span>
                            )}
                          </span>
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-x-2">
                              <span className="font-mono-tabular text-xs font-semibold text-sky-700">
                                {w.workerCode}
                              </span>
                              <span className="truncate text-xs font-semibold text-slate-900">
                                {w.fullNameEn}
                              </span>
                            </span>
                            <span className="block truncate text-[11px] text-slate-500">
                              {OCCUPATIONS[w.occupationCode]?.en || w.occupationCode} ·{' '}
                              <span className="font-mono-tabular">Age {w.age}</span> ·{' '}
                              <span className="font-mono-tabular">
                                {w.experienceYears > 0 ? `${w.experienceYears} yrs exp` : t("Fresh")}
                              </span>
                            </span>
                          </span>
                        </span>
                        {w.expectedSalarySar && (
                          <span className="font-mono-tabular shrink-0 text-xs font-semibold text-slate-700">
                            {w.expectedSalarySar} SAR
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Step 2: Select Householder Recipients */}
            <section className="portal-panel overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="portal-panel-heading">
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    <span>
                      2.{' '}
                      {requiresVerification
                        ? t("Select Verified Client Recipients")
                        : t("Select Client Recipients")}
                    </span>
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {cloudDispatch ? t("Choose clients who agreed to receive WhatsApp messages.") : gatewayConfigured
                      ? t("Verified householders receive all selected CV files automatically.")
                      : t("Choose clients to generate direct WhatsApp links for.")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-mono-tabular font-semibold text-slate-800">
                    {selectedCustomers.length} selected
                  </span>
                  {filteredEligibleCustomers.length > 0 && (
                    <button
                      type="button"
                      onClick={selectAllVisibleCustomers}
                      className="font-semibold text-sky-700 hover:underline whitespace-nowrap"
                    >{t("Select visible")}</button>
                  )}
                  {selectedCustomerIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedCustomerIds([])}
                      className="font-semibold text-slate-500 hover:text-slate-800 whitespace-nowrap"
                    >{t("Clear")}</button>
                  )}
                  {canManageCustomers && <button
                    type="button"
                    onClick={() => setAddingCustomer(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t("Add Customer")}</span>
                  </button>}
                </div>
              </div>

              {customersError ? (
                <div role="alert" className="p-5 text-xs text-red-700">
                  {customersError}
                </div>
              ) : loadingCustomers ? (
                <div className="space-y-2 p-5">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />
                  ))}
                </div>
              ) : eligibleCustomers.length === 0 ? (
                <div className="p-6 text-xs text-slate-600">
                  <p className="font-semibold text-slate-900">
                    {!canManageCustomers ? 'No eligible recipients.' : requiresVerification
                      ? t("No WhatsApp-verified householders in your directory yet.")
                      : t("No eligible householders in your directory yet.")}
                  </p>
                  {canManageCustomers && <>
                  <p className="mt-1">
                    {requiresVerification
                      ? t("Add or verify householder numbers in My Customers before sending automated CVs.")
                      : t("Add householder contacts in My Customers to share worker CVs via WhatsApp.")}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setAddingCustomer(true)}
                      className="portal-action portal-action-primary whitespace-nowrap shrink-0"
                    >
                      <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t("Add Customer")}</span>
                    </button>
                    <Link
                      to="/agent/customers"
                      className="portal-action whitespace-nowrap shrink-0"
                    >{isStaff ? 'Manage Customers' : t("Manage My Customers")}</Link>
                  </div>
                  </>}
                </div>
              ) : (
                <>
                  <div className="border-b border-slate-100 px-5 py-3">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={customerSearch}
                        onChange={(e) => setCustomerSearch(e.target.value)}
                        placeholder={t(canManageCustomers ? "Filter householders by name, phone, or notes..." : "Search by name or phone")}
                        aria-label={t("Search client recipients")}
                        className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs text-slate-900"
                      />
                    </div>
                  </div>
                  <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto">
                    {filteredEligibleCustomers.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-500">{t("No matching householders found.")}</p>
                    ) : (
                      filteredEligibleCustomers.map((c) => {
                        const checked = selectedCustomerIds.includes(c.id);
                        return (
                          <label
                            key={c.id}
                            className={`flex cursor-pointer items-center justify-between gap-3 px-5 py-2.5 transition-colors ${
                              checked ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleCustomer(c.id)}
                                className="h-4 w-4 shrink-0 rounded border-slate-300 text-sky-700"
                              />
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-slate-900">
                                  {c.fullName}
                                </span>
                                <span className="font-mono-tabular block text-[11px] text-slate-500">
                                  {formatNormalizedPhoneDisplay(c.countryCode, c.phoneNumber)}
                                  {c.notes ? ` · ${c.notes}` : ''}
                                </span>
                              </span>
                            </span>
                            {c.whatsappStatus === 'VERIFIED' ? (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-emerald-700 whitespace-nowrap">
                                <CheckCircle2 className="h-3.5 w-3.5" />{t("Verified")}</span>
                            ) : (
                              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                                <AlertCircle className="h-3.5 w-3.5" />{t("Unverified")}</span>
                            )}
                          </label>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </section>
          </div>

          {/* Right Summary Column: Step 3 Package Settings, Greeting & Send */}
          <div className="lg:col-span-5">
            <section className="portal-panel space-y-4 p-5 lg:sticky lg:top-20">
              <div className="border-b border-slate-100 pb-3">
                <h2 className="portal-panel-heading">
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>{t("3. CV Package & Dispatch")}</span>
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Branded for {effectiveCompany?.nameEn || 'your agency'} · Separate CV file per worker.
                </p>
              </div>

              {isStaff && staffCompanies.length > 0 && (
                <div>
                  <label htmlFor="send-cv-company-header" className="block text-xs font-semibold text-slate-700">
                    Company CV Header
                  </label>
                  <select
                    id="send-cv-company-header"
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

              {/* Bilingual document format controls */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <span className="block text-xs font-semibold text-slate-700">{t("CV Language")}</span>
                  <div role="group" aria-label={t("CV Language")} className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                    {(['EN', 'AR'] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setLanguage(lang)}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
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
                    aria-label={t("Send CV Format")}
                    className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
                  >
                    <button
                      type="button"
                      onClick={() => setFormat('PDF')}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        format === 'PDF'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >{t("PDF Document")}</button>
                    <button
                      type="button"
                      onClick={() => setFormat('PNG')}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        format === 'PNG'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >{t("PNG Image")}</button>
                  </div>
                </div>
              </div>

              {/* Greeting Message + Preview */}
              <div>
                <label
                  htmlFor="send-cv-caption"
                  className="block text-xs font-semibold text-slate-700"
                >{t("Greeting Message (Optional)")}</label>
                <textarea
                  id="send-cv-caption"
                  rows={2}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder={t("Write a note for the family (leave blank for standard greeting)...")}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
                {previewSignedCaption && (
                  <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-slate-700">{t("WhatsApp Caption Preview")}</p>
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

              {/* Delivery Matrix Counters */}
              <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div>
                  <span className="text-slate-500">{t("Workers Selected")}</span>
                  <p className="font-mono-tabular mt-0.5 text-base font-bold text-slate-900">
                    {selectedWorkers.length}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">{t("Clients Selected")}</span>
                  <p className="font-mono-tabular mt-0.5 text-base font-bold text-slate-900">
                    {selectedCustomers.length}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">CV Files ({format})</span>
                  <p className="font-mono-tabular mt-0.5 text-sm font-semibold text-slate-800">
                    {selectedWorkers.length}{' '}
                    <span className="font-sans text-[11px] font-normal text-slate-500">{t("(1 per worker)")}</span>
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">{t("Total Deliveries")}</span>
                  <p className="font-mono-tabular mt-0.5 text-sm font-semibold text-sky-700">
                    {totalDeliveries}
                  </p>
                </div>
              </div>

              {/* Live Batch Progress */}
              {sending && progress && (
                <div
                  role="status"
                  aria-live="polite"
                  className="space-y-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-950"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span>
                      {progress.phase === 'sending'
                        ? t("Sending")
                        : progress.phase === 'downloading'
                          ? t("Downloading")
                          : t("Preparing")}{' '}
                      worker {progress.current} of {progress.total}
                    </span>
                    <span className="font-mono-tabular">{progress.workerCode}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-sky-200">
                    <div
                      className="h-full bg-sky-600 transition-all duration-200"
                      style={{
                        width: `${Math.round((progress.current / progress.total) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={
                  sending || selectedWorkers.length === 0 || selectedCustomers.length === 0
                }
                className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 ${
                  gatewayConfigured
                    ? 'bg-slate-900 hover:bg-slate-800'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {sending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>
                      {gatewayConfigured
                        ? `Preparing & Sending (${progress?.current ?? 1}/${selectedWorkers.length})...`
                        : `Generating & Downloading (${progress?.current ?? 1}/${selectedWorkers.length})...`}
                    </span>
                  </>
                ) : gatewayConfigured ? (
                  <>
                    <Send className="h-4 w-4" />
                    <span>
                      Send {selectedWorkers.length || 0}{' '}
                      {selectedWorkers.length === 1 ? 'CV' : t("CVs")} ({format} · {language}) to{' '}
                      {selectedCustomers.length || 0}{' '}
                      {selectedCustomers.length === 1 ? t("Client") : t("Clients")}
                    </span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    <span>
                      Download {selectedWorkers.length || 0}{' '}
                      {selectedWorkers.length === 1 ? 'CV' : t("CVs")} &amp; Open WhatsApp (
                      {selectedCustomers.length || 0})
                    </span>
                  </>
                )}
              </button>
            </section>
          </div>
        </form>
      </div>

      {/* Offscreen A4 Branded CV Generator Target (mounts one candidate at a time) */}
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
      {canManageCustomers && addingCustomer && (
        <AddCustomerDialog
          canVerifyNumbers={gateway?.canVerifyNumbers === true}
          onClose={() => setAddingCustomer(false)}
          onSaved={handleCustomerAdded}
        />
      )}
    </DashboardShell>
  );
}
