import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticNotesBytes, createSyntheticValidPdfBytes } from '../../src/core/demo.mjs';
import { READINESS_CODES } from '../../src/core/evaluate.mjs';
import { createBriefGateSession } from '../../src/core/session.mjs';

function makeReadyState(session) {
  const pdf = createSyntheticValidPdfBytes();
  const notes = createSyntheticNotesBytes();
  session.applyPatch({
    eventName: 'SynthHack 2026 (Synthetic Demo)',
    stage: 'submission',
    deadlineIso: '2026-12-08T18:30:00+05:30', // 13:00:00.000Z
    nowOverrideIso: '',
    isSyntheticDemo: false,
    sourceUrl: 'https://events.example.org/rules',
    sourceQuote: 'Synthetic Demo Quote: Submissions close 8 Dec 2026 at 18:30 +05:30.',
    repoUrl: 'https://github.com/example-team/synthhack-demo',
    demoUrl: 'https://demo.example.org/synthhack',
    rules: [
      { id: 'r1', expectedName: 'pitch-deck.pdf', requirePdf: true, maxBytes: 1024 * 1024, required: true },
      { id: 'r2', expectedName: 'architecture-notes.md', requirePdf: false, maxBytes: 1024 * 1024, required: true },
    ],
    artifactRecords: [
      {
        name: 'pitch-deck.pdf',
        sizeBytes: pdf.byteLength,
        sha256: 'a'.repeat(64),
        ruleId: 'r1',
        requirePdf: true,
        pdfMagicValid: true,
        pdfCheckScope: 'header_magic_sniff_only',
        status: 'valid',
        code: 'VALID',
        errors: [],
      },
      {
        name: 'architecture-notes.md',
        sizeBytes: notes.byteLength,
        sha256: 'b'.repeat(64),
        ruleId: 'r2',
        requirePdf: false,
        pdfMagicValid: null,
        pdfCheckScope: null,
        status: 'valid',
        code: 'VALID',
        errors: [],
      },
    ],
  });
}

test('exportFreshManifest re-evaluates live clock and catches deadline crossing from ready to blocked', async () => {
  let currentClock = new Date('2026-12-08T12:59:59.000Z');
  const session = createBriefGateSession({
    nowProvider: () => currentClock,
  });
  makeReadyState(session);

  // Initial evaluation 1s before cutoff -> Ready for human review
  const before = await session.evaluateNow({ trigger: 'input' });
  assert.equal(before.stale, false);
  assert.equal(before.evaluation.readiness.code, READINESS_CODES.READY_FOR_HUMAN_REVIEW);
  assert.equal(before.manifest.readiness.readyForHumanReview, true);

  // Clock advances to exact cutoff (now === deadline) without any user input event
  currentClock = new Date('2026-12-08T13:00:00.000Z');

  // Exporting must NOT serve stale Ready manifest; it must re-evaluate to BLOCKED
  const exportedAtBoundary = await session.exportFreshManifest();
  assert.equal(exportedAtBoundary.ok, true);
  assert.equal(exportedAtBoundary.stale, false);
  assert.equal(exportedAtBoundary.evaluation.deadline.status, 'at_boundary');
  assert.equal(exportedAtBoundary.evaluation.readiness.code, READINESS_CODES.BLOCKED);
  assert.equal(exportedAtBoundary.manifest.readiness.code, READINESS_CODES.BLOCKED);
  assert.equal(exportedAtBoundary.manifest.readiness.readyForHumanReview, false);
  assert.equal(exportedAtBoundary.manifest.readiness.isSubmitted, false);

  // Clock advances past cutoff -> live refresh and export also reflect passed deadline
  currentClock = new Date('2026-12-08T13:00:05.000Z');
  const refreshed = await session.refreshLiveClock();
  assert.equal(refreshed.skipped, false);
  assert.equal(refreshed.evaluation.deadline.status, 'passed');
  assert.equal(refreshed.evaluation.readiness.code, READINESS_CODES.BLOCKED);
});

