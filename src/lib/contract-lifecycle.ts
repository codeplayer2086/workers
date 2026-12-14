export const LIFECYCLE_STATUSES = ['pending_contact', 'contacted', 'flight', 'successful_contract', 'problematic_contract', 'return'] as const;
export type LifecycleStatus = typeof LIFECYCLE_STATUSES[number];
export type LifecycleAction = 'contact' | 'flight' | 'success' | 'report_problem' | 'add_note' | 'solve' | 'unsolved' | 'assign_company';
export interface LifecycleState {
  status: LifecycleStatus;
  contactedAt: string | null;
  flightDate?: string | null;
  legacyCountdownDeadline?: string;
  countdownDeadline: string | null;
  stoppedAt: string | null;
  completedAt: string | null;
  finalDecisionAt: string | null;
  version: number;
}
export class LifecycleError extends Error {
  constructor(message: string, public statusCode = 409) { super(message); }
}
export function canManageLifecycle(role: string) { return role === 'ADMIN' || role === 'EMPLOYEE'; }
export function retireUnflownCountdown(state: LifecycleState): LifecycleState {
  if (state.flightDate || !state.countdownDeadline ||
      !['pending_contact', 'contacted', 'problematic_contract'].includes(state.status)) return state;
  return {
    ...state,
    legacyCountdownDeadline: state.legacyCountdownDeadline ?? state.countdownDeadline,
    countdownDeadline: null,
    version: state.version + 1,
  };
}

export function planLifecycleTransition(state: LifecycleState, action: LifecycleAction, notes: string, days: number, now: Date, flightDate?: string): LifecycleState {
  const allowed: Record<LifecycleAction, LifecycleStatus[]> = {
    assign_company: [...LIFECYCLE_STATUSES],
    contact: ['pending_contact'], flight: ['contacted'], success: ['flight'], report_problem: ['flight'],
    add_note: ['problematic_contract'], solve: ['problematic_contract'], unsolved: ['problematic_contract'],
  };
  if (!allowed[action]?.includes(state.status)) throw new LifecycleError('The worker status changed or this action is not allowed. Refresh and try again.');
  if (['report_problem', 'add_note', 'solve', 'unsolved'].includes(action) && !notes.trim()) throw new LifecycleError('Description or resolution notes are required.', 400);
  if (action !== 'flight' && flightDate) throw new LifecycleError('Select a flight date when marking the worker as Flight.', 400);
  const next = { ...retireUnflownCountdown(state), version: state.version + 1 };
  const time = now.toISOString();
  if (action === 'contact') {
    next.status = 'contacted';
    next.contactedAt = time;
  }
  if (action === 'flight') {
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw new LifecycleError('Invalid follow-up duration.', 400);
    const flight = new Date(`${flightDate}T00:00:00.000Z`);
    if (!flightDate || !/^\d{4}-\d{2}-\d{2}$/.test(flightDate) || !Number.isFinite(flight.getTime()) ||
        flight.toISOString().slice(0, 10) !== flightDate) {
      throw new LifecycleError('Enter a valid flight date.', 400);
    }
    const deadline = new Date(flight.getTime() + days * 86400000).toISOString();
    if (flightDate < '1000-01-01' || deadline.length !== 24) throw new LifecycleError('Flight date is outside the supported range.', 400);
    next.status = 'flight';
    next.flightDate = flightDate;
    next.countdownDeadline = deadline;
  }
  if (action === 'report_problem') next.status = 'problematic_contract';
  if (action === 'solve') next.status = state.flightDate ? 'flight' : 'contacted';
  if (action === 'success') { next.status = 'successful_contract'; next.completedAt = time; next.stoppedAt = time; }
  if (action === 'unsolved') { next.status = 'return'; next.finalDecisionAt = time; next.stoppedAt = time; }
  return next;
}
export function countdown(state: Pick<LifecycleState, 'countdownDeadline' | 'stoppedAt' | 'flightDate'>, now = Date.now()) {
  if (!state.countdownDeadline || (!state.stoppedAt && state.flightDate && Date.parse(state.flightDate) > now)) {
    return { started: false, stopped: false, expired: false, remainingMs: 0 };
  }
  const deadlineMs = Date.parse(state.countdownDeadline);
  if (!Number.isFinite(deadlineMs)) return { started: false, stopped: false, expired: false, remainingMs: 0 };
  const stoppedMs = state.stoppedAt ? Date.parse(state.stoppedAt) : NaN;
  const referenceMs = state.stoppedAt && Number.isFinite(stoppedMs) ? stoppedMs : now;
  const remainingMs = Math.max(0, deadlineMs - referenceMs);
  return { started: true, stopped: !!state.stoppedAt, expired: remainingMs === 0, remainingMs };
}

export function formatCountdownRemaining(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 'Expired';
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h remaining`;
  if (hours > 0) return `${hours}h ${minutes}m remaining`;
  return `${minutes}m remaining`;
}

// An open problem keeps its original deadline, but prevents automatic success.
export function completeContractIfDue(state: LifecycleState, now = new Date()): LifecycleState {
  const deadline = state.countdownDeadline ? Date.parse(state.countdownDeadline) : NaN;
  if (state.status !== 'flight' || !state.flightDate || state.stoppedAt || !Number.isFinite(deadline) || deadline > now.getTime()) return state;
  const completedAt = new Date(deadline).toISOString();
  return { ...state, status: 'successful_contract', completedAt, stoppedAt: completedAt, version: state.version + 1 };
}
