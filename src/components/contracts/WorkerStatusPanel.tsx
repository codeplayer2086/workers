import { formatDate } from '../../lib/date-format';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { ContractCountdown } from './ContractLifecyclePanel';
import { emptyLifecycle } from '../../lib/worker-directory-lifecycle';
import type { Company } from '../../types/portal';

type ModalKind = 'contact' | 'report_problem' | 'solve' | 'return';

const statusBadgeClasses: Record<string, string> = {
  archived: 'bg-slate-200 text-slate-700',
  draft: 'bg-slate-100 text-slate-700',
  unpublished: 'bg-slate-100 text-slate-700',
  published: 'bg-emerald-50 text-emerald-800',
  pending_contact: 'bg-slate-100 text-slate-700',
  contacted: 'bg-sky-50 text-sky-800',
  problematic_contract: 'bg-amber-50 text-amber-900',
  successful_contract: 'bg-emerald-50 text-emerald-800',
  return: 'bg-rose-50 text-rose-800',
};

const successMessages: Record<string, string> = {
  publish: 'Published. Companies can now view this worker.',
  unpublish: 'Unpublished.',
  contact: 'Marked as Contracted and countdown saved.',
  report_problem: 'Problem reported.',
  solve: 'Problem resolved. Original contract dates are preserved.',
  return: 'Worker returned. Placement ended and countdown stopped.',
};

