import { formatDate, formatDateTime } from '../../lib/date-format';
import { WorkerOperationsSummary } from '../../components/contracts/WorkerOperationsSummary';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Bell, CalendarDays, FileText, Globe2, RefreshCw, UserPlus, Users } from 'lucide-react';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { DashboardMetric, DashboardPanel, QuickActions, WorkerStatusOverview } from '../../components/layout/DashboardPanels';
import { PrivateImage } from '../../components/common/PrivateImage';
import { useAuth } from '../../context/AuthContext';
import { hasEmployeePermission } from '../../lib/employee-permissions';
import { apiFetch } from '../../lib/api';
import { EDUCATION_LEVELS } from '../../lib/cv-dictionary';
import type { EmployeeNotificationItem, FleetCompletionSummary } from '../../lib/employee-analytics';
import type { WorkerStatus } from '../../lib/validation';

interface EmployeeOverviewData {
  counts: Record<WorkerStatus, number> & { total: number; recentlyUpdated7d: number };
  completion: FleetCompletionSummary;
  notifications: EmployeeNotificationItem[];
  lastLoginAt: string | null;
  recentWorkers: {
    id: string;
    fullNameEn: string;
    nationality: string;
    educationCode: string | null;
    status: WorkerStatus;
    readyToPublish: boolean;
    facePhotoPath: string | null;
  }[];
}

const directory = '/employee/workers?scope=mine';
const statusStyles: Record<WorkerStatus, [string, string]> = {
  PUBLISHED: ['Published', 'bg-emerald-50 text-emerald-800'],
  DRAFT: ['Draft', 'bg-blue-50 text-blue-800'],
  UNPUBLISHED: ['Unpublished', 'bg-amber-50 text-amber-800'],
  CONTRACTED: ['Contracted', 'bg-violet-50 text-violet-800'],
  REJECTED: ['Reject', 'bg-red-50 text-red-800'],
};
const noticeColors = { success: 'bg-emerald-500', info: 'bg-blue-500', warning: 'bg-amber-500' };

