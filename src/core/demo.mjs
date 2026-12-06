/**
 * Labeled synthetic demo scenarios demonstrating:
 * 1. Passed registration deadline (never claims submission readiness)
 * 2. Missing required deck
 * 3. Wrong-type (.pdf without %PDF- magic) and over-limit deck
 * 4. Corrected valid synthetic artifacts
 * 5. Explicit submission deadline reaching "Ready for human review"
 *
 * All data is synthetic and uses fictional example.org / example-team URLs.
 */

const encoder = new TextEncoder();

export const SYNTHETIC_DEMO_RULES = Object.freeze([
  Object.freeze({
    id: 'rule-deck',
    expectedName: 'pitch-deck.pdf',
    requirePdf: true,
    maxBytes: 2 * 1024 * 1024, // 2 MiB
    required: true,
  }),
  Object.freeze({
    id: 'rule-notes',
    expectedName: 'architecture-notes.md',
    requirePdf: false,
    maxBytes: 256 * 1024, // 256 KiB
    required: true,
  }),
]);

/**
 * Builds a minimal valid synthetic PDF byte payload starting with `%PDF-1.4`.
 * @returns {Uint8Array}
 */
export function createSyntheticValidPdfBytes() {
  return encoder.encode(
    '%PDF-1.4\n' +
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
      '2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n' +
      '%%EOF\n'
  );
}

/**
 * Builds a synthetic non-PDF text payload disguised with a `.pdf` filename.
 * @returns {Uint8Array}
 */
export function createSyntheticWrongMagicPdfBytes() {
  return encoder.encode(
    'SYNTHETIC DEMO: Plain text saved as pitch-deck.pdf without %PDF- header.\n'
  );
}

/**
 * Builds a synthetic Markdown architecture note payload.
 * @returns {Uint8Array}
 */
export function createSyntheticNotesBytes() {
  return encoder.encode(
    '# SynthHack 2026 — Synthetic Demo Notes\n\n' +
      'Synthetic artifact for local validation only.\n'
  );
}

/**
 * Returns synthetic file-like descriptors for the requested demo step.
 * Note: For oversized testing, `createSyntheticOversizedFileLike` provides a declared size
 * exceeding the rule limit without allocating huge buffers in memory.
 */
export function getSyntheticDemoScenarios() {
  const validPdfBytes = createSyntheticValidPdfBytes();
  const wrongMagicPdfBytes = createSyntheticWrongMagicPdfBytes();
  const notesBytes = createSyntheticNotesBytes();

  const baseSubmission = {
    isSyntheticDemo: true,
    demoBadge: 'SYNTHETIC DEMO',
    eventName: 'SynthHack 2026 (Synthetic Demo)',
    nowIso: '2026-12-07T14:00:00+05:30',
    repoUrl: 'https://github.com/example-team/synthhack-briefgate-demo',
    demoUrl: 'https://demo.example.org/synthhack-2026',
    rules: SYNTHETIC_DEMO_RULES.map((r) => ({ ...r })),
  };

  return [
    {
      id: 'passed-registration',
      title: '1. Passed registration deadline',
      description:
        'Demonstrates a passed registration deadline and proves registration checks never claim submission readiness.',
      state: {
        ...baseSubmission,
        stage: 'registration',
        deadlineIso: '2026-12-07T12:00:00+05:30',
        sourceUrl: 'https://events.example.org/synthhack-2026/registration',
        sourceQuote:
          'Synthetic Demo Quote: Registration closes 7 Dec 2026 at 12:00 +05:30; final project submission is a separate round.',
        files: [
          {
            name: 'pitch-deck.pdf',
            size: validPdfBytes.byteLength,
            bytes: validPdfBytes,
          },
          {
            name: 'architecture-notes.md',
            size: notesBytes.byteLength,
            bytes: notesBytes,
          },
        ],
      },
    },
    {
      id: 'missing-deck',
      title: '2. Missing required deck',
      description:
        'Explicit submission deadline is open, but required pitch-deck.pdf is missing.',
      state: {
        ...baseSubmission,
        stage: 'submission',
        deadlineIso: '2026-12-08T18:30:00+05:30',
        sourceUrl: 'https://events.example.org/synthhack-2026/submissions',
        sourceQuote:
          'Synthetic Demo Quote: Submission round closes 8 Dec 2026 at 18:30 +05:30. Required: pitch-deck.pdf and architecture-notes.md.',
        files: [
          {
            name: 'architecture-notes.md',
            size: notesBytes.byteLength,
            bytes: notesBytes,
          },
        ],
      },
    },
    {
      id: 'wrong-type-and-over-limit',
      title: '3. Wrong-type & over-limit deck',
      description:
        'Rejects a .pdf lacking %PDF- magic bytes and rejects an over-limit artifact before reading it into memory.',
      state: {
        ...baseSubmission,
        stage: 'submission',
        deadlineIso: '2026-12-08T18:30:00+05:30',
        sourceUrl: 'https://events.example.org/synthhack-2026/submissions',
        sourceQuote:
          'Synthetic Demo Quote: Submission round closes 8 Dec 2026 at 18:30 +05:30. PDF deck max 2 MiB.',
        rules: [
          ...SYNTHETIC_DEMO_RULES.map((r) => ({ ...r })),
          {
            id: 'rule-appendix',
            expectedName: 'oversized-appendix.pdf',
            requirePdf: true,
            maxBytes: 1024 * 1024,
            required: true,
          },
        ],
        files: [
          {
            name: 'pitch-deck.pdf',
            size: wrongMagicPdfBytes.byteLength,
            bytes: wrongMagicPdfBytes,
          },
          {
            name: 'architecture-notes.md',
            size: notesBytes.byteLength,
            bytes: notesBytes,
          },
          {
            name: 'oversized-appendix.pdf',
            size: 3 * 1024 * 1024,
            arrayBuffer: async () => {
              throw new Error(
                'Oversized file must be rejected before reading bytes.'
              );
            },
          },
        ],
      },
    },
    {
      id: 'corrected-valid-submission',
      title: '4. Corrected artifacts & submission deadline',
      description:
        'Valid synthetic %PDF-1.4 deck, valid notes, explicit submission deadline, and HTTPS URLs yield Ready for human review (never Submitted).',
      state: {
        ...baseSubmission,
        stage: 'submission',
        deadlineIso: '2026-12-08T18:30:00+05:30',
        sourceUrl: 'https://events.example.org/synthhack-2026/submissions',
        sourceQuote:
          'Synthetic Demo Quote: Submission round closes 8 Dec 2026 at 18:30 +05:30. Required: pitch-deck.pdf (<= 2 MiB) and architecture-notes.md.',
        files: [
          {
            name: 'pitch-deck.pdf',
            size: validPdfBytes.byteLength,
            bytes: validPdfBytes,
          },
          {
            name: 'architecture-notes.md',
            size: notesBytes.byteLength,
            bytes: notesBytes,
          },
        ],
      },
    },
  ];
}
