import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { signSessionTokenWithSecret, verifySessionTokenWithSecret } from './session-token';

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef';

test('signSessionTokenWithSecret embeds tokenVersion and verifies cleanly', () => {
  const now = 1_700_000_000_000;
  const token = signSessionTokenWithSecret('usr_123', 'ADMIN', 3, TEST_SECRET, now);
  const payload = verifySessionTokenWithSecret(token, TEST_SECRET, now + 1000);
  assert.ok(payload);
  assert.equal(payload.userId, 'usr_123');
  assert.equal(payload.role, 'ADMIN');
  assert.equal(payload.tokenVersion, 3);
});

test('verifySessionTokenWithSecret rejects tampered, expired, or legacy tokens without tokenVersion', () => {
  const now = 1_700_000_000_000;
  const token = signSessionTokenWithSecret('usr_123', 'COMPANY_REPRESENTATIVE', 0, TEST_SECRET, now);

  assert.equal(verifySessionTokenWithSecret(`${token}x`, TEST_SECRET, now + 1000), null);
  assert.equal(
    verifySessionTokenWithSecret(token, TEST_SECRET, now + 1000 * 60 * 60 * 24 * 8),
    null
  );

  // Legacy token signed without tokenVersion
  const legacyData = Buffer.from(
    JSON.stringify({ userId: 'usr_123', role: 'ADMIN', exp: now + 60_000 })
  ).toString('base64url');
  const legacySig = crypto.createHmac('sha256', TEST_SECRET).update(legacyData).digest('base64url');
  assert.equal(verifySessionTokenWithSecret(`sess_${legacyData}.${legacySig}`, TEST_SECRET, now), null);
});
