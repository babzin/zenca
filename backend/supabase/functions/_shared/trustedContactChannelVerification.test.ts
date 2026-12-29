import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  isApprovedVerificationResponse,
  isPendingVerificationResponse,
  isVerificationRequest,
  twilioVerificationChannel,
  twilioVerificationMethod,
} from './trustedContactChannelVerification.ts';

Deno.test('accepts valid start requests with high-entropy invitation token', () => {
  assertEquals(isVerificationRequest({ token: 'a'.repeat(64), action: 'start' }), true);
});

Deno.test('accepts valid check requests with bounded numeric codes', () => {
  assertEquals(isVerificationRequest({ token: 'a'.repeat(64), action: 'check', code: '123456' }), true);
  assertEquals(isVerificationRequest({ token: 'a'.repeat(64), action: 'check', code: '12 3456' }), false);
  assertEquals(isVerificationRequest({ token: 'a'.repeat(64), action: 'check', code: '123' }), false);
});

Deno.test('rejects malformed tokens, unknown actions and unexpected start code', () => {
  assertEquals(isVerificationRequest({ token: 'short', action: 'start' }), false);
  assertEquals(isVerificationRequest({ token: 'a'.repeat(64), action: 'send' }), false);
  assertEquals(isVerificationRequest({ token: 'a'.repeat(64), action: 'start', code: '123456' }), false);
  assertEquals(isVerificationRequest(null), false);
});

Deno.test('maps only supported SMS and WhatsApp channels to provider methods', () => {
  assertEquals(twilioVerificationChannel('sms'), 'sms');
  assertEquals(twilioVerificationChannel('whatsapp'), 'whatsapp');
  assertEquals(twilioVerificationChannel('email'), null);
  assertEquals(twilioVerificationMethod('sms'), 'sms_otp');
  assertEquals(twilioVerificationMethod('whatsapp'), 'whatsapp_otp');
});

Deno.test('requires an approved provider response and valid verification SID', () => {
  assertEquals(isApprovedVerificationResponse({ status: 'approved', sid: 'VE' + 'a'.repeat(32) }), true);
  assertEquals(isApprovedVerificationResponse({ status: 'pending', sid: 'VE' + 'a'.repeat(32) }), false);
  assertEquals(isApprovedVerificationResponse({ status: 'approved', sid: 'not-a-sid' }), false);
});

Deno.test('requires pending provider response and well-formed verification SID after send', () => {
  assertEquals(isPendingVerificationResponse({ status: 'pending', sid: 'VE' + 'b'.repeat(32) }), true);
  assertEquals(isPendingVerificationResponse({ status: 'approved', sid: 'VE' + 'b'.repeat(32) }), false);
  assertEquals(isPendingVerificationResponse({ status: 'pending', sid: 'invalid' }), false);
});
