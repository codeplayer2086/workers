import { useCompanyLocale } from '../../context/CompanyLocaleContext';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, LayoutGrid, List, MessageCircle, Search, Send, Users, X } from 'lucide-react';
import { DashboardShell, useDashboardDesktop } from '../../components/layout/DashboardShell';
import { PrivateImage } from '../../components/common/PrivateImage';
import { WorkerExperienceBadge } from '../../components/common/WorkerExperienceBadge';
import { getWorkerExperienceYears } from '../../lib/worker-experience';
import { SendCvWhatsAppModal } from '../../components/cv/SendCvWhatsAppModal';
import { apiFetch } from '../../lib/api';
import { EDUCATION_LEVELS, OCCUPATIONS, SKILL_LABELS } from '../../lib/cv-dictionary';
import type { WorkerDetail, WorkerSummary } from '../../types/portal';

export function AgentCandidatesPage() {
  const { t } = useCompanyLocale();
  return (
    <DashboardShell title={t("Published Worker Directory")} breadcrumb={t("Company / Candidate Catalog")}>
      <AgentCandidateCatalog />
    </DashboardShell>
  );
}

const filterKeys = ['search', 'occupation', 'nationality', 'education', 'religion', 'maritalStatus',
  'gender', 'minAge', 'maxAge', 'minExp', 'arabicLevel', 'skill'] as const;
type FilterKey = typeof filterKeys[number];

type Candidate = Omit<WorkerSummary, 'age'> & {
  age: number | null;
  nationality?: string;
  educationCode?: string | null;
  arabicLevel?: "FLUENT" | "BASIC" | "NO";
  englishLevel?: "FLUENT" | "BASIC" | "NO";
};

