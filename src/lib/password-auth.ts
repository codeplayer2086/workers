import crypto from 'node:crypto';

const KEY_LENGTH_BYTES = 64;
const HEX_KEY_REGEX = /^[0-9a-fA-F]{128}$/;

function scryptAsync(password: string, salt: string, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, KEY_LENGTH_BYTES).toString('hex');
  return `${salt}:${derived}`;
}

export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, KEY_LENGTH_BYTES)).toString('hex');
  return `${salt}:${derived}`;
}

function parseStoredHash(
  password: string,
  storedHash: string | null | undefined
): { salt: string; keyBuf: Buffer } | null {
  if (!password || !storedHash || typeof storedHash !== 'string') {
    return null;
  }
  const normalizedHash = storedHash.trim();
  const parts = normalizedHash.split(':');
  if (parts.length !== 2) return null;

  const [salt, keyHex] = parts;
  if (!salt || !HEX_KEY_REGEX.test(keyHex)) {
    return null;
  }

  return { salt, keyBuf: Buffer.from(keyHex, 'hex') };
}

export function verifyPassword(
  password: string,
  storedHash: string | null | undefined
): boolean {
  const parsed = parseStoredHash(password, storedHash);
  if (!parsed) return false;

  try {
    const derivedBuf = crypto.scryptSync(password, parsed.salt, KEY_LENGTH_BYTES);
    if (parsed.keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(parsed.keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

export async function verifyPasswordAsync(
  password: string,
  storedHash: string | null | undefined
): Promise<boolean> {
  const parsed = parseStoredHash(password, storedHash);
  if (!parsed) return false;

  try {
    const derivedBuf = await scryptAsync(password, parsed.salt, KEY_LENGTH_BYTES);
    if (parsed.keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(parsed.keyBuf, derivedBuf);
  } catch {
    return false;
  }
}
