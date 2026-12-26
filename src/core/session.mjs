/**
 * Pure, DOM-free session state coordinator with:
 * - Version guards preventing stale async evaluations or file inspections from
 *   overwriting newer inputs, resets, or demo loads.
 * - Inspection pending tracking that clears old records immediately and fails closed
 *   (blocks READY and manifest export) until replacement inspection finishes.
 * - Live-clock evaluation and fresh re-evaluation before manifest export.
 * - Explicit preservation of manual or labeled synthetic/demo clock overrides.
 */

import {
  DEFAULT_MAX_AGGREGATE_BYTES,
  inspectArtifactFile,
} from './artifacts.mjs';
import {
  READINESS_CODES,
  READINESS_LABELS,
  evaluateReadiness,
} from './evaluate.mjs';
import { buildManifest, serializeManifest } from './manifest.mjs';
import { compareDeadline } from './time.mjs';

export function createDefaultRules() {
  return [
    {
      id: 'rule-deck',
      expectedName: 'pitch-deck.pdf',
      requirePdf: true,
      maxBytes: 2 * 1024 * 1024,
      required: true,
    },
    {
      id: 'rule-notes',
      expectedName: 'architecture-notes.md',
      requirePdf: false,
      maxBytes: 256 * 1024,
      required: true,
    },
  ];
}

/**
 * Creates a versioned BriefGate workbench session.
 * @param {{
 *   evaluateFn?: typeof evaluateReadiness,
 *   inspectFileFn?: typeof inspectArtifactFile,
 *   nowProvider?: () => Date | number | string,
 *   maxAggregateBytes?: number
 * }} [options]
 */
