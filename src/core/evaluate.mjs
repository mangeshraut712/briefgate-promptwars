/**
 * Overall submission readiness evaluation combining event, stage semantics,
 * explicit-offset deadline, source evidence, HTTPS URLs, and artifact checks.
 * Pure ES module with zero DOM dependencies.
 */

import { compareDeadline, resolveStage } from './time.mjs';
import { validateHttpsUrl, validateSourceEvidence } from './urls.mjs';
import {
  DEFAULT_MAX_AGGREGATE_BYTES,
  evaluateArtifacts,
  inspectArtifactFile,
  normalizeArtifactRules,
} from './artifacts.mjs';

export const READINESS_CODES = Object.freeze({
  BLOCKED: 'BLOCKED',
  STAGE_READY_NOT_SUBMISSION: 'STAGE_READY_NOT_SUBMISSION',
  READY_FOR_HUMAN_REVIEW: 'READY_FOR_HUMAN_REVIEW',
});

export const READINESS_LABELS = Object.freeze({
  [READINESS_CODES.BLOCKED]: 'Blocked — fix required issues',
  [READINESS_CODES.STAGE_READY_NOT_SUBMISSION]:
    'Stage ready for review (not submission)',
  [READINESS_CODES.READY_FOR_HUMAN_REVIEW]: 'Ready for human review',
});

export const RECEIPT_NOTICE =
  'Only an actual organizer receipt can establish submission.';

/**
 * Evaluates full readiness from pre-inspected artifact records or raw file-like objects.
 * @param {{
 *   eventName?: string,
 *   stage?: string,
 *   deadlineIso?: string,
 *   nowIso?: string | number | Date | null,
 *   sourceUrl?: string,
 *   sourceQuote?: string,
 *   repoUrl?: string,
 *   demoUrl?: string,
 *   rules?: Array<object>,
 *   artifactRecords?: Array<object>,
 *   files?: Array<object>,
 *   maxAggregateBytes?: number
 * }} input
 */
export async function evaluateReadiness(input = {}) {
  const eventName = typeof input.eventName === 'string' ? input.eventName.trim() : '';
  const stageRes = resolveStage(input.stage ?? '');
  const deadlineRes = compareDeadline(input.deadlineIso ?? '', input.nowIso);
  const evidenceRes = validateSourceEvidence({
    sourceUrl: input.sourceUrl ?? '',
    sourceQuote: input.sourceQuote ?? '',
  });
  const repoUrlRes = validateHttpsUrl(input.repoUrl ?? '', {
    label: 'Public repository URL',
    required: true,
  });
  const demoUrlRes = validateHttpsUrl(input.demoUrl ?? '', {
    label: 'Demo URL',
    required: false,
  });

  const maxAggregateBytes =
    input.maxAggregateBytes ?? DEFAULT_MAX_AGGREGATE_BYTES;
  const rulesRes = normalizeArtifactRules(input.rules ?? []);
  const ruleMap = new Map(rulesRes.rules.map((r) => [r.expectedName, r]));

  let artifactRecords = Array.isArray(input.artifactRecords)
    ? input.artifactRecords
    : null;

  if (!artifactRecords) {
    const files = Array.isArray(input.files) ? input.files : [];
    artifactRecords = [];
    let runningBytes = 0;
    for (const fileLike of files) {
      const matchedRule = ruleMap.get(fileLike?.name) ?? null;
      const inspected = await inspectArtifactFile(fileLike, matchedRule, {
        currentAggregateBytes: runningBytes,
        maxAggregateBytes,
      });
      if (inspected.status === 'valid') {
        runningBytes += inspected.sizeBytes;
      }
      artifactRecords.push(inspected);
    }
  }

  const artifactsRes = evaluateArtifacts(rulesRes.rules, artifactRecords, {
    maxAggregateBytes,
  });

  const blockers = [];
  const warnings = [];

  if (!eventName) {
    blockers.push('Event name is required.');
  }

  if (!stageRes.ok) {
    blockers.push(stageRes.error);
  }

  if (!deadlineRes.ok) {
    blockers.push(deadlineRes.error);
  } else if (deadlineRes.status === 'passed') {
    blockers.push(
      `Stage deadline has already passed (${deadlineRes.summary}).`
    );
  } else if (deadlineRes.status === 'at_boundary') {
    blockers.push(
      'Evaluation timestamp is exactly at the deadline boundary (0ms remaining); treat cutoff as closed.'
    );
  }

  if (!evidenceRes.ok) {
    blockers.push(...evidenceRes.errors);
  }

  if (!repoUrlRes.ok) {
    blockers.push(repoUrlRes.error);
  }

  if (!demoUrlRes.ok) {
    blockers.push(demoUrlRes.error);
  } else if (demoUrlRes.empty) {
    warnings.push(
      'Demo HTTPS URL is blank; add one if the organizer form requires a live demo link.'
    );
  }

  if (rulesRes.errors.length > 0) {
    blockers.push(...rulesRes.errors);
  }
  blockers.push(...artifactsRes.blockers);
  warnings.push(...artifactsRes.warnings);

  const isSubmissionStage = Boolean(
    stageRes.ok && stageRes.stage.grantsSubmissionReadiness
  );

  if (stageRes.ok && !isSubmissionStage) {
    warnings.push(
      `Stage "${stageRes.stage.label}" never establishes submission readiness.`
    );
  }

  let code;
  if (blockers.length > 0) {
    code = READINESS_CODES.BLOCKED;
  } else if (isSubmissionStage) {
    code = READINESS_CODES.READY_FOR_HUMAN_REVIEW;
  } else {
    code = READINESS_CODES.STAGE_READY_NOT_SUBMISSION;
  }

  return {
    eventName,
    stage: stageRes.stage,
    stageError: stageRes.ok ? null : stageRes.error,
    deadline: deadlineRes,
    evidence: evidenceRes,
    links: {
      repository: repoUrlRes,
      demo: demoUrlRes,
    },
    artifacts: artifactsRes,
    readiness: {
      code,
      label: READINESS_LABELS[code],
      readyForHumanReview: code === READINESS_CODES.READY_FOR_HUMAN_REVIEW,
      claimsSubmissionReadiness:
        code === READINESS_CODES.READY_FOR_HUMAN_REVIEW,
      isSubmitted: false,
      receiptNote: RECEIPT_NOTICE,
      blockers,
      warnings,
    },
  };
}
