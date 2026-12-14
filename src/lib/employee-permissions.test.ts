import assert from 'node:assert/strict';
import test from 'node:test';
import type { Response } from 'express';
import { EMPLOYEE_PERMISSIONS, EMPLOYEE_PERMISSION_GROUPS, EMPLOYEE_PERMISSION_PRESETS, hasEmployeePermission, resolveEmployeePermissions } from './employee-permissions.ts';
import { employeeWorkerOwner, requirePermissionForEmployee, requireStaffPermission, type AuthenticatedUser, type AuthRequest } from './server-auth.ts';

test('legacy employee permissions are unrestricted and explicit arrays honor only known keys', () => {
  for (const raw of [null, undefined, 'null', '{', {}]) {
    assert.deepEqual(resolveEmployeePermissions(raw), EMPLOYEE_PERMISSIONS);
  }
  assert.deepEqual(resolveEmployeePermissions([]), []);
  assert.deepEqual(resolveEmployeePermissions('[]'), []);
  assert.deepEqual(resolveEmployeePermissions(['unknown', 1, false]), []);
  assert.deepEqual(resolveEmployeePermissions('["workers.edit","unknown","workers.edit","cash_flow.access"]'), [
    'workers.edit', 'cash_flow.access',
  ]);
  assert.deepEqual(EMPLOYEE_PERMISSION_GROUPS.flatMap(group => group.items.map(item => item.key)), EMPLOYEE_PERMISSIONS);
  assert.deepEqual(EMPLOYEE_PERMISSION_PRESETS['Full Staff'], EMPLOYEE_PERMISSIONS);
});

test('employee permission checks honor role and limit worker scope when view-all is missing', () => {
  assert.equal(hasEmployeePermission(undefined, 'workers.edit'), false);
  assert.equal(hasEmployeePermission({ role: 'ADMIN', permissions: [] }, 'workers.edit'), true);
  assert.equal(hasEmployeePermission({ role: 'COMPANY', permissions: ['workers.edit'] }, 'workers.edit'), false);
  assert.equal(hasEmployeePermission({ role: 'EMPLOYEE' }, 'workers.edit'), true);
  assert.equal(hasEmployeePermission({ role: 'EMPLOYEE', permissions: null }, 'workers.edit'), true);
  assert.equal(hasEmployeePermission({ role: 'EMPLOYEE', permissions: [] }, 'workers.edit'), false);
  assert.equal(hasEmployeePermission({ role: 'EMPLOYEE', permissions: ['workers.edit'] }, 'workers.edit'), true);
  assert.equal(employeeWorkerOwner(actor('EMPLOYEE', [])), 'employee');
  assert.equal(employeeWorkerOwner(actor('EMPLOYEE', ['workers.view_all'])), undefined);
  assert.equal(employeeWorkerOwner(actor('EMPLOYEE')), undefined);
  assert.equal(employeeWorkerOwner(actor('ADMIN', [])), undefined);
});

function actor(role: AuthenticatedUser['role'], permissions?: AuthenticatedUser['permissions']): AuthenticatedUser {
  return {
    id: 'employee', fullName: 'Test Account', email: 'test@example.invalid', role, permissions,
    companyId: null, isActive: true, isSuperAdmin: false, tokenVersion: 0,
  };
}

function middlewareStatus(middleware: ReturnType<typeof requireStaffPermission>, currentUser?: AuthenticatedUser) {
  let statusCode = 200;
  let nextCalled = false;
  const response = {
    status(code: number) { statusCode = code; return this; },
    json() { return this; },
  };
  middleware({ currentUser } as AuthRequest, response as unknown as Response, () => { nextCalled = true; });
  assert.equal(nextCalled, statusCode === 200);
  return statusCode;
}

test('staff middleware returns 401 without authentication and requires every grant from employees', () => {
  const guard = requireStaffPermission('workers.edit', 'documents.manage');
  assert.equal(middlewareStatus(guard), 401);
  assert.equal(middlewareStatus(guard, actor('COMPANY')), 403);
  assert.equal(middlewareStatus(guard, actor('EMPLOYEE', ['workers.edit'])), 403);
  assert.equal(middlewareStatus(guard, actor('EMPLOYEE', [])), 403);
  assert.equal(middlewareStatus(guard, actor('EMPLOYEE', ['workers.edit', 'documents.manage'])), 200);
  assert.equal(middlewareStatus(guard, actor('EMPLOYEE')), 200);
  assert.equal(middlewareStatus(guard, actor('ADMIN', [])), 200);
});

test('shared CV and customer middleware preserves Company access', () => {
  const guard = requirePermissionForEmployee('cv.export_send');
  assert.equal(middlewareStatus(guard), 401);
  assert.equal(middlewareStatus(guard, actor('COMPANY', [])), 200);
  assert.equal(middlewareStatus(guard, actor('EMPLOYEE', ['customers.manage'])), 403);
});
