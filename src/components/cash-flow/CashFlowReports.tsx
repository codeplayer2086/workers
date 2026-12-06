import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Wallet } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatCalendarDate } from '../../lib/date-format';
import {
  displayCashFlowAmount, type CashFlowCurrency, type CashFlowRange, type CashFlowSummary,
} from '../../lib/cash-flow';
import { DashboardMetric } from '../layout/DashboardPanels';

const panelClass = 'rounded-xl border border-slate-200 bg-white p-4 sm:p-5';

function rangeLabel(range: CashFlowRange) {
  return formatCalendarDate(range.from) + ' – ' + formatCalendarDate(range.to);
}

export function AdminCashFlowMetrics() {
  const [summary, setSummary] = useState<CashFlowSummary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<CashFlowSummary>('/api/cash-flow/summary?currency=BDT', {
      cache: 'no-store', signal: controller.signal,
    }).then(setSummary).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, []);

  const currency = 'BDT';
  const url = '/cash-flow?' + new URLSearchParams({
    currency,
    ...(summary ? { from: summary.range.from, to: summary.range.to } : {}),
  });
  const value = (key: 'payments' | 'expenses' | 'net') =>
    summary ? displayCashFlowAmount(summary.totals[key], currency) : error ? '—' : '…';

  return (
    <>
      <DashboardMetric label="Payments Received" value={value('payments')} icon={ArrowDownLeft} tone="green" to={url} />
      <DashboardMetric label="Expenses Paid" value={value('expenses')} icon={ArrowUpRight} tone="amber" to={url} />
      <DashboardMetric label="Net Cash Flow" value={value('net')} icon={Wallet} tone={summary?.totals.net.startsWith('-') ? 'amber' : 'cyan'} to={url} />
      <div className="col-span-full flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-slate-500">
        {error ? <p role="status">{error}</p> : <p>Cash Flow This Month · BDT{summary && ' · ' + rangeLabel(summary.range)}</p>}
        <Link to={url} className="font-semibold text-sky-700 hover:underline">View Cash Flow</Link>
      </div>
    </>
  );
}

export function CashFlowReportCards({ summary, currency, allCompanies }: {
  summary: CashFlowSummary | null; currency: CashFlowCurrency; allCompanies: boolean;
}) {
  const amount = (key: 'payments' | 'expenses' | 'net') =>
    summary ? displayCashFlowAmount(summary.totals[key], currency) : '—';
  return (
    <section aria-label="Cash flow totals" className={'grid gap-3 sm:grid-cols-2 ' + (allCompanies ? 'xl:grid-cols-4' : 'xl:grid-cols-3')}>
      <DashboardMetric label="Payments Received" value={amount('payments')} icon={ArrowDownLeft} tone="green" />
      <DashboardMetric label="Expenses Paid" value={amount('expenses')} icon={ArrowUpRight} tone="amber" />
      <DashboardMetric label="Net Cash Flow" value={amount('net')} icon={Wallet} tone={summary?.totals.net.startsWith('-') ? 'amber' : 'cyan'} />
      {allCompanies && (
        <section className={panelClass}>
          <h2 className="text-sm font-semibold text-slate-600">Top-Paying Company</h2>
          <p className="mt-2 break-words text-base font-semibold text-slate-900">{summary?.topCompany?.companyName || '—'}</p>
          {summary?.topCompany && <p className="mt-1 text-sm text-emerald-800">{displayCashFlowAmount(summary.topCompany.payments, currency)}</p>}
        </section>
      )}
    </section>
  );
}

export function CashFlowReports({ summary }: { summary: CashFlowSummary }) {
  const { comparison, currency, trend, companies } = summary;
  const maximum = trend.reduce((largest, item) => Math.max(largest, Number(item.payments), Number(item.expenses)), 1);
  return (
    <>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={panelClass} aria-labelledby="cash-flow-chart-title">
          <h2 id="cash-flow-chart-title" className="text-base font-semibold text-slate-900">Payments vs expenses</h2>
          <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-emerald-600" />Payments</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-amber-500" />Expenses</span>
          </div>
          {trend.length === 0 ? (
            <p className="mt-5 text-sm text-slate-500">No transactions in the selected period.</p>
          ) : (
            <ul aria-label="Cash flow by transaction period" className="mt-4 max-h-64 space-y-3 overflow-y-auto pr-1">
              {trend.map(row => {
                const label = row.period.length === 7
                  ? new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(row.period + '-01'))
                  : formatCalendarDate(row.period);
                return <li key={row.period} className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-2 text-xs">
                  <span className="font-medium text-slate-600">{label}</span>
                  <div className="space-y-1">
                    {([
                      ['Payments', row.payments, 'bg-emerald-600'],
                      ['Expenses', row.expenses, 'bg-amber-500'],
                    ] as const).map(([label, amount, color]) => (
                      <div key={label} className="flex items-center gap-2">
                        <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
                          <span className={'block h-full rounded-full ' + color} style={{ width: (Number(amount) / maximum * 100) + '%' }} />
                        </span>
                        <span className="whitespace-nowrap tabular-nums text-slate-700"><span className="sr-only">{label}: </span>{displayCashFlowAmount(amount, currency)}</span>
                      </div>
                    ))}
                  </div>
                </li>;
              })}
            </ul>
          )}
        </section>

        <section className={panelClass} aria-labelledby="cash-flow-comparison-title">
          <h2 id="cash-flow-comparison-title" className="text-base font-semibold text-slate-900">Month-to-date comparison</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {([['This month', comparison.current], ['Last month', comparison.previous]] as const).map(([label, period]) => (
              <div key={label} className="min-w-0 rounded-lg bg-slate-50 p-3">
                <h3 className="text-sm font-semibold text-slate-800">{label}</h3>
                <p className="mt-0.5 text-xs text-slate-500">{rangeLabel(period)}</p>
                <dl className="mt-3 space-y-2 text-xs">
                  <div className="flex flex-wrap justify-between gap-x-2"><dt>Payments</dt><dd>{displayCashFlowAmount(period.payments, currency)}</dd></div>
                  <div className="flex flex-wrap justify-between gap-x-2"><dt>Expenses</dt><dd>{displayCashFlowAmount(period.expenses, currency)}</dd></div>
                  <div className="flex flex-wrap justify-between gap-x-2 border-t border-slate-200 pt-2 font-semibold"><dt>Net</dt><dd>{displayCashFlowAmount(period.net, currency)}</dd></div>
                </dl>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className={panelClass} aria-labelledby="cash-flow-companies-title">
        <h2 id="cash-flow-companies-title" className="text-base font-semibold text-slate-900">By company</h2>
        {companies.length === 0 ? <p className="mt-3 text-sm text-slate-500">No companies have transactions in the selected period.</p> : (
          <div className="mt-3 max-h-80 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-600">
                <tr>{['Company', 'Payments', 'Expenses', 'Net cash flow'].map(label => (
                  <th scope="col" key={label} className="whitespace-nowrap px-3 py-2 font-semibold">{label}</th>
                ))}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {companies.map(company => (
                  <tr key={company.companyId ?? 'unassigned'}>
                    <th scope="row" className="min-w-28 px-3 py-2 text-left font-medium text-slate-900">{company.companyName || 'Unassigned'}</th>
                    {([company.payments, company.expenses, company.net]).map((amount, index) => (
                      <td key={index} className={'whitespace-nowrap px-3 py-2 tabular-nums ' + (amount.startsWith('-') ? 'text-red-700' : 'text-slate-700')}>
                        {displayCashFlowAmount(amount, currency)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
