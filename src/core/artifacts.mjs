/**
 * Pure artifact validation, pre-read size bounds, safe filename checks,
 * PDF magic header inspection, and WebCrypto SHA-256 hashing.
 * Never persists, uploads, or returns raw file bytes in evaluation outputs.
 */

export const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB
export const DEFAULT_MAX_AGGREGATE_BYTES = 25 * 1024 * 1024; // 25 MiB

// %PDF-
export const PDF_MAGIC_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
export const PDF_MAGIC_LIMITATION =
  'PDF header (%PDF-) check is a file-type sniff only, not proof of a valid, readable, or safe PDF.';

const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

/**
 * Validates that a filename is a safe single-segment basename (no traversal or control chars).
 * @param {string} name
 */
export function validateSafeFilename(name) {
  if (typeof name !== 'string' || name.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_FILENAME',
      error: 'Filename must be a non-empty string.',
    };
  }

  if (name.trim() !== name) {
    return {
      ok: false,
      code: 'UNSAFE_FILENAME_WHITESPACE',
      error: 'Filename must not have leading or trailing whitespace.',
    };
  }

  if (name.length > 255) {
    return {
      ok: false,
      code: 'FILENAME_TOO_LONG',
      error: 'Filename must be 255 characters or fewer.',
    };
  }

  if (name === '.' || name === '..') {
    return {
      ok: false,
      code: 'UNSAFE_FILENAME_DOT',
      error: 'Filename cannot be "." or "..".',
    };
  }

  if (name.includes('/') || name.includes('\\') || name.includes(':')) {
    return {
      ok: false,
      code: 'UNSAFE_FILENAME_PATH',
      error: 'Filename must be a basename without path separators or colons.',
    };
  }

  if (CONTROL_CHARS_RE.test(name)) {
    return {
      ok: false,
      code: 'UNSAFE_FILENAME_CONTROL',
      error: 'Filename must not contain control characters.',
    };
  }

  return { ok: true, name };
}

/**
 * Normalizes and validates an array of configurable artifact rules.
 * @param {Array<{ id?: string, expectedName: string, requirePdf?: boolean, maxBytes?: number, required?: boolean }>} rules
 */
export function normalizeArtifactRules(rules) {
  if (!Array.isArray(rules)) {
    return { ok: false, errors: ['Artifact rules must be an array.'], rules: [] };
  }

  const normalized = [];
  const seenNames = new Set();
  const errors = [];

  for (let i = 0; i < rules.length; i += 1) {
    const raw = rules[i] ?? {};
    const nameCheck = validateSafeFilename(raw.expectedName);
    if (!nameCheck.ok) {
      errors.push(`Rule #${i + 1}: ${nameCheck.error}`);
      continue;
    }

    if (seenNames.has(nameCheck.name)) {
      errors.push(`Duplicate artifact rule for "${nameCheck.name}".`);
      continue;
    }
    seenNames.add(nameCheck.name);

    const maxBytes =
      raw.maxBytes === undefined ? DEFAULT_MAX_FILE_BYTES : Number(raw.maxBytes);
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > 100 * 1024 * 1024) {
      errors.push(
        `Rule "${nameCheck.name}": maxBytes must be a positive integer <= 104857600.`
      );
      continue;
    }

    normalized.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `rule-${i + 1}`,
      expectedName: nameCheck.name,
      requirePdf: Boolean(raw.requirePdf),
      maxBytes,
      required: raw.required === undefined ? true : Boolean(raw.required),
    });
  }

  return { ok: errors.length === 0, errors, rules: normalized };
}

/**
 * Checks whether byte buffer begins with the 5-byte `%PDF-` signature.
 * @param {Uint8Array | ArrayBuffer} data
 * @returns {boolean}
 */
