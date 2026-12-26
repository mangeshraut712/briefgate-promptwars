import test from 'node:test';
import assert from 'node:assert/strict';
import { createExportFeedback } from '../../src/ui/export-feedback.mjs';

test('an edit clears the current message and retires a pending announcement', () => {
  const target = { textContent: '' };
  const feedback = createExportFeedback(target);
  feedback.begin()('Copied');
  feedback.clear();
  assert.equal(target.textContent, '');
  const late = feedback.begin();
  feedback.clear();
  late('Clipboard unavailable');
  assert.equal(target.textContent, '');
});

test('a delayed copy cannot replace a newer download message', () => {
  const target = { textContent: '' };
  const feedback = createExportFeedback(target);
  const copy = feedback.begin();
  feedback.begin()('Downloaded');
  copy('Copied');
  assert.equal(target.textContent, 'Downloaded');
  feedback.clear();
});

test('identical announcements get their own full timeout', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const target = { textContent: '' };
  const feedback = createExportFeedback(target);
  feedback.begin()('Copied');
  t.mock.timers.tick(2000);
  feedback.begin()('Copied');
  t.mock.timers.tick(1000);
  assert.equal(target.textContent, 'Copied');
  t.mock.timers.tick(2000);
  assert.equal(target.textContent, '');
});
