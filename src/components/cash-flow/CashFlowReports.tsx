import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Wallet } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatCalendarDate } from '../../lib/date-format';
import {
  CASH_FLOW_CURRENCY, CASH_FLOW_PAYMENT_METHODS, CASH_FLOW_TYPES, cashFlowBalanceStatus, displayCashFlowAmount, type CashFlowBalanceDirection,
  type CashFlowCurrency, type CashFlowRange, type CashFlowSummary, type CashFlowTransactionReport,
} from '../../lib/cash-flow';
import { DashboardMetric } from '../layout/DashboardPanels';

const panelClass = 'rounded-xl border border-slate-200 bg-white p-4 sm:p-5';

const BALANCE_THEME: Record<CashFlowBalanceDirection, {
  textClass: string;
  badgeClass: string;
  metricTone: 'red' | 'green' | 'cyan';
  metricIcon: typeof AlertTriangle | typeof Wallet;
}> = {
  OWE_COMPANY: {
    textClass: 'text-red-800',
    badgeClass: 'border-red-300 bg-red-100 text-red-900',
    metricTone: 'red',
    metricIcon: AlertTriangle,
  },
  COMPANY_OWES_ME: {
    textClass: 'text-emerald-700',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    metricTone: 'green',
    metricIcon: Wallet,
  },
  SETTLED: {
    textClass: 'text-slate-600',
    badgeClass: 'border-slate-200 bg-slate-100 text-slate-600',
    metricTone: 'cyan',
    metricIcon: Wallet,
  },
};

function balanceAppearance(net: string | null | undefined) {
  if (!net) {
    return {
      status: null,
      textClass: 'text-slate-600',
      badgeClass: 'border-slate-200 bg-slate-100 text-slate-600',
      metricTone: 'cyan' as const,
      metricIcon: Wallet,
    };
  }
  const status = cashFlowBalanceStatus(net);
  return { status, ...BALANCE_THEME[status.direction] };
}

function BalanceWarningIcon({ isWarning }: { isWarning: boolean }) {
  if (!isWarning) return null;
  return <AlertTriangle size={13} className="shrink-0" aria-label="Warning: I owe company" />;
}

function BalanceStatusBadge({ net }: { net: string }) {
  const { status, badgeClass } = balanceAppearance(net);
  if (!status) return null;
  return (
    <span className={'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ' + badgeClass}>
      <BalanceWarningIcon isWarning={status.isWarning} />
      {status.label}
    </span>
  );
}

function NetAmountText({ net, currency, className = '' }: { net: string; currency: CashFlowCurrency; className?: string }) {
  const { status, textClass } = balanceAppearance(net);
  return (
    <span className={'inline-flex items-center gap-1 font-semibold tabular-nums ' + textClass + (className ? ' ' + className : '')}>
      <BalanceWarningIcon isWarning={Boolean(status?.isWarning)} />
      {displayCashFlowAmount(net, currency)}
    </span>
  );
}

function rangeLabel(range: CashFlowRange) {
  return formatCalendarDate(range.from) + ' – ' + formatCalendarDate(range.to);
}

