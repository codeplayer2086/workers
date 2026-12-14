import { useAuth } from '../../context/AuthContext';
import { hasEmployeePermission } from '../../lib/employee-permissions';
import { formatDate } from '../../lib/date-format';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { createBrowserRequestId } from '../../lib/browser-request-id';
import { ContractCountdown } from './ContractLifecyclePanel';
import { emptyLifecycle } from '../../lib/worker-directory-lifecycle';
import type { Company } from '../../types/portal';

type ModalKind = 'contact' | 'flight' | 'report_problem' | 'solve' | 'return';

const statusBadgeClasses: Record<string, string> = {
  archived: 'bg-slate-200 text-slate-700',
  draft: 'bg-slate-100 text-slate-700',
  unpublished: 'bg-slate-100 text-slate-700',
  published: 'bg-emerald-50 text-emerald-800',
  pending_contact: 'bg-slate-100 text-slate-700',
  contacted: 'bg-sky-50 text-sky-800',
  flight: 'bg-indigo-50 text-indigo-800',
  problematic_contract: 'bg-amber-50 text-amber-900',
  successful_contract: 'bg-emerald-50 text-emerald-800',
  return: 'bg-rose-50 text-rose-800',
};

const successMessages: Record<string, string> = {
  publish: 'Published. Companies can now view this worker.',
  unpublish: 'Unpublished.',
  contact: 'Marked as Contacted.',
  flight: 'Flight recorded.',
  report_problem: 'Problem reported.',
  solve: 'Problem resolved. Original contract dates are preserved.',
  return: 'Worker returned. Placement ended and countdown stopped.',
};

