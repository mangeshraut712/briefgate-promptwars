import test from 'node:test';
import assert from 'node:assert/strict';
import { compareDeadline, formatDuration, parseExplicitOffsetIso } from '../../src/core/time.mjs';

const DEADLINE = '2026-12-08T13:00:00Z';
const DEADLINE_MS = Date.parse(DEADLINE);

test('parseExplicitOffsetIso rejects non-string and blank input as EMPTY_TIMESTAMP', () => {
  for (const input of [undefined, null, 42]) {
    assert.equal(parseExplicitOffsetIso(input).code, 'EMPTY_TIMESTAMP');
  }
  assert.equal(parseExplicitOffsetIso('   ').code, 'EMPTY_TIMESTAMP');
});

test('formatDuration renders sub-second, minute and multi-unit durations', () => {
  assert.equal(formatDuration(0), '0ms');
  assert.equal(formatDuration(999), '999ms');
  assert.equal(formatDuration(45_000), '45s');
  assert.equal(formatDuration(90_000), '1m 30s');
  assert.equal(formatDuration(3_600_000), '1h');
  assert.equal(formatDuration(3_630_000), '1h');
  assert.equal(formatDuration(90_061_000), '1d 1h 1m');
  assert.equal(formatDuration(2 * 86_400_000), '2d');
});

test('compareDeadline accepts epoch milliseconds, Date objects and ISO strings', () => {
  const fromNumber = compareDeadline(DEADLINE, DEADLINE_MS - 90_000);
  assert.equal(fromNumber.status, 'open');
  assert.equal(fromNumber.nowSource, 'injected_epoch_ms');
  assert.equal(fromNumber.summary, '1m 30s remaining before cutoff');

  const fromDate = compareDeadline(DEADLINE, new Date(DEADLINE_MS + 45_000));
  assert.equal(fromDate.status, 'passed');
  assert.equal(fromDate.nowSource, 'injected_date');
  assert.equal(fromDate.summary, 'Passed 45s ago');
  assert.equal(fromDate.isClosed, true);

  const fromIso = compareDeadline(DEADLINE, '2026-12-08T18:30:00+05:30');
  assert.equal(fromIso.status, 'at_boundary');
  assert.equal(fromIso.nowSource, 'injected_iso');
  assert.equal(fromIso.deltaMs, 0);
  assert.equal(fromIso.isOpen, false);
  assert.equal(fromIso.evaluatedAtUtcIso, '2026-12-08T13:00:00.000Z');
});

test('compareDeadline falls back to the system clock for missing now values', () => {
  for (const now of [undefined, null, '']) {
    const result = compareDeadline('2999-01-01T00:00:00Z', now);
    assert.equal(result.nowSource, 'system_clock');
    assert.equal(result.status, 'open');
  }
});

test('compareDeadline reports invalid evaluation times without a delta', () => {
  const cases = [
    [Number.NaN, 'INVALID_NOW'],
    [Number.POSITIVE_INFINITY, 'INVALID_NOW'],
    [new Date('nope'), 'INVALID_NOW'],
    ['2026-12-08T13:00:00', 'MISSING_UTC_OFFSET'],
    [{ at: 1 }, 'INVALID_NOW'],
  ];
  for (const [now, code] of cases) {
    const result = compareDeadline(DEADLINE, now);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'invalid_now');
    assert.equal(result.code, code);
    assert.equal(result.deltaMs, null);
    assert.equal(result.parsedDeadline.utcMs, DEADLINE_MS);
  }
  assert.match(compareDeadline(DEADLINE, 'bad').error, /^Evaluation time invalid: /);
});

test('compareDeadline rejects finite now values outside the JavaScript Date range', () => {
  const maxDateMs = 8.64e15;
  for (const now of [1e20, -1e20, maxDateMs + 1, -maxDateMs - 1]) {
    const result = compareDeadline(DEADLINE, now);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'invalid_now');
    assert.equal(result.code, 'INVALID_NOW');
    assert.equal(result.deltaMs, null);
    assert.equal(result.evaluatedAtUtcIso, null);
    assert.equal(result.parsedDeadline.utcMs, DEADLINE_MS);
  }

  const atMax = compareDeadline(DEADLINE, maxDateMs);
  assert.equal(atMax.ok, true);
  assert.equal(atMax.status, 'passed');
  assert.equal(atMax.nowSource, 'injected_epoch_ms');
  assert.equal(atMax.evaluatedAtUtcIso, new Date(maxDateMs).toISOString());

  const atMin = compareDeadline(DEADLINE, -maxDateMs);
  assert.equal(atMin.ok, true);
  assert.equal(atMin.status, 'open');
  assert.equal(atMin.evaluatedAtUtcIso, new Date(-maxDateMs).toISOString());

  const nearbyValid = compareDeadline(DEADLINE, DEADLINE_MS - 1);
  assert.equal(nearbyValid.ok, true);
  assert.equal(nearbyValid.status, 'open');
  assert.equal(nearbyValid.deltaMs, 1);
});

test('compareDeadline reports an invalid deadline before looking at now', () => {
  const result = compareDeadline('2026-02-30T00:00:00Z', Number.NaN);
  assert.equal(result.status, 'invalid_deadline');
  assert.equal(result.code, 'INVALID_CALENDAR_DATE');
  assert.equal(result.parsedDeadline, null);
});