export function createBriefGateSession({
  evaluateFn = evaluateReadiness,
  inspectFileFn = inspectArtifactFile,
  nowProvider = () => new Date(),
  maxAggregateBytes = DEFAULT_MAX_AGGREGATE_BYTES,
} = {}) {
  const state = {
    evaluationVersion: 0,
    inspectionVersion: 0,
    inspectionPending: false,
    activeDemoId: null,
    isSyntheticDemo: false,
    eventName: '',
    stage: 'submission',
    deadlineIso: '',
    nowOverrideIso: '',
    sourceUrl: '',
    sourceQuote: '',
    repoUrl: '',
    demoUrl: '',
    rules: createDefaultRules(),
    artifactRecords: [],
    latestEvaluation: null,
    latestManifest: null,
    latestManifestJson: '',
  };

  function getEffectiveNowInput() {
    const override =
      typeof state.nowOverrideIso === 'string' ? state.nowOverrideIso.trim() : '';
    if (override) {
      return {
        nowInput: override,
        mode: state.isSyntheticDemo ? 'synthetic_override' : 'manual_override',
        hasOverride: true,
      };
    }
    return {
      nowInput: nowProvider(),
      mode: 'live_clock',
      hasOverride: false,
    };
  }

  function currentNowIso() {
    const raw = nowProvider();
    if (raw instanceof Date) return raw.toISOString();
    if (typeof raw === 'number') return new Date(raw).toISOString();
    if (typeof raw === 'string') return raw;
    return new Date().toISOString();
  }

  function liveCutoffChanged(evaluation, effectiveNow, nowIso) {
    const { deadline } = evaluation;
    if (effectiveNow.hasOverride || !deadline.ok) return false;
    const current = compareDeadline(deadline.parsedDeadline.raw, nowIso);
    return !current.ok || current.isOpen !== deadline.isOpen;
  }

  function discardStalePreview(nowIso, discardedManifest = null) {
    const cached = state.latestManifest;
    if (!cached) return;
    if (cached !== discardedManifest) {
      // Only recheck live previews that reported an open deadline. A newer
      // closed result already reflects the cutoff and must remain visible.
      if (cached.evaluationClock.mode !== 'live_clock' || cached.deadline.status !== 'open') return;
      const current = compareDeadline(cached.deadline.raw, nowIso);
      if (current.ok && current.isOpen) return;
    }
    state.latestEvaluation = null;
    state.latestManifest = null;
    state.latestManifestJson = '';
  }

  function applyPatch(patch = {}, { bumpInspection = false } = {}) {
    state.evaluationVersion += 1;
    if (
      bumpInspection ||
      'rules' in patch ||
      'artifactRecords' in patch ||
      'activeDemoId' in patch
    ) {
      state.inspectionVersion += 1;
      state.inspectionPending = false;
    }
    Object.assign(state, patch);
  }

  /** Leave demo mode; only an explicit edit of the clock retains its override. */
  function exitSyntheticDemo({ preserveClockOverride = false } = {}) {
    if (!state.isSyntheticDemo && state.activeDemoId === null) return false;
    const clearClock = state.isSyntheticDemo && !preserveClockOverride;
    // Clock/provenance edits do not change the files being inspected.
    bumpEvaluationVersion();
    state.activeDemoId = null;
    state.isSyntheticDemo = false;
    if (clearClock) state.nowOverrideIso = '';
    return true;
  }

  function bumpEvaluationVersion() {
    state.evaluationVersion += 1;
    return state.evaluationVersion;
  }

  function bumpInspectionVersion() {
    state.inspectionVersion += 1;
    state.evaluationVersion += 1;
    state.inspectionPending = false;
    return state.inspectionVersion;
  }

  function clearFiles() {
    bumpInspectionVersion();
    state.artifactRecords = [];
    state.latestEvaluation = null;
    state.latestManifest = null;
    state.latestManifestJson = '';
  }

  function reset() {
    bumpInspectionVersion();
    state.activeDemoId = null;
    state.isSyntheticDemo = false;
    state.eventName = '';
    state.stage = 'submission';
    state.deadlineIso = '';
    state.nowOverrideIso = '';
    state.sourceUrl = '';
    state.sourceQuote = '';
    state.repoUrl = '';
    state.demoUrl = '';
    state.rules = createDefaultRules();
    state.artifactRecords = [];
    state.latestEvaluation = null;
    state.latestManifest = null;
    state.latestManifestJson = '';
  }

  async function inspectFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) {
      return { stale: false, empty: true, records: state.artifactRecords };
    }

    const token = bumpInspectionVersion();
    // Fail closed immediately: clear prior records and mark pending before any async read.
    state.artifactRecords = [];
    state.inspectionPending = true;
    state.latestEvaluation = null;
    state.latestManifest = null;
    state.latestManifestJson = '';

    const rulesSnapshot = state.rules.map((r) => ({ ...r }));
    const ruleMap = new Map(rulesSnapshot.map((r) => [r.expectedName, r]));

    let runningBytes = 0;
    const inspected = [];

    try {
      for (const file of files) {
        if (token !== state.inspectionVersion) {
          return { stale: true, empty: false, records: null };
        }
        const matchedRule = ruleMap.get(file.name) ?? null;
        const record = await inspectFileFn(file, matchedRule, {
          currentAggregateBytes: runningBytes,
          maxAggregateBytes,
        });
        if (token !== state.inspectionVersion) {
          return { stale: true, empty: false, records: null };
        }
        if (record.status === 'valid') {
          runningBytes += record.sizeBytes;
        }
        inspected.push(record);
      }

      if (token !== state.inspectionVersion) {
        return { stale: true, empty: false, records: null };
      }

      state.artifactRecords = inspected;
      state.inspectionPending = false;
      state.evaluationVersion += 1;
      return { stale: false, empty: false, records: inspected };
    } finally {
      if (token === state.inspectionVersion) {
        state.inspectionPending = false;
      }
    }
  }

  async function evaluateNow({ trigger = 'input' } = {}) {
    const evalToken = state.evaluationVersion;
    const previous = state.latestEvaluation;
    const inspectToken = state.inspectionVersion;
    const wasPending = state.inspectionPending;
    const effectiveNow = getEffectiveNowInput();
    const isSyntheticDemo = state.isSyntheticDemo;

    const snapshot = {
      eventName: state.eventName,
      stage: state.stage,
      deadlineIso: state.deadlineIso,
      nowIso: effectiveNow.nowInput,
      sourceUrl: state.sourceUrl,
      sourceQuote: state.sourceQuote,
      repoUrl: state.repoUrl,
      demoUrl: state.demoUrl,
      rules: state.rules.map((r) => ({ ...r })),
      artifactRecords: state.artifactRecords.map((r) => ({ ...r })),
      maxAggregateBytes,
    };

    const evaluation = await evaluateFn(snapshot);
    const generatedAtIso = currentNowIso();

    // A refresh at the same instant does not supersede an in-flight export.
    const newerCheck =
      previous !== state.latestEvaluation &&
      state.latestEvaluation?.deadline.evaluatedAtMs > evaluation.deadline.evaluatedAtMs;
    if (
      evalToken !== state.evaluationVersion ||
      inspectToken !== state.inspectionVersion ||
      newerCheck ||
      liveCutoffChanged(evaluation, effectiveNow, generatedAtIso)
    ) {
      discardStalePreview(generatedAtIso);
      return {
        stale: true,
        pending: state.inspectionPending,
        trigger,
        effectiveNow,
        evaluation: null,
        manifest: null,
        manifestJson: null,
      };
    }

    if (wasPending || state.inspectionPending) {
      const pendingMsg =
        'Artifact inspection is in progress; readiness cannot be granted until local inspection completes.';
      const blockers = evaluation.readiness.blockers.includes(pendingMsg)
        ? evaluation.readiness.blockers
        : [pendingMsg, ...evaluation.readiness.blockers];
      evaluation.inspectionPending = true;
      evaluation.readiness = {
        ...evaluation.readiness,
        code: READINESS_CODES.BLOCKED,
        label: READINESS_LABELS[READINESS_CODES.BLOCKED],
        readyForHumanReview: false,
        claimsSubmissionReadiness: false,
        isSubmitted: false,
        blockers,
      };
    } else {
      evaluation.inspectionPending = false;
    }

    if (effectiveNow.hasOverride) {
      const warning = `Pinned evaluation time: ${effectiveNow.nowInput}. Use the live clock to check the current deadline.`;
      evaluation.readiness = {
        ...evaluation.readiness,
        warnings: [...evaluation.readiness.warnings, warning],
      };
    }

    const manifest = buildManifest(evaluation, {
      generatedAtIso,
      clock: {
        mode: effectiveNow.mode,
        pinnedIso: effectiveNow.hasOverride ? effectiveNow.nowInput : null,
        isSyntheticDemo,
      },
    });
    const manifestJson = serializeManifest(manifest);

    state.latestEvaluation = evaluation;
    state.latestManifest = manifest;
    state.latestManifestJson = manifestJson;

    return {
      stale: false,
      pending: evaluation.inspectionPending,
      trigger,
      effectiveNow,
      evaluation,
      manifest,
      manifestJson,
    };
  }

  async function refreshLiveClock({ trigger = 'live_clock_tick' } = {}) {
    const effectiveNow = getEffectiveNowInput();
    if (effectiveNow.hasOverride) {
      return {
        skipped: true,
        reason: 'Explicit clock override active; preserving override timestamp.',
        effectiveNow,
        stale: false,
        pending: state.inspectionPending,
        evaluation: state.latestEvaluation,
        manifest: state.latestManifest,
        manifestJson: state.latestManifestJson,
      };
    }
    const result = await evaluateNow({ trigger });
    return {
      skipped: false,
      ...result,
    };
  }

  async function exportFreshManifest() {
    if (state.inspectionPending) {
      return {
        ok: false,
        pending: true,
        stale: false,
        reason:
          'Artifact inspection is still in progress; wait for local file inspection to finish before exporting.',
        evaluation: null,
        manifest: null,
        manifestJson: null,
        effectiveNow: getEffectiveNowInput(),
      };
    }

    const exportVersion = state.evaluationVersion;
    const result = await evaluateNow({ trigger: 'export' });
    const checkedAtIso = currentNowIso();
    const stale =
      result.stale ||
      exportVersion !== state.evaluationVersion ||
      liveCutoffChanged(result.evaluation, result.effectiveNow, checkedAtIso);
    if (stale) discardStalePreview(checkedAtIso, result.manifest);
    if (stale || state.inspectionPending || result.pending) {
      return {
        ok: false,
        pending: Boolean(state.inspectionPending || result.pending),
        stale,
        reason:
          state.inspectionPending || result.pending
            ? 'Artifact inspection is still in progress; wait for local file inspection to finish before exporting.'
            : 'Inputs or the deadline check changed during export. Please export again.',
        evaluation: null,
        manifest: null,
        manifestJson: null,
        effectiveNow: result.effectiveNow,
      };
    }

    return {
      ok: true,
      pending: false,
      stale: false,
      evaluation: result.evaluation,
      manifest: result.manifest,
      manifestJson: result.manifestJson,
      effectiveNow: result.effectiveNow,
    };
  }

  return {
    state,
    getEffectiveNowInput,
    applyPatch,
    exitSyntheticDemo,
    bumpEvaluationVersion,
    bumpInspectionVersion,
    clearFiles,
    reset,
    inspectFiles,
    evaluateNow,
    refreshLiveClock,
    exportFreshManifest,
  };
}