export function WorkerStatusPanel({
  workerId,
  data,
  onChanged,
  disabled = false,
  serialize,
  onBusyChange,
}: {
  workerId: string;
  data: any;
  onChanged: (signal?: AbortSignal) => Promise<unknown>;
  disabled?: boolean;
  serialize?: <T>(task: () => Promise<T>) => Promise<T>;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { user } = useAuth();
  const canPublish = hasEmployeePermission(user, 'workers.publish');
  const canManageContracts = hasEmployeePermission(user, 'contracts.manage');
  const current = data.placements.find((placement: any) => placement.id === data.operations.current_placement_id);
  const last = data.placements[0];
  const state = current?.state || (last?.state.status === 'return' ? last.state : emptyLifecycle());
  const published = !!data.operations.published;
  const archived = !!data.operations.archived;

  const [modal, setModal] = useState<ModalKind | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState('');
  const [companyError, setCompanyError] = useState('');
  const [flightDate, setFlightDate] = useState('');
  const [problemNotes, setProblemNotes] = useState('');
  const [comment, setComment] = useState('');
  const [days, setDays] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [modalError, setModalError] = useState('');
  const [message, setMessage] = useState('');

  const inFlightRef = useRef(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const attemptRef = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const isBusy = busy || disabled;

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (modal !== 'flight') return;
    let active = true;
    void apiFetch<{ durationDays: number }>('/api/contracts/settings', { cache: 'no-store' })
      .then((settings) => {
        if (active) setDays(settings.durationDays);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [modal]);

  useEffect(() => {
    if (modal !== 'contact' || current) return;
    let active = true;
    setCompanyError('');
    void apiFetch<Company[]>('/api/admin/companies', { cache: 'no-store' })
      .then((result) => {
        if (active) setCompanies(result.filter((company) => company.isActive));
      })
      .catch((reason) => {
        if (active) setCompanyError(reason.message);
      });
    return () => {
      active = false;
    };
  }, [modal, current?.id]);

  useEffect(() => {
    if (!current || !['flight', 'problematic_contract'].includes(state.status)) return;
    const timer = setInterval(() => {
      if (!inFlightRef.current && !disabledRef.current) {
        void onChanged().catch(() => {});
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [current?.id, state.status, onChanged]);

  // Close modal if background state transition makes the open modal invalid.
  useEffect(() => {
    if (!modal) return;
    const stillValid =
      !archived &&
      ((modal === 'contact' && ((!current && published) || (current && state.status === 'pending_contact'))) ||
        (modal === 'flight' && !!current && state.status === 'contacted') ||
        (modal === 'report_problem' && !!current && state.status === 'flight') ||
        ((modal === 'solve' || modal === 'return') && !!current && state.status === 'problematic_contract'));
    if (!stillValid) {
      setModal(null);
      if (modalError) {
        setError(modalError);
        setModalError('');
      }
    }
  }, [modal, archived, current?.id, published, state.status, modalError]);

  function openModal(kind: ModalKind) {
    if (!canManageContracts || isBusy || inFlightRef.current) return;
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    attemptRef.current = null;
    setError('');
    setModalError('');
    setMessage('');
    setCompanyId(current?.company_id || '');
    setFlightDate('');
    setProblemNotes('');
    setComment('');
    setModal(kind);
  }

  function closeModal() {
    if (isBusy || inFlightRef.current) return;
    setModal(null);
    setModalError('');
    attemptRef.current = null;
    const trigger = triggerRef.current;
    triggerRef.current = null;
    requestAnimationFrame(() => trigger?.focus());
  }

  // Focus first control inside modal and support Escape + Tab trapping.
  useEffect(() => {
    if (!modal) return;
    const dialog = dialogRef.current;
    const focusTimer = requestAnimationFrame(() => {
      if (!dialog) return;
      const first = dialog.querySelector<HTMLElement>(
        'select:not([disabled]), input:not([disabled]), textarea:not([disabled]), button:not([disabled])'
      );
      first?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModal();
        return;
      }
      if (event.key === 'Tab' && dialog) {
        const focusables = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), select:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const lastEl = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          lastEl.focus();
        } else if (!event.shiftKey && document.activeElement === lastEl) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modal, isBusy]);

  async function act(action: string, extra: Record<string, unknown> = {}, fromModal = false) {
    const permitted = action === 'publish' || action === 'unpublish' ? canPublish : canManageContracts;
    if (!permitted || inFlightRef.current || isBusy) return;
    inFlightRef.current = true;
    setBusy(true);
    setError('');
    setModalError('');
    setMessage('');
    const controller = new AbortController();
    try {
      const input = { action, expectedVersion: data.operations.version, ...extra };
      const fingerprint = JSON.stringify(input);
      if (attemptRef.current?.fingerprint !== fingerprint) {
        attemptRef.current = { fingerprint, requestId: createBrowserRequestId() };
      }
      const { requestId } = attemptRef.current;
      const execute = async () => {
        const timeout = window.setTimeout(() => controller.abort(), 15_000);
        try {
          await apiFetch(`/api/worker-workspace/${workerId}/status`, {
            method: 'POST',
            body: JSON.stringify({ ...input, requestId }),
            signal: controller.signal,
          });
        } finally {
          window.clearTimeout(timeout);
        }
      };
      await (serialize ? serialize(execute) : execute());
      attemptRef.current = null;
      if (fromModal) {
        const trigger = triggerRef.current;
        triggerRef.current = null;
        setModal(null);
        requestAnimationFrame(() => trigger?.focus());
      }
      setMessage(successMessages[action] || 'Status updated.');
      try {
        await onChanged(AbortSignal.timeout(15_000));
      } catch {
        setError('The status was saved, but the worker details could not reload. Refresh the page for the latest status.');
      }
    } catch (reason) {
      const msg = controller.signal.aborted
        ? 'The server did not confirm the save. Press Save again to check or finish saving.'
        : reason instanceof Error ? reason.message : 'Status update failed.';
      if (fromModal) {
        setModalError(msg);
      } else {
        setError(msg);
      }
      if (!controller.signal.aborted) void onChanged(AbortSignal.timeout(15_000)).catch(() => {});
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  function handleModalSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || isBusy || !modal) return;

    if (modal === 'contact') {
      const resolvedCompanyId = current?.company_id || companyId;
      if (!resolvedCompanyId) {
        setModalError('Select an active hiring company.');
        dialogRef.current?.querySelector<HTMLSelectElement>('select')?.focus();
        return;
      }
      void act('contact', { companyId: resolvedCompanyId }, true);
      return;
    }

    if (modal === 'flight') {
      void act('flight', { flightDate }, true);
      return;
    }

    if (modal === 'report_problem') {
      if (!problemNotes.trim()) {
        setModalError('Describe the problem.');
        dialogRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
        return;
      }
      void act('report_problem', { notes: problemNotes.trim() }, true);
      return;
    }

    if (modal === 'solve') {
      void act('solve', { notes: comment.trim() }, true);
      return;
    }

    if (modal === 'return') {
      void act('return', { notes: comment.trim() }, true);
    }
  }

  const problem = data.history.find(
    (entry: any) => entry.placement_id === current?.id && entry.action === 'report_problem'
  );
  const problemDescription =
    problem?.details?.notes || problem?.details?.input?.notes || 'See History for the reported problem.';

  const statusDescriptor = (() => {
    if (archived) return { key: 'archived', label: 'Archived', detail: 'Read-only record' };
    if (current) {
      if (state.status === 'pending_contact') {
        return { key: 'pending_contact', label: 'Not contacted', detail: current.companyName };
      }
      if (state.status === 'contacted') {
        return { key: 'contacted', label: 'Contacted', detail: current.companyName };
      }
      if (state.status === 'flight') {
        return { key: 'flight', label: 'Flight', detail: current.companyName };
      }
      if (state.status === 'problematic_contract') {
        return { key: 'problematic_contract', label: 'Problem', detail: current.companyName };
      }
      if (state.status === 'successful_contract') {
        return { key: 'successful_contract', label: 'Successful Contract', detail: current.companyName };
      }
    }
    if (published) return { key: 'published', label: 'Published', detail: 'Available to companies' };
    if (state.status === 'return') return { key: 'return', label: 'Returned', detail: 'Unpublished' };
    return data.worker.status === 'DRAFT'
      ? { key: 'draft', label: 'New', detail: 'Not yet published' }
      : { key: 'unpublished', label: 'Unpublished', detail: 'Hidden from companies' };
  })();

  return (
    <>
      <section
        aria-label="Worker Status"
        className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-500">Worker Status</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {current && state.status === 'problematic_contract' ? (
                <>
                  <span className={`rounded-md px-2.5 py-1 text-base font-semibold ${statusBadgeClasses[state.flightDate ? 'flight' : 'contacted']}`}>
                    {state.flightDate ? 'Flight' : 'Contacted'}
                  </span>
                  <span
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold ${statusBadgeClasses.problematic_contract}`}
                  >
                    Problem
                  </span>
                </>
              ) : (
                <span
                  className={`rounded-md px-2.5 py-1 font-semibold ${['draft', 'contacted', 'flight'].includes(statusDescriptor.key) ? 'text-base' : 'text-xs'} ${statusBadgeClasses[statusDescriptor.key]}`}
                >
                  {statusDescriptor.label}
                </span>
              )}
              {statusDescriptor.detail && (
                <span className="text-sm font-semibold text-slate-900 break-words">
                  {statusDescriptor.detail}
                </span>
              )}
            </div>

            {current && state.status !== 'pending_contact' && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                {state.contactedAt && <span>Contact date: {formatDate(state.contactedAt)}</span>}
                {state.flightDate && <span>Flight date: {formatDate(state.flightDate)}</span>}
                {state.countdownDeadline && (state.flightDate || state.status === 'successful_contract') && (
                  <span>Deadline: {formatDate(state.countdownDeadline)}</span>
                )}
                {state.status === 'successful_contract' ? (
                  <span>Completed: {formatDate(state.completedAt)}</span>
                ) : state.flightDate && (
                  <ContractCountdown
                    state={state}
                    serverTime={data.serverTime}
                    onExpired={() => {
                      if (!inFlightRef.current && !disabledRef.current) {
                        void onChanged().catch(() => {});
                      }
                    }}
                  />
                )}
              </div>
            )}
          </div>

          {!archived && (canPublish || canManageContracts) && (
            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              {canPublish && !current && !published && (
                <button
                  type="button"
                  disabled={isBusy || data.missingItems.length > 0}
                  onClick={() => void act('publish')}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  {isBusy ? 'Saving…' : 'Publish'}
                </button>
              )}

              {canPublish && !current && published && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void act('unpublish')}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Unpublish
                </button>
              )}

              {canManageContracts && !current && published && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => openModal('contact')}
                  className="rounded-lg bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-40"
                >
                  Mark as Contacted
                </button>
              )}

              {canManageContracts && current && state.status === 'pending_contact' && (
                <button type="button" disabled={isBusy} onClick={() => void act('contact')}
                  className="rounded-lg bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-40">
                  Mark as Contacted
                </button>
              )}

              {canManageContracts && current && state.status === 'contacted' && (
                <button type="button" disabled={isBusy} onClick={() => openModal('flight')}
                  className="rounded-lg bg-indigo-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-40">
                  Mark as Flight
                </button>
              )}

              {canManageContracts && current && state.status === 'flight' && (
                <button type="button" disabled={isBusy} onClick={() => openModal('report_problem')}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40">
                  Report a Problem
                </button>
              )}

              {canManageContracts && current && state.status === 'problematic_contract' && (
                <>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openModal('solve')}
                    className="rounded-lg bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-40"
                  >
                    Resolve Problem
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openModal('return')}
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-40"
                  >
                    Return Worker
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {!current && !published && state.status === 'return' && last && (
          <p className="rounded-lg border border-rose-100 bg-rose-50/70 px-3 py-2 text-xs text-rose-900">
            Returned from <strong>{last.companyName}</strong>
            {last.ended_at ? ` · ${formatDate(last.ended_at)}` : ''}
            {last.end_reason ? ` — ${last.end_reason}` : ''}
          </p>
        )}

        {current && state.status === 'problematic_contract' && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
            <span className="font-semibold">Open problem: </span>
            <span className="whitespace-pre-wrap break-words">{problemDescription}</span>
          </div>
        )}

        {state.status === 'successful_contract' && current && (
          <p className="rounded-lg border border-emerald-100 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
            Successful contract. This worker remains hired by {current.companyName}.
          </p>
        )}

        {!current && !published && !archived && data.missingItems.length > 0 && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <span className="font-semibold">Complete before publishing: </span>
            {data.missingItems.join(', ')}
          </p>
        )}

        {error && !modal && (
          <p role="alert" className="rounded-lg bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="text-xs font-medium text-emerald-700">
            {message}
          </p>
        )}
      </section>

      {canManageContracts && modal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="worker-status-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
          className="portal-sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div
            ref={dialogRef}
            className="portal-sheet-panel max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6"
          >
            <form onSubmit={handleModalSubmit} className="portal-sheet-form sm:space-y-4">
              <h2 id="worker-status-modal-title" className="portal-sheet-heading text-lg font-bold text-slate-900">
                {modal === 'contact'
                  ? 'Mark as Contacted'
                  : modal === 'flight'
                    ? 'Mark as Flight'
                    : modal === 'report_problem'
                      ? 'Report a Problem'
                    : modal === 'solve'
                      ? 'Resolve Problem'
                      : 'Return Worker'}
              </h2>

              <div className="portal-sheet-body space-y-4">
              {modalError && (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {modalError}
                </p>
              )}

              {modal === 'contact' && (
                <>
                  {current ? (
                    <p className="text-sm text-slate-600">
                      Hiring company: <strong className="text-slate-900">{current.companyName}</strong>
                    </p>
                  ) : (
                    <label className="block text-sm text-slate-700">
                      Hiring company
                      <select
                        required
                        name="companyId"
                        aria-label="Hiring company"
                        value={companyId}
                        onChange={(event) => {
                          setCompanyId(event.target.value);
                          setModalError('');
                        }}
                        className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                      >
                        <option value="">Select company</option>
                        {companies.map((company) => (
                          <option key={company.id} value={company.id}>
                            {company.nameEn}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {companyError && (
                    <p role="alert" className="text-xs text-red-700">
                      {companyError}
                    </p>
                  )}
                </>
              )}

              {modal === 'flight' && (
                <label className="block text-sm text-slate-700">
                  Flight date
                  <input
                    type="date"
                    required
                    value={flightDate}
                    onChange={(event) => {
                      setFlightDate(event.target.value);
                      setModalError('');
                    }}
                    className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                  />
                  <span className="mt-1 block text-xs text-slate-500">
                    {days == null ? 'The countdown starts from this date.' : `The ${days}-day countdown starts from this date.`}
                  </span>
                </label>
              )}

              {modal === 'report_problem' && (
                <>
                  <p className="text-xs text-slate-600">
                    The worker remains contracted with {current?.companyName || 'the hiring company'} and keeps the
                    original contract dates while this problem is open.
                  </p>
                  <label className="block text-sm text-slate-700">
                    Describe the problem *
                    <textarea
                      required
                      name="notes"
                      aria-label="Problem description"
                      rows={4}
                      maxLength={10000}
                      value={problemNotes}
                      onChange={(event) => {
                        setProblemNotes(event.target.value);
                        setModalError('');
                      }}
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white p-3 text-sm"
                    />
                  </label>
                </>
              )}

              {modal === 'solve' && (
                <>
                  <p className="text-xs text-slate-600">
                    Resolving removes the worker from Problem while keeping the contract with{' '}
                    {current?.companyName || 'the hiring company'}. {state.flightDate
                      ? 'The flight deadline is kept. If it has passed, the contract completes on resolution.'
                      : 'The worker returns to Contacted.'}
                  </p>
                  <label className="block text-sm text-slate-700">
                    Comment (optional)
                    <textarea
                      aria-label="Resolution comment"
                      rows={3}
                      maxLength={10000}
                      value={comment}
                      onChange={(event) => {
                        setComment(event.target.value);
                        setModalError('');
                      }}
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white p-3 text-sm"
                    />
                  </label>
                </>
              )}

              {modal === 'return' && (
                <>
                  <p className="text-xs text-slate-600">
                    Confirm returning this worker from <strong>{current?.companyName || 'the hiring company'}</strong>?
                    This ends the placement and moves the worker to Returned as unpublished.
                  </p>
                  <label className="block text-sm text-slate-700">
                    Comment (optional)
                    <textarea
                      aria-label="Return comment"
                      rows={3}
                      maxLength={10000}
                      value={comment}
                      onChange={(event) => {
                        setComment(event.target.value);
                        setModalError('');
                      }}
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white p-3 text-sm"
                    />
                  </label>
                </>
              )}

              </div>
              <div className="portal-sheet-footer flex flex-wrap justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={closeModal}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isBusy || (modal === 'contact' && !!companyError)}
                  className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-40 ${
                    modal === 'return'
                      ? 'bg-rose-700 hover:bg-rose-800'
                      : modal === 'report_problem'
                        ? 'bg-amber-700 hover:bg-amber-800'
                        : 'bg-slate-900 hover:bg-slate-800'
                  }`}
                >
                  {isBusy
                    ? 'Saving…'
                    : modal === 'contact'
                      ? 'Confirm'
                      : modal === 'flight'
                        ? 'Save flight date'
                        : modal === 'report_problem'
                        ? 'Report problem'
                        : modal === 'solve'
                          ? 'Resolve Problem'
                          : 'Confirm Return'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
