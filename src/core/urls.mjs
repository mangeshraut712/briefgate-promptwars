/**
 * Strict local syntax validation for public HTTPS URLs and source evidence.
 * Performs NO network requests; explicitly marks reachability and acceptance as unverified.
 */

const CONTROL_OR_WHITESPACE_RE = /[\s\x00-\x1f\x7f]/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

function isPrivateOrLoopbackHost(hostname) {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower === '[::1]'
  ) {
    return true;
  }
  if (IPV4_RE.test(lower)) {
    const octets = lower.split('.').map(Number);
    if (octets.some((n) => n > 255)) return true;
    const [a, b] = octets;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    // Carrier-grade NAT (100.64.0.0/10), benchmarking (198.18.0.0/15),
    // and multicast/reserved/broadcast (224.0.0.0 and above) are not public hosts.
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
  }
  return false;
}

/**
 * Validates HTTPS URL syntax without performing any network calls.
 * @param {string} input
 * @param {{ label?: string, required?: boolean }} [options]
 */
export function validateHttpsUrl(input, { label = 'URL', required = true } = {}) {
  const baseFlags = {
    reachabilityVerified: false,
    organizerAcceptanceVerified: false,
    verificationScope: 'local_syntax_only',
  };

  if (typeof input !== 'string' || !input.trim()) {
    if (!required) {
      return {
        ok: true,
        empty: true,
        raw: '',
        normalized: '',
        hostname: '',
        ...baseFlags,
        notice: `${label} not provided. Reachability and organizer acceptance are NOT verified.`,
      };
    }
    return {
      ok: false,
      empty: true,
      code: 'EMPTY_URL',
      error: `${label} is required.`,
      ...baseFlags,
    };
  }

  const trimmed = input.trim();
  if (CONTROL_OR_WHITESPACE_RE.test(trimmed)) {
    return {
      ok: false,
      empty: false,
      code: 'WHITESPACE_IN_URL',
      error: `${label} must not contain spaces or control characters.`,
      ...baseFlags,
    };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      empty: false,
      code: 'MALFORMED_URL',
      error: `${label} is not a valid URL.`,
      ...baseFlags,
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      empty: false,
      code: 'NON_HTTPS_URL',
      error: `${label} must use https:// (found ${parsed.protocol}).`,
      ...baseFlags,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      empty: false,
      code: 'CREDENTIALS_IN_URL',
      error: `${label} must not embed username or password credentials.`,
      ...baseFlags,
    };
  }

  const host = parsed.hostname;
  if (
    !host ||
    !host.includes('.') ||
    host.startsWith('.') ||
    host.endsWith('.') ||
    host.includes('..')
  ) {
    return {
      ok: false,
      empty: false,
      code: 'INVALID_PUBLIC_HOST',
      error: `${label} must include a valid public domain name.`,
      ...baseFlags,
    };
  }

  if (isPrivateOrLoopbackHost(host)) {
    return {
      ok: false,
      empty: false,
      code: 'NON_PUBLIC_HOST',
      error: `${label} must point to a public host, not localhost or a private IP.`,
      ...baseFlags,
    };
  }

  return {
    ok: true,
    empty: false,
    raw: trimmed,
    normalized: parsed.toString(),
    hostname: host,
    ...baseFlags,
    notice:
      'HTTPS syntax valid locally. Reachability and organizer acceptance are NOT verified.',
  };
}

/**
 * Validates user-recorded source evidence (URL + verbatim deadline quote).
 * Distinguishes recorded evidence from remote verification.
 * @param {{ sourceUrl?: string, sourceQuote?: string }} evidence
 */
export function validateSourceEvidence(evidence = {}) {
  const sourceUrl = typeof evidence.sourceUrl === 'string' ? evidence.sourceUrl : '';
  const sourceQuote =
    typeof evidence.sourceQuote === 'string' ? evidence.sourceQuote.trim() : '';

  const urlResult = validateHttpsUrl(sourceUrl, {
    label: 'Source URL',
    required: true,
  });

  const errors = [];
  if (!urlResult.ok) {
    errors.push(urlResult.error);
  }

  let quoteOk = true;
  let quoteError = null;
  if (!sourceQuote) {
    quoteOk = false;
    quoteError = 'Source quote from the organizer announcement/page is required.';
    errors.push(quoteError);
  } else if (sourceQuote.length < 8) {
    quoteOk = false;
    quoteError =
      'Source quote must be at least 8 characters to serve as meaningful deadline evidence.';
    errors.push(quoteError);
  } else if (sourceQuote.length > 2000) {
    quoteOk = false;
    quoteError = 'Source quote must be 2000 characters or fewer.';
    errors.push(quoteError);
  }

  return {
    ok: urlResult.ok && quoteOk,
    urlResult,
    quoteOk,
    quoteError,
    sourceQuote,
    sourceUrl: urlResult.ok ? urlResult.normalized : sourceUrl.trim(),
    enteredByUser: true,
    sourceVerifiedAgainstRemote: false,
    errors,
  };
}
