import test from 'node:test';
import assert from 'node:assert/strict';
import {
  READINESS_CODES,
  evaluateReadiness,
} from '../../src/core/evaluate.mjs';
import { buildManifest, serializeManifest } from '../../src/core/manifest.mjs';
import {
  createSyntheticNotesBytes,
  createSyntheticValidPdfBytes,
  getSyntheticDemoScenarios,
} from '../../src/core/demo.mjs';

function makeValidSubmissionInput(overrides = {}) {
  const pdfBytes = createSyntheticValidPdfBytes();
  const notesBytes = createSyntheticNotesBytes();
  return {
    eventName: 'SynthHack 2026 (Synthetic Demo)',
    stage: 'submission',
    deadlineIso: '2026-12-08T18:30:00+05:30',
    nowIso: '2026-12-07T14:00:00+05:30',
    sourceUrl: 'https://events.example.org/rules',
    sourceQuote: 'Submissions close 8 Dec 2026 at 18:30 +05:30.',
    repoUrl: 'https://github.com/example-team/synthhack-demo',
    demoUrl: 'https://demo.example.org/synthhack',
    rules: [
      { id: 'r1', expectedName: 'pitch-deck.pdf', requirePdf: true, maxBytes: 1024 * 1024, required: true },
      { id: 'r2', expectedName: 'architecture-notes.md', requirePdf: false, maxBytes: 1024 * 1024, required: true },
    ],
    files: [
      { name: 'pitch-deck.pdf', size: pdfBytes.byteLength, bytes: pdfBytes },
      { name: 'architecture-notes.md', size: notesBytes.byteLength, bytes: notesBytes },
    ],
    ...overrides,
  };
}

test('registration readiness never claims submission readiness even when all checks pass', async () => {
  const res = await evaluateReadiness(
    makeValidSubmissionInput({ stage: 'registration' })
  );
  assert.equal(res.readiness.code, READINESS_CODES.STAGE_READY_NOT_SUBMISSION);
  assert.equal(res.readiness.readyForHumanReview, false);
  assert.equal(res.readiness.claimsSubmissionReadiness, false);
  assert.equal(res.readiness.isSubmitted, false);
  assert.doesNotMatch(res.readiness.label, /^Ready for human review$/i);
});

test('at-boundary submission (now === deadline) is treated as closed and never marked ready', async () => {
  const res = await evaluateReadiness(
    makeValidSubmissionInput({
      deadlineIso: '2026-12-08T18:30:00+05:30',
      nowIso: '2026-12-08T13:00:00Z',
    })
  );
  assert.equal(res.deadline.status, 'at_boundary');
  assert.equal(res.deadline.isClosed, true);
  assert.equal(res.readiness.code, READINESS_CODES.BLOCKED);
  assert.equal(res.readiness.readyForHumanReview, false);
});

test('valid submission yields Ready for human review and never Submitted', async () => {
  const res = await evaluateReadiness(makeValidSubmissionInput());
  assert.equal(res.readiness.code, READINESS_CODES.READY_FOR_HUMAN_REVIEW);
  assert.equal(res.readiness.label, 'Ready for human review');
  assert.equal(res.readiness.readyForHumanReview, true);
  assert.equal(res.readiness.isSubmitted, false);

  const manifest = buildManifest(res, { generatedAtIso: '2026-12-07T08:30:00Z' });
  const jsonText = serializeManifest(manifest);
  const roundtrip = JSON.parse(jsonText);

  assert.equal(roundtrip.schemaVersion, 'briefgate.manifest.v1');
  assert.equal(roundtrip.readiness.isSubmitted, false);
  assert.equal(roundtrip.readiness.label, 'Ready for human review');
  assert.equal(roundtrip.links.repository.reachabilityVerified, false);
  assert.equal(roundtrip.links.repository.organizerAcceptanceVerified, false);
  assert.equal(roundtrip.sourceEvidence.sourceVerifiedAgainstRemote, false);
  assert.equal(roundtrip.artifacts.length, 2);
  assert.equal(roundtrip.artifacts[0].pdfCheckScope, 'header_magic_sniff_only');
  assert.match(roundtrip.pdfMagicLimitation, /sniff/i);
  assert.equal('bytes' in roundtrip.artifacts[0], false);
  assert.doesNotMatch(jsonText, /%PDF-1\.4/);
});

test('synthetic demo scenarios cover all 5 required states cleanly', async () => {
  const scenarios = getSyntheticDemoScenarios();
  assert.equal(scenarios.length, 4);

  const byId = Object.fromEntries(scenarios.map((s) => [s.id, s]));

  const regRes = await evaluateReadiness(byId['passed-registration'].state);
  assert.equal(regRes.deadline.status, 'passed');
  assert.equal(regRes.readiness.code, READINESS_CODES.BLOCKED);
  assert.equal(regRes.readiness.claimsSubmissionReadiness, false);

  const missingRes = await evaluateReadiness(byId['missing-deck'].state);
  assert.equal(missingRes.readiness.code, READINESS_CODES.BLOCKED);
  assert.ok(
    missingRes.readiness.blockers.some((b) => b.includes('Missing required artifact "pitch-deck.pdf"'))
  );

  const invalidRes = await evaluateReadiness(byId['wrong-type-and-over-limit'].state);
  assert.equal(invalidRes.readiness.code, READINESS_CODES.BLOCKED);
  assert.ok(invalidRes.readiness.blockers.some((b) => b.includes('%PDF-')));
  assert.ok(invalidRes.readiness.blockers.some((b) => b.includes('exceeding the')));

  const readyRes = await evaluateReadiness(byId['corrected-valid-submission'].state);
  assert.equal(readyRes.readiness.code, READINESS_CODES.READY_FOR_HUMAN_REVIEW);
  assert.equal(readyRes.readiness.isSubmitted, false);
});