export function EmployeeOverviewPage() {
  const { user } = useAuth();
  const canEdit = hasEmployeePermission(user, 'workers.edit');
  const canViewAll = hasEmployeePermission(user, 'workers.view_all');
  const [data, setData] = useState<EmployeeOverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<EmployeeOverviewData>('/api/employee/overview?scope=mine')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load worker summary'));
  }, []);

  return (
    <DashboardShell title="Employee Dashboard" breadcrumb="Employee / Overview"
      description="Manage your worker profiles and track progress"
      primaryAction={data?.lastLoginAt && (
        <p className="flex items-center gap-2 text-xs text-slate-600">
          <CalendarDays size={16} aria-hidden="true" />
          Last login: {formatDateTime(data.lastLoginAt)}
        </p>
      )}>
      <WorkerOperationsSummary />
      {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{error}</p>}
      {!data && !error && <p role="status" className="portal-panel p-4 text-sm">Loading employee dashboard…</p>}
      {data && (
        <div className="space-y-4">
          <section aria-label="Worker summary" className="portal-metrics">
            <DashboardMetric label="My Registered Workers" value={data.counts.total} icon={Users} tone="blue" to={directory} />
            <DashboardMetric label="Published Workers" value={data.counts.PUBLISHED} icon={Globe2} tone="green" to={directory + '&status=PUBLISHED'} />
            <DashboardMetric label="Draft Profiles" value={data.counts.DRAFT} icon={FileText} tone="amber" to={directory + '&status=DRAFT'} />
            <DashboardMetric label="Updated in Last 7 Days" value={data.counts.recentlyUpdated7d} icon={RefreshCw} tone="violet" />
          </section>

          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,.72fr)]">
            <DashboardPanel title="Worker Profile Completion" icon={BarChart3}
              action={data.completion.evaluatedWorkers > 0 && <strong className="text-2xl text-emerald-700">{data.completion.averagePercent}%</strong>}>
              {data.completion.evaluatedWorkers > 0 ? (
                <div className="space-y-3">
                  <progress className="portal-completion" aria-label="Average profile completion" value={data.completion.averagePercent} max={100} />
                  <p className="text-sm">
                    {data.completion.averageCompletedFields} of {data.completion.totalRequiredFields} required fields completed on average
                    across{' '}{data.completion.evaluatedWorkers.toLocaleString()} profiles.
                  </p>
                  {data.completion.priorityWorker && (
                    <Link to={'/employee/workers/' + data.completion.priorityWorker.id + '/edit'}
                      className="block rounded-lg bg-emerald-50 p-3 text-sm font-semibold text-emerald-800 hover:underline">
                      {canEdit ? 'Continue' : 'View'} {data.completion.priorityWorker.fullNameEn}’s profile
                      <span className="block text-xs font-normal">{data.completion.priorityWorker.missingItems.join(', ')}</span>
                    </Link>
                  )}
                </div>
              ) : <p className="text-sm text-slate-600">Profile completion appears after you register a worker.</p>}
            </DashboardPanel>
            <WorkerStatusOverview counts={data.counts} directory={directory} />
            <QuickActions actions={[
              ...(canEdit ? [{ to: '/employee/workers/new', label: 'Register New Worker', icon: UserPlus }] : []),
              { to: directory, label: 'View My Workers', icon: Users },
              ...(canViewAll ? [{ to: '/employee/workers', label: 'View Shared Directory', icon: Globe2 }] : []),
              { to: directory + '&status=DRAFT', label: 'Continue Drafts', icon: FileText },
            ]} />
          </div>

          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(15rem,.36fr)]">
            <DashboardPanel title="My Recent Workers" icon={Users}
              action={<Link to={directory} className="text-sm font-semibold text-blue-700 hover:underline">View all</Link>}>
              {data.recentWorkers.length ? (
                <>
                <ul className="space-y-3 md:hidden" aria-label="Recent workers">
                  {data.recentWorkers.map(worker => {
                    const [label, style] = worker.readyToPublish && worker.status === 'DRAFT'
                      ? ['Ready to Publish', 'bg-amber-50 text-amber-800']
                      : statusStyles[worker.status];
                    return (
                      <li key={worker.id} className="space-y-3 rounded-xl border border-slate-200 p-3">
                        <div className="flex items-start gap-3">
                          <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                            {worker.facePhotoPath && <PrivateImage src={worker.facePhotoPath} alt="" className="size-full object-cover" />}
                          </div>
                          <div className="min-w-0 [overflow-wrap:anywhere]">
                            <p className="text-sm font-semibold">{worker.fullNameEn}</p>
                            <p className="text-xs text-slate-600">{worker.nationality}{worker.educationCode && ' · ' + (EDUCATION_LEVELS[worker.educationCode]?.en ?? worker.educationCode)}</p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className={'rounded-full px-2 py-1 text-xs font-semibold ' + style}>{label}</span>
                          <Link className="portal-action" to={'/employee/workers/' + worker.id + '/edit'} aria-label={'Manage ' + worker.fullNameEn}>Manage</Link>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-112 text-left text-xs">
                    <thead className="bg-slate-50 text-slate-700">
                      <tr>{['Photo', 'Name', 'Nationality', 'Education', 'Status', 'Action'].map((label) => <th scope="col" className="px-2 py-2.5" key={label}>{label}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.recentWorkers.map((worker) => {
                        const [label, style] = worker.readyToPublish && worker.status === 'DRAFT'
                          ? ['Ready to Publish', 'bg-amber-50 text-amber-800']
                          : statusStyles[worker.status];
                        return (
                          <tr key={worker.id}>
                            <td className="px-2 py-2">
                              <div className="size-10 overflow-hidden rounded-lg bg-slate-100">
                                {worker.facePhotoPath && <PrivateImage src={worker.facePhotoPath} alt="" className="size-full object-cover" />}
                              </div>
                            </td>
                            <th scope="row" className="px-2 py-2 font-semibold">{worker.fullNameEn}</th>
                            <td className="px-2 py-2">{worker.nationality}</td>
                            <td className="px-2 py-2">{worker.educationCode ? EDUCATION_LEVELS[worker.educationCode]?.en ?? worker.educationCode : '—'}</td>
                            <td className="px-2 py-2"><span className={'inline-block rounded-full px-2 py-1 font-semibold ' + style}>{label}</span></td>
                            <td className="px-2 py-2"><Link className="portal-action" to={'/employee/workers/' + worker.id + '/edit'} aria-label={'Manage ' + worker.fullNameEn}>Manage</Link></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                </>
              ) : <p className="text-sm text-slate-600">You haven’t registered any workers yet.</p>}
            </DashboardPanel>

            <DashboardPanel title="Latest Notifications" icon={Bell}>
              {data.notifications.length ? (
                <ul className="divide-y divide-slate-100">
                  {data.notifications.slice(0, 5).map((item) => (
                    <li key={item.id}>
                      <Link to={item.targetPath} className="flex gap-2 rounded py-2.5 text-xs hover:bg-slate-50">
                        <span className={'mt-1 size-2 shrink-0 rounded-full ' + noticeColors[item.severity]} />
                        <span>
                          <strong className="block">{item.titleEn}</strong>
                          <span className="block text-slate-600">{item.subtitle}</span>
                          <time className="text-slate-500" dateTime={item.timestamp}>{formatDate(item.timestamp)}</time>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-slate-600">You’re all caught up.</p>}
            </DashboardPanel>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
