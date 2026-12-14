import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../lib/api';
import type { CvLang } from '../../lib/cv-dictionary';
import { generateCvExportPayload } from '../../lib/cv-renderer';
import { triggerBlobDownload } from '../../lib/private-file';
import {
  buildMultiWorkerWhatsAppCaption,
  buildWhatsAppDirectUrl,
  formatNormalizedPhoneDisplay,
} from '../../lib/whatsapp-utils';
import type {
  CvRecipient,
  WhatsAppSendResultItem,
  WorkerDetail,
} from '../../types/portal';
import { useCompanyLocale } from '../../context/CompanyLocaleContext';

export interface BatchCvWorkerDispatchResult {
  placementId?: string;
  workerId: string;
  workerCode: string;
  workerName: string;
  errorMsg: string | null;
  recipients: WhatsAppSendResultItem[];
}

export interface DirectShareFileItem {
  placementId?: string;
  workerId: string;
  workerCode: string;
  workerName: string;
  fileName: string;
  objectUrl: string;
}

export interface DirectShareClientLink {
  customerId: string;
  customerName: string;
  phoneDisplay: string;
  waUrl: string;
}

export interface DirectShareBatchState {
  files: DirectShareFileItem[];
  copied: boolean;
  captionText: string;
  links: DirectShareClientLink[];
}

export interface BatchDispatchProgress {
  current: number;
  total: number;
  workerCode: string;
  workerName: string;
  recipientCount: number;
  phase: 'loading' | 'generating' | 'sending' | 'downloading';
}

interface UseBatchCvDispatchOptions {
  gatewayConfigured: boolean;
  cloudDispatch?: boolean;
  agentName: string;
  companyId?: string | null;
  companyName: string;
  onCompleted?: () => void;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const nextPaintFrames = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });

