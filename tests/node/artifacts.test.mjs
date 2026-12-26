import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PDF_MAGIC_LIMITATION,
  checkFileBoundsBeforeRead,
  evaluateArtifacts,
  hasPdfMagic,
  inspectArtifactFile,
  sha256Hex,
  validateSafeFilename,
} from '../../src/core/artifacts.mjs';

const encoder = new TextEncoder();

test('sha256Hex matches known NIST SHA-256 test vectors', async () => {
  const emptyDigest = await sha256Hex(new Uint8Array(0));
  assert.equal(
    emptyDigest,
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  );

  const abcDigest = await sha256Hex(encoder.encode('abc'));
  assert.equal(
    abcDigest,
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
});

test('validateSafeFilename rejects path traversal, separators, control chars, and whitespace padding', () => {
  assert.equal(validateSafeFilename('pitch-deck.pdf').ok, true);
  assert.equal(validateSafeFilename('').ok, false);
  assert.equal(validateSafeFilename('.').ok, false);
  assert.equal(validateSafeFilename('..').ok, false);
  assert.equal(validateSafeFilename('../secret.pdf').ok, false);
  assert.equal(validateSafeFilename('dir/pitch-deck.pdf').ok, false);
  assert.equal(validateSafeFilename('dir\\pitch-deck.pdf').ok, false);
  assert.equal(validateSafeFilename('C:pitch-deck.pdf').ok, false);
  assert.equal(validateSafeFilename('pitch\x00deck.pdf').ok, false);
  assert.equal(validateSafeFilename(' pitch-deck.pdf').ok, false);
});

test('checkFileBoundsBeforeRead rejects empty and oversized files before reading bytes', async () => {
  const rule = { id: 'r1', expectedName: 'deck.pdf', requirePdf: true, maxBytes: 1024, required: true };

  const emptyRes = await inspectArtifactFile(
    {
      name: 'deck.pdf',
      size: 0,
      arrayBuffer: async () => {
        throw new Error('Should not read empty file');
      },
    },
    rule
  );
  assert.equal(emptyRes.status, 'invalid');
  assert.equal(emptyRes.code, 'EMPTY_FILE');

  const oversizeRes = await inspectArtifactFile(
    {
      name: 'deck.pdf',
      size: 2048,
      arrayBuffer: async () => {
        throw new Error('Should not read oversized file');
      },
    },
    rule
  );
  assert.equal(oversizeRes.status, 'invalid');
  assert.equal(oversizeRes.code, 'FILE_TOO_LARGE');

  const aggRes = checkFileBoundsBeforeRead(
    { name: 'deck.pdf', size: 512 },
    rule,
    1000,
    1200
  );
  assert.equal(aggRes.ok, false);
  assert.equal(aggRes.code, 'AGGREGATE_LIMIT_EXCEEDED');
});

test('inspectArtifactFile detects wrong-magic PDF even with .pdf extension and marks sniff limitation', async () => {
  const rule = { id: 'r1', expectedName: 'deck.pdf', requirePdf: true, maxBytes: 4096, required: true };

  const fakePdfBytes = encoder.encode('<html>not a pdf</html>');
  assert.equal(hasPdfMagic(fakePdfBytes), false);

  const badPdf = await inspectArtifactFile(
    { name: 'deck.pdf', size: fakePdfBytes.byteLength, bytes: fakePdfBytes },
    rule
  );
  assert.equal(badPdf.status, 'invalid');
  assert.equal(badPdf.code, 'INVALID_PDF_MAGIC');
  assert.equal(badPdf.pdfMagicValid, false);
  assert.equal(badPdf.pdfCheckScope, 'header_magic_sniff_only');
  assert.match(PDF_MAGIC_LIMITATION, /sniff/i);

  const realPdfBytes = encoder.encode('%PDF-1.4\n%%EOF\n');
  assert.equal(hasPdfMagic(realPdfBytes), true);

  const goodPdf = await inspectArtifactFile(
    { name: 'deck.pdf', size: realPdfBytes.byteLength, bytes: realPdfBytes },
    rule
  );
  assert.equal(goodPdf.status, 'valid');
  assert.equal(goodPdf.pdfMagicValid, true);
  assert.equal(goodPdf.pdfCheckScope, 'header_magic_sniff_only');
  assert.equal(goodPdf.sha256, await sha256Hex(realPdfBytes));
  assert.equal('bytes' in goodPdf, false);
});

test('evaluateArtifacts flags missing required files', () => {
  const rules = [
    { id: 'r1', expectedName: 'pitch-deck.pdf', requirePdf: true, maxBytes: 4096, required: true },
  ];
  const evaluation = evaluateArtifacts(rules, []);
  assert.equal(evaluation.ok, false);
  assert.match(evaluation.blockers[0], /Missing required artifact "pitch-deck.pdf"/);
});

test('evaluateArtifacts rechecks current rule.maxBytes and PDF requirement against previously valid records', async () => {
  const pdfBytes = encoder.encode('%PDF-1.4\n' + 'x'.repeat(400) + '\n%%EOF\n');
  const weakRule = {
    id: 'r1',
    expectedName: 'pitch-deck.pdf',
    requirePdf: false,
    maxBytes: 2048,
    required: true,
  };

  // Inspected under weaker rule -> valid
  const record = await inspectArtifactFile(
    { name: 'pitch-deck.pdf', size: pdfBytes.byteLength, bytes: pdfBytes },
    weakRule
  );
  assert.equal(record.status, 'valid');

  // Now tighten maxBytes below actual size -> must fail even with old valid record
  const tighterSizeRule = { ...weakRule, maxBytes: 100 };
  const tightenedEval = evaluateArtifacts([tighterSizeRule], [record]);
  assert.equal(tightenedEval.ok, false);
  assert.equal(tightenedEval.ruleResults[0].status, 'invalid');
  assert.equal(tightenedEval.records[0].status, 'invalid');
  assert.equal(tightenedEval.records[0].code, 'RULE_CHECK_FAILED');
  assert.ok(
    tightenedEval.blockers.some((b) => b.includes('exceeding the') && b.includes('100')),
    `Expected maxBytes blocker, got: ${JSON.stringify(tightenedEval.blockers)}`
  );

  // Also test tightening requirePdf: true on a previously valid non-PDF record
  const nonPdfBytes = encoder.encode('plain text disguised as pdf');
  const nonPdfRecord = await inspectArtifactFile(
    { name: 'pitch-deck.pdf', size: nonPdfBytes.byteLength, bytes: nonPdfBytes },
    weakRule
  );
  assert.equal(nonPdfRecord.status, 'valid');

  const pdfRequiredRule = { ...weakRule, requirePdf: true };
  const pdfCheckEval = evaluateArtifacts([pdfRequiredRule], [nonPdfRecord]);
  assert.equal(pdfCheckEval.ok, false);
  assert.equal(pdfCheckEval.ruleResults[0].status, 'invalid');
});

test('a file read rejection becomes an invalid inspection record', async () => {
  const record = await inspectArtifactFile({
    name: 'notes.md', size: 12,
    arrayBuffer: async () => { throw new Error('file changed on disk'); },
  });
  assert.equal(record.status, 'invalid');
  assert.equal(record.code, 'UNREADABLE_FILE');
  assert.equal(record.sha256, null);
  assert.match(record.errors.join(' '), /could not be read/i);
});

test('digest failures become invalid records without discarding known file metadata', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { subtle: { digest: async () => { throw new Error('digest unavailable'); } } } });
  try {
    const record = await inspectArtifactFile({ name: 'notes.md', size: 3, bytes: encoder.encode('abc') }, { requirePdf: true });
    assert.equal(record.status, 'invalid');
    assert.equal(record.code, 'HASH_UNAVAILABLE');
    assert.equal(record.sha256, null);
    assert.equal(record.sizeBytes, 3);
    assert.equal(record.pdfMagicValid, false);
    assert.match(record.errors.join(' '), /%PDF-/);
    assert.match(record.errors.join(' '), /SHA-256/);
  } finally {
    Object.defineProperty(globalThis, 'crypto', descriptor);
  }
});