async function assertClosedPreviewPreserved(tickTime, expectedStatus) {
  let clock = '2026-12-08T12:59:59Z';
  let release;
  const session = createBriefGateSession({
    nowProvider: () => clock,
    evaluateFn: async (input) => {
      if (input.nowIso === '2026-12-08T12:59:59Z') {
        await new Promise((resolve) => { release = resolve; });
      }
      const { evaluateReadiness } = await import('../../src/core/evaluate.mjs');
      return evaluateReadiness(input);
    },
  });
  makeReadyState(session);

  const earlyExport = session.exportFreshManifest();
  clock = tickTime;
  const tick = await session.refreshLiveClock();
  assert.equal(tick.evaluation.deadline.status, expectedStatus);
  release();

  const outdated = await earlyExport;
  assert.equal(outdated.stale, true);
  assert.equal(outdated.ok, false);
  assert.equal(outdated.manifestJson, null);
  assert.equal(session.state.latestManifest, tick.manifest);
  assert.equal(session.state.latestManifestJson, tick.manifestJson);
  assert.equal(session.state.latestEvaluation, tick.evaluation);
  assert.equal(session.state.latestEvaluation.readiness.code, READINESS_CODES.BLOCKED);
}

test('a delayed pre-cutoff export preserves a newer check at the cutoff', async () => {
  await assertClosedPreviewPreserved('2026-12-08T13:00:00Z', 'at_boundary');
});

test('a delayed pre-cutoff export preserves a newer check after the cutoff', async () => {
  await assertClosedPreviewPreserved('2026-12-08T13:00:05Z', 'passed');
});

test('a live export crossing the cutoff also clears an earlier ready preview', async () => {
  let clock = '2026-12-08T12:59:58Z';
  let release;
  const session = createBriefGateSession({
    nowProvider: () => clock,
    evaluateFn: async (input) => {
      if (input.nowIso === '2026-12-08T12:59:59Z') {
        await new Promise((resolve) => { release = resolve; });
      }
      const { evaluateReadiness } = await import('../../src/core/evaluate.mjs');
      return evaluateReadiness(input);
    },
  });
  makeReadyState(session);

  const before = await session.evaluateNow();
  assert.equal(before.manifest.readiness.readyForHumanReview, true);
  clock = '2026-12-08T12:59:59Z';
  const pending = session.exportFreshManifest();
  clock = '2026-12-08T13:00:00Z';
  release();
  const outdated = await pending;
  assert.equal(outdated.stale, true);
  assert.equal(outdated.ok, false);
  assert.equal(outdated.manifestJson, null);
  assert.equal(session.state.latestEvaluation, null);
  assert.equal(session.state.latestManifest, null);
  assert.equal(session.state.latestManifestJson, '');
});

test('a stale live export preserves a newer pinned preview', async () => {
  let clock = '2026-12-08T12:59:59Z';
  let release;
  const session = createBriefGateSession({
    nowProvider: () => clock,
    evaluateFn: async (input) => {
      if (input.nowIso === '2026-12-08T12:59:59Z') {
        await new Promise((resolve) => { release = resolve; });
      }
      const { evaluateReadiness } = await import('../../src/core/evaluate.mjs');
      return evaluateReadiness(input);
    },
  });
  makeReadyState(session);

  const pending = session.exportFreshManifest();
  clock = '2026-12-08T13:00:00Z';
  session.applyPatch({ nowOverrideIso: '2026-12-08T12:00:00Z' });
  const pinned = await session.evaluateNow();
  release();
  assert.equal((await pending).stale, true);
  assert.equal(session.state.latestManifest, pinned.manifest);
  assert.equal(pinned.manifest.evaluationClock.mode, 'manual_override');
  assert.equal(pinned.manifest.readiness.readyForHumanReview, true);
});

test('export rechecks the cutoff after the manifest is built', async () => {
  const session = createBriefGateSession({
    nowProvider: () => session.state.latestManifest
      ? '2026-12-08T13:00:00Z'
      : '2026-12-08T12:59:59Z',
  });
  makeReadyState(session);
  const outdated = await session.exportFreshManifest();
  assert.equal(outdated.stale, true);
  assert.equal(outdated.ok, false);
  assert.equal(outdated.manifestJson, null);
  assert.equal(session.state.latestManifest, null);
  assert.equal(session.state.latestManifestJson, '');
});