export function useBatchCvDispatch({
  gatewayConfigured,
  cloudDispatch = false,
  agentName,
  companyId,
  companyName,
  onCompleted,
}: UseBatchCvDispatchOptions) {
  const { t } = useCompanyLocale();
  const [renderTargetWorker, setRenderTargetWorker] = useState<WorkerDetail | null>(null);
  const [renderLanguage, setRenderLanguage] = useState<CvLang>('AR');
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<BatchDispatchProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workerResults, setWorkerResults] = useState<BatchCvWorkerDispatchResult[] | null>(null);
  const [directShareState, setDirectShareState] = useState<DirectShareBatchState | null>(null);

  const offscreenCvRef = useRef<HTMLDivElement | null>(null);
  const detailCacheRef = useRef<Map<string, WorkerDetail>>(new Map());
  const objectUrlsRef = useRef<string[]>([]);
  const mountedRef = useRef(true);
  const renderWaiterRef = useRef<{
    workerId: string;
    language: CvLang;
    resolve: (el: HTMLDivElement) => void;
    reject: (err: Error) => void;
  } | null>(null);

  const revokeObjectUrls = useCallback(() => {
    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current = [];
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revokeObjectUrls();
      if (renderWaiterRef.current) {
        renderWaiterRef.current.reject(new Error('Component unmounted before CV finished rendering'));
        renderWaiterRef.current = null;
      }
    };
  }, [revokeObjectUrls]);

  useEffect(() => {
    const waiter = renderWaiterRef.current;
    if (!waiter || !renderTargetWorker) return;
    if (renderTargetWorker.id !== waiter.workerId || renderLanguage !== waiter.language) return;

    let cancelled = false;
    void nextPaintFrames().then(() => {
      if (cancelled || renderWaiterRef.current !== waiter) return;
      const el = offscreenCvRef.current;
      if (!el) return;
      renderWaiterRef.current = null;
      waiter.resolve(el);
    });

    return () => {
      cancelled = true;
    };
  }, [renderTargetWorker, renderLanguage]);

  const seedWorkerDetail = useCallback((worker: WorkerDetail) => {
    detailCacheRef.current.set(worker.id, worker);
  }, []);

  const getWorkerDetail = useCallback(async (workerId: string): Promise<WorkerDetail> => {
    const cached = detailCacheRef.current.get(workerId);
    if (cached) return cached;
    const res = await apiFetch<{ candidate: WorkerDetail }>(`/api/candidates/${workerId}`);
    detailCacheRef.current.set(workerId, res.candidate);
    return res.candidate;
  }, []);

  const waitForOffscreenTarget = useCallback(
    async (worker: WorkerDetail, language: CvLang): Promise<HTMLDivElement> => {
      if (
        renderTargetWorker?.id === worker.id &&
        renderLanguage === language &&
        offscreenCvRef.current
      ) {
        await nextPaintFrames();
        if (offscreenCvRef.current) {
          return offscreenCvRef.current;
        }
      }

      return new Promise<HTMLDivElement>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          if (renderWaiterRef.current?.workerId === worker.id) {
            renderWaiterRef.current = null;
            reject(new Error(`Timed out preparing CV preview for ${worker.workerCode}`));
          }
        }, 12000);

        renderWaiterRef.current = {
          workerId: worker.id,
          language,
          resolve: (el) => {
            window.clearTimeout(timer);
            resolve(el);
          },
          reject: (err) => {
            window.clearTimeout(timer);
            reject(err);
          },
        };

        setRenderLanguage(language);
        setRenderTargetWorker(worker);
      });
    },
    [renderLanguage, renderTargetWorker?.id]
  );

  const resetOutputs = useCallback(() => {
    revokeObjectUrls();
    setError(null);
    setProgress(null);
    setWorkerResults(null);
    setDirectShareState(null);
  }, [revokeObjectUrls]);

  const executeDispatch = useCallback(
    async (params: {
      workers: Array<{ id: string; workerCode: string; fullNameEn: string; fullNameAr?: string | null }>;
      customers: CvRecipient[];
      language: CvLang;
      format: 'PDF' | 'PNG';
      customCaption: string;
      preserveExistingResults?: boolean;
    }) => {
      const {
        workers,
        customers,
        language,
        format,
        customCaption,
        preserveExistingResults = false,
      } = params;

      if (workers.length === 0) {
        setError('Select at least one published candidate first.');
        return;
      }
      if (customers.length === 0) {
        setError('Select at least one householder recipient.');
        return;
      }
      if (cloudDispatch && !window.confirm(t('Confirm that the selected recipients agreed to receive WhatsApp messages from your agency.'))) return;

      revokeObjectUrls();
      setSending(true);
      setError(null);
      if (!preserveExistingResults) {
        setWorkerResults(null);
      }
      setDirectShareState(null);

      const customerIds = customers.map((c) => c.id);

      try {
        if (!gatewayConfigured) {
          const files: DirectShareFileItem[] = [];
          const resolvedWorkers: WorkerDetail[] = [];

          for (let i = 0; i < workers.length; i += 1) {
            if (!mountedRef.current) return;
            const summary = workers[i];
            const localizedName =
              language === 'AR'
                ? summary.fullNameAr || summary.fullNameEn
                : summary.fullNameEn;

            setProgress({
              current: i + 1,
              total: workers.length,
              workerCode: summary.workerCode,
              workerName: localizedName,
              recipientCount: customers.length,
              phase: 'loading',
            });

            const detail = await getWorkerDetail(summary.id);
            resolvedWorkers.push(detail);

            if (!mountedRef.current) return;
            setProgress({
              current: i + 1,
              total: workers.length,
              workerCode: detail.workerCode,
              workerName:
                language === 'AR' ? detail.fullNameAr || detail.fullNameEn : detail.fullNameEn,
              recipientCount: customers.length,
              phase: 'generating',
            });

            const targetEl = await waitForOffscreenTarget(detail, language);
            const payload = await generateCvExportPayload(
              targetEl,
              detail.workerCode,
              language,
              format
            );

            if (!mountedRef.current) return;
            setProgress({
              current: i + 1,
              total: workers.length,
              workerCode: detail.workerCode,
              workerName:
                language === 'AR' ? detail.fullNameAr || detail.fullNameEn : detail.fullNameEn,
              recipientCount: customers.length,
              phase: 'downloading',
            });

            if (i > 0) {
              await pause(220);
            }
            triggerBlobDownload(payload.blob, payload.fileName);

            const objectUrl = URL.createObjectURL(payload.blob);
            objectUrlsRef.current.push(objectUrl);
            files.push({
              workerId: detail.id,
                placementId: detail.placementId,
              workerCode: detail.workerCode,
              workerName:
                language === 'AR' ? detail.fullNameAr || detail.fullNameEn : detail.fullNameEn,
              fileName: payload.fileName,
              objectUrl,
            });

            void apiFetch('/api/cv/log', {
              method: 'POST',
              body: JSON.stringify({
                workerId: detail.id,
                placementId: detail.placementId,
                language,
                format,
                companyId: companyId || undefined,
              }),
            }).catch(() => {});
          }

          const captionText = buildMultiWorkerWhatsAppCaption({
            customCaption,
            agentName,
            companyName,
            workers: resolvedWorkers.map((w) => ({
              workerCode: w.workerCode,
              workerName: language === 'AR' ? w.fullNameAr || w.fullNameEn : w.fullNameEn,
            })),
            language,
          });

          let copied = false;
          try {
            await navigator.clipboard.writeText(captionText);
            copied = true;
          } catch {
            copied = false;
          }

          const links: DirectShareClientLink[] = customers.map((c) => ({
            customerId: c.id,
            customerName: c.fullName,
            phoneDisplay: formatNormalizedPhoneDisplay(c.countryCode, c.phoneNumber),
            waUrl: buildWhatsAppDirectUrl(c.phoneNumber, captionText),
          }));

          if (!mountedRef.current) return;
          setDirectShareState({
            files,
            copied,
            captionText,
            links,
          });
          onCompleted?.();
          return;
        }

        // Gateway online: sequentially generate and send each worker's CV file
        const accumulated: BatchCvWorkerDispatchResult[] = [];

        for (let i = 0; i < workers.length; i += 1) {
          if (!mountedRef.current) return;
          const summary = workers[i];
          const localizedName =
            language === 'AR' ? summary.fullNameAr || summary.fullNameEn : summary.fullNameEn;

          try {
            setProgress({
              current: i + 1,
              total: workers.length,
              workerCode: summary.workerCode,
              workerName: localizedName,
              recipientCount: customers.length,
              phase: 'loading',
            });

            const detail = await getWorkerDetail(summary.id);
            const displayName =
              language === 'AR' ? detail.fullNameAr || detail.fullNameEn : detail.fullNameEn;

            if (!mountedRef.current) return;
            setProgress({
              current: i + 1,
              total: workers.length,
              workerCode: detail.workerCode,
              workerName: displayName,
              recipientCount: customers.length,
              phase: 'generating',
            });

            const targetEl = await waitForOffscreenTarget(detail, language);
            const payload = await generateCvExportPayload(
              targetEl,
              detail.workerCode,
              language,
              format
            );

            if (!mountedRef.current) return;
            setProgress({
              current: i + 1,
              total: workers.length,
              workerCode: detail.workerCode,
              workerName: displayName,
              recipientCount: customers.length,
              phase: 'sending',
            });

            const response = await apiFetch<{
              sentCount: number;
              failedCount: number;
              results: WhatsAppSendResultItem[];
            }>('/api/whatsapp/send-cv', {
              method: 'POST',
              body: JSON.stringify({
                workerId: detail.id,
                companyId: companyId || undefined,
                placementId: detail.placementId,
                customerIds,
                language,
                format,
                caption: customCaption.trim() || null,
                ...(cloudDispatch && { recipientOptInConfirmed: true }),
                fileBase64: payload.base64,
                fileName: payload.fileName,
              }),
            });

            const nextBlock: BatchCvWorkerDispatchResult = {
              workerId: detail.id,
                placementId: detail.placementId,
              workerCode: detail.workerCode,
              workerName: displayName,
              errorMsg: null,
              recipients: response.results,
            };
            accumulated.push(nextBlock);
          } catch (workerErr) {
            accumulated.push({
              workerId: summary.id,
              workerCode: summary.workerCode,
              workerName: localizedName,
              errorMsg:
                workerErr instanceof Error ? workerErr.message : 'Failed to prepare or dispatch CV',
              recipients: customers.map((c) => ({
                customerId: c.id,
                customerName: c.fullName,
                phoneNumber: c.phoneNumber,
                status: 'FAILED',
                errorMsg:
                  workerErr instanceof Error ? workerErr.message : 'Failed to dispatch CV',
                logId: `err_${summary.id}_${c.id}`,
              })),
            });
          }

          if (mountedRef.current) {
            if (preserveExistingResults) {
              setWorkerResults((prev) => {
                const base = prev ? [...prev] : [];
                for (const updated of accumulated) {
                  const idx = base.findIndex((item) => item.workerId === updated.workerId);
                  if (idx === -1) {
                    base.push(updated);
                    continue;
                  }
                  const existing = base[idx];
                  const updatedByCust = new Map(
                    updated.recipients.map((r) => [r.customerId, r])
                  );
                  const mergedRecipients = existing.recipients.map(
                    (r) => updatedByCust.get(r.customerId) ?? r
                  );
                  for (const r of updated.recipients) {
                    if (!mergedRecipients.some((m) => m.customerId === r.customerId)) {
                      mergedRecipients.push(r);
                    }
                  }
                  base[idx] = {
                    ...updated,
                    recipients: mergedRecipients,
                  };
                }
                return base;
              });
            } else {
              setWorkerResults([...accumulated]);
            }
          }
        }

        if (mountedRef.current) {
          onCompleted?.();
        }
      } catch (err) {
        if (mountedRef.current) {
          setError(
            err instanceof Error ? err.message : 'Failed to prepare or send CVs via WhatsApp'
          );
        }
      } finally {
        if (mountedRef.current) {
          setSending(false);
          setProgress(null);
        }
      }
    },
    [
      agentName,
      cloudDispatch,
      companyId,
      companyName,
      gatewayConfigured,
      getWorkerDetail,
      onCompleted,
      revokeObjectUrls,
      t,
      waitForOffscreenTarget,
    ]
  );

  return {
    offscreenCvRef,
    renderTargetWorker,
    renderLanguage,
    sending,
    progress,
    error,
    setError,
    workerResults,
    directShareState,
    seedWorkerDetail,
    executeDispatch,
    resetOutputs,
  };
}