export function CashFlowTransactionTable({ report }: { report: CashFlowTransactionReport }) {
  const showCompany = report.company.id === 'all';
  const { status, textClass } = balanceAppearance(report.totals.net);
  return (
    <div className="cash-flow-report-table-wrap overflow-x-auto">
      <table aria-label="Company transactions" className="cash-flow-transaction-table w-full table-fixed border-collapse text-left text-sm">
        <colgroup>
          <col style={{ width: 104 }} />
          <col style={{ width: 120 }} />
          {showCompany && <col style={{ width: '22%' }} />}
          <col />
          <col style={{ width: 166 }} />
        </colgroup>
        <thead className="border-b border-slate-300 bg-slate-50">
          <tr>
            <th scope="col" className="p-2">Date</th>
            <th scope="col" className="p-2">Type</th>
            {showCompany && <th scope="col" className="p-2">Company</th>}
            <th scope="col" className="p-2">Description</th>
            <th scope="col" className="p-2 text-right">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {report.entries.length === 0 && <tr><td colSpan={showCompany ? 5 : 4} className="p-3 text-slate-600">No matching transactions.</td></tr>}
          {report.entries.map(entry => {
            const payment = entry.type === 'PAYMENT';
            const amount = displayCashFlowAmount(payment ? entry.amount : '-' + entry.amount, report.currency);
            return (
              <tr key={entry.id} className="align-top">
                <td className="whitespace-nowrap p-2">{formatCalendarDate(entry.effectiveDate)}</td>
                <td className="whitespace-nowrap p-2">{payment ? 'Payment' : CASH_FLOW_TYPES.DEPOSIT}</td>
                {showCompany && <td className="p-2 [overflow-wrap:anywhere]">{entry.companyName || 'Unassigned'}</td>}
                <td className="p-2 [overflow-wrap:anywhere]">
                  {entry.comment && <p className="whitespace-pre-wrap">{entry.comment}</p>}
                  {entry.transactionReference && <p>Reference {entry.transactionReference}</p>}
                  {entry.paymentMethod && <p>{CASH_FLOW_PAYMENT_METHODS[entry.paymentMethod]}</p>}
                  {!entry.comment && !entry.transactionReference && !entry.paymentMethod && '—'}
                </td>
                <td className="p-2 text-right tabular-nums [overflow-wrap:anywhere]">{payment ? '+' + amount : amount}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="border-t border-slate-300">
          <tr>
            <th scope="row" colSpan={showCompany ? 4 : 3} className="p-2">Total Balance</th>
            <td className={'p-2 text-right font-semibold tabular-nums [overflow-wrap:anywhere] ' + textClass}>
              {status?.isWarning && <AlertTriangle size={13} className="mr-1 inline-block align-text-bottom" aria-label="Positive balance" />}
              {displayCashFlowAmount(report.totals.net, report.currency)}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export function AdminCashFlowMetrics() {
  const [summary, setSummary] = useState<CashFlowSummary | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<CashFlowSummary>('/api/cash-flow/summary', {
      cache: 'no-store', signal: controller.signal,
    }).then(setSummary).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, []);

  const currency = CASH_FLOW_CURRENCY;
  const url = '/cash-flow?' + new URLSearchParams({
    currency,
    ...(summary ? { from: summary.range.from, to: summary.range.to } : {}),
  });
  const value = (key: 'payments' | 'expenses' | 'net') =>
    summary ? displayCashFlowAmount(summary.totals[key], currency) : error ? '—' : '…';
  const netInfo = balanceAppearance(summary?.totals.net);

  return (
    <>
      <DashboardMetric label="Payments Received" value={value('payments')} icon={ArrowDownLeft} tone="green" to={url} />
      <DashboardMetric label="Flight Expenses Paid" value={value('expenses')} icon={ArrowUpRight} tone="amber" to={url} />
      <DashboardMetric
        label="Net Cash Flow"
        value={value('net')}
        icon={netInfo.metricIcon}
        tone={netInfo.metricTone}
        note={netInfo.status?.label}
        to={url}
      />
      <div className="col-span-full flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-slate-500">
        {error ? <p role="status">{error}</p> : <p>Cash Flow This Month · USD{summary && ' · ' + rangeLabel(summary.range)}</p>}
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
  const netInfo = balanceAppearance(summary?.totals.net);
  return (
    <section aria-label="Cash flow totals" className={'grid gap-3 sm:grid-cols-2 ' + (allCompanies ? 'xl:grid-cols-4' : 'xl:grid-cols-3')}>
      <DashboardMetric label="Payments Received" value={amount('payments')} icon={ArrowDownLeft} tone="green" />
      <DashboardMetric label="Flight Expenses Paid" value={amount('expenses')} icon={ArrowUpRight} tone="amber" />
      <DashboardMetric
        label="Net Cash Flow"
        value={amount('net')}
        icon={netInfo.metricIcon}
        tone={netInfo.metricTone}
        note={netInfo.status?.label}
      />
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
  const companyMaximum = companies.reduce((largest, item) => Math.max(largest, Number(item.payments), Number(item.expenses)), 1);
  return (
    <>
      <section className={panelClass} aria-labelledby="cash-flow-company-chart-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cash-flow-company-chart-title" className="text-base font-semibold text-slate-900">Payments vs. flight expenses by company</h2>
          <div className="flex flex-wrap gap-4 text-xs text-slate-600">
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-emerald-600" />Payments</span>
            <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-red-600" />Flight Expenses</span>
          </div>
        </div>
        {companies.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">No companies have transactions in the selected period.</p>
        ) : (
          <div className="mt-4 overflow-x-auto pb-2">
            <div className="flex min-w-full items-end gap-4 sm:gap-6">
              {companies.map(company => {
                const companyLabel = company.companyName || 'Unassigned';
                const paymentsNum = Number(company.payments);
                const expensesNum = Number(company.expenses);
                const paymentPct = Math.max(0, Math.min(100, (paymentsNum / companyMaximum) * 100));
                const expensePct = Math.max(0, Math.min(100, (expensesNum / companyMaximum) * 100));
                const { status, textClass } = balanceAppearance(company.net);
                return (
                  <div key={company.companyId ?? 'unassigned'} className="flex min-w-28 max-w-40 flex-1 flex-col items-center">
                    <span className={'inline-flex items-center gap-1 text-[11px] font-semibold ' + textClass} title="Balance status">
                      <BalanceWarningIcon isWarning={Boolean(status?.isWarning)} />
                      {status?.label}
                    </span>
                    <div className="mt-2 flex h-44 w-full items-end justify-center gap-2 border-b border-slate-200 px-2">
                      <div
                        className="w-5 rounded-t bg-emerald-600 transition-all sm:w-6"
                        style={{ height: paymentPct + '%', minHeight: paymentsNum > 0 ? '4px' : '0px' }}
                        title={`${companyLabel} Payments: ${displayCashFlowAmount(company.payments, currency)}`}
                        aria-label={`${companyLabel} payments ${displayCashFlowAmount(company.payments, currency)}`}
                      />
                      <div
                        className="w-5 rounded-t bg-red-600 transition-all sm:w-6"
                        style={{ height: expensePct + '%', minHeight: expensesNum > 0 ? '4px' : '0px' }}
                        title={`${companyLabel} Flight Expenses: ${displayCashFlowAmount(company.expenses, currency)}`}
                        aria-label={`${companyLabel} flight expenses ${displayCashFlowAmount(company.expenses, currency)}`}
                      />
                    </div>
                    <p title={companyLabel} className="mt-2 w-full truncate text-center text-xs font-semibold text-slate-900">
                      {companyLabel}
                    </p>
                    <p className="mt-0.5 flex max-w-full justify-center truncate text-center text-[11px]">
                      <NetAmountText net={company.net} currency={currency} />
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={panelClass} aria-labelledby="cash-flow-chart-title">
          <h2 id="cash-flow-chart-title" className="text-base font-semibold text-slate-900">Payments vs flight expenses</h2>
          <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-emerald-600" />Payments</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-amber-500" />Flight Expenses</span>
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
                      ['Flight Expenses', row.expenses, 'bg-amber-500'],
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
            {([['This month', comparison.current], ['Last month', comparison.previous]] as const).map(([label, period]) => {
              const { status, textClass } = balanceAppearance(period.net);
              return (
                <div key={label} className="min-w-0 rounded-lg bg-slate-50 p-3">
                  <h3 className="text-sm font-semibold text-slate-800">{label}</h3>
                  <p className="mt-0.5 text-xs text-slate-500">{rangeLabel(period)}</p>
                  <dl className="mt-3 space-y-2 text-xs">
                    <div className="flex flex-wrap justify-between gap-x-2"><dt>Payments</dt><dd>{displayCashFlowAmount(period.payments, currency)}</dd></div>
                    <div className="flex flex-wrap justify-between gap-x-2"><dt>Flight Expenses</dt><dd>{displayCashFlowAmount(period.expenses, currency)}</dd></div>
                    <div className="flex flex-wrap items-center justify-between gap-x-2 border-t border-slate-200 pt-2 font-semibold">
                      <dt>Net</dt>
                      <dd className="flex flex-col items-end">
                        <NetAmountText net={period.net} currency={currency} />
                        {status && <span className={'text-[11px] font-semibold ' + textClass}>{status.label}</span>}
                      </dd>
                    </div>
                  </dl>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <section className={panelClass} aria-labelledby="cash-flow-companies-title">
        <h2 id="cash-flow-companies-title" className="text-base font-semibold text-slate-900">By company</h2>
        {companies.length === 0 ? <p className="mt-3 text-sm text-slate-500">No companies have transactions in the selected period.</p> : (
          <div className="mt-3 max-h-80 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-600">
                <tr>{['Company', 'Payments', 'Flight Expenses', 'Net cash flow', 'Balance status'].map(label => (
                  <th scope="col" key={label} className="whitespace-nowrap px-3 py-2 font-semibold">{label}</th>
                ))}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {companies.map(company => (
                  <tr key={company.companyId ?? 'unassigned'}>
                    <th scope="row" className="min-w-28 px-3 py-2 text-left font-medium text-slate-900">{company.companyName || 'Unassigned'}</th>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">
                      {displayCashFlowAmount(company.payments, currency)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-700">
                      {displayCashFlowAmount(company.expenses, currency)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <NetAmountText net={company.net} currency={currency} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <BalanceStatusBadge net={company.net} />
                    </td>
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