test('a tick at the same live instant leaves an in-flight export valid', async () => {
  let release;
  const session = createBriefGateSession({
    nowProvider: () => new Date('2026-12-08T12:59:59Z'),
    evaluateFn: async (input) => {
      if (!release) await new Promise((resolve) => { release = resolve; });
      const { evaluateReadiness } = await import('../../src/core/evaluate.mjs');
      return evaluateReadiness(input);
    },
  });
  makeReadyState(session);
  const pending = session.exportFreshManifest();
  await session.refreshLiveClock();
  release();
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.manifest.readiness.readyForHumanReview, true);
});

test('live-clock refresh and export preserve an explicit synthetic/demo clock override', async () => {
  let liveClock = new Date('2026-12-10T00:00:00.000Z'); // well after deadline
  const session = createBriefGateSession({
    nowProvider: () => liveClock,
  });
  makeReadyState(session);
  session.applyPatch({
    nowOverrideIso: '2026-12-07T14:00:00+05:30',
    isSyntheticDemo: true,
  });

  const evalRes = await session.evaluateNow({ trigger: 'demo' });
  assert.equal(evalRes.evaluation.readiness.code, READINESS_CODES.READY_FOR_HUMAN_REVIEW);
  assert.equal(evalRes.effectiveNow.mode, 'synthetic_override');

  // Live-clock tick must skip and preserve the explicit synthetic demo override
  const tickRes = await session.refreshLiveClock();
  assert.equal(tickRes.skipped, true);
  assert.equal(session.state.nowOverrideIso, '2026-12-07T14:00:00+05:30');

  // Export must also use the preserved synthetic override rather than liveClock
  const exported = await session.exportFreshManifest();
  assert.equal(exported.ok, true);
  assert.equal(exported.manifest.readiness.code, READINESS_CODES.READY_FOR_HUMAN_REVIEW);
  assert.equal(exported.manifest.deadline.evaluatedAtUtcIso, '2026-12-07T08:30:00.000Z');
});

test('version guard ignores stale async evaluations and stale async file inspections', async () => {
  let releaseFirstEval;
  let evalCallCount = 0;

  const session = createBriefGateSession({
    nowProvider: () => new Date('2026-12-07T08:30:00.000Z'),
    evaluateFn: async (input) => {
      evalCallCount += 1;
      if (evalCallCount === 1) {
        await new Promise((resolve) => {
          releaseFirstEval = resolve;
        });
      }
      const { evaluateReadiness } = await import('../../src/core/evaluate.mjs');
      return evaluateReadiness(input);
    },
  });

  makeReadyState(session);
  const firstPromise = session.evaluateNow({ trigger: 'input' });

  // User resets workbench before first async evaluation finishes
  session.reset();
  const secondResult = await session.evaluateNow({ trigger: 'reset' });
  assert.equal(secondResult.stale, false);
  assert.equal(secondResult.evaluation.readiness.code, READINESS_CODES.BLOCKED);

  // Release first (now stale) evaluation
  releaseFirstEval();
  const firstResult = await firstPromise;
  assert.equal(firstResult.stale, true);
  assert.equal(session.state.latestManifest.event.name, '');
  assert.equal(session.state.latestManifest.readiness.code, READINESS_CODES.BLOCKED);

  // Now test stale async file inspection ignored after clear/reset
  let releaseSlowFile;
  const slowSession = createBriefGateSession({
    nowProvider: () => new Date('2026-12-07T08:30:00.000Z'),
  });
  slowSession.applyPatch({
    rules: [
      { id: 'r1', expectedName: 'pitch-deck.pdf', requirePdf: true, maxBytes: 4096, required: true },
    ],
  });

  const slowFile = {
    name: 'pitch-deck.pdf',
    size: 16,
    arrayBuffer: () =>
      new Promise((resolve) => {
        releaseSlowFile = () =>
          resolve(new TextEncoder().encode('%PDF-1.4\n%%EOF\n\n').buffer);
      }),
  };

  const inspectPromise = slowSession.inspectFiles([slowFile]);
  slowSession.clearFiles(); // newer action invalidates in-flight inspection
  releaseSlowFile();

  const inspectResult = await inspectPromise;
  assert.equal(inspectResult.stale, true);
  assert.deepEqual(slowSession.state.artifactRecords, []);
});