export function hasPdfMagic(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength < PDF_MAGIC_BYTES.byteLength) {
    return false;
  }
  for (let i = 0; i < PDF_MAGIC_BYTES.byteLength; i += 1) {
    if (bytes[i] !== PDF_MAGIC_BYTES[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Computes lowercase SHA-256 hex digest using WebCrypto (`crypto.subtle`).
 * @param {Uint8Array | ArrayBuffer} data
 * @returns {Promise<string>}
 */
export async function sha256Hex(data) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto subtle.digest is unavailable in this environment.');
  }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const digestBuffer = await subtle.digest('SHA-256', bytes);
  const digestBytes = new Uint8Array(digestBuffer);
  let hex = '';
  for (let i = 0; i < digestBytes.length; i += 1) {
    hex += digestBytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Validates file name and size limits BEFORE reading any file contents into memory.
 * @param {{ name: string, size: number }} fileMeta
 * @param {{ maxBytes?: number }} [rule]
 * @param {number} [currentAggregateBytes]
 * @param {number} [maxAggregateBytes]
 */
export function checkFileBoundsBeforeRead(
  fileMeta,
  rule = null,
  currentAggregateBytes = 0,
  maxAggregateBytes = DEFAULT_MAX_AGGREGATE_BYTES
) {
  const nameCheck = validateSafeFilename(fileMeta?.name);
  if (!nameCheck.ok) {
    return { ok: false, code: nameCheck.code, error: nameCheck.error };
  }

  const size = fileMeta?.size;
  if (!Number.isSafeInteger(size) || size < 0) {
    return {
      ok: false,
      code: 'INVALID_FILE_SIZE',
      error: `File "${nameCheck.name}" has an invalid byte size.`,
    };
  }

  if (size === 0) {
    return {
      ok: false,
      code: 'EMPTY_FILE',
      error: `File "${nameCheck.name}" is empty (0 bytes).`,
    };
  }

  const perFileLimit = rule?.maxBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (size > perFileLimit) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      error: `File "${nameCheck.name}" is ${size} bytes, exceeding the ${perFileLimit}-byte limit.`,
    };
  }

  if (currentAggregateBytes + size > maxAggregateBytes) {
    return {
      ok: false,
      code: 'AGGREGATE_LIMIT_EXCEEDED',
      error: `Loading "${nameCheck.name}" (${size} bytes) exceeds the ${maxAggregateBytes}-byte aggregate memory budget.`,
    };
  }

  return { ok: true, name: nameCheck.name, size };
}

/**
 * Inspects an in-memory or browser File artifact against an optional matched rule.
 * Enforces bounds before reading bytes and never returns raw bytes.
 * @param {{ name: string, size: number, arrayBuffer?: () => Promise<ArrayBuffer>, bytes?: Uint8Array }} fileLike
 * @param {{ id: string, expectedName: string, requirePdf: boolean, maxBytes: number, required: boolean } | null} rule
 * @param {{ currentAggregateBytes?: number, maxAggregateBytes?: number }} [options]
 */
export async function inspectArtifactFile(
  fileLike,
  rule = null,
  {
    currentAggregateBytes = 0,
    maxAggregateBytes = DEFAULT_MAX_AGGREGATE_BYTES,
  } = {}
) {
  const preCheck = checkFileBoundsBeforeRead(
    fileLike,
    rule,
    currentAggregateBytes,
    maxAggregateBytes
  );

  if (!preCheck.ok) {
    return {
      name: typeof fileLike?.name === 'string' ? fileLike.name : '',
      sizeBytes: Number.isSafeInteger(fileLike?.size) ? fileLike.size : 0,
      sha256: null,
      ruleId: rule?.id ?? null,
      requirePdf: Boolean(rule?.requirePdf),
      pdfMagicValid: null,
      pdfCheckScope: rule?.requirePdf ? 'header_magic_sniff_only' : null,
      status: 'invalid',
      code: preCheck.code,
      errors: [preCheck.error],
    };
  }

  const failedInspection = (code, message) => ({
    name: preCheck.name,
    sizeBytes: preCheck.size,
    sha256: null,
    ruleId: rule?.id ?? null,
    requirePdf: Boolean(rule?.requirePdf),
    pdfMagicValid: null,
    pdfCheckScope: rule?.requirePdf ? 'header_magic_sniff_only' : null,
    status: 'invalid',
    code,
    errors: [message],
  });

  let rawBytes;
  try {
    if (fileLike.bytes instanceof Uint8Array) {
      rawBytes = fileLike.bytes;
    } else if (typeof fileLike.arrayBuffer === 'function') {
      const buf = await fileLike.arrayBuffer();
      rawBytes = new Uint8Array(buf);
    } else {
      return failedInspection('UNREADABLE_FILE', `File "${preCheck.name}" provides no readable byte source.`);
    }
  } catch {
    return failedInspection('UNREADABLE_FILE', `File "${preCheck.name}" could not be read. Clear files, then select it again and retry.`);
  }

  if (rawBytes.byteLength !== preCheck.size) {
    return {
      name: preCheck.name,
      sizeBytes: rawBytes.byteLength,
      sha256: null,
      ruleId: rule?.id ?? null,
      requirePdf: Boolean(rule?.requirePdf),
      pdfMagicValid: null,
      pdfCheckScope: rule?.requirePdf ? 'header_magic_sniff_only' : null,
      status: 'invalid',
      code: 'SIZE_MISMATCH',
      errors: [
        `File "${preCheck.name}" declared ${preCheck.size} bytes but read ${rawBytes.byteLength} bytes.`,
      ],
    };
  }

  const errors = [];
  const pdfMagicValid = hasPdfMagic(rawBytes);
  let code = 'VALID';

  if (rule?.requirePdf && !pdfMagicValid) {
    code = 'INVALID_PDF_MAGIC';
    errors.push(
      `File "${preCheck.name}" does not start with the %PDF- magic header.`
    );
  }

  let sha256;
  try {
    sha256 = await sha256Hex(rawBytes);
  } catch {
    const message = `A SHA-256 digest could not be computed for "${preCheck.name}". Open BriefGate over HTTPS or localhost and retry.`;
    return { ...failedInspection('HASH_UNAVAILABLE', message), pdfMagicValid, errors: [...errors, message] };
  }

  return {
    name: preCheck.name,
    sizeBytes: rawBytes.byteLength,
    sha256,
    ruleId: rule?.id ?? null,
    requirePdf: Boolean(rule?.requirePdf),
    pdfMagicValid,
    pdfCheckScope: rule?.requirePdf ? 'header_magic_sniff_only' : null,
    status: errors.length === 0 ? 'valid' : 'invalid',
    code,
    errors,
  };
}

/**
 * Evaluates a set of inspected artifact records against normalized rules.
 * @param {Array<ReturnType<typeof normalizeArtifactRules>['rules'][number]>} rules
 * @param {Array<Awaited<ReturnType<typeof inspectArtifactFile>>>} records
 * @param {{ maxAggregateBytes?: number }} [options]
 */
export function evaluateArtifacts(
  rules,
  records,
  { maxAggregateBytes = DEFAULT_MAX_AGGREGATE_BYTES } = {}
) {
  const ruleCheck = normalizeArtifactRules(rules);
  const normalizedRules = ruleCheck.rules;

  const byName = new Map();
  const duplicateNames = [];
  let totalBytes = 0;

  for (const record of records) {
    totalBytes += Number.isSafeInteger(record.sizeBytes) ? record.sizeBytes : 0;
    if (byName.has(record.name)) {
      duplicateNames.push(record.name);
    } else {
      byName.set(record.name, record);
    }
  }

  const blockers = [...ruleCheck.errors];
  const warnings = [];
  const ruleResults = [];

  if (totalBytes > maxAggregateBytes) {
    blockers.push(
      `Total artifact size (${totalBytes} bytes) exceeds aggregate limit (${maxAggregateBytes} bytes).`
    );
  }

  for (const dup of duplicateNames) {
    blockers.push(`Duplicate loaded file for "${dup}".`);
  }

  const matchedNames = new Set();
  const evaluatedByRecord = new Map();

  for (const rule of normalizedRules) {
    const matched = byName.get(rule.expectedName) ?? null;
    if (matched) {
      matchedNames.add(rule.expectedName);
      const ruleErrors = [];

      // A PDF mismatch still has a complete inspection. Recheck the digest
      // and size under the current rule when the user disables the sniff.
      const relaxedPdf = matched.code === 'INVALID_PDF_MAGIC' && !rule.requirePdf;
      const inspectionFailed = matched.status !== 'valid' && !relaxedPdf;
      if (inspectionFailed) {
        if (Array.isArray(matched.errors) && matched.errors.length > 0) {
          ruleErrors.push(...matched.errors);
        } else {
          ruleErrors.push(`File "${matched.name}" failed prior inspection.`);
        }
      } else {
        const nameCheck = validateSafeFilename(matched.name);
        if (!nameCheck.ok) {
          ruleErrors.push(nameCheck.error);
        }
        if (!Number.isSafeInteger(matched.sizeBytes) || matched.sizeBytes <= 0) {
          ruleErrors.push(`File "${matched.name}" is empty or has an invalid byte size.`);
        } else if (matched.sizeBytes > rule.maxBytes) {
          ruleErrors.push(
            `File "${matched.name}" is ${matched.sizeBytes} bytes, exceeding the ${rule.maxBytes}-byte limit.`
          );
        }
        if (
          typeof matched.sha256 !== 'string' ||
          !/^[0-9a-f]{64}$/.test(matched.sha256)
        ) {
          ruleErrors.push(`File "${matched.name}" is missing a valid SHA-256 digest.`);
        }
        if (rule.requirePdf && matched.pdfMagicValid !== true) {
          ruleErrors.push(
            `File "${matched.name}" does not start with the %PDF- magic header.`
          );
        }
      }

      const evaluatedRecord = {
        ...matched,
        ruleId: rule.id,
        requirePdf: Boolean(rule.requirePdf),
        pdfCheckScope: rule.requirePdf ? 'header_magic_sniff_only' : null,
        status: ruleErrors.length === 0 ? 'valid' : 'invalid',
        code:
          ruleErrors.length === 0
            ? 'VALID'
            : inspectionFailed
              ? matched.code
              : 'RULE_CHECK_FAILED',
        errors: ruleErrors,
      };
      evaluatedByRecord.set(matched, evaluatedRecord);

      if (ruleErrors.length > 0) {
        blockers.push(...ruleErrors);
        ruleResults.push({
          rule,
          status: 'invalid',
          record: evaluatedRecord,
          errors: ruleErrors,
        });
      } else {
        ruleResults.push({
          rule,
          status: 'satisfied',
          record: evaluatedRecord,
          errors: [],
        });
      }
    } else if (rule.required) {
      const msg = `Missing required artifact "${rule.expectedName}".`;
      blockers.push(msg);
      ruleResults.push({
        rule,
        status: 'missing',
        record: null,
        errors: [msg],
      });
    } else {
      warnings.push(`Optional artifact "${rule.expectedName}" is not loaded.`);
      ruleResults.push({
        rule,
        status: 'optional_absent',
        record: null,
        errors: [],
      });
    }
  }

  const evaluatedRecords = records.map(
    (rec) => evaluatedByRecord.get(rec) ?? rec
  );

  const extraFiles = [];
  for (const record of evaluatedRecords) {
    if (!matchedNames.has(record.name)) {
      extraFiles.push(record);
      if (record.status !== 'valid') {
        blockers.push(...record.errors);
      } else {
        warnings.push(
          `Loaded file "${record.name}" does not match any configured artifact rule.`
        );
      }
    }
  }

  return {
    ok: blockers.length === 0,
    rules: normalizedRules,
    records: evaluatedRecords,
    ruleResults,
    extraFiles,
    totalBytes,
    maxAggregateBytes,
    blockers,
    warnings,
  };
}
