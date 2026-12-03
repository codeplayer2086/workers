import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  getSessionSecret,
  invalidateUserAuthCache,
  primeUserAuthCache,
  requireAuth,
  requireRole,
  signSessionToken,
  type AuthenticatedUser,
  type AuthRequest,
} from './server-auth';

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function createMockResponse() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

test('getSessionSecret throws when SESSION_SECRET is missing or shorter than 32 chars', () => {
  const original = process.env.SESSION_SECRET;
  try {
    delete process.env.SESSION_SECRET;
    assert.throws(() => getSessionSecret(), /SESSION_SECRET/);

    process.env.SESSION_SECRET = 'too-short';
    assert.throws(() => getSessionSecret(), /SESSION_SECRET/);

    process.env.SESSION_SECRET = TEST_SECRET;
    assert.equal(getSessionSecret(), TEST_SECRET);
  } finally {
    if (original === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = original;
    }
  }
});

test('requireAuth rejects missing token, external RS256 Bearer JWT, and invalid sess_ tokens with 401', async () => {
  const original = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = TEST_SECRET;
  try {
    const cases: Array<{ headers: Record<string, string>; cookies?: Record<string, string> }> = [
      { headers: {} },
      {
        headers: {
          authorization:
            'Bearer eyJhbGciOiJSUzI1NiIsImtpZCI6ImZha2UifQ.eyJzdWIiOiJ1aWRfMTIzIiwiZW1haWwiOiJ1c2VyQGV4YW1wbGUuY29tIiwiZW1haWxfdmVyaWZpZWQiOnRydWV9.c2lnbmF0dXJl',
        },
      },
      { headers: { authorization: 'Bearer sess_invalid.tampered' } },
      { headers: {}, cookies: { maktab_session: 'eyJhbGciOiJIUzI1NiJ9.fake.jwt' } },
    ];

    for (const c of cases) {
      const req = {
        headers: c.headers,
        cookies: c.cookies ?? {},
      } as unknown as AuthRequest;
      const res = createMockResponse();
      let nextCalled = false;
      await requireAuth(req, res as unknown as Response, () => {
        nextCalled = true;
      });
      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 401);
    }
  } finally {
    if (original === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = original;
    }
  }
});

test('requireAuth authenticates signed session tokens for ADMIN, EMPLOYEE, and COMPANY_REPRESENTATIVE without uid', async () => {
  const original = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = TEST_SECRET;
  try {
    const roles: Array<{ id: string; role: 'ADMIN' | 'EMPLOYEE' | 'COMPANY_REPRESENTATIVE'; companyId: string | null }> = [
      { id: 'usr_admin_1', role: 'ADMIN', companyId: null },
      { id: 'usr_emp_1', role: 'EMPLOYEE', companyId: null },
      { id: 'usr_agent_1', role: 'COMPANY_REPRESENTATIVE', companyId: 'comp_1' },
    ];

    for (const entry of roles) {
      const user: AuthenticatedUser = {
        id: entry.id,
        fullName: `${entry.role} User`,
        email: `${entry.role.toLowerCase()}@agency.example`,
        role: entry.role,
        companyId: entry.companyId,
        isActive: true,
        isSuperAdmin: entry.role === 'ADMIN',
        tokenVersion: 1,
      };
      primeUserAuthCache(user);

      const token = signSessionToken(user.id, user.role, user.tokenVersion);
      assert.ok(token.startsWith('sess_'));

      // Verify Bearer auth
      const bearerReq = {
        headers: { authorization: `Bearer ${token}` },
        cookies: {},
      } as unknown as AuthRequest;
      const bearerRes = createMockResponse();
      let bearerNext = false;
      await requireAuth(bearerReq, bearerRes as unknown as Response, () => {
        bearerNext = true;
      });
      assert.equal(bearerNext, true);
      assert.equal(bearerReq.currentUser?.role, entry.role);
      assert.equal('uid' in (bearerReq.currentUser ?? {}), false);

      // Verify Cookie auth
      const cookieReq = {
        headers: {},
        cookies: { maktab_session: token },
      } as unknown as AuthRequest;
      const cookieRes = createMockResponse();
      let cookieNext = false;
      await requireAuth(cookieReq, cookieRes as unknown as Response, () => {
        cookieNext = true;
      });
      assert.equal(cookieNext, true);
      assert.equal(cookieReq.currentUser?.id, entry.id);

      // Verify requireRole isolation
      const roleCheckRes = createMockResponse();
      let roleNext = false;
      requireRole(entry.role)(cookieReq, roleCheckRes as unknown as Response, () => {
        roleNext = true;
      });
      assert.equal(roleNext, true);

      invalidateUserAuthCache(user.id);
    }
  } finally {
    invalidateUserAuthCache();
    if (original === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = original;
    }
  }
});

test('requireAuth rejects revoked tokenVersion or inactive cached user with 401', async () => {
  const original = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = TEST_SECRET;
  try {
    const user: AuthenticatedUser = {
      id: 'usr_revoked',
      fullName: 'Revoked User',
      email: 'revoked@agency.example',
      role: 'COMPANY_REPRESENTATIVE',
      companyId: 'comp_1',
      isActive: true,
      isSuperAdmin: false,
      tokenVersion: 2,
    };
    primeUserAuthCache(user);

    const staleToken = signSessionToken(user.id, user.role, 1);
    const req = {
      headers: { authorization: `Bearer ${staleToken}` },
      cookies: {},
    } as unknown as Request & AuthRequest;
    const res = createMockResponse();
    let nextCalled = false;
    await requireAuth(req, res as unknown as Response, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  } finally {
    invalidateUserAuthCache();
    if (original === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = original;
    }
  }
});
