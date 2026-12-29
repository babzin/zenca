import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDispatchTimestamp,
  getDispatchHealthStatus,
  getDispatchMetricCards,
} from '../src/services/dispatchHealth.js';

test('missing or malformed health data is never labelled healthy', () => {
  assert.equal(getDispatchHealthStatus(null).label, 'Unknown');
  assert.equal(getDispatchHealthStatus({ needs_attention: 'false' }).label, 'Unknown');
});

test('attention thresholds produce an explicit warning state', () => {
  assert.equal(getDispatchHealthStatus({ needs_attention: true }).tone, 'danger');
});

test('a clean health result is labelled with its limited scope', () => {
  const status = getDispatchHealthStatus({ needs_attention: false });
  assert.equal(status.label, 'Healthy at last check');
  assert.match(status.description, /configured queue or worker health threshold/);
});

test('timestamps handle missing and invalid values without throwing', () => {
  assert.equal(formatDispatchTimestamp(null), 'Not recorded');
  assert.equal(formatDispatchTimestamp('not-a-date'), 'Unavailable');
});

test('metric cards expose the five aggregate health measures', () => {
  const cards = getDispatchMetricCards({ pending_due: 2, failed_last_24h: 1 });
  assert.equal(cards.length, 5);
  assert.equal(cards[0].value, 2);
  assert.equal(cards[2].value, 1);
  assert.equal(cards[4].value, '—');
});
