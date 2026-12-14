import type { UserRole } from './validation.ts';

export function isStaffRole(role: UserRole): boolean {
  return role === 'ADMIN' || role === 'EMPLOYEE';
}

export function canAccessWhatsappCustomers(role: UserRole): boolean {
  return role === 'COMPANY' || isStaffRole(role);
}

/**
 * COMPANY users own an isolated customer directory (`agentId = user.id`).
 * ADMIN and EMPLOYEE users share a single agency-wide staff customer pool.
 */
export async function resolveWhatsappCustomerAgentIds(
  user: { id: string; role: UserRole },
  loadStaffIds: () => Promise<string[]>,
): Promise<string[]> {
  if (!isStaffRole(user.role)) {
    return [user.id];
  }
  const staffIds = await loadStaffIds();
  return staffIds.includes(user.id) ? staffIds : [user.id, ...staffIds];
}
