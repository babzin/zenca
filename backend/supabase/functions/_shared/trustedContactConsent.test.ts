import { assert, assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  createConsentEvidenceHash,
  isConsentToken,
  sha256Hex,
} from './trustedContactConsent.ts';

Deno.test('accepts only 64-character hexadecimal bearer tokens', () => {
  assert(isConsentToken('a'.repeat(64)));
  assert(isConsentToken('0123456789abcdef'.repeat(4)));
  assert(!isConsentToken('a'.repeat(63)));
  assert(!isConsentToken('g'.repeat(64)));
  assert(!isConsentToken('token'));
});

Deno.test('hashes token text as SHA-256 hexadecimal', async () => {
  const hash = await sha256Hex('abc');
  assertEquals(hash, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assertEquals(hash.length, 64);
  assert(/^[0-9a-f]{64}$/.test(hash));
});

Deno.test('creates stable-format evidence hashes for explicit contact decisions', async () => {
  const tokenHash = 'a'.repeat(64);
  const evidence = await createConsentEvidenceHash(
    tokenHash,
    'accept',
    'v1',
    '2026-12-28T13:00:00.000Z',
  );
  assertEquals(evidence.length, 64);
  assert(/^[0-9a-f]{64}$/.test(evidence));
});

Deno.test('rejects invalid evidence inputs and unsupported actions', async () => {
  await assertRejects(() => createConsentEvidenceHash('bad', 'accept', 'v1', new Date().toISOString()));
  await assertRejects(() => createConsentEvidenceHash('a'.repeat(64), 'send', 'v1', new Date().toISOString()));
  await assertRejects(() => createConsentEvidenceHash('a'.repeat(64), 'accept', 'v1', 'not-a-date'));
});
