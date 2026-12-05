import { WorkerOperationsSummary } from '../../components/contracts/WorkerOperationsSummary';
import { ContractLifecycleSummary } from '../../components/contracts/ContractLifecycleSummary';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  ClipboardCheck,
  CircleCheck,
  Clock,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { DashboardMetric, QuickActions, WorkerStatusOverview } from '../../components/layout/DashboardPanels';
import { apiFetch } from '../../lib/api';
import { getOccupationLabel } from '../../lib/cv-dictionary';
import type { WorkerStatus } from '../../lib/validation';
import type {
  CompanyEngagementItem,
  OccupationStatItem,
  WorkerAlertItem,
} from '../../lib/admin-analytics';
import type { AuditLogItem, CvDownloadLogItem } from '../../types/portal';

interface AdminOverviewData {
  statusCounts: Record<WorkerStatus, number> & { total: number };
  companyCount: number;
  agentCount: number;
  employeeCount: number;
  totalDownloads: number;
  recentDownloads: CvDownloadLogItem[];
  recentAudits: Array<Omit<AuditLogItem, 'metadata'>>;
  alerts: WorkerAlertItem[];
  occupationBreakdown: OccupationStatItem[];
  companyEngagement: CompanyEngagementItem[];
}

export function AdminOverviewPage() {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<AdminOverviewData>('/api/admin/overview')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load metrics'))
      .finally(() => setLoading(false));
  }, []);

  const totalWorkers = data?.statusCounts.total || 0;

  return (
    <DashboardShell
      title="Admin Dashboard"
      description="Overview of your recruitment operations"
      breadcrumb="Admin / Overview"
      primaryAction={
        <div className="flex items-center gap-2">
          <Link
            to="/employee/workers/new"
            className="portal-action"
          >
            Register Worker
          </Link>
          <Link
            to="/admin/companies"
            className="portal-action portal-action-primary"
          >
            Register Company
          </Link>
        </div>
      }
    >
      <WorkerOperationsSummary />
      {loading && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
            <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {data && (
        <div className="space-y-6">
          <section aria-label="Recruitment summary" className="portal-metrics portal-metrics-six">
            <DashboardMetric label="Total Workers" value={totalWorkers} icon={Users} tone="blue" to="/employee/workers" />
            <DashboardMetric label="Published" value={data.statusCounts.PUBLISHED} icon={CircleCheck} tone="green" to="/employee/workers?status=PUBLISHED" />
            <DashboardMetric label="Unpublished" value={data.statusCounts.UNPUBLISHED} icon={Clock} tone="amber" to="/employee/workers?status=UNPUBLISHED" />
            <DashboardMetric label="Employees" value={data.employeeCount} icon={UserCheck} tone="violet" to="/admin/employees" />
            <DashboardMetric label="Companies" value={data.companyCount} icon={Building2} tone="cyan" to="/admin/companies" />
            <DashboardMetric label="Company Logins" value={data.agentCount} icon={Users} tone="indigo" to="/admin/companies" />
          </section>

          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)_minmax(0,.72fr)]">
            {/* Candidate Supply by Occupation */}
            <div className="portal-panel p-6">
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Supply by Occupation
                  </h2>
                  <p className="text-xs text-slate-500">
                    Available published candidates vs contracted placements.
                  </p>
                </div>
                <span className="font-mono-tabular text-xs font-medium text-slate-500">
                  {data.occupationBreakdown.length} categories
                </span>
              </div>

              {data.occupationBreakdown.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No worker records registered yet.
                </div>
              ) : (
                <div className="mt-4 divide-y divide-slate-100">
                  {data.occupationBreakdown.map((occ) => {
                    const widthPct =
                      totalWorkers > 0 ? Math.round((occ.total / totalWorkers) * 100) : 0;
                    return (
                      <div key={occ.occupationCode} className="py-3 first:pt-1 last:pb-0">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800">
                            {getOccupationLabel(occ.occupationCode, 'EN')}
                          </span>
                          <span className="font-mono-tabular text-slate-600">
                            {occ.published} published · {occ.contracted} contracted ·{' '}
                            <strong className="text-slate-900">{occ.total}</strong> total
                          </span>
                        </div>
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-blue-600"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <WorkerStatusOverview counts={data.statusCounts} />
            <QuickActions actions={[
              { to: '/employee/workers/new', label: 'Register New Worker', icon: UserPlus },
              { to: '/employee/workers', label: 'Manage Workers', icon: Users },
              { to: '/admin/employees', label: 'Manage Employees', icon: UserCheck },
              { to: '/admin/companies', label: 'Manage Companies', icon: Building2 },
              { to: '/admin/companies', label: 'Manage Companies', icon: UserCheck },
            ]} />
          </div>

          {/* Recent exports and audit events */}
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="portal-panel lg:order-2 lg:col-span-2">
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Recent Partner CV Exports
                  </h2>
                  <p className="text-xs text-slate-500">
                    {data.totalDownloads.toLocaleString()} CV downloads recorded across company accounts.
                  </p>
                </div>
                <Link
                  to="/admin/logs"
                  className="text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap shrink-0"
                >
                  View All Logs
                </Link>
              </div>

              {data.recentDownloads.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No CV downloads recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                        <th className="px-5 py-3">Worker</th>
                        <th className="px-4 py-3">Saudi Company</th>
                        <th className="px-4 py-3">Company</th>
                        <th className="px-4 py-3">Format</th>
                        <th className="px-5 py-3 text-right">Downloaded</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.recentDownloads.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3">
                            <span className="font-mono-tabular font-semibold text-slate-900">
                              {row.workerCode}
                            </span>
                            <span className="block text-slate-600">{row.workerNameEn}</span>
                          </td>
                          <td className="px-4 py-3 text-slate-700">{row.companyNameEn}</td>
                          <td className="px-4 py-3 text-slate-700">{row.agentName}</td>
                          <td className="px-4 py-3 font-mono-tabular font-semibold text-slate-800">
                            {row.language} / {row.format}
                          </td>
                          <td className="px-5 py-3 text-right font-mono-tabular text-slate-500">
                            {new Date(row.downloadedAt).toLocaleDateString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Audit Trail */}
            <div className="portal-panel">
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Recent Staff & Admin Activity
                  </h2>
                  <p className="text-xs text-slate-500">Latest audited operations.</p>
                </div>
              </div>

              {data.recentAudits.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No audit entries yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.recentAudits.map((log) => (
                    <div key={log.id} className="px-5 py-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900">
                          {log.action.replaceAll('_', ' ')}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-slate-400">
                          {new Date(log.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {log.actorName || 'System'} · {log.entityType}
                        {log.entityId ? ` (${log.entityId})` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Compliance & Passport Watch + Partner Agency Engagement */}
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Compliance & Readiness Alerts */}
            <div className="portal-panel">
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Compliance & Readiness Alerts
                  </h2>
                  <p className="text-xs text-slate-500">
                    Expiring passports (180d), missing portraits, or incomplete document vaults.
                  </p>
                </div>
                <span className="font-mono-tabular text-xs font-semibold text-slate-700">
                  {data.alerts.length} active
                </span>
              </div>

              {data.alerts.length === 0 ? (
                <div className="flex items-center justify-center gap-2 p-8 text-xs text-slate-500">
                  <ClipboardCheck className="h-4 w-4 text-emerald-600" />
                  <span>All active worker dossiers have valid passports, photos, and compliance scans.</span>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.alerts.map((alert, idx) => (
                    <div
                      key={`${alert.workerId}-${alert.alertType}-${idx}`}
                      className="flex items-center justify-between gap-4 px-6 py-3.5"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <AlertTriangle
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            alert.severity === 'high' ? 'text-red-600' : 'text-amber-600'
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-900">
                            <span className="font-mono-tabular">{alert.workerCode}</span> ·{' '}
                            {alert.fullNameEn}
                          </p>
                          <p className="text-xs text-slate-600">{alert.detail}</p>
                        </div>
                      </div>
                      <Link
                        to={`/employee/workers/${alert.workerId}/edit`}
                        className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        Review
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Partner Agency Performance */}
            <div className="portal-panel">
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Partner Agency Activity
                  </h2>
                  <p className="text-xs text-slate-500">
                    Company logins, EN/AR CV exports, and contracted hires by company.
                  </p>
                </div>
                <Link
                  to="/admin/companies"
                  className="text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap shrink-0"
                >
                  Manage
                </Link>
              </div>

              {data.companyEngagement.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No Saudi/GCC partner companies registered yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                        <th className="px-5 py-3">Partner Agency</th>
                        <th className="px-4 py-3 text-right">Company Logins</th>
                        <th className="px-4 py-3 text-right">EN / AR CVs</th>
                        <th className="px-5 py-3 text-right">Hired</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.companyEngagement.map((comp) => (
                        <tr key={comp.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3 font-medium text-slate-900">
                            {comp.nameEn}
                            <span className="block text-[11px] font-normal text-slate-500">
                              {comp.country}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular text-slate-700">
                            {comp.agentCount}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular text-slate-700">
                            {comp.enExports} / {comp.arExports}
                          </td>
                          <td className="px-5 py-3 text-right font-mono-tabular font-semibold text-emerald-700">
                            {comp.contractedCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

        </div>
      )}
    </DashboardShell>
  );
}
