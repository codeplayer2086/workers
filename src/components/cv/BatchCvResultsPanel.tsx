import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import React from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type {
  BatchCvWorkerDispatchResult,
  DirectShareBatchState,
} from './useBatchCvDispatch';

interface BatchCvResultsPanelProps {
  directShareState: DirectShareBatchState | null;
  workerResults: BatchCvWorkerDispatchResult[] | null;
  onRetryFailedWorker?: (workerId: string, failedCustomerIds: string[]) => void;
  retrying?: boolean;
}

export function BatchCvResultsPanel({
  directShareState,
  workerResults,
  onRetryFailedWorker,
  retrying = false,
}: BatchCvResultsPanelProps) {
  const { t } = useCompanyLocale();
  if (!directShareState && !workerResults) return null;

  return (
    <div className="space-y-4">
      {directShareState && (
        <div
          role="region"
          aria-label="Direct WhatsApp Share Ready"
          className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/75 p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-emerald-950">
                {directShareState.files.length === 1
                  ? `CV Downloaded (${directShareState.files[0].fileName})`
                  : `${directShareState.files.length} Branded CVs Downloaded`}
              </p>
              <p className="mt-0.5 text-[11px] text-emerald-900">
                {directShareState.copied
                  ? 'Greeting copied to clipboard. Open a client chat below and attach the downloaded CV files.'
                  : 'Open a client chat below with the pre-filled greeting, then attach the downloaded CV files.'}
              </p>
            </div>
          </div>

          {directShareState.files.length > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-white">
              <div className="border-b border-emerald-100 px-3 py-2 text-[11px] font-semibold text-slate-700">
                Generated CV Files ({directShareState.files.length})
              </div>
              <div className="divide-y divide-slate-100">
                {directShareState.files.map((file) => (
                  <div
                    key={file.workerId}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                      <span className="font-mono-tabular font-semibold text-slate-900">
                        {file.fileName}
                      </span>
                      <span className="truncate text-[11px] text-slate-500">
                        {file.workerName}
                      </span>
                    </div>
                    <a
                      href={file.objectUrl}
                      download={file.fileName}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3 w-3" />
                      <span>{t("Download")}</span>
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="divide-y divide-emerald-200/70 rounded-lg border border-emerald-200 bg-white">
            {directShareState.links.map((item) => (
              <div
                key={item.customerId}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-slate-900">{item.customerName}</p>
                  <p className="font-mono-tabular text-[11px] text-slate-500">
                    {item.phoneDisplay}
                  </p>
                </div>
                <a
                  href={item.waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>{t("Open WhatsApp")}</span>
                </a>
              </div>
            ))}
          </div>
        </div>
      )}

      {workerResults && (
        <div
          role="region"
          aria-label="Automated WhatsApp Dispatch Results"
          className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-900">
              Dispatch Results ({workerResults.length}{' '}
              {workerResults.length === 1 ? 'worker' : t("workers")})
            </p>
            <div className="font-mono-tabular text-[11px] text-slate-600">
              {workerResults.reduce(
                (acc, w) => acc + w.recipients.filter((r) => r.status === 'SENT').length,
                0
              )}{' '}
              sent ·{' '}
              {workerResults.reduce(
                (acc, w) => acc + w.recipients.filter((r) => r.status === 'FAILED').length,
                0
              )}{' '}
              failed
            </div>
          </div>

          <div className="space-y-2.5">
            {workerResults.map((workerBlock) => {
              const failedIds = workerBlock.recipients
                .filter((r) => r.status === 'FAILED')
                .map((r) => r.customerId);
              return (
                <div
                  key={workerBlock.workerId}
                  className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-mono-tabular font-semibold text-sky-700">
                        {workerBlock.workerCode}
                      </span>{' '}
                      <span className="font-semibold text-slate-900">
                        — {workerBlock.workerName}
                      </span>
                    </div>
                    {failedIds.length > 0 && onRetryFailedWorker && (
                      <button
                        type="button"
                        disabled={retrying}
                        onClick={() => onRetryFailedWorker(workerBlock.workerId, failedIds)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`h-3 w-3 ${retrying ? 'animate-spin' : ''}`} />
                        <span>Retry Failed ({failedIds.length})</span>
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-slate-100 px-3">
                    {workerBlock.recipients.map((r) => (
                      <div
                        key={r.customerId}
                        className="flex items-center justify-between gap-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-900">{r.customerName}</span>
                          <span className="font-mono-tabular ml-2 text-slate-500">
                            +{r.phoneNumber}
                          </span>
                          {r.errorMsg && (
                            <p className="mt-0.5 text-[11px] text-red-700">{r.errorMsg}</p>
                          )}
                        </div>
                        {r.status === 'SENT' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 whitespace-nowrap shrink-0">
                            <CheckCircle2 className="h-3.5 w-3.5" />{t("Sent")}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700 whitespace-nowrap shrink-0">
                            <XCircle className="h-3.5 w-3.5" />{t("Failed")}</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
