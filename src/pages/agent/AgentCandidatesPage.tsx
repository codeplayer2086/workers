import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, Eye, LayoutGrid, List, MessageCircle, Search, Users } from 'lucide-react';
import { DashboardShell } from '../../components/layout/DashboardShell';
import { PrivateImage } from '../../components/common/PrivateImage';
import { SendCvWhatsAppModal } from '../../components/cv/SendCvWhatsAppModal';
import { apiFetch } from '../../lib/api';
import { EDUCATION_LEVELS, OCCUPATIONS, SKILL_LABELS } from '../../lib/cv-dictionary';
import type { WorkerDetail, WorkerSummary } from '../../types/portal';

export function AgentCandidatesPage() {
  return (
    <DashboardShell title="Published Worker Directory" breadcrumb="Agent / Candidate Catalog">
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
  const [searchParams, setSearchParams] = useSearchParams();
  const appliedFilters = searchParams.toString();
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [limit, setLimit] = useState(12);
  const [whatsAppWorker, setWhatsAppWorker] = useState<WorkerDetail | null>(null);
  const [loadingWhatsAppId, setLoadingWhatsAppId] = useState<string | null>(null);
  const [whatsAppError, setWhatsAppError] = useState<string | null>(null);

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
          aria-label="Filter published workers"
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
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                name="search" defaultValue={initial('search')}
                aria-label="Search by name or code"
                placeholder="Search name or code…"
                className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-xs"
              />
            </div>

            <input name="nationality" defaultValue={initial('nationality')} aria-label="Nationality filter"
              placeholder="Any Nationality" className="min-w-0 rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <select name="education" defaultValue={initial('education')} aria-label="Education filter"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs">
              <option value="">Any Education</option>
              {Object.entries(EDUCATION_LEVELS).map(([code, labels]) => <option key={code} value={code}>{labels.en}</option>)}
            </select>
            <select
              aria-label="Gender filter"
              name="gender" defaultValue={initial('gender')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">Any Gender</option>
              <option value="FEMALE">Female</option>
              <option value="MALE">Male</option>
            </select>
            <select
              aria-label="Arabic proficiency filter"
              name="arabicLevel" defaultValue={initial('arabicLevel')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">Any Arabic Level</option>
              <option value="FLUENT">Fluent Arabic</option>
              <option value="BASIC">Basic Arabic</option>
              <option value="NO">No Prior Arabic</option>
            </select>
            <select
              aria-label="Experience years filter"
              name="minExp" defaultValue={initial('minExp')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
            >
              <option value="">Any Experience</option>
              <option value="1">1+ Years Abroad</option>
              <option value="2">2+ Years Abroad</option>
              <option value="4">4+ Years Abroad</option>
            </select>
            <button type="submit" className="portal-action portal-action-primary">
              <Search size={15} aria-hidden="true" /> Search
            </button>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <details className="min-w-0 flex-1" open={Boolean(initial('occupation') || initial('religion') || initial('maritalStatus') || initial('skill') || initial('minAge') || initial('maxAge')) || undefined}>
              <summary className="cursor-pointer py-1 text-xs font-semibold text-blue-800">More filters</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
                <select
                  aria-label="Occupation filter"
                  name="occupation" defaultValue={initial('occupation')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">All Occupations</option>
                  {Object.entries(OCCUPATIONS).map(([code, labels]) => (
                    <option key={code} value={code}>
                      {labels.en}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Religion filter"
                  name="religion" defaultValue={initial('religion')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Any Religion</option>
                  <option value="MUSLIM">Muslim</option>
                  <option value="NON_MUSLIM">Non-Muslim</option>
                </select>
                <select
                  aria-label="Marital status filter"
                  name="maritalStatus" defaultValue={initial('maritalStatus')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Any Marital Status</option>
                  <option value="SINGLE">Single</option>
                  <option value="MARRIED">Married</option>
                  <option value="DIVORCED">Divorced</option>
                  <option value="WIDOWED">Widowed</option>
                </select>
                <select
                  aria-label="Domestic skill filter"
                  name="skill" defaultValue={initial('skill')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Any Specific Skill</option>
                  {SKILL_LABELS.map((s) => (
                    <option key={s.key} value={s.key}>
                      Has Skill: {s.en}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={18}
                    max={60}
                    name="minAge" defaultValue={initial('minAge')}
                    aria-label="Minimum age"
                    placeholder="Min age"
                    className="w-1/2 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  />
                  <input
                    type="number"
                    min={18}
                    max={60}
                    name="maxAge" defaultValue={initial('maxAge')}
                    aria-label="Maximum age"
                    placeholder="Max age"
                    className="w-1/2 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
              </div>
            </details>
            <button type="reset" onClick={() => setSearchParams({})} className="portal-action">Reset</button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="portal-panel-heading"><Users size={22} aria-hidden="true" />Published Worker Directory</h2>
          <div className="flex flex-wrap items-center gap-2">
            {!loading && !error && <p aria-live="polite" className="text-xs text-slate-600">Showing {Math.min(limit, candidates.length)} of {candidates.length} workers</p>}
            <button type="button" aria-label="Grid view" aria-pressed={viewMode === 'grid'} className={'portal-action ' + (viewMode === 'grid' ? 'portal-action-primary' : '')} onClick={() => setViewMode('grid')}><LayoutGrid size={16} /></button>
            <button type="button" aria-label="List view" aria-pressed={viewMode === 'list'} className={'portal-action ' + (viewMode === 'list' ? 'portal-action-primary' : '')} onClick={() => setViewMode('list')}><List size={16} /></button>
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
            <p className="text-sm font-medium text-slate-700">
              No published candidates match the selected criteria.
            </p>
          </div>
        ) : (
          <div className={viewMode === 'grid' ? 'grid gap-3 md:grid-cols-2 xl:grid-cols-3' : 'grid gap-2'}>
            {candidates.slice(0, limit).map((c) => (
              <article
                key={c.id}
                className={'portal-panel flex flex-col justify-between ' + (viewMode === 'list' ? 'sm:flex-row sm:items-center' : '')}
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
                        <div className="flex h-full items-center justify-center text-xs text-slate-400">
                          No Photo
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="font-mono-tabular text-xs font-semibold text-sky-700">
                        {c.workerCode}
                      </p>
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
                          {c.experienceYears > 0
                            ? `${c.experienceYears} yrs GCC / abroad`
                            : 'Fresh candidate'}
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
                  <Link to={'/agent/candidates/' + c.id} className="portal-action"><Eye size={15} aria-hidden="true" /> View Profile</Link>
                  <Link to={'/agent/candidates/' + c.id + '?view=cv'} className="portal-action portal-action-primary"><Download size={15} aria-hidden="true" /> Open CV</Link>
                  <button
                    type="button"
                    aria-busy={loadingWhatsAppId === c.id}
                    disabled={loadingWhatsAppId === c.id}
                    onClick={() => openWhatsAppForCandidate(c.id)}
                    aria-label={`Send ${c.fullNameEn} CV via WhatsApp`}
                    className="inline-flex size-9 items-center justify-center rounded-full bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
        {!loading && !error && limit < candidates.length && (
          <div className="text-center">
            <button type="button" className="portal-action" onClick={() => setLimit((value) => value + 12)}>Show more workers</button>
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
    </>
  );
}
