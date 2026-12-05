import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, Eye, LayoutGrid, List, MessageCircle, Search, Send, Users, X } from 'lucide-react';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { PrivateImage } from '../../components/common/PrivateImage';
import { WorkerExperienceBadge } from '../../components/common/WorkerExperienceBadge';
import { getWorkerExperienceYears } from '../../lib/worker-experience';
import { SendCvWhatsAppModal } from '../../components/cv/SendCvWhatsAppModal';
import { apiFetch } from '../../lib/api';
import { EDUCATION_LEVELS, OCCUPATIONS, SKILL_LABELS } from '../../lib/cv-dictionary';
import type { WorkerDetail, WorkerSummary } from '../../types/portal';

export function AgentCandidatesPage() {
  const { t, isAr } = useCompanyLocale();
  return (
    <DashboardShell title={t("Published Worker Directory")} breadcrumb={t("Company / Candidate Catalog")}>
      <AgentCandidateCatalog />
    </DashboardShell>
  );
}

const filterKeys = ['search', 'occupation', 'nationality', 'education', 'religion', 'maritalStatus',
  'gender', 'minAge', 'maxAge', 'minExp', 'arabicLevel', 'skill'] as const;
type FilterKey = typeof filterKeys[number];

type Candidate = WorkerSummary & {
  nationality?: string;
  educationCode?: string | null;
  arabicLevel?: "FLUENT" | "BASIC" | "NO";
  englishLevel?: "FLUENT" | "BASIC" | "NO";
};

