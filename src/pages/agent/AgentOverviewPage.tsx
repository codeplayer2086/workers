import { formatDateTime } from '../../lib/date-format';
import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, CalendarDays, Download, Users } from 'lucide-react';
import { DashboardMetric } from '../../components/layout/DashboardPanels';
import { AgentCandidateCatalog } from './AgentCandidatesPage';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { useAuth } from '../../context/AuthContext';
import { apiFetch } from '../../lib/api';
import { OCCUPATIONS } from '../../lib/cv-dictionary';

interface AgentOverviewData {
  publishedCount: number;
  byOccupation: Record<string, number>;
  recentlyAddedCount: number;
  totalDownloads: number;
  customerCount: number;
  verifiedCustomerCount: number;
  whatsappSentCount: number;
  recentDownloads: Array<{
    id: string;
    language: 'EN' | 'AR';
    format: 'PDF' | 'PNG';
    downloadedAt: string;
    workerId: string;
    workerCode: string;
    fullNameEn: string;
    occupationCode: string;
  }>;
}

export function AgentOverviewPage() {
  const { t, isAr } = useCompanyLocale();
  const { company } = useAuth();
  const [data, setData] = useState<AgentOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<AgentOverviewData>('/api/agent/overview')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load agent summary'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <DashboardShell
      title={company ? `${t('Welcome back')}, ${company.nameEn}!` : t("Company Dashboard")}
      description={t("Explore published workers and find candidates for your organization")}
      breadcrumb={t("Company / Overview")}
      primaryAction={
        <Link
          to="/agent/customers"
          className="portal-action"
        >{t("Manage Customers")}</Link>
      }
    >
      <div className="space-y-4">
        {loading && <p role="status" className="portal-panel p-4 text-sm">{t("Loading company summary…")}</p>}
        {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{error}</p>}
        {data && (
          <section aria-label={t("Company summary")} className="portal-metrics">
            <DashboardMetric label={t("Available Workers")} value={data.publishedCount} icon={Users} tone="blue" />
            <DashboardMetric label={t("CV Downloads")} value={data.totalDownloads} icon={Download} tone="green" />
            <DashboardMetric label={t("Added in Last 7 Days")} value={data.recentlyAddedCount} icon={CalendarDays} tone="amber" />
            <DashboardMetric label={t("Assigned Company")} value={company?.nameEn || t("Unassigned")} icon={Building2} tone="violet" />
          </section>
        )}
        <AgentCandidateCatalog />
        {data && (
          <div className="space-y-4">
            <section className="portal-panel flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
              <Link to="/agent/customers" className="font-semibold text-blue-800 hover:underline">{t("My Customers")}</Link>
              <span>{data.verifiedCustomerCount.toLocaleString()} of {data.customerCount.toLocaleString()} {t('verified')}</span>
              <span>{data.whatsappSentCount.toLocaleString()} {t('CVs sent via WhatsApp')}</span>
            </section>
            {/* Occupation Availability Breakdown */}
            <section className="portal-panel p-6">
              <h2 className="font-display text-base font-semibold text-slate-900">{t("Available Candidates by Occupation")}</h2>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {Object.entries(OCCUPATIONS).map(([code, labels]) => (
                  <Link
                    key={code}
                    to={`/agent/candidates?occupation=${code}`}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 transition-colors hover:border-sky-400 hover:bg-sky-50/40"
                  >
                    <p className="font-mono-tabular text-2xl font-bold text-slate-900">
                      {data.byOccupation[code] ?? 0}
                    </p>
                    <p className="mt-1 truncate text-xs font-medium text-slate-600">{isAr ? labels.ar : labels.en}</p>
                  </Link>
                ))}
              </div>
            </section>

            {/* Agent Recent Downloads */}
            <section className="portal-panel">
              <div className="border-b border-slate-200 px-6 py-4">
                <h2 className="font-display text-base font-semibold text-slate-900">{t("Your Recent CV Downloads")}</h2>
              </div>
              {data.recentDownloads.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">{t("You haven't downloaded any candidate CVs yet.")}</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.recentDownloads.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-4 px-6 py-3.5 hover:bg-slate-50"
                    >
                      <div>
                        <Link
                          to={`/agent/candidates/${item.workerId}`}
                          className="text-sm font-semibold text-slate-900 hover:text-sky-700"
                        >
                          {item.fullNameEn}
                        </Link>
                        <p className="text-xs text-slate-500">
                          <span className="font-mono-tabular">{item.workerCode}</span> ·{' '}
                          {OCCUPATIONS[item.occupationCode]?.en || item.occupationCode} ·{' '}
                          <span className="font-mono-tabular font-semibold text-slate-700">
                            {item.language} / {item.format}
                          </span>
                        </p>
                      </div>
                      <span className="font-mono-tabular text-xs text-slate-500">
                        {formatDateTime(item.downloadedAt)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
