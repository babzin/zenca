import { assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { redactSensitiveText, sanitizeErrorMetadata } from './privacy.ts';

Deno.test('redacts bearer tokens, JWTs, emails and phone numbers', () => {
  const source = 'Bearer abc.def.ghi user@example.com +234 801 234 5678 eyJabcdefghijk.abcdefghijk.abcdefghijk';
  const result = redactSensitiveText(source);
  assertStringIncludes(result, '[redacted bearer token]');
  assertStringIncludes(result, '[redacted email]');
  assertStringIncludes(result, '[redacted phone]');
  assertStringIncludes(result, '[redacted token]');
  if (result.includes('user@example.com') || result.includes('abc.def.ghi')) {
    throw new Error('Sensitive value remained in sanitized text');
  }
});

Deno.test('limits error metadata to safe operational keys and primitive values', () => {
  assertEquals(sanitizeErrorMetadata({
    code: 'E_NETWORK',
    operation: 'fetch_alert',
    email: 'person@example.com',
    location: '6.5,3.4',
    token: 'secret',
    nested: { secret: true },
    status: 503,
    okay: true,
  }), {
    code: 'E_NETWORK',
    operation: 'fetch_alert',
    status: 503,
  });
});

Deno.test('bounds error text and metadata string lengths', () => {
  assertEquals(redactSensitiveText('x'.repeat(1500)).length, 1000);
  assertEquals(sanitizeErrorMetadata({ route: 'r'.repeat(300) }).route.length, 120);
});
