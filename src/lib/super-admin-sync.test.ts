import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPasswordAsync, verifyPasswordAsync } from './password-auth.ts';
import {
  syncSuperAdminAccount,
  type SuperAdminSyncRepo,
  type SuperAdminUserRecord,
} from './super-admin-sync.ts';

function makeInMemoryRepo(initialUsers: SuperAdminUserRecord[] = []) {
  const users = new Map<string, SuperAdminUserRecord>(initialUsers.map((u) => [u.id, { ...u }]));
  const audits: Array<{ targetUserId: string; metadata: Record<string, unknown> }> = [];
  const invalidated: string[] = [];
  let seq = 1;

  const repo: SuperAdminSyncRepo = {
    async findByEmail(email) {
      for (const u of users.values()) {
        if (u.email === email) return { ...u };
      }
      return null;
    },
    async insertSuperAdmin(input) {
      const id = `usr_sa_${seq++}`;
      const row: SuperAdminUserRecord = {
        id,
        fullName: input.fullName,
        email: input.email,
        passwordHash: input.passwordHash,
        role: 'ADMIN',
        companyId: null,
        isActive: true,
        isSuperAdmin: true,
        tokenVersion: 0,
      };
      users.set(id, row);
      return { ...row };
    },
    async updateToSuperAdmin(id, input) {
      const existing = users.get(id);
      if (!existing) throw new Error('missing user');
      users.set(id, {
        ...existing,
        fullName: input.fullName,
        passwordHash: input.passwordHash,
        role: 'ADMIN',
        companyId: null,
        isActive: true,
        isSuperAdmin: true,
        tokenVersion: input.incrementTokenVersion
          ? existing.tokenVersion + 1
          : existing.tokenVersion,
      });
    },
    async demoteOtherSuperAdmins(exceptEmail) {
      const demoted: string[] = [];
      for (const [id, u] of users.entries()) {
        if (u.isSuperAdmin && u.email !== exceptEmail) {
          users.set(id, { ...u, isSuperAdmin: false });
          demoted.push(id);
        }
      }
      return demoted;
    },
    async writeSyncAudit(targetUserId, metadata) {
      audits.push({ targetUserId, metadata });
    },
    invalidateCache(userId) {
      invalidated.push(userId);
    },
  };

  return { repo, users, audits, invalidated };
}

test('syncSuperAdminAccount creates super admin idempotently and skips tokenVersion bump on restart', async () => {
  const { repo, users, audits } = makeInMemoryRepo();
  const res1 = await syncSuperAdminAccount(
    {
      email: 'owner@platform.example',
      name: 'Super Administrator',
      passwordHash: null,
      passwordPlaintext: 'SuperSecretPass#2026',
    },
    repo
  );
  assert.equal(res1.created, true);
  assert.equal(res1.passwordUpdated, false);
  const created = users.get(res1.userId)!;
  assert.equal(created.role, 'ADMIN');
  assert.equal(created.isSuperAdmin, true);
  assert.equal(created.isActive, true);
  assert.equal(created.tokenVersion, 0);
  assert.equal(await verifyPasswordAsync('SuperSecretPass#2026', created.passwordHash), true);

  // Second boot with same plaintext password should keep existing hash and tokenVersion
  const res2 = await syncSuperAdminAccount(
    {
      email: 'owner@platform.example',
      name: 'Super Administrator',
      passwordHash: null,
      passwordPlaintext: 'SuperSecretPass#2026',
    },
    repo
  );
  assert.equal(res2.created, false);
  assert.equal(res2.passwordUpdated, false);
  assert.equal(users.get(res1.userId)!.tokenVersion, 0);
  assert.equal(audits.length, 2);
});

test('syncSuperAdminAccount updates hash, bumps tokenVersion, forces role/active, and demotes other super admins', async () => {
  const oldHash = await hashPasswordAsync('OldSuperPassword#1');
  const newHash = await hashPasswordAsync('NewSuperPassword#2');
  const { repo, users, invalidated } = makeInMemoryRepo([
    {
      id: 'usr_old_super',
      fullName: 'Previous Owner',
      email: 'previous@platform.example',
      passwordHash: oldHash,
      role: 'ADMIN',
      companyId: null,
      isActive: true,
      isSuperAdmin: true,
      tokenVersion: 2,
    },
    {
      id: 'usr_new_super',
      fullName: 'Old Name',
      email: 'newowner@platform.example',
      passwordHash: oldHash,
      role: 'EMPLOYEE',
      companyId: 'comp_1',
      isActive: false,
      isSuperAdmin: false,
      tokenVersion: 1,
    },
  ]);

  const res = await syncSuperAdminAccount(
    {
      email: 'newowner@platform.example',
      name: 'Platform Owner',
      passwordHash: newHash,
      passwordPlaintext: null,
    },
    repo
  );

  assert.equal(res.created, false);
  assert.equal(res.passwordUpdated, true);
  assert.deepEqual(res.demotedIds, ['usr_old_super']);

  const promoted = users.get('usr_new_super')!;
  assert.equal(promoted.role, 'ADMIN');
  assert.equal(promoted.isSuperAdmin, true);
  assert.equal(promoted.isActive, true);
  assert.equal(promoted.companyId, null);
  assert.equal(promoted.passwordHash, newHash);
  assert.equal(promoted.tokenVersion, 2);

  const demoted = users.get('usr_old_super')!;
  assert.equal(demoted.isSuperAdmin, false);
  assert.equal(invalidated.includes('usr_old_super'), true);
  assert.equal(invalidated.includes('usr_new_super'), true);
});

test('syncSuperAdminAccount handles concurrent ER_DUP_ENTRY race safely', async () => {
  const hash = await hashPasswordAsync('ConcurrentPass#2026');
  let findCount = 0;
  let updated = false;
  const racedRow: SuperAdminUserRecord = {
    id: 'usr_raced',
    fullName: 'Super Administrator',
    email: 'owner@platform.example',
    passwordHash: hash,
    role: 'ADMIN',
    companyId: null,
    isActive: true,
    isSuperAdmin: true,
    tokenVersion: 0,
  };

  const repo: SuperAdminSyncRepo = {
    async findByEmail() {
      findCount += 1;
      return findCount === 1 ? null : racedRow;
    },
    async insertSuperAdmin() {
      const err = new Error('Duplicate entry') as Error & { code: string };
      err.code = 'ER_DUP_ENTRY';
      throw err;
    },
    async updateToSuperAdmin() {
      updated = true;
    },
    async demoteOtherSuperAdmins() {
      return [];
    },
    async writeSyncAudit() {},
    invalidateCache() {},
  };

  const res = await syncSuperAdminAccount(
    {
      email: 'owner@platform.example',
      name: 'Super Administrator',
      passwordHash: hash,
      passwordPlaintext: null,
    },
    repo
  );

  assert.equal(updated, true);
  assert.equal(res.userId, 'usr_raced');
  assert.equal(res.created, false);
});
