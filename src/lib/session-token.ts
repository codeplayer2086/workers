import crypto from 'node:crypto';
import { validateSessionSecret } from './security-utils.ts';
import { userRoleSchema, type UserRole } from './validation.ts';

export interface SessionPayload {
  userId: string;
  role: UserRole;
  tokenVersion: number;
  exp: number;
}

const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export function signSessionTokenWithSecret(
  userId: string,
  role: UserRole,
  tokenVersion: number,
  secret: string,
  nowMs = Date.now()
): string {
  const validSecret = validateSessionSecret(secret);
  const payload: SessionPayload = {
    userId,
    role,
    tokenVersion,
    exp: nowMs + SESSION_DURATION_MS,
  };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', validSecret).update(data).digest('base64url');
  return `sess_${data}.${sig}`;
}

export function verifySessionTokenWithSecret(
  token: string,
  secret: string,
  nowMs = Date.now()
): SessionPayload | null {
  if (!token.startsWith('sess_')) return null;
  const raw = token.slice(5);
  const [data, sig] = raw.split('.');
  if (!data || !sig) return null;

  const validSecret = validateSessionSecret(secret);
  const expectedSig = crypto.createHmac('sha256', validSecret).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SessionPayload;
    if (
      !parsed.userId ||
      !userRoleSchema.safeParse(parsed.role).success ||
      typeof parsed.tokenVersion !== 'number' ||
      !Number.isInteger(parsed.tokenVersion) ||
      !parsed.exp ||
      parsed.exp < nowMs
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
