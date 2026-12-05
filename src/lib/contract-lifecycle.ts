export const LIFECYCLE_STATUSES = ['pending_contact', 'contacted', 'successful_contract', 'problematic_contract', 'return'] as const;
export type LifecycleStatus = typeof LIFECYCLE_STATUSES[number];
export type LifecycleAction = 'contact' | 'success' | 'report_problem' | 'add_note' | 'solve' | 'unsolved' | 'assign_company';
export interface LifecycleState {
  status: LifecycleStatus;
  contactedAt: string | null;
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
export function planLifecycleTransition(state: LifecycleState, action: LifecycleAction, notes: string, days: number, now: Date, customDates: { contactedAt?: string; countdownDeadline?: string } = {}): LifecycleState {
  const allowed: Record<LifecycleAction, LifecycleStatus[]> = {
    assign_company: [...LIFECYCLE_STATUSES],
    contact: ['pending_contact'], success: ['contacted'], report_problem: ['contacted'],
    add_note: ['problematic_contract'], solve: ['problematic_contract'], unsolved: ['problematic_contract'],
  };
  if (!allowed[action]?.includes(state.status)) throw new LifecycleError('The worker status changed or this action is not allowed. Refresh and try again.');
  if (['report_problem', 'add_note', 'solve', 'unsolved'].includes(action) && !notes.trim()) throw new LifecycleError('Description or resolution notes are required.', 400);
  if (action !== 'contact' && (customDates.contactedAt || customDates.countdownDeadline)) throw new LifecycleError('Contact dates can only be selected when first marking a worker Contacted.', 400);
  const next = { ...state, version: state.version + 1 };
  const time = now.toISOString();
  if (action === 'contact') {
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw new LifecycleError('Invalid follow-up duration.', 400);
    const contact = customDates.contactedAt ? new Date(customDates.contactedAt) : now;
    const deadline = customDates.countdownDeadline ? new Date(customDates.countdownDeadline) : new Date(contact.getTime() + days * 86400000);
    if (!Number.isFinite(contact.getTime()) || !Number.isFinite(deadline.getTime())) throw new LifecycleError('Enter valid contact and deadline dates.', 400);
    if (contact.getTime() > now.getTime()) throw new LifecycleError('Contact date cannot be in the future.', 400);
    if (deadline.getTime() <= contact.getTime()) throw new LifecycleError('Deadline must be after the contact date.', 400);
    next.status = 'contacted'; next.contactedAt = contact.toISOString();
    next.countdownDeadline = deadline.toISOString();
  }
  if (action === 'report_problem') next.status = 'problematic_contract';
  if (action === 'solve') next.status = 'contacted';
  if (action === 'success') { next.status = 'successful_contract'; next.completedAt = time; next.stoppedAt = time; }
  if (action === 'unsolved') { next.status = 'return'; next.finalDecisionAt = time; next.stoppedAt = time; }
  return next;
}
export function countdown(state: Pick<LifecycleState, 'countdownDeadline' | 'stoppedAt'>, now = Date.now()) {
  if (!state.countdownDeadline) return { started: false, stopped: false, expired: false, remainingMs: 0 };
  const remainingMs = Math.max(0, Date.parse(state.countdownDeadline) - (state.stoppedAt ? Date.parse(state.stoppedAt) : now));
  return { started: true, stopped: !!state.stoppedAt, expired: remainingMs === 0, remainingMs };
}

// An open problem keeps its original deadline, but prevents automatic success.
export function completeContractIfDue(state: LifecycleState, now = new Date()): LifecycleState {
  const deadline = state.countdownDeadline ? Date.parse(state.countdownDeadline) : NaN;
  if (state.status !== 'contacted' || state.stoppedAt || !Number.isFinite(deadline) || deadline > now.getTime()) return state;
  const completedAt = new Date(deadline).toISOString();
  return { ...state, status: 'successful_contract', completedAt, stoppedAt: completedAt, version: state.version + 1 };
}