test('exportFreshManifest discards stale export if inputs mutate while export evaluation is in flight', async () => {
  let releaseExportEval;
  const session = createBriefGateSession({
    nowProvider: () => new Date('2026-12-07T08:30:00.000Z'),
    evaluateFn: async (input) => {
      await new Promise((resolve) => {
        releaseExportEval = resolve;
      });
      const { evaluateReadiness } = await import('../../src/core/evaluate.mjs');
      return evaluateReadiness(input);
    },
  });
  makeReadyState(session);

  const exportPromise = session.exportFreshManifest();
  session.applyPatch({ eventName: 'Updated Event Name' });
  releaseExportEval();

  const exported = await exportPromise;
  assert.equal(exported.ok, false);
  assert.equal(exported.stale, true);
});

test('lowering rule maxBytes after valid upload blocks subsequent evaluation and fresh export', async () => {
  const session = createBriefGateSession({
    nowProvider: () => new Date('2026-12-07T08:30:00.000Z'),
  });
  makeReadyState(session);

  const initial = await session.evaluateNow({ trigger: 'input' });
  assert.equal(initial.evaluation.readiness.code, READINESS_CODES.READY_FOR_HUMAN_REVIEW);

  // Lower pitch-deck.pdf maxBytes below the loaded artifact's actual size
  const actualDeckSize = session.state.artifactRecords[0].sizeBytes;
  session.applyPatch({
    rules: [
      {
        id: 'r1',
        expectedName: 'pitch-deck.pdf',
        requirePdf: true,
        maxBytes: actualDeckSize - 1,
        required: true,
      },
      session.state.rules[1],
    ],
  });

  const reEval = await session.evaluateNow({ trigger: 'rule_edit' });
  assert.equal(reEval.evaluation.readiness.code, READINESS_CODES.BLOCKED);
  assert.equal(reEval.evaluation.readiness.readyForHumanReview, false);

  const exported = await session.exportFreshManifest();
  assert.equal(exported.ok, true);
  assert.equal(exported.manifest.readiness.code, READINESS_CODES.BLOCKED);
  assert.equal(exported.manifest.readiness.readyForHumanReview, false);
});

