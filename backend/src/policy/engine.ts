import type { Analysis } from '../ai/types.ts';

/** Policy limits. test/policy-document.test.ts checks that refund-policy.md states the same numbers. */
export const POLICY = {
  refundWindowDays: 30,
  humanReviewAboveCents: 500_00,
  maxRecentRefunds: 3,
  recentRefundDays: 90,
  maxClarifications: 2,
} as const;

export type Decision = 'approved' | 'denied' | 'escalated' | 'needs_info';

export interface PolicyFacts {
  now: Date;
  orderStatus: 'processing' | 'shipped' | 'delivered';
  deliveredAt: Date | null;
  finalSale: boolean;
  amountCents: number;
  /** Refunds already approved on the same order, so a large refund can't be split into small ones. */
  approvedOnOrderCents: number;
  recentApprovedRefunds: number;
  accountFlagged: boolean;
  itemPreviouslyDenied: boolean;
  injectionSignals: string[];
  clarificationsAsked: number;
  /** null when the AI layer failed. */
  analysis: Analysis | null;
}

export interface RuleResult {
  ruleId: string;
  title: string;
  triggered: boolean;
  detail: string;
}

export interface PolicyOutcome {
  decision: Decision;
  ruleId: string;
  /** Internal explanation, for support staff only. */
  internalReason: string;
  /** Safe to show to the customer: never reveals fraud or injection signals. */
  customerReason: string;
  trace: RuleResult[];
}

