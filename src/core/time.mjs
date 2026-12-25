/**
 * Strict explicit-offset ISO8601 parsing and stage definitions.
 * Pure ES module with no DOM or Node-specific dependencies.
 */

export const STAGES = Object.freeze({
  registration: Object.freeze({
    id: 'registration',
    label: 'Registration',
    grantsSubmissionReadiness: false,
    description: 'Team signup cutoff only; never establishes submission readiness.',
  }),
  submission: Object.freeze({
    id: 'submission',
    label: 'Submission',
    grantsSubmissionReadiness: true,
    description: 'Deliverable cutoff evaluated prior to human submission.',
  }),
  rsvp: Object.freeze({
    id: 'rsvp',
    label: 'RSVP',
    grantsSubmissionReadiness: false,
    description: 'Attendance confirmation only; never establishes submission readiness.',
  }),
  demo: Object.freeze({
    id: 'demo',
    label: 'Demo',
    grantsSubmissionReadiness: false,
    description: 'Live presentation slot; separate from submission acceptance.',
  }),
});

export const STAGE_IDS = Object.freeze(Object.keys(STAGES));

const STRICT_ISO_WITH_OFFSET_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|([+-])(\d{2}):(\d{2}))$/;

const NAIVE_ISO_OR_DATE_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;

/**
 * Returns true if the given Gregorian year is a leap year.
 * @param {number} year
 * @returns {boolean}
 */
export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Returns the number of days in a 1-indexed month for the given year.
 * @param {number} year
 * @param {number} month
 * @returns {number}
 */
export function daysInMonth(year, month) {
  switch (month) {
    case 1:
    case 3:
    case 5:
    case 7:
    case 8:
    case 10:
    case 12:
      return 31;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    case 2:
      return isLeapYear(year) ? 29 : 28;
    default:
      return 0;
  }
}

/**
 * Parses an ISO8601 timestamp requiring an explicit UTC offset (`Z` or `±HH:MM`).
 * Rejects timezone-free timestamps, invalid calendar dates, and `-00:00`.
 * @param {string} input
 */
export function parseExplicitOffsetIso(input) {
  if (typeof input !== 'string') {
    return {
      ok: false,
      code: 'EMPTY_TIMESTAMP',
      error: 'Deadline timestamp must be a non-empty string.',
    };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: 'EMPTY_TIMESTAMP',
      error: 'Deadline timestamp is required.',
    };
  }

  if (NAIVE_ISO_OR_DATE_RE.test(trimmed)) {
    return {
      ok: false,
      code: 'MISSING_UTC_OFFSET',
      error:
        'Timestamp must include a time and explicit UTC offset (e.g. Z or +05:30); timezone-free timestamps are rejected.',
    };
  }

  const match = STRICT_ISO_WITH_OFFSET_RE.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      code: 'MALFORMED_ISO8601',
      error:
        'Malformed ISO8601 timestamp. Expected YYYY-MM-DDTHH:MM:SS(.sss)?(Z|±HH:MM).',
    };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const msStr = match[7] ? match[7].padEnd(3, '0') : '000';
  const ms = Number(msStr);
  const offsetToken = match[8];
  const offsetSign = match[9];
  const offsetHour = match[10] !== undefined ? Number(match[10]) : 0;
  const offsetMinute = match[11] !== undefined ? Number(match[11]) : 0;

  if (month < 1 || month > 12) {
    return {
      ok: false,
      code: 'INVALID_CALENDAR_DATE',
      error: `Invalid calendar month: ${String(month).padStart(2, '0')}.`,
    };
  }

  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    return {
      ok: false,
      code: 'INVALID_CALENDAR_DATE',
      error: `Invalid calendar date: ${match[1]}-${match[2]}-${match[3]}.`,
    };
  }

  if (hour > 23 || minute > 59 || second > 59) {
    return {
      ok: false,
      code: 'INVALID_TIME_COMPONENT',
      error: `Invalid time component: ${match[4]}:${match[5]}:${match[6]}.`,
    };
  }

  if (offsetToken === '-00:00') {
    return {
      ok: false,
      code: 'AMBIGUOUS_NEGATIVE_ZERO_OFFSET',
      error: 'Offset -00:00 indicates an unknown local offset; use Z or +00:00.',
    };
  }

  if (offsetHour > 23 || offsetMinute > 59) {
    return {
      ok: false,
      code: 'INVALID_UTC_OFFSET',
      error: `Invalid UTC offset: ${offsetToken}.`,
    };
  }

  let offsetMinutes = 0;
  if (offsetToken !== 'Z') {
    const absMinutes = offsetHour * 60 + offsetMinute;
    offsetMinutes = offsetSign === '-' ? -absMinutes : absMinutes;
  }

  // Use setUTCFullYear instead of Date.UTC so years 0000-0099 are not remapped to 1900-1999.
  const baseDate = new Date(0);
  baseDate.setUTCFullYear(year, month - 1, day);
  baseDate.setUTCHours(hour, minute, second, ms);
  const utcMs = baseDate.getTime() - offsetMinutes * 60_000;

  if (!Number.isFinite(utcMs)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      error: 'Timestamp could not be represented as a finite instant.',
    };
  }

  return {
    ok: true,
    raw: trimmed,
    utcMs,
    utcIso: new Date(utcMs).toISOString(),
    offset: offsetToken,
    offsetMinutes,
  };
}