test('duplicate filenames retain each file’s digest and size in the evaluated records', async () => {
  const rule = { id: 'r1', expectedName: 'notes.md', maxBytes: 4096, requirePdf: false };
  const first = await inspectArtifactFile({ name: 'notes.md', size: 3, bytes: encoder.encode('one') }, rule);
  const second = await inspectArtifactFile({ name: 'notes.md', size: 5, bytes: encoder.encode('other') }, rule);
  const evaluation = evaluateArtifacts([rule], [first, second]);
  assert.equal(evaluation.ok, false);
  assert.match(evaluation.blockers.join(' '), /Duplicate loaded file/);
  assert.equal(evaluation.records[0].sha256, first.sha256);
  assert.equal(evaluation.records[1].sha256, second.sha256);
  assert.equal(evaluation.records[1].sizeBytes, 5);
});


test('a missing WebCrypto API leaves a failed hash record instead of rejecting', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {} });
  try {
    const bytes = encoder.encode('%PDF-1.4');
    const record = await inspectArtifactFile({ name: 'deck.pdf', size: bytes.length, bytes }, { requirePdf: true });
    assert.equal(record.status, 'invalid');
    assert.equal(record.code, 'HASH_UNAVAILABLE');
    assert.equal(record.pdfMagicValid, true);
    assert.equal(record.errors.length, 1);
  } finally {
    Object.defineProperty(globalThis, 'crypto', descriptor);
  }
});

test('disabling a PDF rule rechecks inspected text without hiding other failures', async () => {
  const rule = { id: 'notes', expectedName: 'notes.md', requirePdf: true, maxBytes: 64 };
  const bytes = new TextEncoder().encode('Project notes');
  const record = await inspectArtifactFile({ name: 'notes.md', size: bytes.length, bytes }, rule);
  assert.equal(record.code, 'INVALID_PDF_MAGIC');

  const textRule = { ...rule, requirePdf: false };
  const relaxed = evaluateArtifacts([textRule], [record]);
  assert.deepEqual(relaxed.blockers, []);
  assert.equal(relaxed.ruleResults[0].record.sha256, record.sha256);
  assert.equal(relaxed.ruleResults[0].record.status, 'valid');
  assert.equal(relaxed.ruleResults[0].record.pdfCheckScope, null);
  assert.equal(record.status, 'invalid');
  assert.ok(evaluateArtifacts([rule], [record]).blockers.length);
  assert.ok(evaluateArtifacts([{ ...textRule, maxBytes: 1 }], [record]).blockers.length);
  assert.ok(evaluateArtifacts([textRule], [{ ...record, sha256: null }]).blockers.length);
});
