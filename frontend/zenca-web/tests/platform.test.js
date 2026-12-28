import test from 'node:test';
import assert from 'node:assert/strict';
import { getDevicePlatform } from '../src/services/platform.js';

test('detects the first-party native Android shell marker', () => {
  assert.equal(
    getDevicePlatform('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 ZencaAndroid/0.2'),
    'android',
  );
});

test('keeps ordinary Android browsers classified as web', () => {
  assert.equal(
    getDevicePlatform('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/136.0 Mobile Safari/537.36'),
    'web',
  );
});

test('does not accept a marker embedded inside another user-agent token', () => {
  assert.equal(getDevicePlatform('Mozilla ZencaAndroid/0.2-attacker'), 'web');
});

test('defaults to web when user-agent information is unavailable', () => {
  assert.equal(getDevicePlatform(''), 'web');
});
