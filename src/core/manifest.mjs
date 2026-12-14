/**
 * JSON review manifest builder and serializer.
 * Exports event, stage, explicit deadline, source evidence, URL validation notes,
 * artifact metadata (name, byte size, SHA-256), and validation findings.
 * Strictly excludes file bytes and never claims "Submitted".
 */

import { PDF_MAGIC_LIMITATION } from './artifacts.mjs';
import { RECEIPT_NOTICE } from './evaluate.mjs';
import { parseExplicitOffsetIso } from './time.mjs';

export const MANIFEST_SCHEMA_VERSION = 'briefgate.manifest.v1';

/**
 * Sanitizes an artifact record so no raw byte buffers or binary payloads can leak into manifests.
 * @param {object} record
 */
function sanitizeArtifactRecord(record) {
  return {
    name: String(record.name ?? ''),
    sizeBytes: Number(record.sizeBytes ?? 0),
    sha256: typeof record.sha256 === 'string' ? record.sha256 : null,
    ruleId: record.ruleId ?? null,
    requirePdf: Boolean(record.requirePdf),
    pdfMagicValid:
      record.pdfMagicValid === null || record.pdfMagicValid === undefined
        ? null
        : Boolean(record.pdfMagicValid),
    pdfCheckScope: record.pdfCheckScope ?? null,
    status: String(record.status ?? 'unknown'),
    code: String(record.code ?? 'UNKNOWN'),
    errors: Array.isArray(record.errors) ? record.errors.map(String) : [],
  };
}

/**
 * Builds a structured JSON manifest from an `evaluateReadiness` result.
 * @param {Awaited<ReturnType<import('./evaluate.mjs').evaluateReadiness>>} evaluation
 * @param {{ generatedAtIso?: string, clock?: { mode: string, pinnedIso: string | null, isSyntheticDemo: boolean } }} [options]
 */
export function buildManifest(evaluation, { generatedAtIso, clock } = {}) {
  let generatedAt;
  if (generatedAtIso) {
    const parsed = parseExplicitOffsetIso(generatedAtIso);
    generatedAt = parsed.ok ? parsed.utcIso : new Date().toISOString();
  } else {
    generatedAt = new Date().toISOString();
  }

  const deadline = evaluation.deadline;
  const parsedDeadline = deadline?.parsedDeadline ?? null;

  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    generatedAt,
    ...(clock ? { evaluationClock: {
      mode: clock.mode,
      pinnedIso: clock.pinnedIso ?? null,
      isSyntheticDemo: Boolean(clock.isSyntheticDemo),
    } } : {}),
    disclaimer:
      'Local-first pre-submission review manifest. No file bytes are included. ' +
      RECEIPT_NOTICE,
    pdfMagicLimitation: PDF_MAGIC_LIMITATION,
    event: {
      name: evaluation.eventName,
      stage: evaluation.stage?.id ?? null,
      stageLabel: evaluation.stage?.label ?? null,
      grantsSubmissionReadiness: Boolean(
        evaluation.stage?.grantsSubmissionReadiness
      ),
    },
    deadline: {
      raw: parsedDeadline?.raw ?? null,
      utcIso: parsedDeadline?.utcIso ?? null,
      offset: parsedDeadline?.offset ?? null,
      status: deadline?.status ?? 'invalid_deadline',
      evaluatedAtUtcIso: deadline?.evaluatedAtUtcIso ?? null,
      deltaMs: deadline?.deltaMs ?? null,
      error: deadline?.ok ? null : deadline?.error ?? null,
    },
    sourceEvidence: {
      enteredByUser: true,
      sourceVerifiedAgainstRemote: false,
      sourceUrl: evaluation.evidence?.sourceUrl ?? '',
      sourceQuote: evaluation.evidence?.sourceQuote ?? '',
      valid: Boolean(evaluation.evidence?.ok),
      errors: evaluation.evidence?.errors ?? [],
    },
    links: {
      repository: {
        url: evaluation.links?.repository?.normalized || evaluation.links?.repository?.raw || '',
        syntaxValid: Boolean(evaluation.links?.repository?.ok),
        reachabilityVerified: false,
        organizerAcceptanceVerified: false,
        error: evaluation.links?.repository?.ok
          ? null
          : evaluation.links?.repository?.error ?? null,
      },
      demo: {
        url: evaluation.links?.demo?.normalized || evaluation.links?.demo?.raw || '',
        empty: Boolean(evaluation.links?.demo?.empty),
        syntaxValid: Boolean(evaluation.links?.demo?.ok),
        reachabilityVerified: false,
        organizerAcceptanceVerified: false,
        error: evaluation.links?.demo?.ok
          ? null
          : evaluation.links?.demo?.error ?? null,
      },
    },
    artifactRules: (evaluation.artifacts?.rules ?? []).map((rule) => ({
      id: rule.id,
      expectedName: rule.expectedName,
      requirePdf: Boolean(rule.requirePdf),
      maxBytes: rule.maxBytes,
      required: Boolean(rule.required),
    })),
    artifacts: (evaluation.artifacts?.records ?? []).map(sanitizeArtifactRecord),
    readiness: {
      code: evaluation.readiness.code,
      label: evaluation.readiness.label,
      readyForHumanReview: evaluation.readiness.readyForHumanReview,
      claimsSubmissionReadiness: evaluation.readiness.claimsSubmissionReadiness,
      isSubmitted: false,
      receiptNote: RECEIPT_NOTICE,
      blockers: [...evaluation.readiness.blockers],
      warnings: [...evaluation.readiness.warnings],
    },
  };
}

/**
 * Serializes a manifest to formatted JSON.
 * @param {ReturnType<typeof buildManifest>} manifest
 * @returns {string}
 */
export function serializeManifest(manifest) {
  return JSON.stringify(manifest, null, 2);
}