test('deferred replacement inspection clears old records, blocks READY/export while pending, and reset clears pending', async () => {
  const session = createBriefGateSession({
    nowProvider: () => new Date('2026-12-07T08:30:00.000Z'),
  });
  makeReadyState(session);

  // Verify initially Ready
  const readyBefore = await session.evaluateNow({ trigger: 'input' });
  assert.equal(readyBefore.evaluation.readiness.code, READINESS_CODES.READY_FOR_HUMAN_REVIEW);

  // Start a deferred replacement inspection
  let releaseReplacement;
  const replacementPdf = {
    name: 'pitch-deck.pdf',
    size: 16,
    arrayBuffer: () =>
      new Promise((resolve) => {
        releaseReplacement = () =>
          resolve(new TextEncoder().encode('%PDF-1.4\n%%EOF\n\n').buffer);
      }),
  };
  const notesBytes = createSyntheticNotesBytes();
  const replacementNotes = {
    name: 'architecture-notes.md',
    size: notesBytes.byteLength,
    bytes: notesBytes,
  };

  const inspectPromise = session.inspectFiles([replacementPdf, replacementNotes]);

  // Immediately while inspection is pending: old records must be cleared and pending=true
  assert.equal(session.state.inspectionPending, true);
  assert.deepEqual(session.state.artifactRecords, []);

  // Evaluation while pending must fail closed (never READY against old files)
  const evalDuringPending = await session.evaluateNow({ trigger: 'live_clock_tick' });
  assert.equal(evalDuringPending.stale, false);
  assert.equal(evalDuringPending.evaluation.readiness.code, READINESS_CODES.BLOCKED);
  assert.equal(evalDuringPending.evaluation.readiness.readyForHumanReview, false);

  // Export before inspection completes must fail closed
  const exportDuringPending = await session.exportFreshManifest();
  assert.equal(exportDuringPending.ok, false);
  assert.equal(exportDuringPending.pending, true);

  // Complete deferred replacement inspection -> pending clears and new files evaluate cleanly
  releaseReplacement();
  const inspectDone = await inspectPromise;
  assert.equal(inspectDone.stale, false);
  assert.equal(session.state.inspectionPending, false);
  assert.equal(session.state.artifactRecords.length, 2);

  const exportAfter = await session.exportFreshManifest();
  assert.equal(exportAfter.ok, true);
  assert.equal(exportAfter.manifest.readiness.code, READINESS_CODES.READY_FOR_HUMAN_REVIEW);

  // Now verify reset() and clearFiles() clear inspectionPending so it never gets stuck
  let releaseResetTest;
  const stuckFile = {
    name: 'pitch-deck.pdf',
    size: 16,
    arrayBuffer: () =>
      new Promise((resolve) => {
        releaseResetTest = () =>
          resolve(new TextEncoder().encode('%PDF-1.4\n%%EOF\n\n').buffer);
      }),
  };

  const pendingForReset = session.inspectFiles([stuckFile]);
  assert.equal(session.state.inspectionPending, true);
  session.reset();
  assert.equal(session.state.inspectionPending, false);
  assert.deepEqual(session.state.artifactRecords, []);

  releaseResetTest();
  const staleAfterReset = await pendingForReset;
  assert.equal(staleAfterReset.stale, true);
  assert.equal(session.state.inspectionPending, false);

  // Also test clearFiles() during pending inspection
  let releaseClearTest;
  const stuckFile2 = {
    name: 'pitch-deck.pdf',
    size: 16,
    arrayBuffer: () =>
      new Promise((resolve) => {
        releaseClearTest = () =>
          resolve(new TextEncoder().encode('%PDF-1.4\n%%EOF\n\n').buffer);
      }),
  };
  const pendingForClear = session.inspectFiles([stuckFile2]);
  assert.equal(session.state.inspectionPending, true);
  session.clearFiles();
  assert.equal(session.state.inspectionPending, false);
  releaseClearTest();
  const staleAfterClear = await pendingForClear;
  assert.equal(staleAfterClear.stale, true);
  assert.equal(session.state.inspectionPending, false);
});

test('one unreadable file keeps the other inspection results and clears pending readiness', async () => {
  const session = createBriefGateSession({ nowProvider: () => new Date('2026-12-07T08:30:00Z') });
  makeReadyState(session);
  const notes = createSyntheticNotesBytes();
  const result = await session.inspectFiles([
    { name: 'architecture-notes.md', size: notes.byteLength, bytes: notes },
    { name: 'pitch-deck.pdf', size: 16, arrayBuffer: async () => { throw new Error('file changed'); } },
  ]);
  assert.equal(result.stale, false);
  assert.equal(session.state.inspectionPending, false);
  assert.equal(result.records.length, 2);
  assert.equal(result.records[0].status, 'valid');
  assert.equal(result.records[1].code, 'UNREADABLE_FILE');
  const evaluated = await session.evaluateNow();
  assert.equal(evaluated.pending, false);
  assert.equal(evaluated.manifest.readiness.code, READINESS_CODES.BLOCKED);
  assert.match(evaluated.manifest.readiness.blockers.join(' '), /could not be read/i);
  assert.doesNotMatch(evaluated.manifest.readiness.blockers.join(' '), /inspection is in progress/i);
});

