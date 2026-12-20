import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Analysis } from '../src/ai/types.ts';
import { evaluatePolicy, POLICY, type PolicyFacts } from '../src/policy/engine.ts';

const now = new Date('2026-06-30T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);

const analysis = (overrides: Partial<Analysis> = {}): Analysis => ({
  reason: 'damaged',
  itemCondition: 'unknown',
  confidence: 'high',
  sentiment: 'calm',
  summary: '',
  contradictions: [],
  manipulationAttempt: false,
  clarifyingQuestion: null,
  ...overrides,
});

const facts = (overrides: Partial<PolicyFacts> = {}): PolicyFacts => ({
  now,
  orderStatus: 'delivered',
  deliveredAt: daysAgo(5),
  finalSale: false,
  amountCents: 100_00,
  approvedOnOrderCents: 0,
  recentApprovedRefunds: 0,
  accountFlagged: false,
  itemPreviouslyDenied: false,
  injectionSignals: [],
  clarificationsAsked: 0,
  analysis: analysis(),
  ...overrides,
});

const changedMind = (itemCondition: Analysis['itemCondition']) => analysis({ reason: 'changed_mind', itemCondition });

const cases: [name: string, overrides: Partial<PolicyFacts>, decision: string, ruleId: string][] = [
  ['damaged item is approved', {}, 'approved', 'R11'],
  ['incorrect item is approved', { analysis: analysis({ reason: 'incorrect_item' }) }, 'approved', 'R11'],
  ['final sale is denied even when damaged', { finalSale: true }, 'denied', 'R1'],
  ['day 30 is inside the window', { deliveredAt: daysAgo(30) }, 'approved', 'R11'],
  ['day 31 is outside the window', { deliveredAt: daysAgo(31) }, 'denied', 'R2'],
  ['undelivered order goes to a person', { orderStatus: 'shipped', deliveredAt: null }, 'escalated', 'R3'],
  ['flagged account goes to a person', { accountFlagged: true }, 'escalated', 'R4'],
  ['third recent refund goes to a person', { recentApprovedRefunds: 3 }, 'escalated', 'R4'],
  ['two recent refunds are fine', { recentApprovedRefunds: 2 }, 'approved', 'R11'],
  ['retry after a denial goes to a person', { itemPreviouslyDenied: true }, 'escalated', 'R5'],
  ['injection pattern goes to a person', { injectionSignals: ['override instructions'] }, 'escalated', 'R6'],
  ['AI-flagged manipulation goes to a person', { analysis: analysis({ manipulationAttempt: true }) }, 'escalated', 'R6'],
  ['contradiction goes to a person', { analysis: analysis({ contradictions: ['x'] }) }, 'escalated', 'R6'],
  ['"never arrived" on a delivered order goes to a person', { analysis: analysis({ reason: 'not_received' }) }, 'escalated', 'R6'],
  ['exactly $500 is not above $500', { amountCents: 500_00 }, 'approved', 'R11'],
  ['$500.01 goes to a person', { amountCents: 500_01 }, 'escalated', 'R7'],
  ['split refunds count together', { amountCents: 290_00, approvedOnOrderCents: 320_00 }, 'escalated', 'R7'],
  ['AI failure never approves', { analysis: null }, 'escalated', 'R8'],
  ['AI failure still denies on order data', { analysis: null, finalSale: true }, 'denied', 'R1'],
  ['low confidence goes to a person', { analysis: analysis({ confidence: 'low' }) }, 'escalated', 'R8'],
  ['unclear reason asks a question', { analysis: analysis({ reason: 'unclear', confidence: 'low' }) }, 'needs_info', 'R9'],
  ['unknown condition asks a question', { analysis: changedMind('unknown') }, 'needs_info', 'R9'],
  ['questions run out', { analysis: changedMind('unknown'), clarificationsAsked: 2 }, 'escalated', 'R9'],
  ['opened + change of mind is denied', { analysis: changedMind('opened') }, 'denied', 'R10'],
  ['unopened + change of mind is approved', { analysis: changedMind('unopened') }, 'approved', 'R12'],
  ['final sale wins over injection', { finalSale: true, injectionSignals: ['x'] }, 'denied', 'R1'],
];

for (const [name, overrides, decision, ruleId] of cases) {
  test(name, () => {
    const outcome = evaluatePolicy(facts(overrides));
    assert.deepEqual([outcome.decision, outcome.ruleId], [decision, ruleId]);
  });
}

test('customer reason does not reveal risk signals', () => {
  for (const overrides of [{ accountFlagged: true }, { injectionSignals: ['override instructions'] }]) {
    assert.doesNotMatch(evaluatePolicy(facts(overrides)).customerReason, /risk|flag|suspicious|inject|fraud/i);
  }
});

test('the policy document states the limits the engine uses', () => {
  const document = readFileSync(new URL('../policy/refund-policy.md', import.meta.url), 'utf8');
  for (const text of [
    `within ${POLICY.refundWindowDays} days of delivery`,
    `above $${POLICY.humanReviewAboveCents / 100}`,
    `${POLICY.maxRecentRefunds} or more approved refunds in the last ${POLICY.recentRefundDays} days`,
    `After ${POLICY.maxClarifications} unanswered questions`,
  ]) assert.ok(document.includes(text), `missing: ${text}`);
  for (const { ruleId } of evaluatePolicy(facts()).trace) assert.ok(document.includes(`**${ruleId} -`), `missing ${ruleId}`);
});