export function AgentCandidateCatalog() {
  const { t, isAr, language } = useCompanyLocale();
  const desktop = useDashboardDesktop();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = new URLSearchParams(searchParams);
  const maritalStatus = filters.get('maritalStatus');
  if (maritalStatus !== 'SINGLE' && maritalStatus !== 'MARRIED') filters.delete('maritalStatus');
  const appliedFilters = filters.toString();
  const filtersId = useId();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = filterKeys.filter(key => key !== 'search' && filters.get(key)).length;
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const showTable = desktop && viewMode === 'list';
  const [limit, setLimit] = useState(12);
  const [total, setTotal] = useState(0);
  const [nextPage, setNextPage] = useState(2);
  const [loadingMore, setLoadingMore] = useState(false);
  const currentFilters = useRef(appliedFilters);
  currentFilters.current = appliedFilters;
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
    params.set('page', '1');
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setLimit(12);
    apiFetch<{ candidates: Candidate[]; total: number }>('/api/candidates?' + params.toString())
      .then((result) => {
        if (active) {
          setCandidates(result.candidates);
          setTotal(result.total);
          setNextPage(2);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load published workers');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [appliedFilters]);

  async function showMore() {
    if (loadingMore) return;
    if (limit + 12 <= candidates.length || candidates.length >= total) {
      setLimit(value => value + 12);
      return;
    }
    const params = new URLSearchParams(appliedFilters);
    params.set('page', String(nextPage));
    setLoadingMore(true);
    setWhatsAppError(null);
    try {
      const result = await apiFetch<{ candidates: Candidate[]; total: number }>('/api/candidates?' + params.toString());
      if (currentFilters.current !== appliedFilters) return;
      setCandidates(previous => [...new Map([...previous, ...result.candidates].map(row => [row.id, row])).values()]);
      setTotal(result.total);
      setLimit(value => value + 12);
      setNextPage(value => value + 1);
    } catch (error) {
      if (currentFilters.current === appliedFilters) setWhatsAppError(error instanceof Error ? error.message : 'Could not load more workers.');
    } finally {
      if (currentFilters.current === appliedFilters) setLoadingMore(false);
    }
  }

  const initial = (key: FilterKey) => filters.get(key) ?? '';

  const candidateResults = candidates.slice(0, limit).map(c => {
    const isSelected = selectedWorkerIds.includes(c.id);
    const experienceYears = getWorkerExperienceYears(c);
    const languages = [
      c.englishLevel && c.englishLevel !== 'NO' ? 'English' : '',
      c.arabicLevel && c.arabicLevel !== 'NO' ? 'Arabic' : '',
    ].filter(Boolean);
    const selectionLabel = `Select ${c.fullNameEn} (${c.workerCode}) for Send CV`;
    const whatsAppLabel = `Send ${c.fullNameEn} CV via WhatsApp`;

    if (showTable) {
      const occupationLabel = OCCUPATIONS[c.occupationCode]?.[language === 'AR' ? 'ar' : 'en'] || c.occupationCode;
      const educationLabel = c.educationCode ? (EDUCATION_LEVELS[c.educationCode]?.[language === 'AR' ? 'ar' : 'en'] ?? c.educationCode) : null;
      const languageLabel = languages.map(label => t(label)).join(isAr ? '، ' : ', ');
      return (
        <tr key={c.id} className={`h-[68px] transition-colors ${isSelected ? 'bg-sky-50/50' : 'hover:bg-slate-50/80'}`}>
          <td className="py-2.5 ps-4 pe-2 align-middle">
            <input type="checkbox" checked={isSelected} onChange={() => toggleWorkerSelection(c.id)}
              aria-label={selectionLabel} className="block h-4 w-4 cursor-pointer rounded border-slate-300 accent-sky-700" />
          </td>
          <td className="px-3 py-2.5 align-middle">
            <div className="flex items-center gap-3">
              <div className="h-12 w-10 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100">
                {c.facePhotoPath ? (
                  <PrivateImage src={c.facePhotoPath} alt={c.fullNameEn} loading="lazy"
                    className="h-full w-full object-cover object-top" />
                ) : (
                  <div className="grid h-full place-items-center text-[10px] text-slate-400" aria-label={t("No Photo")}>N/A</div>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 leading-3">
                  <span title={c.workerCode} className="truncate font-mono-tabular text-xs font-semibold leading-3 text-sky-700">{c.workerCode}</span>
                  <WorkerExperienceBadge years={experienceYears} language={language} />
                </div>
                <p title={c.fullNameEn} className="truncate font-display text-sm font-bold leading-4 text-slate-900">{c.fullNameEn}</p>
                <p title={occupationLabel} className="truncate text-xs leading-4 text-slate-500">
                  {occupationLabel}{experienceYears > 0 && ` · ${experienceYears} ${t("yrs GCC / abroad")}`}
                </p>
              </div>
            </div>
          </td>
          <td className="px-3 py-2.5 align-middle text-xs font-medium text-slate-700">
            <p title={c.nationality} className="truncate">{c.nationality || '—'}</p>
          </td>
          <td className="px-3 py-2.5 align-middle text-xs">
            {educationLabel && <p title={educationLabel} className="truncate font-semibold text-slate-800">{educationLabel}</p>}
            {languageLabel && <p title={languageLabel} className="truncate text-slate-500">{languageLabel}</p>}
            {!educationLabel && !languageLabel && <span className="text-slate-400">—</span>}
          </td>
          <td className="whitespace-nowrap px-3 py-2.5 align-middle font-mono-tabular text-xs font-medium text-slate-700">
            {c.age != null ? `${c.age} ${t("yrs")}` : '—'}
          </td>
          <td className="whitespace-nowrap px-3 py-2.5 align-middle font-mono-tabular text-xs font-semibold text-slate-900">
            {c.expectedSalarySar != null ? `SAR ${Number(c.expectedSalarySar).toLocaleString()} / ${t("mo")}` : '—'}
          </td>
          <td className="whitespace-nowrap py-2.5 ps-3 pe-4 text-end align-middle">
            <div className="inline-flex items-center gap-1.5">
              <Link to={`/agent/candidates/${c.id}`}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                {t("Open CV")}
              </Link>
              <button type="button" aria-busy={loadingWhatsAppId === c.id} disabled={loadingWhatsAppId === c.id}
                onClick={() => openWhatsAppForCandidate(c.id)} aria-label={whatsAppLabel}
                className="inline-flex size-8 items-center justify-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50">
                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </td>
        </tr>
      );
    }

    return (
      <article
        key={c.id}
        className={
          'portal-panel flex min-w-0 flex-col justify-between transition-colors ' +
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
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleWorkerSelection(c.id)}
                    aria-label={selectionLabel}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-sky-700"
                  />
                  <span>{t("Select")}</span>
                </label>
              </div>
              <h3 className="mt-0.5 [overflow-wrap:anywhere] font-display text-base font-bold text-slate-900">
                {c.fullNameEn}
              </h3>
              <p className="mt-0.5 text-xs font-medium text-slate-700">
                {OCCUPATIONS[c.occupationCode]?.en || c.occupationCode}
              </p>

              <div className="mt-3 space-y-1 text-xs text-slate-600">
                {(c.nationality || c.age != null) && <p className="font-mono-tabular">
                  {[c.nationality, c.age != null ? `Age ${c.age}` : null].filter(Boolean).join(' · ')}
                </p>}
                {c.educationCode && <p>{EDUCATION_LEVELS[c.educationCode]?.en ?? c.educationCode}</p>}
                <p className="font-mono-tabular">
                  {experienceYears > 0 ? `${experienceYears} yrs GCC / abroad` : t("No experience")}
                </p>
                {languages.length > 0 && <p>{languages.join(', ')}</p>}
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
          <Link to={'/agent/candidates/' + c.id} className="portal-action portal-action-primary whitespace-nowrap shrink-0"><Download size={15} aria-hidden="true" />{t("Open CV")}</Link>
          <button
            type="button"
            aria-busy={loadingWhatsAppId === c.id}
            disabled={loadingWhatsAppId === c.id}
            onClick={() => openWhatsAppForCandidate(c.id)}
            aria-label={whatsAppLabel}
            className="inline-flex size-9 items-center justify-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 shrink-0"
          >
            <MessageCircle className="h-3.5 w-3.5" />
          </button>
        </div>
      </article>
    );
  });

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
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-4 xl:grid-cols-6">
            <div className="relative min-w-0 md:col-span-2">
              <Search className="pointer-events-none absolute start-3 top-1/2 hidden h-3.5 w-3.5 -translate-y-1/2 text-slate-400 md:block" />
              <input
                type="text"
                name="search" defaultValue={initial('search')}
                aria-label={t("Search by name or code")}
                placeholder={t("Search name or code…")}
                className="w-full rounded-lg border border-slate-300 py-2 pe-11 ps-3 text-xs md:pe-3 md:ps-9"
              />
              <button type="submit" aria-label={t("Search")} className="absolute inset-y-0 end-0 grid min-w-11 place-items-center rounded-lg text-sky-700 md:hidden">
                <Search size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="md:hidden">
              <button type="button" className="portal-action" aria-expanded={filtersOpen} aria-controls={filtersId}
                onClick={() => setFiltersOpen(open => !open)}>
                {t("Filters")}{activeFilters > 0 ? ` (${activeFilters})` : ''}
              </button>
            </div>
            <div id={filtersId} className={`${filtersOpen ? 'grid' : 'hidden'} col-span-full min-w-0 grid-cols-2 gap-2 md:contents`}>
            <input name="nationality" defaultValue={initial('nationality')} aria-label={t("Nationality filter")}
              placeholder={t("Any Nationality")} className="min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <select name="education" defaultValue={initial('education')} aria-label={t("Education filter")}
              className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
              <option value="">{t("Any Education")}</option>
              {Object.entries(EDUCATION_LEVELS).map(([code, labels]) => <option key={code} value={code}>{isAr ? labels.ar : labels.en}</option>)}
            </select>
            <select
              aria-label={t("Gender filter")}
              name="gender" defaultValue={initial('gender')}
              className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">{t("Any Gender")}</option>
              <option value="FEMALE">{t("Female")}</option>
              <option value="MALE">{t("Male")}</option>
            </select>
            <select
              aria-label={t("Arabic proficiency filter")}
              name="arabicLevel" defaultValue={initial('arabicLevel')}
              className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">{t("Any Arabic Level")}</option>
              <option value="FLUENT">{t("Fluent Arabic")}</option>
              <option value="BASIC">{t("Basic Arabic")}</option>
              <option value="NO">{t("No Prior Arabic")}</option>
            </select>
            <select
              aria-label={t("Experience years filter")}
              name="minExp" defaultValue={initial('minExp')}
              className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">{t("Any Experience")}</option>
              <option value="1">{t("1+ Years Abroad")}</option>
              <option value="2">{t("2+ Years Abroad")}</option>
              <option value="4">{t("4+ Years Abroad")}</option>
            </select>
            <select
              aria-label={t("Occupation filter")}
              name="occupation" defaultValue={initial('occupation')}
              className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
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
              className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">{t("Any Religion")}</option>
              <option value="MUSLIM">{t("Muslim")}</option>
              <option value="NON_MUSLIM">{t("Non-Muslim")}</option>
            </select>
            <select
              aria-label={t("Marital status filter")}
              name="maritalStatus" defaultValue={initial('maritalStatus')}
              className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="" hidden>{t("Any Marital Status")}</option>
              <option value="SINGLE">{t("Single")}</option>
              <option value="MARRIED">{t("Married")}</option>
            </select>
            <select
              aria-label={t("Domestic skill filter")}
              name="skill" defaultValue={initial('skill')}
              className="min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">{t("Any Specific Skill")}</option>
              {SKILL_LABELS.map((s) => (
                <option key={s.key} value={s.key}>
                  Has Skill: {isAr ? s.ar : s.en}
                </option>
              ))}
            </select>
            <div className="col-span-2 grid grid-cols-2 gap-2 xl:col-span-1">
              <input
                type="number"
                min={18}
                max={60}
                name="minAge" defaultValue={initial('minAge')}
                aria-label={t("Minimum age")}
                placeholder={t("Min age")}
                className="min-w-0 rounded-lg border border-slate-300 px-2 py-2 text-xs"
              />
              <input
                type="number"
                min={18}
                max={60}
                name="maxAge" defaultValue={initial('maxAge')}
                aria-label={t("Maximum age")}
                placeholder={t("Max age")}
                className="min-w-0 rounded-lg border border-slate-300 px-2 py-2 text-xs"
              />
            </div>
            </div>
          </div>
          <div className={`${filtersOpen ? 'flex' : 'hidden'} flex-wrap items-center justify-end gap-2 md:flex`}>
            <button type="reset" onClick={() => setSearchParams({})} className="portal-action">{t("Reset")}</button>
            <button type="submit" className="portal-action portal-action-primary">
              <Search size={15} aria-hidden="true" />{t("Search")}
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="portal-panel-heading"><Users size={22} aria-hidden="true" />{t("Published Worker Directory")}</h2>
          <div className="flex flex-wrap items-center gap-2">
            {!loading && !error && <p aria-live="polite" className="text-xs text-slate-600">{t("Showing")} {Math.min(limit, candidates.length)} of {total} workers</p>}
            <div className="hidden items-center gap-2 lg:flex">
              <button type="button" aria-label={t("Grid view")} aria-pressed={viewMode === 'grid'} className={'portal-action ' + (viewMode === 'grid' ? 'portal-action-primary' : '')} onClick={() => setViewMode('grid')}><LayoutGrid size={16} /></button>
              <button type="button" aria-label={t("List view")} aria-pressed={viewMode === 'list'} className={'portal-action ' + (viewMode === 'list' ? 'portal-action-primary' : '')} onClick={() => setViewMode('list')}><List size={16} /></button>
            </div>
          </div>
        </div>
        {whatsAppError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
            {whatsAppError}
          </div>
        )}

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
        ) : showTable ? (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
            <table aria-label={t("Published Worker Directory")} className="w-full min-w-[920px] table-fixed border-collapse text-start">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th scope="col" className="w-10 py-3 ps-4 pe-2"><span className="sr-only">{t("Select")}</span></th>
                  <th scope="col" className="px-3 py-3">{t("Worker")}</th>
                  <th scope="col" className="w-32 px-3 py-3">{t("Nationality")}</th>
                  <th scope="col" className="w-44 px-3 py-3">{t("Education / Languages")}</th>
                  <th scope="col" className="w-16 px-3 py-3">{t("Age")}</th>
                  <th scope="col" className="w-32 px-3 py-3">{t("Salary")}</th>
                  <th scope="col" className="w-40 py-3 ps-3 pe-4 text-end">{t("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">{candidateResults}</tbody>
            </table>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{candidateResults}</div>
        )}
        {!loading && !error && Math.min(limit, candidates.length) < total && (
          <div className="text-center">
            <button type="button" className="portal-action" disabled={loadingMore} onClick={() => void showMore()}>{t("Show more workers")}</button>
          </div>
        )}

        {selectedWorkerIds.length > 0 && (
          <div
            role="region"
            aria-label={t("Selected workers batch actions")}
            className="sticky bottom-[calc(var(--portal-mobile-nav-height)+1rem)] z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-white shadow-lg"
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
