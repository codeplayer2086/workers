import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express, RequestHandler } from 'express';
import { installLocalAgentRoutes } from './local-agent-routes.ts';
import { invalidateUserAuthCache, primeUserAuthCache, signSessionToken, type AuthenticatedUser } from './server-auth.ts';

function makeActor(id: string, role: AuthenticatedUser['role']): AuthenticatedUser {
  return {
    id,
    email: `${id}@example.invalid`,
    fullName: `${role} User`,
    role,
    companyId: null,
    isSuperAdmin: false,
    isActive: true,
    tokenVersion: 0,
  };
}

function createHarness() {
  const middlewares: RequestHandler[] = [];
  const routes = new Map<string, RequestHandler[]>();
  const app = {
    use(_path: string | string[], ...handlers: RequestHandler[]) {
      middlewares.push(...handlers);
    },
    get(path: string, ...handlers: RequestHandler[]) {
      routes.set(`GET ${path}`, handlers);
    },
    post(path: string, ...handlers: RequestHandler[]) {
      routes.set(`POST ${path}`, handlers);
    },
    put(path: string, ...handlers: RequestHandler[]) {
      routes.set(`PUT ${path}`, handlers);
    },
    delete(path: string, ...handlers: RequestHandler[]) {
      routes.set(`DELETE ${path}`, handlers);
    },
  };

  const sampleAgents = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      fullName: 'Abdul Karim',
      phoneNumber: '+8801711111111',
      nidNumber: '19901234567890123',
      address: 'Dhaka, Bangladesh',
    },
  ];

  const fakeDb = {
    select() {
      return {
        from() {
          return {
            where() {
              return {
                limit: async () => sampleAgents,
                orderBy() {
                  return Promise.resolve(sampleAgents);
                },
              };
            },
          };
        },
      };
    },
    async transaction(run: (tx: unknown) => Promise<unknown>) {
      return run({
        select: () => ({
          from: () => ({ where: () => ({ for: async () => sampleAgents.map(() => ({ portraitPath: null })) }) }),
        }),
        delete: () => ({ where: async () => { sampleAgents.pop(); } }),
      });
    },
  };

  installLocalAgentRoutes(app as unknown as Express, fakeDb as never);

  return async function invoke(method: string, path: string, actor: AuthenticatedUser | null,
    query: Record<string, string> = {}, params: Record<string, string> = {}) {
    if (actor) primeUserAuthCache(actor);
    const req = {
      method,
      path,
      headers: actor ? { authorization: `Bearer ${signSessionToken(actor.id, actor.role, actor.tokenVersion)}` } : {},
      cookies: {},
      query,
      params,
    };
    const headers: Record<string, string> = {};
    const res = {
      statusCode: 200,
      body: undefined as unknown,
      headers,
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = value;
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        this.body = payload;
        return this;
      },
      send(payload: unknown) {
        this.body = payload;
        return this;
      },
      end() {
        return this;
      },
    };

    const handlers = [...middlewares, ...(routes.get(`${method} ${path}`) || [])];
    assert.ok(routes.has(`${method} ${path}`), `Route registered: ${method} ${path}`);

    let idx = 0;
    const runNext = async (): Promise<void> => {
      const handler = handlers[idx++];
      if (!handler) return;
      let nextCalled = false;
      await handler(req as never, res as never, (() => {
        nextCalled = true;
      }) as never);
      if (nextCalled) await runNext();
    };
    await runNext();

    if (actor) invalidateUserAuthCache(actor.id);
    return res;
  };
}

test('GET /api/local-agents/export allows ADMIN only and returns xlsx workbook', async () => {
  process.env.SESSION_SECRET ||= 'test-session-secret-that-is-over-32-chars';
  const invoke = createHarness();
  const admin = makeActor('agent_export_admin', 'ADMIN');
  const employee = makeActor('agent_export_employee', 'EMPLOYEE');
  const company = makeActor('agent_export_company', 'COMPANY');

  const unauth = await invoke('GET', '/api/local-agents/export', null);
  assert.equal(unauth.statusCode, 401);

  const empRes = await invoke('GET', '/api/local-agents/export', employee);
  assert.equal(empRes.statusCode, 403);

  const compRes = await invoke('GET', '/api/local-agents/export', company);
  assert.equal(compRes.statusCode, 403);

  const adminRes = await invoke('GET', '/api/local-agents/export', admin, { search: 'Karim' });
  assert.equal(adminRes.statusCode, 200);
  assert.equal(
    adminRes.headers['content-type'],
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  assert.match(adminRes.headers['content-disposition'], /^attachment; filename="agent-list-\d{4}-\d{2}-\d{2}\.xlsx"$/);
  assert.ok(Buffer.isBuffer(adminRes.body));
  assert.equal((adminRes.body as Buffer).subarray(0, 4).toString('binary'), 'PK\x03\x04');
});

test('only admins can delete a local agent and repeating the request is safe', async () => {
  process.env.SESSION_SECRET ||= 'test-session-secret-that-is-over-32-chars';
  const invoke = createHarness();
  const path = '/api/local-agents/:id';
  const params = { id: '11111111-1111-4111-8111-111111111111' };
  const admin = makeActor('agent_delete_admin', 'ADMIN');
  const employee = makeActor('agent_delete_employee', 'EMPLOYEE');
  const company = makeActor('agent_delete_company', 'COMPANY');

  assert.equal((await invoke('DELETE', path, null, {}, params)).statusCode, 401);
  for (const actor of [employee, company]) {
    assert.equal((await invoke('DELETE', path, actor, {}, params)).statusCode, 403);
  }
  assert.equal((await invoke('DELETE', path, admin, {}, { id: 'invalid' })).statusCode, 404);
  assert.equal((await invoke('GET', path, admin, {}, params)).statusCode, 200);
  assert.equal((await invoke('DELETE', path, admin, {}, params)).statusCode, 204);
  assert.equal((await invoke('GET', path, admin, {}, params)).statusCode, 404);
  assert.equal((await invoke('DELETE', path, admin, {}, params)).statusCode, 204);
});
