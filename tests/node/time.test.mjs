import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STAGES,
  compareDeadline,
  parseExplicitOffsetIso,
  resolveStage,
} from '../../src/core/time.mjs';

test('parseExplicitOffsetIso accepts explicit Z and ±HH:MM offsets', () => {
  const zulu = parseExplicitOffsetIso('2026-12-08T13:00:00Z');
  assert.equal(zulu.ok, true);
  assert.equal(zulu.utcIso, '2026-12-08T13:00:00.000Z');
  assert.equal(zulu.offset, 'Z');

  const ist = parseExplicitOffsetIso('2026-12-08T18:30:00+05:30');
  assert.equal(ist.ok, true);
  assert.equal(ist.utcMs, zulu.utcMs);
  assert.equal(ist.offsetMinutes, 330);

  const neg = parseExplicitOffsetIso('2026-12-08T08:00:00.250-05:00');
  assert.equal(neg.ok, true);
  assert.equal(neg.utcIso, '2026-12-08T13:00:00.250Z');
  assert.equal(neg.offsetMinutes, -300);
});

test('parseExplicitOffsetIso rejects timezone-free and malformed timestamps', () => {
  const naive = parseExplicitOffsetIso('2026-12-08T18:30:00');
  assert.equal(naive.ok, false);
  assert.equal(naive.code, 'MISSING_UTC_OFFSET');

  const dateOnly = parseExplicitOffsetIso('2026-12-08');
  assert.equal(dateOnly.ok, false);
  assert.equal(dateOnly.code, 'MISSING_UTC_OFFSET');

  const spaceSep = parseExplicitOffsetIso('2026-12-08 18:30:00Z');
  assert.equal(spaceSep.ok, false);

  const negZero = parseExplicitOffsetIso('2026-12-08T18:30:00-00:00');
  assert.equal(negZero.ok, false);
  assert.equal(negZero.code, 'AMBIGUOUS_NEGATIVE_ZERO_OFFSET');

  const garbage = parseExplicitOffsetIso('next Tuesday evening');
  assert.equal(garbage.ok, false);
  assert.equal(garbage.code, 'MALFORMED_ISO8601');
});

test('parseExplicitOffsetIso rejects invalid calendar dates and out-of-range times/offsets', () => {
  // 2026 is not a leap year
  const nonLeapFeb29 = parseExplicitOffsetIso('2026-02-29T12:00:00Z');
  assert.equal(nonLeapFeb29.ok, false);
  assert.equal(nonLeapFeb29.code, 'INVALID_CALENDAR_DATE');

  // 2024 is a leap year
  const leapFeb29 = parseExplicitOffsetIso('2024-02-29T12:00:00Z');
  assert.equal(leapFeb29.ok, true);

  const april31 = parseExplicitOffsetIso('2026-04-31T12:00:00Z');
  assert.equal(april31.ok, false);
  assert.equal(april31.code, 'INVALID_CALENDAR_DATE');

  const month13 = parseExplicitOffsetIso('2026-13-01T12:00:00Z');
  assert.equal(month13.ok, false);
  assert.equal(month13.code, 'INVALID_CALENDAR_DATE');

  const hour24 = parseExplicitOffsetIso('2026-12-08T24:00:00Z');
  assert.equal(hour24.ok, false);
  assert.equal(hour24.code, 'INVALID_TIME_COMPONENT');

  const badOffset = parseExplicitOffsetIso('2026-12-08T12:00:00+25:00');
  assert.equal(badOffset.ok, false);
  assert.equal(badOffset.code, 'INVALID_UTC_OFFSET');
});

