export const EMPLOYEE_PERMISSIONS = [
  'workers.view_all',
  'workers.edit',
  'workers.publish',
  'documents.manage',
  'contracts.manage',
  'cv.export_send',
  'customers.manage',
  'local_agents.manage',
  'cash_flow.access',
] as const;

export type EmployeePermission = (typeof EMPLOYEE_PERMISSIONS)[number];

export const EMPLOYEE_PERMISSION_GROUPS: Array<{
  group: string;
  items: Array<{ key: EmployeePermission; label: string; description: string }>;
}> = [
  {
    group: 'Workers & Files',
    items: [
      { key: 'workers.view_all', label: 'View All Workers', description: 'See all workers in the directory. If unchecked, only sees workers they registered.' },
      { key: 'workers.edit', label: 'Create & Edit Workers', description: 'Register new workers, edit profiles, and upload/delete photos & videos.' },
      { key: 'workers.publish', label: 'Publish Workers', description: 'Publish or unpublish worker profiles to partner companies.' },
      { key: 'documents.manage', label: 'Manage Compliance Documents', description: 'View, upload, replace, and delete passport scans and compliance files.' },
    ],
  },
  {
    group: 'Contracts & Placements',
    items: [
      { key: 'contracts.manage', label: 'Manage Contracts & Status', description: 'Mark Contacted, record Flight dates, report/resolve problems, and mark Returned.' },
    ],
  },
  {
    group: 'CVs & Customers',
    items: [
      { key: 'cv.export_send', label: 'Export & Send CVs', description: 'Open A4 CV previews, download PDF/PNG, and send CVs via WhatsApp.' },
      { key: 'customers.manage', label: 'Manage Customers', description: 'View, add, verify, and delete householders in the customer directory.' },
    ],
  },
  {
    group: 'Office & Finance',
    items: [
      { key: 'local_agents.manage', label: 'Manage Agent List', description: 'View, add, and edit local agents (Excel export & delete remain Admin-only).' },
      { key: 'cash_flow.access', label: 'Cash Flow Access', description: 'View Cash Flow reports and record payments/deposits (edit/delete remain Admin-only).' },
    ],
  },
];

export const EMPLOYEE_PERMISSION_PRESETS: Record<string, EmployeePermission[]> = {
  'Full Staff': [...EMPLOYEE_PERMISSIONS],
  Recruiter: ['workers.view_all', 'workers.edit', 'documents.manage'],
  Operations: [
    'workers.view_all', 'workers.edit', 'workers.publish', 'documents.manage',
    'contracts.manage', 'cv.export_send', 'customers.manage', 'local_agents.manage',
  ],
  Accounts: ['cash_flow.access'],
};

const permissionKeys = new Set<string>(EMPLOYEE_PERMISSIONS);

/** Null or missing permissions preserve legacy access. An explicit empty array grants none. */
export function resolveEmployeePermissions(raw: unknown): EmployeePermission[] {
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
  }
  if (!Array.isArray(parsed)) return [...EMPLOYEE_PERMISSIONS];
  return [...new Set(parsed.filter((item): item is EmployeePermission => typeof item === 'string' && permissionKeys.has(item)))];
}

export function hasEmployeePermission(
  user: { role: string; permissions?: EmployeePermission[] | null } | null | undefined,
  permission: EmployeePermission,
): boolean {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  if (user.role !== 'EMPLOYEE') return false;
  return user.permissions == null || user.permissions.includes(permission);
}
