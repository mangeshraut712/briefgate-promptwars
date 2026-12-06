import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeArtifactRules } from '../../src/core/artifacts.mjs';
import { READINESS_CODES, evaluateReadiness } from '../../src/core/evaluate.mjs';
import { MANIFEST_SCHEMA_VERSION, buildManifest, serializeManifest } from '../../src/core/manifest.mjs';
import { createSyntheticNotesBytes, createSyntheticValidPdfBytes } from '../../src/core/demo.mjs';

test('normalizeArtifactRules rejects duplicates, unsafe filenames, and invalid maxBytes', () => {
  const dup = normalizeArtifactRules([
    { expectedName: 'deck.pdf', maxBytes: 1024 },
    { expectedName: 'deck.pdf', maxBytes: 2048 },
  ]);
  assert.equal(dup.ok, false);
  assert.match(dup.errors[0], /Duplicate artifact rule/);

  const badPath = normalizeArtifactRules([{ expectedName: '../deck.pdf', maxBytes: 1024 }]);
  assert.equal(badPath.ok, false);

  const badLimit = normalizeArtifactRules([{ expectedName: 'deck.pdf', maxBytes: 0 }]);
  assert.equal(badLimit.ok, false);
});

test('rsvp and demo stages never claim submission readiness even when all checks pass', async () => {
  const pdf = createSyntheticValidPdfBytes();
  for (const stage of ['rsvp', 'demo']) {
    const res = await evaluateReadiness({
      eventName: 'SynthHack 2026 (Synthetic Demo)',
      stage,
      deadlineIso: '2026-12-08T18:30:00+05:30',
      nowIso: '2026-12-07T14:00:00+05:30',
      sourceUrl: 'https://events.example.org/schedule',
      sourceQuote: 'Synthetic Demo Quote: RSVP and Demo slots close 8 Dec 2026.',
      repoUrl: 'https://github.com/example-team/synthhack-demo',
      demoUrl: 'https://demo.example.org/synthhack',
      rules: [{ id: 'r1', expectedName: 'pitch-deck.pdf', requirePdf: true, maxBytes: 4096, required: true }],
      files: [{ name: 'pitch-deck.pdf', size: pdf.byteLength, bytes: pdf }],
    });
    assert.equal(res.readiness.code, READINESS_CODES.STAGE_READY_NOT_SUBMISSION);
    assert.equal(res.readiness.readyForHumanReview, false);
    assert.equal(res.readiness.claimsSubmissionReadiness, false);
    assert.equal(res.readiness.isSubmitted, false);
  }
});

test('buildManifest preserves findings and excludes file contents when blocked', async () => {
  const notes = createSyntheticNotesBytes();
  const res = await evaluateReadiness({
    eventName: 'SynthHack 2026 (Synthetic Demo)',
    stage: 'submission',
    deadlineIso: '2026-12-08T18:30:00', // missing offset -> blocked
    nowIso: '2026-12-07T14:00:00+05:30',
    sourceUrl: 'https://events.example.org/rules',
    sourceQuote: 'Synthetic Demo Quote: Deadline 8 Dec 2026.',
    repoUrl: 'https://github.com/example-team/synthhack-demo',
    rules: [{ id: 'r1', expectedName: 'architecture-notes.md', requirePdf: false, maxBytes: 4096, required: true }],
    files: [{ name: 'architecture-notes.md', size: notes.byteLength, bytes: notes }],
  });

  const manifest = buildManifest(res, { generatedAtIso: '2026-12-07T08:30:00Z' });
  const jsonText = serializeManifest(manifest);
  const parsed = JSON.parse(jsonText);

  assert.equal(parsed.schemaVersion, MANIFEST_SCHEMA_VERSION);
  assert.equal(parsed.readiness.code, READINESS_CODES.BLOCKED);
  assert.equal(parsed.readiness.isSubmitted, false);
  assert.equal(parsed.deadline.status, 'invalid_deadline');
  assert.ok(parsed.readiness.blockers.length >= 1);
  assert.doesNotMatch(jsonText, /Synthetic artifact for local validation only/);
});
