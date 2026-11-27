import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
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
}

export function primeUserAuthCache(user: AuthenticatedUser): void {
  userAuthCache.set(user.id, user);
}

export function invalidateUserAuthCache(userId?: string): void {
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
    };
    primeUserAuthCache(authUser);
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
