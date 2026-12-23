import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BADGE_TONES, normalizeBadgeTone, letterStatusTone, loanStatusTone,
  payrollStatusTone, vacancyApplicationTone,
} from '../src/components/statusTone.js';

test('badges normalize supported styles, legacy aliases and unknown values', () => {
  assert.deepEqual(BADGE_TONES.map(normalizeBadgeTone), BADGE_TONES);
  assert.equal(normalizeBadgeTone('success'), 'ok');
  assert.equal(normalizeBadgeTone('warning'), 'warn');
  for (const value of [undefined, null, 'unknown', 'ok danger', '__proto__', 1]) {
    assert.equal(normalizeBadgeTone(value), 'neutral');
  }
});

test('letter badges distinguish issued, pending and draft', () => {
  assert.deepEqual(['issued', 'pending', 'draft', 'unknown'].map(letterStatusTone),
    ['ok', 'warn', 'neutral', 'neutral']);
});

test('shared loan badges preserve disbursement and repayment meanings', () => {
  assert.deepEqual(['draft', 'pending', 'approved', 'active', 'paused', 'repaid', 'rejected', 'cancelled', 'unknown'].map(loanStatusTone),
    ['neutral', 'warn', 'info', 'ok', 'warn', 'ok', 'danger', 'danger', 'neutral']);
});

test('payroll draft is neutral; approved and paid are successful', () => {
  assert.deepEqual(['draft', 'approved', 'paid', undefined].map(payrollStatusTone),
    ['neutral', 'ok', 'ok', 'neutral']);
});

test('vacancy applicants see the same status meaning as management', () => {
  assert.deepEqual(['applied', 'shortlisted', 'selected', 'rejected', 'unknown'].map(vacancyApplicationTone),
    ['warn', 'info', 'ok', 'danger', 'neutral']);
});
