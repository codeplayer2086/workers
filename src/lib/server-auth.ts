import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users, workers } from '../db/schema.ts';
import { hasEmployeePermission, resolveEmployeePermissions, type EmployeePermission } from './employee-permissions.ts';
import type { UserRole } from './validation.ts';
import { getCookieSecurityOptions } from './runtime-config.ts';
import {
  hashPassword,
  hashPasswordAsync,
  verifyPassword,
  verifyPasswordAsync,
} from './password-auth.ts';
import { validateSessionSecret } from './security-utils.ts';
import {
  signSessionTokenWithSecret,
  verifySessionTokenWithSecret,
  type SessionPayload,
} from './session-token.ts';
import { TtlCache } from './ttl-cache.ts';

export { hashPassword, hashPasswordAsync, verifyPassword, verifyPasswordAsync };

const SESSION_COOKIE_NAME = 'maktab_session';
const USER_AUTH_CACHE_TTL_MS = 45_000;
let authCacheGeneration = 0;
const userAuthCache = new TtlCache<AuthenticatedUser>({
  ttlMs: USER_AUTH_CACHE_TTL_MS,
  maxEntries: 1000,
});

export function getSessionSecret(): string {
  return validateSessionSecret(process.env.SESSION_SECRET);
}

export type { SessionPayload };

export function signSessionToken(userId: string, role: UserRole, tokenVersion: number): string {
  return signSessionTokenWithSecret(userId, role, tokenVersion, getSessionSecret());
}

export function verifySessionToken(token: string): SessionPayload | null {
  return verifySessionTokenWithSecret(token, getSessionSecret());
}

export interface AuthenticatedUser {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  companyId: string | null;
  isActive: boolean;
  isSuperAdmin: boolean;
  tokenVersion: number;
  permissions?: EmployeePermission[] | null;
}

export function primeUserAuthCache(user: AuthenticatedUser): void {
  userAuthCache.set(user.id, user);
}

export function invalidateUserAuthCache(userId?: string): void {
  authCacheGeneration += 1;
  if (userId) {
    userAuthCache.delete(userId);
  } else {
    userAuthCache.clear();
  }
}

export interface AuthRequest extends Request {
  currentUser?: AuthenticatedUser;
}

export function isHttpsRequest(req: Request): boolean {
  const forwarded = req.headers['x-forwarded-proto'];
  if (typeof forwarded === 'string' && forwarded.split(',')[0].trim() === 'https') {
    return true;
  }
  return Boolean(req.secure);
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const cookieOpts = getCookieSecurityOptions(isHttpsRequest(req));
  res.cookie(SESSION_COOKIE_NAME, token, {
    ...cookieOpts,
    maxAge: 1000 * 60 * 60 * 24 * 7,
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  const cookieOpts = getCookieSecurityOptions(isHttpsRequest(req));
  res.clearCookie(SESSION_COOKIE_NAME, cookieOpts);
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const cookieToken =
      typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
        ? req.cookies[SESSION_COOKIE_NAME]
        : null;
    const token = bearerToken || cookieToken;

    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (!token.startsWith('sess_')) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }

    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }

    const cachedUser = userAuthCache.get(payload.userId);
    if (cachedUser) {
      if (!cachedUser.isActive || cachedUser.tokenVersion !== payload.tokenVersion) {
        userAuthCache.delete(payload.userId);
        res.status(401).json({ error: 'Session has been revoked or account is inactive' });
        return;
      }
      req.currentUser = cachedUser;
      next();
      return;
    }

    const loadGeneration = authCacheGeneration;
    const rows = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
        role: users.role,
        companyId: users.companyId,
        isActive: users.isActive,
        isSuperAdmin: users.isSuperAdmin,
        tokenVersion: users.tokenVersion,
        permissions: users.permissions,
      })
      .from(users)
      .where(eq(users.id, payload.userId))
      .limit(1);

    if (
      rows.length === 0 ||
      !rows[0].isActive ||
      rows[0].tokenVersion !== payload.tokenVersion
    ) {
      userAuthCache.delete(payload.userId);
      res.status(401).json({ error: 'Session has been revoked or account is inactive' });
      return;
    }
    const u = rows[0];
    const authUser: AuthenticatedUser = {
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      role: u.role,
      companyId: u.companyId,
      isActive: u.isActive,
      isSuperAdmin: u.isSuperAdmin,
      tokenVersion: u.tokenVersion,
      permissions: u.role === 'EMPLOYEE' ? resolveEmployeePermissions(u.permissions) : null,
    };
    if (loadGeneration === authCacheGeneration) primeUserAuthCache(authUser);
    req.currentUser = authUser;
    next();
  } catch (err) {
    console.error('Authentication check failed:', err);
    res.status(401).json({ error: 'Unauthorized: Invalid credentials' });
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.currentUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.currentUser.role)) {
      res.status(403).json({ error: 'Forbidden: Insufficient role permissions' });
      return;
    }
    next();
  };
}

export function requireStaffPermission(...required: EmployeePermission[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.currentUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.currentUser.role !== 'ADMIN' && req.currentUser.role !== 'EMPLOYEE') {
      res.status(403).json({ error: 'Forbidden: Insufficient role permissions' });
      return;
    }
    if (!required.every(permission => hasEmployeePermission(req.currentUser, permission))) {
      res.status(403).json({ error: 'Forbidden: You do not have permission for this action' });
      return;
    }
    next();
  };
}

// For endpoints whose role policy already permits Company accounts.
export function requirePermissionForEmployee(...required: EmployeePermission[]) {
  const staff = requireStaffPermission(...required);
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (req.currentUser?.role === 'COMPANY') next();
    else staff(req, res, next);
  };
}

export function employeeWorkerOwner(user: AuthenticatedUser | undefined): string | undefined {
  return user?.role === 'EMPLOYEE' && !hasEmployeePermission(user, 'workers.view_all') ? user.id : undefined;
}

export function requireWorkerAccess(workerId: (req: AuthRequest) => unknown = req => req.params.id) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    const owner = employeeWorkerOwner(req.currentUser);
    if (!owner) { next(); return; }
    const id = workerId(req);
    if (typeof id !== 'string' || !id) {
      res.status(400).json({ error: 'Worker ID is required' });
      return;
    }
    try {
      const [worker] = await db.select({ registeredById: workers.registeredById }).from(workers).where(eq(workers.id, id)).limit(1);
      if (!worker) { res.status(404).json({ error: 'Worker not found' }); return; }
      if (worker.registeredById !== owner) {
        res.status(403).json({ error: 'Forbidden: Worker is outside your directory' });
        return;
      }
      next();
    } catch (error) { next(error); }
  };
}

export function requireSuperAdmin() {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.currentUser) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.currentUser.isSuperAdmin !== true) {
      res.status(403).json({ error: 'Super admin only' });
      return;
    }
    next();
  };
}
