import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, PieChart, Zap, type LucideIcon } from 'lucide-react';
import type { WorkerStatus } from '../../lib/validation';

export function DashboardMetric({ label, value, icon: Icon, tone, to, note }: {
  label: string;
  value: number | string;
  icon: LucideIcon;
  tone: 'blue' | 'green' | 'amber' | 'violet' | 'cyan' | 'indigo' | 'red';
  to?: string;
  note?: ReactNode;
}) {
  const className = 'portal-metric portal-metric-' + tone;
  const content = (
    <>
      <Icon className="portal-metric-icon" size={27} aria-hidden="true" />
      <Icon className="portal-metric-watermark" aria-hidden="true" />
      <strong className="portal-metric-number">{value.toLocaleString()}</strong>
      <span className="portal-metric-label">{label}</span>
      {note && <span className="portal-metric-note">{note}</span>}
      {to && <ArrowRight className="portal-metric-arrow" size={15} aria-hidden="true" />}
    </>
  );
  return to ? <Link to={to} className={className}>{content}</Link> : <div className={className}>{content}</div>;
}

export function DashboardPanel({ title, icon: Icon, children, action }: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="portal-panel p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="portal-panel-heading"><Icon size={18} aria-hidden="true" />{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const statuses: { key: WorkerStatus; label: string; color: string }[] = [
  { key: 'PUBLISHED', label: 'Published', color: '#0a9c67' },
  { key: 'DRAFT', label: 'Draft', color: '#176ce8' },
  { key: 'UNPUBLISHED', label: 'Unpublished', color: '#e98d14' },
  { key: 'CONTRACTED', label: 'Contracted', color: '#7746c7' },
  { key: 'REJECTED', label: 'Reject', color: '#dc2626' },
];

export function WorkerStatusOverview({ counts, directory = '/employee/workers' }: {
  counts: Record<WorkerStatus, number> & { total: number };
  directory?: string;
}) {
  let offset = 0;
  const segments = statuses.filter(({ key }) => counts[key] > 0).map(({ key, color }) => {
    const start = offset;
    offset += (counts[key] / counts.total) * 100;
    return color + ' ' + start + '% ' + offset + '%';
  });
  return (
    <DashboardPanel title="Profile Status Overview" icon={PieChart}>
      <div className="flex flex-wrap items-center justify-around gap-4">
        <div className="grid h-31 w-31 shrink-0 place-items-center rounded-full" style={{
          background: segments.length ? 'conic-gradient(' + segments.join(', ') + ')' : '#e9eef8',
        }}>
          <div className="grid h-23 w-23 place-content-center rounded-full bg-white text-center">
            <strong className="text-2xl tabular-nums">{counts.total.toLocaleString()}</strong>
            <span className="text-xs text-slate-600">Total</span>
          </div>
        </div>
        <ul className="min-w-33 flex-1 space-y-2 text-xs">
          {statuses.map(({ key, label, color }) => (
            <li key={key}>
              <Link to={directory + (directory.includes('?') ? '&' : '?') + 'status=' + key} className="flex items-center gap-2 rounded p-1 hover:bg-blue-50">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <span>{label}</span>
                <strong className="ml-auto whitespace-nowrap tabular-nums">
                  {counts[key].toLocaleString()} ({counts.total ? Math.round(counts[key] / counts.total * 100) : 0}%)
                </strong>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </DashboardPanel>
  );
}

export function QuickActions({ actions }: {
  actions: { to: string; label: string; icon: LucideIcon }[];
}) {
  return (
    <DashboardPanel title="Quick Actions" icon={Zap}>
      <div className="grid gap-2">
        {actions.map(({ to, label, icon: Icon }, index) => (
          <Link key={to} to={to} className={'portal-action ' + (index === 0 ? 'portal-action-primary' : '')}>
            <Icon size={16} aria-hidden="true" />{label}
          </Link>
        ))}
      </div>
    </DashboardPanel>
  );
}