/**
 * Formats a positive millisecond duration into a concise human-readable string.
 * @param {number} absMs
 * @returns {string}
 */
export function formatDuration(absMs) {
  const totalSeconds = Math.floor(absMs / 1000);
  if (totalSeconds === 0) {
    return `${absMs}ms`;
  }
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (parts.length === 0 || (days === 0 && hours === 0 && seconds > 0)) {
    parts.push(`${seconds}s`);
  }
  return parts.join(' ');
}

/**
 * Compares an explicit-offset deadline against an injected or current instant.
 * @param {string} deadlineIso
 * @param {string | number | Date | null | undefined} nowInput
 */
export function compareDeadline(deadlineIso, nowInput) {
  const parsedDeadline = parseExplicitOffsetIso(deadlineIso);
  if (!parsedDeadline.ok) {
    return {
      ok: false,
      status: 'invalid_deadline',
      code: parsedDeadline.code,
      error: parsedDeadline.error,
      parsedDeadline: null,
      evaluatedAtUtcIso: null,
      deltaMs: null,
    };
  }

  let nowMs;
  let nowSource = 'system_clock';

  if (nowInput === undefined || nowInput === null || nowInput === '') {
    nowMs = Date.now();
  } else if (typeof nowInput === 'number') {
    if (!Number.isFinite(nowInput)) {
      return {
        ok: false,
        status: 'invalid_now',
        code: 'INVALID_NOW',
        error: 'Evaluation time number must be finite.',
        parsedDeadline,
        evaluatedAtUtcIso: null,
        deltaMs: null,
      };
    }
    nowMs = nowInput;
    nowSource = 'injected_epoch_ms';
  } else if (nowInput instanceof Date) {
    nowMs = nowInput.getTime();
    if (!Number.isFinite(nowMs)) {
      return {
        ok: false,
        status: 'invalid_now',
        code: 'INVALID_NOW',
        error: 'Evaluation Date object is invalid.',
        parsedDeadline,
        evaluatedAtUtcIso: null,
        deltaMs: null,
      };
    }
    nowSource = 'injected_date';
  } else if (typeof nowInput === 'string') {
    const parsedNow = parseExplicitOffsetIso(nowInput);
    if (!parsedNow.ok) {
      return {
        ok: false,
        status: 'invalid_now',
        code: parsedNow.code,
        error: `Evaluation time invalid: ${parsedNow.error}`,
        parsedDeadline,
        evaluatedAtUtcIso: null,
        deltaMs: null,
      };
    }
    nowMs = parsedNow.utcMs;
    nowSource = 'injected_iso';
  } else {
    return {
      ok: false,
      status: 'invalid_now',
      code: 'INVALID_NOW',
      error: 'Unsupported evaluation time type.',
      parsedDeadline,
      evaluatedAtUtcIso: null,
      deltaMs: null,
    };
  }

  const evaluatedAt = new Date(nowMs);
  if (!Number.isFinite(nowMs) || Number.isNaN(evaluatedAt.getTime())) {
    return {
      ok: false,
      status: 'invalid_now',
      code: 'INVALID_NOW',
      error: 'Evaluation time is outside the valid JavaScript Date range.',
      parsedDeadline,
      evaluatedAtUtcIso: null,
      deltaMs: null,
    };
  }

  const deltaMs = parsedDeadline.utcMs - nowMs;
  const isOpen = deltaMs > 0;
  const isClosed = deltaMs <= 0;
  let status;
  let summary;
  if (deltaMs > 0) {
    status = 'open';
    summary = `${formatDuration(deltaMs)} remaining before cutoff`;
  } else if (deltaMs === 0) {
    status = 'at_boundary';
    summary = 'Exactly at cutoff instant (0ms remaining — treated as closed)';
  } else {
    status = 'passed';
    summary = `Passed ${formatDuration(Math.abs(deltaMs))} ago`;
  }

  return {
    ok: true,
    status,
    isOpen,
    isClosed,
    summary,
    parsedDeadline,
    evaluatedAtUtcIso: evaluatedAt.toISOString(),
    evaluatedAtMs: nowMs,
    nowSource,
    deltaMs,
  };
}

/**
 * Validates and resolves a stage identifier.
 * @param {string} stageId
 */
export function resolveStage(stageId) {
  if (typeof stageId !== 'string') {
    return {
      ok: false,
      error: `Unknown stage. Expected one of: ${STAGE_IDS.join(', ')}.`,
      stage: null,
    };
  }
  const normalized = stageId.trim().toLowerCase();
  if (!Object.hasOwn(STAGES, normalized)) {
    return {
      ok: false,
      error: `Unknown stage "${stageId}". Expected one of: ${STAGE_IDS.join(', ')}.`,
      stage: null,
    };
  }
  return { ok: true, stage: STAGES[normalized] };
}
