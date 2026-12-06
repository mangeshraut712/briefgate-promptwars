import test from 'node:test';
import assert from 'node:assert/strict';
import { validateHttpsUrl, validateSourceEvidence } from '../../src/core/urls.mjs';

test('validateHttpsUrl accepts public https URLs and marks reachability unverified', () => {
  const res = validateHttpsUrl('https://github.com/example-team/briefgate-demo', {
    label: 'Public repository URL',
  });
  assert.equal(res.ok, true);
  assert.equal(res.hostname, 'github.com');
  assert.equal(res.reachabilityVerified, false);
  assert.equal(res.organizerAcceptanceVerified, false);
});

test('validateHttpsUrl rejects http, javascript, file, credentials, and localhost/private IPs', () => {
  assert.equal(validateHttpsUrl('http://github.com/example/repo').ok, false);
  assert.equal(validateHttpsUrl('javascript:alert(1)').ok, false);
  assert.equal(validateHttpsUrl('file:///etc/passwd').ok, false);
  assert.equal(validateHttpsUrl('https://user:pass@github.com/repo').ok, false);
  assert.equal(validateHttpsUrl('https://localhost:3046/app').ok, false);
  assert.equal(validateHttpsUrl('https://127.0.0.1/app').ok, false);
  assert.equal(validateHttpsUrl('https://192.168.1.10/app').ok, false);
  assert.equal(validateHttpsUrl('https://intranet/app').ok, false);
});

test('validateHttpsUrl allows empty optional URL while still blocking malformed optional URL', () => {
  const emptyOpt = validateHttpsUrl('', { label: 'Demo URL', required: false });
  assert.equal(emptyOpt.ok, true);
  assert.equal(emptyOpt.empty, true);
  assert.equal(emptyOpt.reachabilityVerified, false);

  const badOpt = validateHttpsUrl('http://demo.example.org', {
    label: 'Demo URL',
    required: false,
  });
  assert.equal(badOpt.ok, false);
});

test('validateSourceEvidence separates recorded evidence from remote verification', () => {
  const valid = validateSourceEvidence({
    sourceUrl: 'https://events.example.org/rules',
    sourceQuote: 'Submissions close 8 Dec 2026 at 18:30 +05:30.',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.enteredByUser, true);
  assert.equal(valid.sourceVerifiedAgainstRemote, false);

  const missingQuote = validateSourceEvidence({
    sourceUrl: 'https://events.example.org/rules',
    sourceQuote: 'short',
  });
  assert.equal(missingQuote.ok, false);
});
