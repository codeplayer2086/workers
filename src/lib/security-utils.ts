import crypto from 'node:crypto';

export const MIN_SESSION_SECRET_LENGTH = 32;
export const MIN_SUPER_ADMIN_PASSWORD_LENGTH = 12;
export const SUPER_ADMIN_HASH_REGEX = /^[0-9a-f]{32}:[0-9a-f]{128}$/;

export interface ValidatedSuperAdminConfig {
  email: string;
  name: string;
  passwordHash: string | null;
  passwordPlaintext: string | null;
}

export function validateSessionSecret(secret: string | undefined): string {
  const trimmed = (secret ?? '').trim();
  if (trimmed.length < MIN_SESSION_SECRET_LENGTH) {
    throw new Error(
      `FATAL: SESSION_SECRET environment variable is required and must be at least ${MIN_SESSION_SECRET_LENGTH} characters long.`
    );
  }
  return trimmed;
}

export function validateSuperAdminConfig(
  env: Record<string, string | undefined>,
  onWarning: (msg: string) => void = (msg) => console.warn(msg)
): ValidatedSuperAdminConfig {
  const email = (env.SUPER_ADMIN_EMAIL ?? '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error(
      'FATAL: SUPER_ADMIN_EMAIL environment variable is required and must be a valid email address.'
    );
  }

  const name = (env.SUPER_ADMIN_NAME ?? '').trim() || 'Super Administrator';
  const passwordHash = (env.SUPER_ADMIN_PASSWORD_HASH ?? '').trim();
  const passwordPlaintext = env.SUPER_ADMIN_PASSWORD ?? '';

  if (passwordHash.length > 0) {
    if (!SUPER_ADMIN_HASH_REGEX.test(passwordHash)) {
      throw new Error(
        'FATAL: SUPER_ADMIN_PASSWORD_HASH must be a valid scrypt hash in "<32 lowercase hex>:<128 lowercase hex>" format.'
      );
    }
    if (passwordPlaintext.length > 0) {
      onWarning(
        'WARNING: Both SUPER_ADMIN_PASSWORD_HASH and SUPER_ADMIN_PASSWORD are set. Using SUPER_ADMIN_PASSWORD_HASH; remove SUPER_ADMIN_PASSWORD from the environment.'
      );
    }
    return {
      email,
      name,
      passwordHash,
      passwordPlaintext: null,
    };
  }

  if (passwordPlaintext.length < MIN_SUPER_ADMIN_PASSWORD_LENGTH) {
    throw new Error(
      `FATAL: Either SUPER_ADMIN_PASSWORD_HASH (valid scrypt hash) or SUPER_ADMIN_PASSWORD (at least ${MIN_SUPER_ADMIN_PASSWORD_LENGTH} characters) is required.`
    );
  }

  return {
    email,
    name,
    passwordHash: null,
    passwordPlaintext,
  };
}

export function parseAdminEmailsAllowlist(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0 && entry.includes('@'))
  );
}

function randomIndexFromBytes(maxExclusive: number): number {
  const limit = 256 - (256 % maxExclusive);
  while (true) {
    const byte = crypto.randomBytes(1)[0];
    if (byte < limit) {
      return byte % maxExclusive;
    }
  }
}

export function generateTemporaryPassword(length = 16): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_';
  const all = upper + lower + digits + symbols;

  const targetLen = Math.max(16, length);
  const chars: string[] = [
    upper[randomIndexFromBytes(upper.length)],
    lower[randomIndexFromBytes(lower.length)],
    digits[randomIndexFromBytes(digits.length)],
    symbols[randomIndexFromBytes(symbols.length)],
  ];
  for (let i = chars.length; i < targetLen; i += 1) {
    chars.push(all[randomIndexFromBytes(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomIndexFromBytes(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

const AI_STUDIO_PREVIEW_HOST_RE = /^ais-(?:dev|pre)-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app$/i;

export function extractOrigin(urlOrOrigin: string | undefined): string | null {
  if (!urlOrOrigin) return null;
  try {
    const parsed = new URL(urlOrOrigin.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedAiStudioOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'aistudio.google.com') return true;
    if (AI_STUDIO_PREVIEW_HOST_RE.test(host)) return true;
    return false;
  } catch {
    return false;
  }
}

export function isAllowedCsrfOrigin(params: {
  originHeader?: string;
  refererHeader?: string;
  requestOrigin?: string;
  appUrl?: string;
}): boolean {
  const candidateOrigin =
    extractOrigin(params.originHeader) || extractOrigin(params.refererHeader);
  if (!candidateOrigin) {
    return false;
  }

  const appOrigin = extractOrigin(params.appUrl);
  if (appOrigin && candidateOrigin === appOrigin) {
    return true;
  }

  const reqOrigin = extractOrigin(params.requestOrigin);
  if (reqOrigin && candidateOrigin === reqOrigin) {
    return true;
  }

  if (isAllowedAiStudioOrigin(candidateOrigin)) {
    return true;
  }

  return false;
}