test('leaving a synthetic demo restores the live deadline check', async () => {
  const session = createBriefGateSession({ nowProvider: () => new Date('2026-12-14T08:30:00Z') });
  makeReadyState(session);
  session.applyPatch({ activeDemoId: 'corrected-valid-submission', isSyntheticDemo: true, nowOverrideIso: '2026-12-07T08:30:00Z' });
  assert.equal((await session.evaluateNow()).manifest.readiness.code, READINESS_CODES.READY_FOR_HUMAN_REVIEW);
  session.applyPatch({ eventName: 'Custom event' });
  session.exitSyntheticDemo();
  const result = await session.exportFreshManifest();
  assert.equal(result.effectiveNow.mode, 'live_clock');
  assert.equal(result.manifest.deadline.status, 'passed');
  assert.equal(result.manifest.readiness.code, READINESS_CODES.BLOCKED);
  assert.equal(session.state.nowOverrideIso, '');
});

test('an explicitly edited clock survives leaving the demo and is disclosed on export', async () => {
  const session = createBriefGateSession({ nowProvider: () => new Date('2026-12-14T08:30:00Z') });
  makeReadyState(session);
  session.applyPatch({ activeDemoId: 'demo', isSyntheticDemo: true, nowOverrideIso: '2026-12-07T08:30:00Z' });
  session.applyPatch({ nowOverrideIso: '2026-12-07T09:00:00Z' });
  session.exitSyntheticDemo({ preserveClockOverride: true });
  const result = await session.exportFreshManifest();
  assert.equal(result.effectiveNow.mode, 'manual_override');
  assert.equal(result.manifest.evaluationClock.mode, 'manual_override');
  assert.equal(result.manifest.evaluationClock.pinnedIso, '2026-12-07T09:00:00Z');
  assert.equal(result.manifest.evaluationClock.isSyntheticDemo, false);
  assert.match(result.manifest.readiness.warnings.join(' '), /pinned evaluation time/i);
  session.exitSyntheticDemo();
  assert.equal(session.state.nowOverrideIso, '2026-12-07T09:00:00Z');
});

test('synthetic exports disclose the pinned clock while live exports disclose the live clock', async () => {
  const session = createBriefGateSession({ nowProvider: () => new Date('2026-12-07T08:30:00Z') });
  makeReadyState(session);
  const live = await session.exportFreshManifest();
  assert.deepEqual(live.manifest.evaluationClock, { mode: 'live_clock', pinnedIso: null, isSyntheticDemo: false });
  assert.doesNotMatch(live.manifest.readiness.warnings.join(' '), /pinned evaluation time/i);
  session.applyPatch({ isSyntheticDemo: true, nowOverrideIso: '2026-12-07T09:00:00Z' });
  const synthetic = await session.exportFreshManifest();
  assert.equal(synthetic.manifest.evaluationClock.mode, 'synthetic_override');
  assert.equal(synthetic.manifest.evaluationClock.isSyntheticDemo, true);
});

test('leaving demo mode preserves an in-flight file inspection', async () => {
  const session = createBriefGateSession();
  session.applyPatch({ activeDemoId: 'demo', isSyntheticDemo: true, nowOverrideIso: '2026-12-07T09:00:00Z' });
  const bytes = createSyntheticValidPdfBytes();
  let releaseRead;
  const inspecting = session.inspectFiles([{ name: 'pitch-deck.pdf', size: bytes.length, arrayBuffer: () => new Promise(resolve => { releaseRead = () => resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); }) }]);
  session.exitSyntheticDemo();
  assert.equal(session.state.inspectionPending, true);
  releaseRead();
  const result = await inspecting;
  assert.equal(result.stale, false);
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].status, 'valid');
});


test('leaving demo mode discards an export evaluated against the old pinned clock', async () => {
  let release;
  const session = createBriefGateSession({
    evaluateFn: async input => {
      await new Promise(resolve => { release = resolve; });
      const { evaluateReadiness } = await import('../../src/core/evaluate.mjs');
      return evaluateReadiness(input);
    },
  });
  makeReadyState(session);
  session.applyPatch({ activeDemoId: 'demo', isSyntheticDemo: true, nowOverrideIso: '2026-12-07T09:00:00Z' });
  const exporting = session.exportFreshManifest();
  session.exitSyntheticDemo();
  release();
  const result = await exporting;
  assert.equal(result.stale, true);
  assert.equal(result.ok, false);
  assert.equal(session.state.latestManifest, null);
});
