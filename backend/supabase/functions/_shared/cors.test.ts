import { assertEquals, assertFalse } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { buildCorsHeaders } from './cors.ts';

Deno.test('allows the exact configured web origin', () => {
  const req = new Request('https://edge.example.test/device', {
    headers: { Origin: 'https://zenca.example.test' },
  });
  const headers = buildCorsHeaders(req, ['https://zenca.example.test']);

  assertEquals(headers['Access-Control-Allow-Origin'], 'https://zenca.example.test');
  assertEquals(headers['Access-Control-Allow-Methods'], 'POST, OPTIONS');
  assertEquals(headers['Vary'], 'Origin');
});

Deno.test('supports a separately configured Android WebView origin', () => {
  const req = new Request('https://edge.example.test/device', {
    headers: { Origin: 'https://appassets.androidplatform.net' },
  });
  const headers = buildCorsHeaders(req, [
    'https://zenca.example.test',
    'https://appassets.androidplatform.net',
  ]);

  assertEquals(headers['Access-Control-Allow-Origin'], 'https://appassets.androidplatform.net');
});

Deno.test('does not reflect an origin that is not allowlisted', () => {
  const req = new Request('https://edge.example.test/device', {
    headers: { Origin: 'https://attacker.example' },
  });
  const headers = buildCorsHeaders(req, ['https://zenca.example.test']);

  assertFalse('Access-Control-Allow-Origin' in headers);
});

Deno.test('does not accept wildcard or malformed configured origins', () => {
  const req = new Request('https://edge.example.test/device', {
    headers: { Origin: 'https://attacker.example' },
  });
  const headers = buildCorsHeaders(req, ['*', 'javascript:alert(1)', 'https://zenca.example.test/path']);

  assertFalse('Access-Control-Allow-Origin' in headers);
});

Deno.test('does not emit allow-origin when the request has no Origin header', () => {
  const req = new Request('https://edge.example.test/device');
  const headers = buildCorsHeaders(req, ['https://zenca.example.test']);

  assertFalse('Access-Control-Allow-Origin' in headers);
});