test('compareDeadline treats now < deadline as open and now >= deadline as closed', () => {
  const deadline = '2026-12-08T18:30:00+05:30'; // 13:00:00.000Z

  const oneMsBefore = compareDeadline(deadline, '2026-12-08T12:59:59.999Z');
  assert.equal(oneMsBefore.ok, true);
  assert.equal(oneMsBefore.status, 'open');
  assert.equal(oneMsBefore.isOpen, true);
  assert.equal(oneMsBefore.isClosed, false);
  assert.equal(oneMsBefore.deltaMs, 1);

  const exactBoundary = compareDeadline(deadline, '2026-12-08T13:00:00.000Z');
  assert.equal(exactBoundary.ok, true);
  assert.equal(exactBoundary.status, 'at_boundary');
  assert.equal(exactBoundary.isOpen, false);
  assert.equal(exactBoundary.isClosed, true);
  assert.equal(exactBoundary.deltaMs, 0);

  const oneMsAfter = compareDeadline(deadline, '2026-12-08T13:00:00.001Z');
  assert.equal(oneMsAfter.ok, true);
  assert.equal(oneMsAfter.status, 'passed');
  assert.equal(oneMsAfter.isOpen, false);
  assert.equal(oneMsAfter.isClosed, true);
  assert.equal(oneMsAfter.deltaMs, -1);
});

test('resolveStage enforces allowed stages and submission readiness capability', () => {
  assert.equal(STAGES.registration.grantsSubmissionReadiness, false);
  assert.equal(STAGES.rsvp.grantsSubmissionReadiness, false);
  assert.equal(STAGES.demo.grantsSubmissionReadiness, false);
  assert.equal(STAGES.submission.grantsSubmissionReadiness, true);

  assert.equal(resolveStage('registration').ok, true);
  assert.equal(resolveStage('submission').ok, true);
  assert.equal(resolveStage('RSVP').ok, true);
  assert.equal(resolveStage('demo').ok, true);
  assert.equal(resolveStage('finals').ok, false);
});

test('resolveStage rejects inherited prototype keys and still accepts nearby valid stages', () => {
  for (const stageId of ['constructor', '__proto__', 'toString', 'CONSTRUCTOR', '  __proto__  ']) {
    const result = resolveStage(stageId);
    assert.equal(result.ok, false);
    assert.equal(result.stage, null);
    assert.match(result.error, /^Unknown stage /);
  }

  const registration = resolveStage('  Registration  ');
  assert.equal(registration.ok, true);
  assert.equal(registration.stage.id, 'registration');

  const submission = resolveStage('SUBMISSION');
  assert.equal(submission.ok, true);
  assert.equal(submission.stage.id, 'submission');
  assert.equal(submission.stage.grantsSubmissionReadiness, true);
});

test('parseExplicitOffsetIso preserves Gregorian years 0000-0099 without 1900-1999 remapping', () => {
  const y99Utc = parseExplicitOffsetIso('0099-06-15T12:00:00Z');
  assert.equal(y99Utc.ok, true);
  assert.equal(y99Utc.utcIso, '0099-06-15T12:00:00.000Z');

  const y99Ist = parseExplicitOffsetIso('0099-06-15T17:30:00+05:30');
  assert.equal(y99Ist.ok, true);
  assert.equal(y99Ist.utcIso, '0099-06-15T12:00:00.000Z');
  assert.equal(y99Ist.utcMs, y99Utc.utcMs);

  const cmp = compareDeadline('0099-06-15T12:00:00Z', '1999-06-15T12:00:00Z');
  assert.equal(cmp.ok, true);
  assert.equal(cmp.status, 'passed');
  assert.equal(cmp.isClosed, true);
});

test('parseExplicitOffsetIso handles proleptic leap year 0000 and offsets accurately', () => {
  const leap0 = parseExplicitOffsetIso('0000-02-29T12:00:00Z');
  assert.equal(leap0.ok, true);
  assert.equal(leap0.utcIso, '0000-02-29T12:00:00.000Z');

  // Positive offset crosses back to Feb 28 in UTC
  const leap0Plus = parseExplicitOffsetIso('0000-02-29T01:30:00+02:00');
  assert.equal(leap0Plus.ok, true);
  assert.equal(leap0Plus.utcIso, '0000-02-28T23:30:00.000Z');

  // Negative offset crosses forward into Feb 29 in UTC
  const leap0Minus = parseExplicitOffsetIso('0000-02-28T23:30:00-02:00');
  assert.equal(leap0Minus.ok, true);
  assert.equal(leap0Minus.utcIso, '0000-02-29T01:30:00.000Z');

  // Year 0100 is not a leap year
  const nonLeap100 = parseExplicitOffsetIso('0100-02-29T12:00:00Z');
  assert.equal(nonLeap100.ok, false);
  assert.equal(nonLeap100.code, 'INVALID_CALENDAR_DATE');
});
