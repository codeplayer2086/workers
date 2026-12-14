import { useEffect, useRef, useState } from 'react';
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
    if (!candidate) return;
    setExporting(format);
    setStatusNote(null);
    setExportError(null);
    try {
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

  return (
    <DashboardShell
      className={companyView ? 'company-profile-page' : undefined}
      title={candidate ? `${displayName} (${candidate.workerCode})` : t('CV')}
      breadcrumb={t('CV')}
      primaryAction={
        <Link
          to={companyView ? placementId ? '/agent/placements' : '/agent/candidates' : '/employee/workers'}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 sm:w-auto"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{placementId && companyView ? t('My Placements') : PROFILE_LABELS[language].backToDirectory}</span>
        </Link>
      }
    >
      {loading && <div className="p-8 text-sm text-slate-500">{t('Loading CV…')}</div>}

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {candidate && !error && (
        <div className={companyView ? 'company-profile-content' : 'space-y-6'}>
          {/* Staff / Admin Template Switcher */}
          {(user?.role === 'ADMIN' || user?.role === 'EMPLOYEE') && allCompanies.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3">
              <span className="text-xs font-medium text-slate-600">
                Preview the CV with a partner company’s template
              </span>
              <select
                aria-label="Preview Company CV Template"
                value={previewCompanyId}
                onChange={(e) => handleCompanyPreviewChange(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800"
              >
                {allCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameEn}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <CvFormatSelector value={cvLayout} onChange={setCvLayout} />
              {!companyView && <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                CV language
                <select value={staffLanguage} onChange={event => setStaffLanguage(event.target.value === 'AR' ? 'AR' : 'EN')}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-2">
                  <option value="EN">English</option>
                  <option value="AR">العربية</option>
                </select>
              </label>}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {companyView && <WorkerVideoPopup key={placementId || candidate.id} workerId={candidate.id} />}
              {exportError && (
                <span role="alert" className="text-xs font-medium text-red-600">
                  {exportError}
                </span>
              )}
              {!exportError && statusNote && (
                <span className="text-xs font-medium text-emerald-700">{statusNote}</span>
              )}
              {(user?.role === 'COMPANY' || ((user?.role === 'ADMIN' || user?.role === 'EMPLOYEE') && candidate.status === 'PUBLISHED')) && (
                <button
                  type="button"
                  onClick={() => setWhatsappModalOpen(true)}
                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-600 bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>{t('Send via WhatsApp')}</span>
                </button>
              )}

              <button
                type="button"
                disabled={exporting !== null}
                onClick={handleDownloadPng}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FileImage className="h-4 w-4 text-sky-600" />
                <span>{t(exporting === 'PNG' ? 'Rendering PNG...' : 'Download PNG')}</span>
              </button>

              <button
                type="button"
                disabled={exporting !== null}
                onClick={handleDownloadPdf}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {exporting === 'PDF' ? (
                  <Download className="h-4 w-4 animate-bounce" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                <span>{t(exporting === 'PDF' ? 'Generating PDF...' : 'Download PDF')}</span>
              </button>
            </div>
          </div>

          {!companyView && candidate.contractedCompanyName && (
            <p className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm font-medium text-sky-900">
              Hiring company: {candidate.contractedCompanyName}
            </p>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-200/60 p-4 sm:p-8">
            <div className="mx-auto w-fit">
              <CVDocumentA4 layout={cvLayout} ref={cvExportRef} candidate={candidate}
                company={company} template={template} language={language} />
            </div>
          </div>
          {!companyView && <WorkerVideo workerId={candidate.id} readOnly />}
        </div>
      )}

      {/* Send CV via WhatsApp Modal */}
      {candidate && (user?.role === 'COMPANY' || ((user?.role === 'ADMIN' || user?.role === 'EMPLOYEE') && candidate.status === 'PUBLISHED')) && whatsappModalOpen && (
        <SendCvWhatsAppModal
          isOpen={whatsappModalOpen}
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
