import test from 'node:test';
import assert from 'node:assert/strict';
import { validateHttpsUrl, validateSourceEvidence } from '../../src/core/urls.mjs';

const code = (url) => validateHttpsUrl(url).code;

test('validateHttpsUrl rejects carrier-grade NAT, benchmarking, multicast and broadcast IPs', () => {
  for (const url of [
    'https://100.64.0.1/',
    'https://100.127.255.254/',
    'https://198.18.0.1/',
    'https://198.19.10.10/',
    'https://224.0.0.1/',
    'https://239.255.255.250/',
    'https://240.0.0.1/',
    'https://255.255.255.255/',
  ]) {
    assert.equal(code(url), 'NON_PUBLIC_HOST', url);
  }
});

test('validateHttpsUrl keeps neighbouring public ranges valid', () => {
  for (const url of ['https://100.63.255.255/', 'https://100.128.0.1/', 'https://198.17.0.1/', 'https://198.20.0.1/', 'https://223.255.255.254/', 'https://8.8.8.8/']) {
    assert.equal(validateHttpsUrl(url).ok, true, url);
  }
});

test('validateHttpsUrl blocks remaining private and loopback forms', () => {
  assert.equal(code('https://10.1.2.3/'), 'NON_PUBLIC_HOST');
  assert.equal(code('https://172.16.0.1/'), 'NON_PUBLIC_HOST');
  assert.equal(code('https://172.31.255.255/'), 'NON_PUBLIC_HOST');
  assert.equal(validateHttpsUrl('https://172.32.0.1/').ok, true);
  assert.equal(code('https://169.254.169.254/'), 'NON_PUBLIC_HOST');
  assert.equal(code('https://0.0.0.0/'), 'NON_PUBLIC_HOST');
  assert.equal(code('https://app.localhost/'), 'NON_PUBLIC_HOST');
  // WHATWG URL normalises shorthand and integer IPv4 forms before the check.
  assert.equal(code('https://127.1/'), 'NON_PUBLIC_HOST');
  assert.equal(code('https://2130706433/'), 'NON_PUBLIC_HOST');
});

test('validateHttpsUrl reports each rejection with its own code and label', () => {
  assert.equal(code('https://exa mple.org'), 'WHITESPACE_IN_URL');
  assert.equal(code('https://example.org/\u0007'), 'WHITESPACE_IN_URL');
  assert.equal(code('https://'), 'MALFORMED_URL');
  assert.equal(code('ftp://example.org/'), 'NON_HTTPS_URL');
  assert.equal(code('https://user@example.org/'), 'CREDENTIALS_IN_URL');
  assert.equal(code('https://[::1]/'), 'INVALID_PUBLIC_HOST');
  assert.equal(code('https://example.org./'), 'INVALID_PUBLIC_HOST');
  assert.equal(code('   '), 'EMPTY_URL');
  assert.equal(validateHttpsUrl(42).code, 'EMPTY_URL');
  assert.equal(validateHttpsUrl('', { label: 'Demo URL' }).error, 'Demo URL is required.');
  assert.match(validateHttpsUrl('http://example.org', { label: 'Repo' }).error, /^Repo must use https:\/\/ \(found http:\)/);
});

test('validateHttpsUrl trims and normalises a valid URL', () => {
  const res = validateHttpsUrl('  https://Example.ORG  ');
  assert.equal(res.ok, true);
  assert.equal(res.raw, 'https://Example.ORG');
  assert.equal(res.normalized, 'https://example.org/');
  assert.equal(res.hostname, 'example.org');
});

test('validateSourceEvidence enforces quote bounds and reports both errors', () => {
  const url = 'https://events.example.org/rules';
  assert.equal(validateSourceEvidence({ sourceUrl: url, sourceQuote: '12345678' }).ok, true);
  const tooLong = validateSourceEvidence({ sourceUrl: url, sourceQuote: 'x'.repeat(2001) });
  assert.equal(tooLong.quoteOk, false);
  assert.match(tooLong.quoteError, /2000 characters or fewer/);

  const both = validateSourceEvidence({ sourceUrl: ' http://events.example.org ', sourceQuote: '   ' });
  assert.equal(both.ok, false);
  assert.equal(both.errors.length, 2);
  assert.equal(both.sourceUrl, 'http://events.example.org');
  assert.match(both.quoteError, /required/);

  const none = validateSourceEvidence();
  assert.equal(none.ok, false);
  assert.equal(none.urlResult.code, 'EMPTY_URL');
});
