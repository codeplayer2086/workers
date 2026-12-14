import { z } from 'zod';

export const CASH_FLOW_CURRENCIES = ['USD'] as const;
export const CASH_FLOW_CURRENCY = CASH_FLOW_CURRENCIES[0];
export const CASH_FLOW_PAYMENT_METHODS = {
  CASH: 'Cash',
  BANK: 'Bank / wire',
  OTHER: 'Other',
} as const;
export const CASH_FLOW_TYPES = { PAYMENT: 'Payment received', DEPOSIT: 'Flight Expense' } as const;
export type CashFlowCurrency = typeof CASH_FLOW_CURRENCIES[number];
export type CashFlowType = keyof typeof CASH_FLOW_TYPES;
export type CashFlowPaymentMethod = keyof typeof CASH_FLOW_PAYMENT_METHODS;

// Keep money as decimal strings throughout; never round financial input with floats.
export const cashFlowAmountSchema = z.string().trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter a positive amount with up to two decimal places.')
  .refine(value => /[1-9]/.test(value), 'Amount must be greater than zero.')
  .transform(value => {
    const [whole, fraction = ''] = value.split('.');
    return whole.replace(/^0+(?=\d)/, '') + '.' + fraction.padEnd(2, '0');
  });

const cashFlowDate = z.iso.date();
const reference = z.string().trim().max(120).nullish().transform(value => value || null);
const requestId = z.uuid();
const companyId = z.string().trim().min(1, 'Select a company.').max(64);
const commonFields = {
  amount: cashFlowAmountSchema,
  currency: z.enum(CASH_FLOW_CURRENCIES),
  transactionDate: z.union([cashFlowDate, z.literal('')]).nullish().transform(date => date || null),
  transactionReference: reference,
};

const paymentFields = {
  type: z.literal('PAYMENT'),
  paymentMethod: z.enum(['CASH', 'BANK', 'OTHER']).nullable().optional().default(null),
  comment: z.string().trim().max(2000).optional().default(''),
};
const flightExpenseFields = {
  type: z.literal('DEPOSIT'),
  paymentMethod: z.null().optional().default(null),
  comment: z.string().trim().min(1, 'Explain what the flight expense paid for.').max(2000),
};

export const cashFlowEntrySchema = z.discriminatedUnion('type', [
  z.strictObject({ ...commonFields, requestId, companyId, ...paymentFields }),
  z.strictObject({ ...commonFields, requestId, companyId, ...flightExpenseFields }),
]);
export type CashFlowInput = z.infer<typeof cashFlowEntrySchema>;

const correctionFields = {
  requestId: requestId.transform(value => value.toLowerCase()),
  expectedVersion: z.int().min(0).max(2147483647),
};
export const cashFlowDeleteSchema = z.strictObject(correctionFields);
const editFields = { ...commonFields, ...correctionFields, companyId: companyId.nullable() };
export const cashFlowEditSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...editFields, ...paymentFields }),
  z.strictObject({ ...editFields, ...flightExpenseFields }),
]);

export interface CashFlowRange {
  from: string;
  to: string;
}

const officeDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function cashFlowToday(now = new Date()): string {
  const parts = officeDate.formatToParts(now);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-');
}

export function cashFlowMonthComparison(today = cashFlowToday()): { current: CashFlowRange; previous: CashFlowRange } {
  const [year, month, day] = today.split('-').map(Number);
  const previousEnd = new Date(Date.UTC(year, month - 1, 0));
  const previousFrom = previousEnd.toISOString().slice(0, 8) + '01';
  const previousTo = previousEnd.toISOString().slice(0, 8) + String(Math.min(day, previousEnd.getUTCDate())).padStart(2, '0');
  return { current: { from: today.slice(0, 8) + '01', to: today }, previous: { from: previousFrom, to: previousTo } };
}

export function parseCashFlowDisplayDate(value: string): string | null {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
  if (!parts) return null;
  const [, day, month, year] = parts;
  const iso = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  return cashFlowDate.safeParse(iso).success ? iso : null;
}

export interface CashFlowEntry {
  placementId?: string | null;
  id: string;
  version: number;
  type: CashFlowType;
  workerId: string | null;
  workerCode: string | null;
  workerName: string | null;
  companyId: string | null;
  companyName: string | null;
  amount: string;
  currency: CashFlowCurrency;
  comment: string | null;
  transactionDate: string | null;
  effectiveDate: string;
  transactionReference: string | null;
  paymentMethod: CashFlowPaymentMethod | null;
  createdById: string;
  createdByName: string;
  createdAt: string;
}

export interface CashFlowOptions {
  companies: { id: string; name: string; isActive: boolean }[];
}

export interface CashFlowListing {
  entries: CashFlowEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CashFlowTotals {
  payments: string;
  expenses: string;
  net: string;
}

export interface CashFlowCompanyTotal extends CashFlowTotals {
  companyId: string | null;
  companyName: string | null;
}

export interface CashFlowTrend extends CashFlowTotals {
  period: string;
}

export interface CashFlowTransactionReport {
  company: { id: string; name: string };
  currency: CashFlowCurrency;
  range: CashFlowRange;
  entries: CashFlowEntry[];
  totals: CashFlowTotals;
  companies: CashFlowCompanyTotal[];
}

export interface CashFlowSummary {
  currency: CashFlowCurrency;
  range: CashFlowRange;
  totals: CashFlowTotals;
  companies: CashFlowCompanyTotal[];
  topCompany: CashFlowCompanyTotal | null;
  trend: CashFlowTrend[];
  missingBankReferences: number;
  comparison: { current: CashFlowRange & CashFlowTotals; previous: CashFlowRange & CashFlowTotals };
}

export function cashFlowMinorUnits(amount: string): bigint {
  const trimmed = amount.trim();
  const negative = trimmed.startsWith('-') || trimmed.startsWith('−');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole, fraction = ''] = unsigned.split('.');
  const value = BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
  return negative ? -value : value;
}

export type CashFlowBalanceDirection = 'OWE_COMPANY' | 'COMPANY_OWES_ME' | 'SETTLED';

export interface CashFlowBalanceStatus {
  direction: CashFlowBalanceDirection;
  label: 'I owe company' | 'Company owes me' | 'Settled';
  isWarning: boolean;
}

/** Classify net cash flow (payments - expenses) using exact minor-unit math. */
export function cashFlowBalanceStatus(net: string): CashFlowBalanceStatus {
  const netMinor = cashFlowMinorUnits(net);
  if (netMinor > 0n) {
    return { direction: 'OWE_COMPANY', label: 'I owe company', isWarning: true };
  }
  if (netMinor < 0n) {
    return { direction: 'COMPANY_OWES_ME', label: 'Company owes me', isWarning: false };
  }
  return { direction: 'SETTLED', label: 'Settled', isWarning: false };
}

export function displayCashFlowAmount(amount: string, currency: CashFlowCurrency): string {
  const [whole, fraction = '00'] = amount.split('.');
  const sign = whole.startsWith('-') ? '−' : '';
  const integer = BigInt(whole).toLocaleString('en-US').replace('-', '');
  return sign + currency + ' ' + integer + '.' + fraction;
}
