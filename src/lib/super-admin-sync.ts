import { hashPasswordAsync, verifyPasswordAsync } from './password-auth.ts';
import type { ValidatedSuperAdminConfig } from './security-utils.ts';

export interface SuperAdminUserRecord {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  role: 'ADMIN' | 'EMPLOYEE' | 'COMPANY_REPRESENTATIVE';
  companyId: string | null;
  isActive: boolean;
  isSuperAdmin: boolean;
  tokenVersion: number;
}

export interface SuperAdminSyncRepo {
  findByEmail(email: string): Promise<SuperAdminUserRecord | null>;
  insertSuperAdmin(input: {
    fullName: string;
    email: string;
    passwordHash: string;
  }): Promise<SuperAdminUserRecord>;
  updateToSuperAdmin(
    id: string,
    input: {
      fullName: string;
      passwordHash: string;
      incrementTokenVersion: boolean;
    }
  ): Promise<void>;
  demoteOtherSuperAdmins(exceptEmail: string): Promise<string[]>;
  writeSyncAudit(targetUserId: string, metadata: Record<string, unknown>): Promise<void>;
  invalidateCache(userId: string): void;
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; errno?: unknown; cause?: unknown };
  if (record.code === 'ER_DUP_ENTRY' || record.errno === 1062) return true;
  if (record.cause && typeof record.cause === 'object') {
    const cause = record.cause as { code?: unknown; errno?: unknown };
    return cause.code === 'ER_DUP_ENTRY' || cause.errno === 1062;
  }
  return false;
}

export interface SuperAdminSyncResult {
  userId: string;
  created: boolean;
  passwordUpdated: boolean;
  demotedIds: string[];
}

export async function syncSuperAdminAccount(
  config: ValidatedSuperAdminConfig,
  repo: SuperAdminSyncRepo
): Promise<SuperAdminSyncResult> {
  const existing = await repo.findByEmail(config.email);

  let desiredHash: string;
  if (config.passwordHash) {
    desiredHash = config.passwordHash;
  } else if (config.passwordPlaintext) {
    if (existing && (await verifyPasswordAsync(config.passwordPlaintext, existing.passwordHash))) {
      desiredHash = existing.passwordHash;
    } else {
      desiredHash = await hashPasswordAsync(config.passwordPlaintext);
    }
  } else {
    throw new Error('Super admin password configuration is missing.');
  }

  let targetUserId: string;
  let created = false;
  let passwordUpdated = false;

  if (!existing) {
    try {
      const inserted = await repo.insertSuperAdmin({
        fullName: config.name,
        email: config.email,
        passwordHash: desiredHash,
      });
      targetUserId = inserted.id;
      created = true;
    } catch (err) {
      if (!isDuplicateKeyError(err)) {
        throw err;
      }
      const raced = await repo.findByEmail(config.email);
      if (!raced) {
        throw err;
      }
      passwordUpdated = raced.passwordHash !== desiredHash;
      await repo.updateToSuperAdmin(raced.id, {
        fullName: config.name,
        passwordHash: desiredHash,
        incrementTokenVersion: passwordUpdated,
      });
      repo.invalidateCache(raced.id);
      targetUserId = raced.id;
    }
  } else {
    passwordUpdated = existing.passwordHash !== desiredHash;
    await repo.updateToSuperAdmin(existing.id, {
      fullName: config.name,
      passwordHash: desiredHash,
      incrementTokenVersion: passwordUpdated,
    });
    repo.invalidateCache(existing.id);
    targetUserId = existing.id;
  }

  const demotedIds = await repo.demoteOtherSuperAdmins(config.email);
  for (const demotedId of demotedIds) {
    repo.invalidateCache(demotedId);
  }

  await repo.writeSyncAudit(targetUserId, {
    email: config.email,
    created,
    passwordUpdated,
    demotedCount: demotedIds.length,
  });

  return {
    userId: targetUserId,
    created,
    passwordUpdated,
    demotedIds,
  };
}
