import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Download, FileImage, FileText, MessageCircle } from 'lucide-react';
import { WorkerVideo } from '../../components/common/WorkerVideo';
import { WorkerVideoPopup } from '../../components/common/WorkerVideoPopup';
import { CVDocumentA4 } from '../../components/cv/CVDocumentA4';
import { CvFormatSelector, useCvLayout } from '../../components/cv/CvFormatSelector';
import { SendCvWhatsAppModal } from '../../components/cv/SendCvWhatsAppModal';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { useAuth } from '../../context/AuthContext';
import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import { apiFetch } from '../../lib/api';
import { PROFILE_LABELS, type CvLang } from '../../lib/cv-dictionary';
import { generateCvExportPayload } from '../../lib/cv-renderer';
import { triggerBlobDownload } from '../../lib/private-file';
import type { Company, CompanyCvTemplate, WorkerDetail } from '../../types/portal';

const A4_WIDTH = 794;
const A4_HEIGHT = 1123;

export function AgentCandidateDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const locale = useCompanyLocale();
  const { t } = locale;
  const companyView = user?.role === 'COMPANY';
  const [candidate, setCandidate] = useState<WorkerDetail | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [template, setTemplate] = useState<CompanyCvTemplate | null>(null);
  const [allCompanies, setAllCompanies] = useState<Company[]>([]);
  const [previewCompanyId, setPreviewCompanyId] = useState<string>('');
  const [staffLanguage, setStaffLanguage] = useState<CvLang>('EN');
  const language = companyView ? locale.language : staffLanguage;
  const placementId = searchParams.get('placement');
  const [cvLayout, setCvLayout] = useCvLayout();
  const [exporting, setExporting] = useState<'PNG' | 'PDF' | null>(null);
  const [whatsappModalOpen, setWhatsappModalOpen] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const [fitToPage, setFitToPage] = useState(true);
  const [previewScale, setPreviewScale] = useState(0);
  const effectiveScale = fitToPage ? previewScale : 1;

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || !fitToPage) return;
    const updateScale = () => {
      const style = getComputedStyle(stage);
      const availableWidth = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const availableHeight = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      setPreviewScale(Math.max(0, Math.min(1, availableWidth / A4_WIDTH, availableHeight / A4_HEIGHT)));
    };
    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(stage);
    window.addEventListener('resize', updateScale);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateScale);
    };
  }, [fitToPage, candidate?.id, cvLayout, error]);

  const cvExportRef = useRef<HTMLDivElement | null>(null);
  const loadSequence = useRef(0);

  const loadCandidate = async (targetCompId?: string) => {
    if (!id) return;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError(null);
    try {
      const qs = placementId ? `?placement=${encodeURIComponent(placementId)}` : targetCompId ? `?companyId=${encodeURIComponent(targetCompId)}` : '';
      const res = await apiFetch<{
        candidate: WorkerDetail;
        company: Company | null;
        template: CompanyCvTemplate | null;
      }>(`/api/candidates/${id}${qs}`, { cache: 'no-store' });
      if (loadSequence.current !== sequence) return;
      setCandidate(res.candidate);
      setCompany(res.company);
      setTemplate(res.template);
      setPreviewCompanyId(targetCompId || res.company?.id || '');
    } catch (err) {
      if (loadSequence.current === sequence) setError(err instanceof Error ? err.message : 'Failed to load candidate');
    } finally {
      if (loadSequence.current === sequence) setLoading(false);
    }
  };

  useEffect(() => {
    setCandidate(null);
    setPreviewCompanyId('');
    void loadCandidate();
    if (user?.role === 'ADMIN' || user?.role === 'EMPLOYEE') {
      apiFetch<Company[]>('/api/admin/companies')
        .then(setAllCompanies)
        .catch(() => {});
    }
  }, [id, placementId]);

  const handleCompanyPreviewChange = (nextCompanyId: string) => {
    setPreviewCompanyId(nextCompanyId);
    void loadCandidate(nextCompanyId);
  };

  const recordLog = async (format: 'PDF' | 'PNG') => {
    if (!candidate) return;
    try {
      await apiFetch('/api/cv/log', {
        method: 'POST',
        body: JSON.stringify({
          workerId: candidate.id,
          placementId: candidate.placementId,
          language,
          format,
          companyId: company?.id,
        }),
      });
    } catch {
      // Non-blocking audit log
    }
  };

  const handleExport = async (format: 'PNG' | 'PDF') => {
    if (!candidate || exporting) return;
    setStatusNote(null);
    setExportError(null);
    // Mount a native-sized document before capture so the preview's transform is never exported.
    flushSync(() => setExporting(format));
    try {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const node = cvExportRef.current;
      if (!node) {
        throw new Error('Unable to initialize A4 CV canvas for export');
      }
      const payload = await generateCvExportPayload(node, candidate.workerCode, language, format);
      triggerBlobDownload(payload.blob, payload.fileName);
      await recordLog(format);
      setStatusNote(`Downloaded ${payload.fileName}`);
    } catch (err) {
      setExportError(
        err instanceof Error && err.message
          ? `${format} export failed: ${err.message}`
          : `${format} export failed. Please reload and try again.`
      );
    } finally {
      setExporting(null);
    }
  };

  const handleDownloadPng = () => handleExport('PNG');
  const handleDownloadPdf = () => handleExport('PDF');

  const displayName = language === 'AR' ? candidate?.fullNameAr || candidate?.fullNameEn : candidate?.fullNameEn;
  const canSendCv = companyView || ((user?.role === 'ADMIN' || user?.role === 'EMPLOYEE') && candidate?.status === 'PUBLISHED');
  const backLink = (
    <Link
      to={companyView ? placementId ? '/agent/placements' : '/agent/candidates' : '/employee/workers'}
      className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 lg:min-h-0"
    >
      <ArrowLeft className="h-3.5 w-3.5 shrink-0 rtl:rotate-180" aria-hidden="true" />
      <span>{placementId && companyView ? t('My Placements') : PROFILE_LABELS[language].backToDirectory}</span>
    </Link>
  );

  return (
    <DashboardShell title={t('CV')} breadcrumb={t('CV')} hidePageHeader compactMain>
      {!candidate && loading && <p role="status" className="p-8 text-sm text-slate-500">{t('Loading CV…')}</p>}
      {error && (
        <div className="space-y-3">
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>
          <div className="max-w-[270px]">{backLink}</div>
        </div>
      )}

      {candidate && !error && (
        <>
          <div className="flex min-w-0 flex-col gap-3 lg:h-full lg:flex-row lg:items-start" dir="ltr">
            <div className="min-w-0 lg:h-full lg:flex-1">
              <div
                ref={stageRef}
                role="region"
                aria-label={t('CV preview')}
                tabIndex={fitToPage ? undefined : 0}
                className="aspect-[794/1123] max-h-[calc(100dvh-88px)] w-full overflow-auto rounded-xl border border-slate-200 bg-slate-200/60 p-2 sm:p-3 lg:aspect-auto lg:h-full lg:max-h-none"
              >
                <div
                  className="relative mx-auto overflow-hidden bg-white shadow-sm"
                  style={{ width: A4_WIDTH * effectiveScale, height: A4_HEIGHT * effectiveScale }}
                >
                  <div
                    className="absolute left-0 top-0 origin-top-left"
                    style={{ width: A4_WIDTH, height: A4_HEIGHT, transform: effectiveScale === 1 ? undefined : `scale(${effectiveScale})` }}
                  >
                    <CVDocumentA4 layout={cvLayout} candidate={candidate} company={company} template={template} language={language} />
                  </div>
                </div>
              </div>
            </div>

            <aside
              aria-label={t('CV controls')}
              dir={locale.isAr ? 'rtl' : 'ltr'}
              className="w-full min-w-0 shrink-0 space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 lg:sticky lg:top-0 lg:max-h-full lg:w-[270px] lg:overflow-y-auto"
            >
              <div className="space-y-2 border-b border-slate-100 pb-3">
                {backLink}
                <div>
                  <p className="break-words font-mono-tabular text-xs font-semibold text-sky-700">{candidate.workerCode}</p>
                  <h1 title={displayName} className="truncate font-display text-base font-bold text-slate-900">{displayName}</h1>
                </div>
              </div>

              <fieldset disabled={exporting !== null} className="min-w-0 space-y-2.5 border-b border-slate-100 pb-3">
                <div className="[&_label]:flex [&_label]:flex-col [&_label]:items-stretch [&_label]:gap-1 [&_select]:w-full">
                  <CvFormatSelector value={cvLayout} onChange={setCvLayout} />
                </div>

                <div role="group" aria-label={t('CV zoom')} className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  <button type="button" onClick={() => setFitToPage(true)} aria-pressed={fitToPage}
                    className="min-h-11 rounded-md px-2 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-white aria-pressed:bg-sky-700 aria-pressed:text-white lg:min-h-0">
                    {t('Fit Page')}
                  </button>
                  <button type="button" onClick={() => setFitToPage(false)} aria-pressed={!fitToPage}
                    className="min-h-11 rounded-md px-2 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-white aria-pressed:bg-sky-700 aria-pressed:text-white lg:min-h-0">
                    100%
                  </button>
                </div>

                {!companyView && allCompanies.length > 0 && (
                  <label className="block space-y-1 text-xs font-semibold text-slate-700">
                    <span>Partner template</span>
                    <select
                      aria-label="Preview Company CV Template"
                      value={previewCompanyId}
                      onChange={event => handleCompanyPreviewChange(event.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                    >
                      {allCompanies.map(partner => (
                        <option key={partner.id} value={partner.id}>{partner.nameEn}</option>
                      ))}
                    </select>
                  </label>
                )}

                {!companyView && (
                  <label className="block space-y-1 text-xs font-semibold text-slate-700">
                    <span>CV language</span>
                    <select value={staffLanguage} onChange={event => setStaffLanguage(event.target.value === 'AR' ? 'AR' : 'EN')}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800">
                      <option value="EN">English</option>
                      <option value="AR">العربية</option>
                    </select>
                  </label>
                )}

                {!companyView && candidate.contractedCompanyName && (
                  <p className="break-words rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-2 text-xs font-medium text-sky-900">
                    Hiring company: {candidate.contractedCompanyName}
                  </p>
                )}
              </fieldset>

              <div className="flex min-w-0 flex-col gap-2">
                {companyView && (
                  <div className="[&_button]:w-full [&_button]:justify-center [&>button]:min-h-11 lg:[&>button]:min-h-0">
                    <WorkerVideoPopup key={placementId || candidate.id} workerId={candidate.id} />
                  </div>
                )}
                {canSendCv && (
                  <button
                    type="button"
                    onClick={() => setWhatsappModalOpen(true)}
                    className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 lg:min-h-0"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    {t('Send via WhatsApp')}
                  </button>
                )}

                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={handleDownloadPng}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 lg:min-h-0"
                >
                  <FileImage className="h-4 w-4 text-sky-600" aria-hidden="true" />
                  {t(exporting === 'PNG' ? 'Rendering PNG...' : 'Download PNG')}
                </button>

                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={handleDownloadPdf}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 lg:min-h-0"
                >
                  {exporting === 'PDF' ? (
                    <Download className="h-4 w-4 motion-safe:animate-bounce" aria-hidden="true" />
                  ) : (
                    <FileText className="h-4 w-4" aria-hidden="true" />
                  )}
                  {t(exporting === 'PDF' ? 'Generating PDF...' : 'Download PDF')}
                </button>

                {loading && <p role="status" className="text-xs text-slate-500">{t('Loading CV…')}</p>}
                {exportError && <p role="alert" className="break-words text-xs font-medium text-red-600">{exportError}</p>}
                {!exportError && statusNote && <p role="status" className="break-words text-xs font-medium text-emerald-700">{statusNote}</p>}
              </div>
            </aside>
          </div>
          {!companyView && (
            <div className="mt-3 lg:mr-[282px]">
              <WorkerVideo key={candidate.id} workerId={candidate.id} readOnly />
            </div>
          )}
        </>
      )}

      {candidate && exporting && (
        <div className="pointer-events-none fixed top-0 -left-[10000px]" aria-hidden="true" inert>
          <CVDocumentA4 layout={cvLayout} ref={cvExportRef} candidate={candidate} company={company} template={template} language={language} />
        </div>
      )}

      {candidate && canSendCv && whatsappModalOpen && (
        <SendCvWhatsAppModal
          isOpen={true}
          onClose={() => setWhatsappModalOpen(false)}
          worker={candidate}
          companyOverride={company}
          templateOverride={template}
          onSent={() => {
            setStatusNote(`WhatsApp CV dispatch logged for ${candidate.workerCode}`);
          }}
        />
      )}
    </DashboardShell>
  );
}