interface Rule {
  id: string;
  title: string;
  decision: Decision;
  customerReason: string;
  /** Returns whether the rule applies, and why. */
  check: (facts: PolicyFacts) => [boolean, string];
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const DAY_MS = 86_400_000;
const FAULT_REASONS = ['damaged', 'defective', 'incorrect_item'];
const SPECIALIST = 'This request needs a closer look from one of our support specialists.';

const daysSince = (date: Date, now: Date) => Math.floor((now.getTime() - date.getTime()) / DAY_MS);

/** Negative once the refund window has closed. */
export const refundDaysLeft = (deliveredAt: Date, now = new Date()) =>
  POLICY.refundWindowDays - daysSince(deliveredAt, now);

/**
 * Ordered rules: the first one that triggers decides.
 * Denials based purely on order data come first, then everything that needs a person,
 * and only then the rules that depend on what the customer said. An approval is only
 * reachable after every earlier check has passed.
 */
const RULES: Rule[] = [
  {
    id: 'R1',
    title: 'Final sale',
    decision: 'denied',
    customerReason: 'This item was sold as final sale, and final sale items are not eligible for refunds.',
    check: (f) => [f.finalSale, f.finalSale ? 'Item is marked final sale.' : 'Item is not final sale.'],
  },
  {
    id: 'R2',
    title: 'Refund window',
    decision: 'denied',
    customerReason: `Refunds must be requested within ${POLICY.refundWindowDays} days of delivery, and that window has passed for this order.`,
    check: (f) => {
      if (!f.deliveredAt) return [false, 'Not delivered yet, so the window has not started.'];
      const days = daysSince(f.deliveredAt, f.now);
      return [days > POLICY.refundWindowDays, `Delivered ${days} day(s) ago; limit is ${POLICY.refundWindowDays}.`];
    },
  },
  {
    id: 'R3',
    title: 'Not yet delivered',
    decision: 'escalated',
    customerReason: 'This order has not been delivered yet, so a specialist will check the shipment and your options.',
    check: (f) => [f.orderStatus !== 'delivered', `Order status is "${f.orderStatus}".`],
  },
  {
    id: 'R4',
    title: 'Account review',
    decision: 'escalated',
    customerReason: SPECIALIST,
    check: (f) => [
      f.accountFlagged || f.recentApprovedRefunds >= POLICY.maxRecentRefunds,
      `Risk flag: ${f.accountFlagged ? 'yes' : 'no'}. Approved refunds in last ${POLICY.recentRefundDays} days: ${f.recentApprovedRefunds} (limit ${POLICY.maxRecentRefunds}).`,
    ],
  },
  {
    id: 'R5',
    title: 'Previously denied',
    decision: 'escalated',
    customerReason: 'We already reviewed a request for this item, so a specialist will take another look.',
    check: (f) => [
      f.itemPreviouslyDenied,
      f.itemPreviouslyDenied ? 'An earlier request for this item was denied.' : 'No earlier denial for this item.',
    ],
  },
  {
    id: 'R6',
    title: 'Suspicious or conflicting request',
    decision: 'escalated',
    customerReason: SPECIALIST,
    check: (f) => {
      const signals = f.injectionSignals.map((s) => `Pattern match: ${s}`);
      if (f.analysis?.manipulationAttempt) signals.push('AI flagged a manipulation attempt');
      if (f.analysis?.reason === 'not_received' && f.orderStatus === 'delivered') {
        signals.push('Customer says it never arrived, but the order is recorded as delivered');
      }
      signals.push(...(f.analysis?.contradictions ?? []).map((c) => `Contradiction: ${c}`));
      return [signals.length > 0, signals.join('. ') || 'No suspicious signals.'];
    },
  },
  {
    id: 'R7',
    title: 'High value',
    decision: 'escalated',
    customerReason: 'Because of its value, this refund has to be reviewed by one of our support specialists.',
    check: (f) => {
      const total = f.amountCents + f.approvedOnOrderCents;
      return [
        total > POLICY.humanReviewAboveCents,
        `This refund ${usd(f.amountCents)} + already approved on order ${usd(f.approvedOnOrderCents)} = ${usd(total)}; limit is ${usd(POLICY.humanReviewAboveCents)}.`,
      ];
    },
  },
  {
    id: 'R8',
    title: 'Uncertain assessment',
    decision: 'escalated',
    customerReason: SPECIALIST,
    check: (f) => {
      if (!f.analysis) return [true, 'AI analysis was unavailable; failing safe to human review.'];
      const { reason, confidence } = f.analysis;
      return [
        reason === 'other' || (confidence === 'low' && reason !== 'unclear'),
        `Reason "${reason}" with ${confidence} confidence.`,
      ];
    },
  },
];

const isUnclear = ({ reason, itemCondition }: Analysis) =>
  reason === 'unclear' || (reason === 'changed_mind' && itemCondition === 'unknown');

const CLARIFICATION_RULES: Rule[] = [
  {
    id: 'R9',
    title: 'More information',
    decision: 'escalated',
    customerReason: 'We could not settle this automatically, so a specialist will take it from here.',
    check: (f) => {
      const exhausted = isUnclear(f.analysis!) && f.clarificationsAsked >= POLICY.maxClarifications;
      return [exhausted, `${f.clarificationsAsked} of ${POLICY.maxClarifications} clarifying questions used.`];
    },
  },
  {
    id: 'R9',
    title: 'More information',
    decision: 'needs_info',
    customerReason: 'We need a little more information before we can decide.',
    check: (f) => [
      isUnclear(f.analysis!),
      `Reason "${f.analysis!.reason}", item condition "${f.analysis!.itemCondition}".`,
    ],
  },
  {
    id: 'R10',
    title: 'Opened item',
    decision: 'denied',
    customerReason: 'Opened or used items cannot be refunded for a change of mind.',
    check: (f) => [
      f.analysis!.reason === 'changed_mind' && f.analysis!.itemCondition === 'opened',
      `Reason "${f.analysis!.reason}", item condition "${f.analysis!.itemCondition}".`,
    ],
  },
  {
    id: 'R11',
    title: 'Damaged, defective or incorrect item',
    decision: 'approved',
    customerReason: 'The item arrived damaged, defective or incorrect, which qualifies for a full refund.',
    check: (f) => [FAULT_REASONS.includes(f.analysis!.reason), `Reason "${f.analysis!.reason}".`],
  },
  {
    id: 'R12',
    title: 'Change of mind',
    decision: 'approved',
    customerReason: 'The item is unopened and within the refund window, which qualifies for a full refund.',
    check: (f) => [
      f.analysis!.reason === 'changed_mind' && f.analysis!.itemCondition === 'unopened',
      `Reason "${f.analysis!.reason}", item condition "${f.analysis!.itemCondition}".`,
    ],
  },
];

/** Pure function: same facts in, same decision out. The AI never calls or overrides this. */
export function evaluatePolicy(facts: PolicyFacts): PolicyOutcome {
  const rules = facts.analysis ? [...RULES, ...CLARIFICATION_RULES] : RULES;
  const trace: RuleResult[] = [];
  let winner: { rule: Rule; detail: string } | null = null;

  // Every rule is evaluated, even after one has decided, so the audit trail is complete.
  for (const rule of rules) {
    const [triggered, detail] = rule.check(facts);
    trace.push({ ruleId: rule.id, title: rule.title, triggered, detail });
    if (triggered && !winner) winner = { rule, detail };
  }

  if (!winner) {
    // Fails safe: a combination no rule covers goes to a person, never to an approval.
    return {
      decision: 'escalated',
      ruleId: 'R8',
      internalReason: 'No policy rule matched.',
      customerReason: SPECIALIST,
      trace,
    };
  }
  return {
    decision: winner.rule.decision,
    ruleId: winner.rule.id,
    internalReason: `${winner.rule.title}: ${winner.detail}`,
    customerReason: winner.rule.customerReason,
    trace,
  };
}
