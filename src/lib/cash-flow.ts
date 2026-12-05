import { z } from 'zod';

export const CASH_FLOW_CURRENCIES = ['BDT', 'SAR', 'USD'] as const;
export type CashFlowCurrency = typeof CASH_FLOW_CURRENCIES[number];
export type CashFlowType = 'PAYMENT' | 'DEPOSIT';

// Keep money as decimal strings throughout; never round financial input with floats.
export const cashFlowAmountSchema = z.string().trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Enter a positive amount with up to two decimal places.')
  .refine(value => /[1-9]/.test(value), 'Amount must be greater than zero.')
  .transform(value => {
    const [whole, fraction = ''] = value.split('.');
    return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.padEnd(2, '0')}`;
  });

const commonFields = {
  requestId: z.string().uuid(),
  placementId: z.string().trim().min(1).max(64).nullable().optional().default(null),
  workerId: z.string().trim().min(1, 'Select a worker.').max(64),
  amount: cashFlowAmountSchema,
  currency: z.enum(CASH_FLOW_CURRENCIES),
};

export const cashFlowEntrySchema = z.discriminatedUnion('type', [
  z.object({
    ...commonFields,
    type: z.literal('PAYMENT'),
    companyId: z.string().trim().min(1, 'Select the paying company.').max(64),
    comment: z.string().trim().max(2000).optional().default(''),
  }).strict(),
  z.object({
    ...commonFields,
    type: z.literal('DEPOSIT'),
    companyId: z.null().optional().default(null),
    comment: z.string().trim().min(1, 'Explain what the money was used for.').max(2000),
  }).strict(),
]);
export type CashFlowInput = z.infer<typeof cashFlowEntrySchema>;

export interface CashFlowEntry {
  placementId?: string | null;
  id: string;
  type: CashFlowType;
  workerId: string;
  workerCode: string;
  workerName: string;
  companyId: string | null;
  companyName: string | null;
  amount: string;
  currency: CashFlowCurrency;
  comment: string | null;
  createdById: string;
  createdByName: string;
  createdAt: string;
}

export interface CashFlowOptions {
  workers: { id: string; workerCode: string; name: string }[];
  companies: { id: string; name: string }[];
}

export interface CashFlowListing {
  entries: CashFlowEntry[];
  total: number;
  page: number;
  pageSize: number;
}