const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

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
  onChanged: () => Promise<unknown>;
  disabled?: boolean;
  serialize?: <T>(task: () => Promise<T>) => Promise<T>;
  onBusyChange?: (busy: boolean) => void;
}) {
  const current = data.placements.find((placement: any) => placement.id === data.operations.current_placement_id);
  const last = data.placements[0];
  const state = current?.state || (last?.state.status === 'return' ? last.state : emptyLifecycle());
  const published = !!data.operations.published;
  const archived = !!data.operations.archived;

  const [modal, setModal] = useState<ModalKind | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState('');
  const [companyError, setCompanyError] = useState('');
  const [selectionDate, setSelectionDate] = useState('');
  const [customDeadline, setCustomDeadline] = useState(false);
  const [deadlineDate, setDeadlineDate] = useState('');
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
  const requestIdRef = useRef<string | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const isBusy = busy || disabled;

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    void apiFetch<{ durationDays: number }>('/api/contracts/settings', { cache: 'no-store' })
      .then((settings) => setDays(settings.durationDays))
      .catch(() => {});
  }, []);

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
  }, [modal, current]);

  useEffect(() => {
    if (!current || !['contacted', 'problematic_contract'].includes(state.status)) return;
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
        (modal === 'report_problem' && !!current && state.status === 'contacted') ||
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
    if (isBusy || inFlightRef.current) return;
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    requestIdRef.current = crypto.randomUUID();
    setError('');
    setModalError('');
    setMessage('');
    setCompanyId(current?.company_id || '');
    setSelectionDate('');
    setCustomDeadline(false);
    setDeadlineDate('');
    setProblemNotes('');
    setComment('');
    setModal(kind);
  }

  function closeModal() {
    if (isBusy || inFlightRef.current) return;
    setModal(null);
    setModalError('');
    requestIdRef.current = null;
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
    if (inFlightRef.current || isBusy) return;
    inFlightRef.current = true;
    setBusy(true);
    setError('');
    setModalError('');
    setMessage('');
    const requestId = requestIdRef.current || crypto.randomUUID();
    requestIdRef.current = requestId;
    const execute = async () => {
      await apiFetch(`/api/worker-workspace/${workerId}/status`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          requestId,
          expectedVersion: data.operations.version,
          ...extra,
        }),
      });
      await onChanged();
    };
    try {
      await (serialize ? serialize(execute) : execute());
      requestIdRef.current = null;
      if (fromModal) {
        const trigger = triggerRef.current;
        triggerRef.current = null;
        setModal(null);
        requestAnimationFrame(() => trigger?.focus());
      }
      setMessage(successMessages[action] || 'Status updated.');
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : 'Status update failed.';
      requestIdRef.current = crypto.randomUUID();
      if (fromModal) {
        setModalError(msg);
      } else {
        setError(msg);
      }
      await onChanged().catch(() => {});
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
      if (customDeadline && !deadlineDate) {
        setModalError('Select a custom deadline date or uncheck custom deadline.');
        dialogRef.current?.querySelector<HTMLInputElement>('input[name="deadline"]')?.focus();
        return;
      }
      void act(
        'contact',
        {
          companyId: resolvedCompanyId,
          ...(selectionDate ? { contactedAt: new Date(`${selectionDate}T00:00:00`).toISOString() } : {}),
          ...(customDeadline && deadlineDate
            ? { countdownDeadline: new Date(`${deadlineDate}T23:59:59.999`).toISOString() }
            : {}),
        },
        true
      );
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
        return { key: 'contacted', label: 'Contracted', detail: current.companyName };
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
      ? { key: 'draft', label: 'Draft', detail: 'Not yet published' }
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
                  <span className={`rounded-md px-2.5 py-1 text-xs font-semibold ${statusBadgeClasses.contacted}`}>
                    Contracted
                  </span>
                  <span
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold ${statusBadgeClasses.problematic_contract}`}
                  >
                    Problem
                  </span>
                </>
              ) : (
                <span
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold ${statusBadgeClasses[statusDescriptor.key]}`}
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
                <span>Contract date: {formatDate(state.contactedAt)}</span>
                <span>Deadline: {formatDate(state.countdownDeadline)}</span>
                <span>
                  {state.status === 'successful_contract' ? (
                    <>Completed: {formatDate(state.completedAt)}</>
                  ) : (
                    <ContractCountdown state={state} />
                  )}
                </span>
              </div>
            )}
          </div>

          {!archived && (
            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              {!current && !published && (
                <button
                  type="button"
                  disabled={isBusy || data.missingItems.length > 0}
                  onClick={() => void act('publish')}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  {isBusy ? 'Saving…' : 'Publish'}
                </button>
              )}

              {!current && published && (
                <>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void act('unpublish')}
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Unpublish
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openModal('contact')}
                    className="rounded-lg bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-40"
                  >
                    Mark as Contracted
                  </button>
                </>
              )}

              {current && state.status === 'pending_contact' && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => openModal('contact')}
                  className="rounded-lg bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-40"
                >
                  Mark as Contracted
                </button>
              )}

              {current && state.status === 'contacted' && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => openModal('report_problem')}
                  className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                >
                  Report a Problem
                </button>
              )}

              {current && state.status === 'problematic_contract' && (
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

      {modal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="worker-status-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div
            ref={dialogRef}
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl sm:p-6"
          >
            <form onSubmit={handleModalSubmit} className="space-y-4">
              <h2 id="worker-status-modal-title" className="text-lg font-bold text-slate-900">
                {modal === 'contact'
                  ? 'Mark as Contracted'
                  : modal === 'report_problem'
                    ? 'Report a Problem'
                    : modal === 'solve'
                      ? 'Resolve Problem'
                      : 'Return Worker'}
              </h2>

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
                          requestIdRef.current = crypto.randomUUID();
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
                  <label className="block text-sm text-slate-700">
                    Contract date (optional)
                    <input
                      type="date"
                      name="selectionDate"
                      aria-label="Selection date"
                      max={localToday()}
                      value={selectionDate}
                      onChange={(event) => {
                        setSelectionDate(event.target.value);
                        setModalError('');
                        requestIdRef.current = crypto.randomUUID();
                      }}
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                    />
                    <span className="mt-1 block text-xs text-slate-500">Leave blank to use today.</span>
                  </label>
                  <p className="text-xs text-slate-500">
                    {days != null
                      ? `The countdown is ${days} days from the contract date.`
                      : 'The countdown uses the duration set by an admin.'}
                  </p>
                  <label className="flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={customDeadline}
                      onChange={(event) => {
                        setCustomDeadline(event.target.checked);
                        setModalError('');
                        requestIdRef.current = crypto.randomUUID();
                      }}
                    />
                    <span>Set a custom deadline</span>
                  </label>
                  {customDeadline && (
                    <label className="block text-sm text-slate-700">
                      Custom deadline
                      <input
                        type="date"
                        name="deadline"
                        aria-label="Custom deadline"
                        value={deadlineDate}
                        onChange={(event) => {
                          setDeadlineDate(event.target.value);
                          setModalError('');
                          requestIdRef.current = crypto.randomUUID();
                        }}
                        className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
                      />
                    </label>
                  )}
                </>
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
                        requestIdRef.current = crypto.randomUUID();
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
                    {current?.companyName || 'the hiring company'} and its original dates. If the deadline has passed,
                    the contract completes automatically.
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
                        requestIdRef.current = crypto.randomUUID();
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
                    This ends the placement, stops the countdown, and moves the worker to Returned as unpublished.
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
                        requestIdRef.current = crypto.randomUUID();
                      }}
                      className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white p-3 text-sm"
                    />
                  </label>
                </>
              )}

              <div className="flex flex-wrap justify-end gap-2.5 pt-2">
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