export function AgentCandidateCatalog() {
  const { t, isAr } = useCompanyLocale();
  const [searchParams, setSearchParams] = useSearchParams();
  const appliedFilters = searchParams.toString();
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [limit, setLimit] = useState(12);
  const [selectedWorkerIds, setSelectedWorkerIds] = useState<string[]>([]);
  const [whatsAppWorker, setWhatsAppWorker] = useState<WorkerDetail | null>(null);
  const [batchWhatsAppWorkerIds, setBatchWhatsAppWorkerIds] = useState<string[] | null>(null);
  const [loadingWhatsAppId, setLoadingWhatsAppId] = useState<string | null>(null);
  const [whatsAppError, setWhatsAppError] = useState<string | null>(null);

  const toggleWorkerSelection = (candidateId: string) => {
    setSelectedWorkerIds((prev) =>
      prev.includes(candidateId)
        ? prev.filter((id) => id !== candidateId)
        : [...prev, candidateId]
    );
  };

  const selectedCandidates = useMemo(() => {
    const byId = new Map(candidates.map((c) => [c.id, c]));
    return selectedWorkerIds
      .map((id) => byId.get(id))
      .filter((c): c is Candidate => Boolean(c));
  }, [candidates, selectedWorkerIds]);

  const handleLaunchBatchSendCv = () => {
    if (selectedWorkerIds.length === 0) return;
    setBatchWhatsAppWorkerIds([...selectedWorkerIds]);
  };

  const openWhatsAppForCandidate = async (candidateId: string) => {
    setLoadingWhatsAppId(candidateId);
    setWhatsAppError(null);
    try {
      const res = await apiFetch<{ candidate: WorkerDetail }>(`/api/candidates/${candidateId}`);
      setWhatsAppWorker(res.candidate);
    } catch (err) {
      setWhatsAppError(err instanceof Error ? err.message : 'Failed to load candidate for WhatsApp');
    } finally {
      setLoadingWhatsAppId(null);
    }
  };

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(appliedFilters);
    setLoading(true);
    setError(null);
    setLimit(12);
    apiFetch<Candidate[]>('/api/candidates?' + params.toString())
      .then((rows) => { if (active) setCandidates(rows); })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load published workers');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [appliedFilters]);

  const initial = (key: FilterKey) => searchParams.get(key) ?? '';

  return (
    <>
      <div className="space-y-4">
        <form
          key={appliedFilters}
          aria-label={t("Filter published workers")}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const next = new URLSearchParams();
            for (const key of filterKeys) {
              const value = String(form.get(key) ?? '').trim();
              if (value) next.set(key, value);
            }
            setSearchParams(next);
          }}
          className="portal-panel space-y-3 p-3"
        >
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
            <div className="relative col-span-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                name="search" defaultValue={initial('search')}
                aria-label={t("Search by name or code")}
                placeholder={t("Search name or code…")}
                className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-xs"
              />
            </div>

            <input name="nationality" defaultValue={initial('nationality')} aria-label={t("Nationality filter")}
              placeholder={t("Any Nationality")} className="min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <select name="education" defaultValue={initial('education')} aria-label={t("Education filter")}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
              <option value="">{t("Any Education")}</option>
              {Object.entries(EDUCATION_LEVELS).map(([code, labels]) => <option key={code} value={code}>{isAr ? labels.ar : labels.en}</option>)}
            </select>
            <select
              aria-label={t("Gender filter")}
              name="gender" defaultValue={initial('gender')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">{t("Any Gender")}</option>
              <option value="FEMALE">{t("Female")}</option>
              <option value="MALE">{t("Male")}</option>
            </select>
            <select
              aria-label={t("Arabic proficiency filter")}
              name="arabicLevel" defaultValue={initial('arabicLevel')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">{t("Any Arabic Level")}</option>
              <option value="FLUENT">{t("Fluent Arabic")}</option>
              <option value="BASIC">{t("Basic Arabic")}</option>
              <option value="NO">{t("No Prior Arabic")}</option>
            </select>
            <select
              aria-label={t("Experience years filter")}
              name="minExp" defaultValue={initial('minExp')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">{t("Any Experience")}</option>
              <option value="1">{t("1+ Years Abroad")}</option>
              <option value="2">{t("2+ Years Abroad")}</option>
              <option value="4">{t("4+ Years Abroad")}</option>
            </select>
            <button type="submit" className="portal-action portal-action-primary">
              <Search size={15} aria-hidden="true" />{t("Search")}</button>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <details className="min-w-0 flex-1" open={Boolean(initial('occupation') || initial('religion') || initial('maritalStatus') || initial('skill') || initial('minAge') || initial('maxAge')) || undefined}>
              <summary className="cursor-pointer py-1 text-xs font-semibold text-blue-800">{t("More filters")}</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
                <select
                  aria-label={t("Occupation filter")}
                  name="occupation" defaultValue={initial('occupation')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">{t("All Occupations")}</option>
                  {Object.entries(OCCUPATIONS).map(([code, labels]) => (
                    <option key={code} value={code}>
                      {isAr ? labels.ar : labels.en}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t("Religion filter")}
                  name="religion" defaultValue={initial('religion')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">{t("Any Religion")}</option>
                  <option value="MUSLIM">{t("Muslim")}</option>
                  <option value="NON_MUSLIM">{t("Non-Muslim")}</option>
                </select>
                <select
                  aria-label={t("Marital status filter")}
                  name="maritalStatus" defaultValue={initial('maritalStatus')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">{t("Any Marital Status")}</option>
                  <option value="SINGLE">{t("Single")}</option>
                  <option value="MARRIED">{t("Married")}</option>
                  <option value="DIVORCED">{t("Divorced")}</option>
                  <option value="WIDOWED">{t("Widowed")}</option>
                </select>
                <select
                  aria-label={t("Domestic skill filter")}
                  name="skill" defaultValue={initial('skill')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">{t("Any Specific Skill")}</option>
                  {SKILL_LABELS.map((s) => (
                    <option key={s.key} value={s.key}>
                      Has Skill: {isAr ? s.ar : s.en}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={18}
                    max={60}
                    name="minAge" defaultValue={initial('minAge')}
                    aria-label={t("Minimum age")}
                    placeholder={t("Min age")}
                    className="w-1/2 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  />
                  <input
                    type="number"
                    min={18}
                    max={60}
                    name="maxAge" defaultValue={initial('maxAge')}
                    aria-label={t("Maximum age")}
                    placeholder={t("Max age")}
                    className="w-1/2 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
              </div>
            </details>
            <button type="reset" onClick={() => setSearchParams({})} className="portal-action">{t("Reset")}</button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="portal-panel-heading"><Users size={22} aria-hidden="true" />{t("Published Worker Directory")}</h2>
          <div className="flex flex-wrap items-center gap-2">
            {!loading && !error && <p aria-live="polite" className="text-xs text-slate-600">{t("Showing")} {Math.min(limit, candidates.length)} of {candidates.length} workers</p>}
            <button type="button" aria-label={t("Grid view")} aria-pressed={viewMode === 'grid'} className={'portal-action ' + (viewMode === 'grid' ? 'portal-action-primary' : '')} onClick={() => setViewMode('grid')}><LayoutGrid size={16} /></button>
            <button type="button" aria-label={t("List view")} aria-pressed={viewMode === 'list'} className={'portal-action ' + (viewMode === 'list' ? 'portal-action-primary' : '')} onClick={() => setViewMode('list')}><List size={16} /></button>
          </div>
        </div>
        {whatsAppError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
            {whatsAppError}
          </div>
        )}

        {/* Candidate Cards Grid */}
        {error ? (
          <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{error}</p>
        ) : loading ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" />
            ))}
          </div>
        ) : candidates.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
            <p className="text-sm font-medium text-slate-700">{t("No published candidates match the selected criteria.")}</p>
          </div>
        ) : (
          <div className={viewMode === 'grid' ? 'grid gap-3 md:grid-cols-2 xl:grid-cols-3' : 'grid gap-2'}>
            {candidates.slice(0, limit).map((c) => {
              const isSelected = selectedWorkerIds.includes(c.id);
              const experienceYears = getWorkerExperienceYears(c);
              return (
              <article
                key={c.id}
                className={
                  'portal-panel flex flex-col justify-between transition-colors ' +
                  (viewMode === 'list' ? 'sm:flex-row sm:items-center ' : '') +
                  (isSelected ? 'border-sky-600 ring-1 ring-sky-500/30 bg-sky-50/25' : '')
                }
              >
                <div className="p-3">
                  <div className="flex items-start gap-4">
                    <div className="h-27 w-22 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                      {c.facePhotoPath ? (
                        <PrivateImage
                          src={c.facePhotoPath}
                          alt={c.fullNameEn}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-xs text-slate-400">{t("No Photo")}</div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-mono-tabular text-xs font-semibold text-sky-700">
                            {c.workerCode}
                          </p>
                          <WorkerExperienceBadge years={experienceYears} />
                        </div>
                        <label
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleWorkerSelection(c.id)}
                            aria-label={`Select ${c.fullNameEn} (${c.workerCode}) for Send CV`}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-sky-700"
                          />
                          <span>{t("Select")}</span>
                        </label>
                      </div>
                      <h3 className="mt-0.5 break-words font-display text-base font-bold text-slate-900">
                        {c.fullNameEn}
                      </h3>
                      <p className="mt-0.5 text-xs font-medium text-slate-700">
                        {OCCUPATIONS[c.occupationCode]?.en || c.occupationCode}
                      </p>

                      <div className="mt-3 space-y-1 text-xs text-slate-600">
                        <p className="font-mono-tabular">
                          {c.nationality ? c.nationality + ' · ' : ''}Age {c.age}
                        </p>
                        {c.educationCode && <p>{EDUCATION_LEVELS[c.educationCode]?.en ?? c.educationCode}</p>}
                        <p className="font-mono-tabular">
                          {experienceYears > 0 ? `${experienceYears} yrs GCC / abroad` : t("No experience")}
                        </p>
                        {((c.englishLevel && c.englishLevel !== 'NO') || (c.arabicLevel && c.arabicLevel !== 'NO')) && (
                          <p>{[c.englishLevel && c.englishLevel !== 'NO' && 'English', c.arabicLevel && c.arabicLevel !== 'NO' && 'Arabic'].filter(Boolean).join(', ')}</p>
                        )}
                        {c.expectedSalarySar && (
                          <p className="font-mono-tabular font-semibold text-slate-900">
                            {c.expectedSalarySar} SAR / month
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
                  <Link to={'/agent/candidates/' + c.id} className="portal-action whitespace-nowrap shrink-0"><Eye size={15} aria-hidden="true" />{t("View Profile")}</Link>
                  <Link to={'/agent/candidates/' + c.id + '?view=cv'} className="portal-action portal-action-primary whitespace-nowrap shrink-0"><Download size={15} aria-hidden="true" />{t("Open CV")}</Link>
                  <button
                    type="button"
                    aria-busy={loadingWhatsAppId === c.id}
                    disabled={loadingWhatsAppId === c.id}
                    onClick={() => openWhatsAppForCandidate(c.id)}
                    aria-label={`Send ${c.fullNameEn} CV via WhatsApp`}
                    className="inline-flex size-9 items-center justify-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 shrink-0"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
              );
            })}
          </div>
        )}
        {!loading && !error && limit < candidates.length && (
          <div className="text-center">
            <button type="button" className="portal-action" onClick={() => setLimit((value) => value + 12)}>{t("Show more workers")}</button>
          </div>
        )}

        {selectedWorkerIds.length > 0 && (
          <div
            role="region"
            aria-label={t("Selected workers batch actions")}
            className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-white shadow-lg"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-mono-tabular text-xs font-bold text-white whitespace-nowrap">
                {selectedWorkerIds.length}{' '}
                {selectedWorkerIds.length === 1 ? 'worker' : t("workers")} selected
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedCandidates.slice(0, 4).map((c) => (
                  <span
                    key={c.id}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 font-mono-tabular text-[11px] text-slate-100"
                  >
                    <span>{c.workerCode}</span>
                    <button
                      type="button"
                      onClick={() => toggleWorkerSelection(c.id)}
                      aria-label={`Remove ${c.workerCode} from selection`}
                      className="rounded text-slate-400 hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {selectedCandidates.length > 4 && (
                  <span className="font-mono-tabular text-[11px] text-slate-300">
                    +{selectedCandidates.length - 4} more
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSelectedWorkerIds([])}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 whitespace-nowrap"
              >{t("Clear")}</button>
              <button
                type="button"
                onClick={handleLaunchBatchSendCv}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 whitespace-nowrap shrink-0"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{t("Send CV to Clients")}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {whatsAppWorker !== null && (
        <SendCvWhatsAppModal
          isOpen={true}
          onClose={() => setWhatsAppWorker(null)}
          worker={whatsAppWorker}
        />
      )}

      {batchWhatsAppWorkerIds !== null && (
        <SendCvWhatsAppModal
          isOpen={true}
          onClose={() => setBatchWhatsAppWorkerIds(null)}
          preselectedWorkerIds={batchWhatsAppWorkerIds}
        />
      )}
    </>
  );
}
