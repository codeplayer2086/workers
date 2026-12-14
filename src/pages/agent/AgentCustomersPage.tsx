import { formatDateTime } from '../../lib/date-format';
import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  History,
  MessageCircle,
  RefreshCw,
  Search,
  Send,
  Trash2,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { useAuth } from '../../context/AuthContext';
import { AgentCustomerForm, type SavedAgentCustomer } from '../../components/common/AgentCustomerForm';
import { SendCvWhatsAppModal } from '../../components/cv/SendCvWhatsAppModal';
import { apiFetch } from '../../lib/api';
import { canReceiveWhatsAppCv, formatNormalizedPhoneDisplay, type WhatsAppDispatchStatus } from '../../lib/whatsapp-utils';
import type { AgentCustomerItem } from '../../types/portal';

type StatusFilter = 'ALL' | 'VERIFIED' | 'NOT_REGISTERED' | 'UNVERIFIED';

export function AgentCustomersPage() {
  const { user } = useAuth();
  const isStaff = user?.role === 'ADMIN' || user?.role === 'EMPLOYEE';
  const { t, isAr } = useCompanyLocale();
  const [customers, setCustomers] = useState<AgentCustomerItem[]>([]);
  const [gateway, setGateway] = useState<WhatsAppDispatchStatus | null>(null);
  const canVerifyNumbers = gateway?.canVerifyNumbers === true;
  const requiresVerification = gateway?.provider === 'gateway';
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [lastVerificationBanner, setLastVerificationBanner] = useState<{
    customerName: string;
    phoneDisplay: string;
    status: 'VERIFIED' | 'NOT_REGISTERED' | 'UNVERIFIED';
    warning: string | null;
  } | null>(null);

  // Search, Filter & Row Actions
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // History Drawer & Send CV Modal
  const [historyCustomerId, setHistoryCustomerId] = useState<string | null>(null);
  const [sendModalCustomerIds, setSendModalCustomerIds] = useState<string[] | null>(null);

  const loadCustomers = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch<{
        gateway: WhatsAppDispatchStatus;
        customers: AgentCustomerItem[];
      }>('/api/whatsapp/customers');
      setCustomers(res.customers);
      setGateway(res.gateway);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load customer directory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCustomers();
  }, []);

  const addToDirectory = (customer: AgentCustomerItem) => {
    setCustomers(prev => [customer, ...prev.filter(entry => entry.id !== customer.id)]);
  };

  const handleCustomerSaved = ({ customer, whatsappStatus, gatewayWarning }: SavedAgentCustomer) => {
    addToDirectory(customer);
    setLastVerificationBanner({
      customerName: customer.fullName,
      phoneDisplay: formatNormalizedPhoneDisplay(customer.countryCode, customer.phoneNumber),
      status: whatsappStatus,
      warning: gatewayWarning,
    });
  };

  const handleReverify = async (customer: AgentCustomerItem) => {
    setVerifyingId(customer.id);
    setActionFeedback(null);
    try {
      const res = await apiFetch<{ customer: AgentCustomerItem }>(
        `/api/whatsapp/customers/${customer.id}/verify`,
        { method: 'POST' }
      );
      setCustomers((prev) =>
        prev.map((row) =>
          row.id === customer.id
            ? { ...res.customer, shareLogs: row.shareLogs }
            : row
        )
      );
      setActionFeedback({
        type: res.customer.whatsappStatus === 'VERIFIED' ? 'success' : 'error',
        message:
          res.customer.whatsappStatus === 'VERIFIED'
            ? `${customer.fullName} is Verified on WhatsApp.`
            : `${customer.fullName} is Not Registered on WhatsApp.`,
      });
    } catch (err) {
      setActionFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Re-verification failed',
      });
    } finally {
      setVerifyingId(null);
    }
  };

  const handleDelete = async (customer: AgentCustomerItem) => {
    setDeletingId(customer.id);
    setActionFeedback(null);
    try {
      await apiFetch(`/api/whatsapp/customers/${customer.id}`, { method: 'DELETE' });
      setCustomers((prev) => prev.filter((row) => row.id !== customer.id));
      if (historyCustomerId === customer.id) {
        setHistoryCustomerId(null);
      }
      setActionFeedback({
        type: 'success',
        message: `Removed ${customer.fullName} from your private directory.`,
      });
    } catch (err) {
      setActionFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to delete customer',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const counts = useMemo(
    () => ({
      ALL: customers.length,
      VERIFIED: customers.filter((c) => c.whatsappStatus === 'VERIFIED').length,
      NOT_REGISTERED: customers.filter((c) => c.whatsappStatus === 'NOT_REGISTERED').length,
      UNVERIFIED: customers.filter((c) => c.whatsappStatus === 'UNVERIFIED').length,
    }),
    [customers]
  );

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (statusFilter !== 'ALL' && c.whatsappStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.phoneNumber.includes(q) ||
        (c.notes || '').toLowerCase().includes(q)
      );
    });
  }, [customers, search, statusFilter]);

  const historyCustomer = useMemo(
    () => customers.find((c) => c.id === historyCustomerId) ?? null,
    [customers, historyCustomerId]
  );

  return (
    <DashboardShell
      title={isStaff ? 'Shared Staff Customers' : t("My Householder Customers")}
      breadcrumb={isStaff ? 'Staff / Customers & WhatsApp Sharing' : t("Company / Private Directory & WhatsApp Sharing")}
      primaryAction={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/agent/send-cv"
            className="portal-action whitespace-nowrap shrink-0"
          >{t("Send CV")}</Link>
          <Link
            to={isStaff ? '/employee/workers' : '/agent/candidates'}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >{isStaff ? 'Browse Workers' : t("Browse Candidates")}</Link>
        </div>
      }
    >
      <div className="space-y-6">
        {gateway?.provider === 'direct' && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3.5 text-xs text-amber-950"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">{t("Direct WhatsApp Share Mode Active")}</p>
              <p className="mt-0.5 text-amber-900">
                Central automated WhatsApp verification and batch dispatch are not connected yet.
                You can still save householder contacts and click{' '}
                <span className="font-semibold">{t("Send CV")}</span>{t("to download branded CVs and open WhatsApp directly.")}</p>
            </div>
          </div>
        )}

        {/* Top Summary Stats Strip */}
        <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">{isStaff ? 'Staff Contacts' : t("Private Contacts")}</p>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-slate-900">
              {counts.ALL}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">{t("WhatsApp Verified")}</p>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-emerald-700">
              {counts.VERIFIED}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">{t("Not Registered")}</p>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-red-700">
              {counts.NOT_REGISTERED}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">{t("Total CVs Dispatched")}</p>
            <p className="mt-1 font-mono-tabular text-2xl font-bold text-sky-700">
              {customers.reduce(
                (acc, c) => acc + c.shareLogs.filter((l) => l.status === 'SENT').length,
                0
              )}
            </p>
          </div>
        </section>

        {/* Add Householder & Auto-Verify Card */}
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 font-display text-base font-bold text-slate-900">
                <UserPlus className="h-4 w-4 text-sky-600" />
                <span>{t("Add Householder & Auto-Verify WhatsApp")}</span>
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {isStaff
                  ? 'Contacts saved here are shared across Admin and Employee accounts. Verification runs automatically via the central WhatsApp sender.'
                  : t("Contacts saved here are strictly private to your company account. Verification runs automatically via the platform's central WhatsApp sender.")}
              </p>
            </div>
          </div>

          {lastVerificationBanner && (
            <div
              role="status"
              className={`mt-4 flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-xs ${
                lastVerificationBanner.status === 'VERIFIED'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : lastVerificationBanner.status === 'NOT_REGISTERED'
                    ? 'border-red-200 bg-red-50 text-red-900'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {lastVerificationBanner.status === 'VERIFIED' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                ) : lastVerificationBanner.status === 'NOT_REGISTERED' ? (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                )}
                <div>
                  <p className="font-semibold">
                    {lastVerificationBanner.customerName} (
                    <span className="font-mono-tabular">{lastVerificationBanner.phoneDisplay}</span>
                    ) —{' '}
                    {lastVerificationBanner.status === 'VERIFIED'
                      ? t("Verified on WhatsApp")
                      : lastVerificationBanner.status === 'NOT_REGISTERED'
                        ? t("Not Registered on WhatsApp")
                        : t("Saved as Unverified")}
                  </p>
                  {lastVerificationBanner.warning && (
                    <p className="mt-0.5">{lastVerificationBanner.warning}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLastVerificationBanner(null)}
                aria-label={t("Dismiss verification notice")}
                className="rounded p-1 hover:bg-black/5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <AgentCustomerForm canVerifyNumbers={canVerifyNumbers}
            onSubmitStart={() => { setActionFeedback(null); setLastVerificationBanner(null); }}
            onSaved={handleCustomerSaved}
          />
        </section>

        {/* Searchable Customer Directory Table */}
        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-6">
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-bold text-slate-900">{t("Saved Householders")}</h2>
              <div
                role="group"
                aria-label={t("Filter customers by WhatsApp status")}
                className="flex max-w-full flex-wrap gap-1 rounded-lg bg-slate-100 p-1"
              >
                {(
                  [
                    ['ALL', 'All'],
                    ['VERIFIED', t("Verified")],
                    ['NOT_REGISTERED', t("Not Registered")],
                    ['UNVERIFIED', t("Unverified")],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                      statusFilter === key
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label} ({counts[key]})
                  </button>
                ))}
              </div>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("Search name, phone, notes...")}
                className="w-full rounded-lg border border-slate-300 py-1.5 pl-9 pr-3 text-xs"
              />
            </div>
          </div>

          {actionFeedback && (
            <div
              role="status"
              className={`border-b px-6 py-2.5 text-xs font-medium ${
                actionFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {actionFeedback.message}
            </div>
          )}

          {loadError && (
            <div role="alert" className="p-6 text-sm text-red-700">
              {loadError}
            </div>
          )}

          {loading ? (
            <div className="space-y-2 p-6">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : filteredCustomers.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              {customers.length === 0
                ? t("No householders added yet.")
                : t("No householders match your search or status filter.")}
            </div>
          ) : (
            <>
              {/* Mobile Cards (< md) */}
              <div className="divide-y divide-slate-100 md:hidden">
                {filteredCustomers.map((customer) => {
                  const sentCount = customer.shareLogs.filter((l) => l.status === 'SENT').length;
                  const canSend = canReceiveWhatsAppCv(customer.whatsappStatus, requiresVerification);
                  return (
                    <div key={customer.id} className="space-y-3 p-4 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="[overflow-wrap:anywhere] text-sm font-semibold text-slate-900">{customer.fullName}</p>
                          <p className="mt-0.5 break-all font-mono-tabular text-sm text-slate-700">
                            {formatNormalizedPhoneDisplay(
                              customer.countryCode,
                              customer.phoneNumber
                            )}
                          </p>
                          {customer.notes && (
                            <p className="mt-1 text-sm text-slate-500 [overflow-wrap:anywhere]">{customer.notes}</p>
                          )}
                        </div>
                        <span className="shrink-0 font-mono-tabular text-[11px] font-semibold text-slate-600">
                          {t("CVs Sent")}: {sentCount}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {customer.whatsappStatus === 'VERIFIED' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800">
                            <CheckCircle2 className="h-3.5 w-3.5" />{t("Verified on WhatsApp")}</span>
                        ) : customer.whatsappStatus === 'NOT_REGISTERED' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 font-semibold text-red-800">
                            <XCircle className="h-3.5 w-3.5" />{t("Not Registered")}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
                            <AlertCircle className="h-3.5 w-3.5" />{t("Unverified")}</span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={!canSend}
                          onClick={() => setSendModalCustomerIds([customer.id])}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                        >
                          <Send className="h-3 w-3" />
                          <span>{t("Send CV")}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setHistoryCustomerId(customer.id)}
                          aria-label={`View CV history for ${customer.fullName}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <History className="h-3.5 w-3.5 text-slate-500" />
                          <span>History ({customer.shareLogs.length})</span>
                        </button>

                        <button
                          type="button"
                          disabled={!canVerifyNumbers || verifyingId === customer.id}
                          onClick={() => handleReverify(customer)}
                          aria-label={`Re-verify ${customer.fullName}`}
                          title={
                            canVerifyNumbers
                              ? t("Verify number on central WhatsApp")
                              : t("WhatsApp number lookup is unavailable")
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              verifyingId === customer.id ? 'animate-spin' : ''
                            }`}
                          />
                          <span>{t("Re-verify")}</span>
                        </button>

                        <button
                          type="button"
                          disabled={deletingId === customer.id}
                          onClick={() => handleDelete(customer)}
                          aria-label={`Delete ${customer.fullName}`}
                          className="ml-auto rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table (md+) */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-6 py-3 font-semibold">{t("Householder")}</th>
                      <th className="px-4 py-3 font-semibold">{t("WhatsApp Number")}</th>
                      <th className="px-4 py-3 font-semibold">{t("Verification Status")}</th>
                      <th className="px-4 py-3 text-right font-semibold">{t("CVs Sent")}</th>
                      <th className="px-6 py-3 text-right font-semibold">{t("Actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCustomers.map((customer) => {
                      const sentCount = customer.shareLogs.filter((l) => l.status === 'SENT').length;
                      const canSend = canReceiveWhatsAppCv(customer.whatsappStatus, requiresVerification);
                      return (
                        <tr key={customer.id} className="hover:bg-slate-50/70">
                          <td className="px-6 py-3.5 align-top">
                            <p className="font-semibold text-slate-900">{customer.fullName}</p>
                            {customer.notes && (
                              <p className="mt-0.5 max-w-xs truncate text-[11px] text-slate-500">
                                {customer.notes}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-top font-mono-tabular text-slate-800 whitespace-nowrap">
                            {formatNormalizedPhoneDisplay(
                              customer.countryCode,
                              customer.phoneNumber
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-top whitespace-nowrap">
                            {customer.whatsappStatus === 'VERIFIED' ? (
                              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3.5 w-3.5" />{t("Verified on WhatsApp")}</span>
                            ) : customer.whatsappStatus === 'NOT_REGISTERED' ? (
                              <span className="inline-flex items-center gap-1.5 font-semibold text-red-700">
                                <XCircle className="h-3.5 w-3.5" />{t("Not Registered")}</span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                                <AlertCircle className="h-3.5 w-3.5" />{t("Unverified")}</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right align-top font-mono-tabular font-semibold text-slate-900">
                            {sentCount}
                          </td>
                          <td className="px-6 py-3.5 text-right align-top">
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={!canSend}
                                onClick={() => setSendModalCustomerIds([customer.id])}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                              >
                                <Send className="h-3 w-3" />
                                <span>{t("Send CV")}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => setHistoryCustomerId(customer.id)}
                                aria-label={`View CV history for ${customer.fullName}`}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                              >
                                <History className="h-3.5 w-3.5 text-slate-500" />
                                <span>History ({customer.shareLogs.length})</span>
                              </button>

                              <button
                                type="button"
                                disabled={!canVerifyNumbers || verifyingId === customer.id}
                                onClick={() => handleReverify(customer)}
                                aria-label={`Re-verify ${customer.fullName}`}
                                title={
                                  canVerifyNumbers
                                    ? t("Verify number on central WhatsApp")
                                    : t("WhatsApp number lookup is unavailable")
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 ${
                                    verifyingId === customer.id ? 'animate-spin' : ''
                                  }`}
                                />
                                <span>{t("Re-verify")}</span>
                              </button>

                              <button
                                type="button"
                                disabled={deletingId === customer.id}
                                onClick={() => handleDelete(customer)}
                                aria-label={`Delete ${customer.fullName}`}
                                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Customer Sent-CV History Slide-Over Drawer */}
      {historyCustomer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`CV Share History for ${historyCustomer.fullName}`}
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/50"
          onClick={() => setHistoryCustomerId(null)}
        >
          <aside
            className="flex h-full w-full max-w-md flex-col bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {historyCustomer.fullName}
                </h3>
                <p className="font-mono-tabular text-xs text-slate-500">
                  {formatNormalizedPhoneDisplay(
                    historyCustomer.countryCode,
                    historyCustomer.phoneNumber
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryCustomerId(null)}
                aria-label={t("Close history drawer")}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              {historyCustomer.notes && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">{t("Notes:")}</span>
                  {historyCustomer.notes}
                </div>
              )}

              <div>
                <h4 className="text-xs font-semibold text-slate-700">
                  Dispatched Worker CVs ({historyCustomer.shareLogs.length})
                </h4>

                {historyCustomer.shareLogs.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500">{t("No worker CVs have been sent to this householder yet.")}</p>
                ) : (
                  <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {historyCustomer.shareLogs.map((log) => (
                      <div key={log.id} className="p-3.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <Link
                              to={`/agent/candidates/${log.workerId}`}
                              className="font-semibold text-slate-900 hover:text-sky-700"
                            >
                              {log.workerNameEn || log.workerId}
                            </Link>
                            <p className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                              {log.workerCode} · {log.language} / {log.format}
                            </p>
                          </div>
                          {log.status === 'SENT' ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />{t("Sent")}</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                              <XCircle className="h-3.5 w-3.5" />{t("Failed")}</span>
                          )}
                        </div>
                        {log.errorMsg && (
                          <p className="mt-1 text-[11px] text-red-700">{log.errorMsg}</p>
                        )}
                        <p className="mt-1 font-mono-tabular text-[11px] text-slate-400">
                          {formatDateTime(log.sentAt)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-slate-200 p-4">
              <button
                type="button"
                disabled={
                  !canReceiveWhatsAppCv(historyCustomer.whatsappStatus, requiresVerification)
                }
                onClick={() => {
                  const id = historyCustomer.id;
                  setHistoryCustomerId(null);
                  setSendModalCustomerIds([id]);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send Candidate CV to {historyCustomer.fullName}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Send CV via WhatsApp Modal launched from Customer Row */}
      <SendCvWhatsAppModal
        isOpen={sendModalCustomerIds !== null}
        onClose={() => setSendModalCustomerIds(null)}
        onCustomerAdded={addToDirectory}
        preselectedCustomerIds={sendModalCustomerIds ?? []}
        onSent={() => {
          void loadCustomers();
        }}
      />
    </DashboardShell>
  );
}
