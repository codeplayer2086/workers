import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateTemporaryPassword,
  isAllowedCsrfOrigin,
  parseAdminEmailsAllowlist,
  validateSessionSecret,
  validateSuperAdminConfig,
} from './security-utils';

test('validateSessionSecret requires at least 32 characters with no fallback', () => {
  assert.throws(() => validateSessionSecret(undefined), /SESSION_SECRET/);
  assert.throws(() => validateSessionSecret(''), /SESSION_SECRET/);
  assert.throws(() => validateSessionSecret('too-short-secret-key'), /SESSION_SECRET/);
  const valid = 'a'.repeat(32);
  assert.equal(validateSessionSecret(valid), valid);
});

test('validateSuperAdminConfig enforces SUPER_ADMIN_EMAIL and valid hash or 12+ char password', () => {
  const validHash = `${'a'.repeat(32)}:${'b'.repeat(128)}`;
  assert.throws(() => validateSuperAdminConfig({}), /SUPER_ADMIN_EMAIL/);
  assert.throws(
    () => validateSuperAdminConfig({ SUPER_ADMIN_EMAIL: 'not-an-email', SUPER_ADMIN_PASSWORD_HASH: validHash }),
    /SUPER_ADMIN_EMAIL/
  );
  assert.throws(
    () => validateSuperAdminConfig({ SUPER_ADMIN_EMAIL: 'owner@example.com' }),
    /SUPER_ADMIN_PASSWORD_HASH/
  );
  assert.throws(
    () =>
      validateSuperAdminConfig({
        SUPER_ADMIN_EMAIL: 'owner@example.com',
        SUPER_ADMIN_PASSWORD: 'short',
      }),
    /12 characters/
  );
  assert.throws(
    () =>
      validateSuperAdminConfig({
        SUPER_ADMIN_EMAIL: 'owner@example.com',
        SUPER_ADMIN_PASSWORD_HASH: 'bad-format',
      }),
    /scrypt hash/
  );

  const hashOnly = validateSuperAdminConfig({
    SUPER_ADMIN_EMAIL: '  Owner@Example.COM ',
    SUPER_ADMIN_PASSWORD_HASH: validHash,
  });
  assert.equal(hashOnly.email, 'owner@example.com');
  assert.equal(hashOnly.name, 'Super Administrator');
  assert.equal(hashOnly.passwordHash, validHash);
  assert.equal(hashOnly.passwordPlaintext, null);

  const warnings: string[] = [];
  const bothSet = validateSuperAdminConfig(
    {
      SUPER_ADMIN_EMAIL: 'owner@example.com',
      SUPER_ADMIN_PASSWORD_HASH: validHash,
      SUPER_ADMIN_PASSWORD: 'FallbackPassword123',
      SUPER_ADMIN_NAME: 'Platform Owner',
    },
    (msg) => warnings.push(msg)
  );
  assert.equal(bothSet.passwordHash, validHash);
  assert.equal(bothSet.passwordPlaintext, null);
  assert.equal(bothSet.name, 'Platform Owner');
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /FallbackPassword123/);
  assert.doesNotMatch(warnings[0], new RegExp(validHash));

  const plaintextFallback = validateSuperAdminConfig({
    SUPER_ADMIN_EMAIL: 'owner@example.com',
    SUPER_ADMIN_PASSWORD: 'TwelvePlusCharPassword!',
  });
  assert.equal(plaintextFallback.passwordHash, null);
  assert.equal(plaintextFallback.passwordPlaintext, 'TwelvePlusCharPassword!');
});

test('parseAdminEmailsAllowlist normalizes comma-separated emails', () => {
  const set = parseAdminEmailsAllowlist(' Admin@Example.COM, ,owner@Agency.sa ');
  assert.equal(set.has('admin@example.com'), true);
  assert.equal(set.has('owner@agency.sa'), true);
  assert.equal(set.size, 2);
});

test('generateTemporaryPassword returns high-entropy password >= 16 chars', () => {
  const p1 = generateTemporaryPassword();
  const p2 = generateTemporaryPassword(12);
  assert.ok(p1.length >= 16);
  assert.ok(p2.length >= 16);
  assert.notEqual(p1, p2);
});

test('isAllowedCsrfOrigin allows APP_URL, same request origin, and AI Studio origins while rejecting others', () => {
  assert.equal(
    isAllowedCsrfOrigin({
      originHeader: 'https://ais-dev-abc123.asia-southeast1.run.app',
      appUrl: 'https://ais-dev-abc123.asia-southeast1.run.app',
    }),
    true
  );
  assert.equal(
    isAllowedCsrfOrigin({
      originHeader: 'https://aistudio.google.com',
      appUrl: 'https://example.com',
    }),
    true
  );
  assert.equal(
    isAllowedCsrfOrigin({
      refererHeader: 'http://localhost:3000/admin/agents',
      requestOrigin: 'http://localhost:3000',
    }),
    true
  );
  assert.equal(
    isAllowedCsrfOrigin({
      originHeader: 'https://evil.example.com',
      requestOrigin: 'http://localhost:3000',
      appUrl: 'https://ais-dev-abc123.asia-southeast1.run.app',
    }),
    false
  );
  assert.equal(
    isAllowedCsrfOrigin({
      requestOrigin: 'http://localhost:3000',
    }),
    false
  );
});
