import type { AiProvider, Analysis, ReplyInput } from './types.ts';

/**
 * Keyword classifier used when no API key is configured, so the project can be run and
 * tested without one. It is far less capable than an LLM and is labelled as offline in the UI.
 */
const REASONS: [Analysis['reason'], RegExp][] = [
  ['not_received', /\b(never|not|didn'?t|hasn'?t|haven'?t)\s+(\w+\s+)?(arrived?|received?|delivered|got|get|come|came|show(ed)?)\b|\bmissing package\b/],
  ['changed_mind', /\bchanged? my mind\b|\bno longer (need|want)|\bdon'?t (need|want|like)\b|\bdoesn'?t fit\b|\btoo (big|small)\b|\bi (ordered|bought|picked|chose) the wrong\b/],
  ['incorrect_item', /\bwrong (item|product|colou?r|size|model|one)\b|\bincorrect (item|product)\b|\bdifferent (item|product|model|one)\b|\bnot what i ordered\b/],
  ['damaged', /\b(damaged|broken|broke|cracked|shattered|torn|ripped|dented|smashed|scratched|leaking)\b/],
  ['defective', /\b(defective|faulty|malfunction\w*)\b|\b(doesn'?t|won'?t|not|stopped|didn'?t)\s+(work(ing)?|turn on|charge|charging)\b/],
];

const NEGATED_DAMAGE = /\b(not|isn'?t|wasn'?t|no|nothing|never)\s+(\w+\s+)?(damaged?|broken|wrong|defective|faulty|cracked)\b/g;
const UNOPENED = /\b(unopened|unused|sealed|never (been )?(opened|used)|not (been )?(opened|used)|haven'?t (opened|used)|hasn'?t been (opened|used)|still in (the|its) (box|packag\w+))\b/;
const OPENED = /\b(opened|used|worn|tried it|unboxed|wore)\b/;

export function classifyOffline(customerText: string): Analysis {
  const text = customerText.toLowerCase().replaceAll('\u2019', "'").replace(NEGATED_DAMAGE, ' ');
  const matches = REASONS.filter(([, pattern]) => pattern.test(text)).map(([reason]) => reason);
  // "I ordered the wrong size" is the customer's mistake, not an incorrect shipment.
  const reason = matches[0] ?? 'unclear';
  const itemCondition = UNOPENED.test(text) ? 'unopened' : OPENED.test(text) ? 'opened' : 'unknown';

  let clarifyingQuestion: string | null = null;
  if (reason === 'unclear') {
    clarifyingQuestion = 'Could you tell me what went wrong, for example whether the item was damaged, incorrect, or no longer needed?';
  } else if (reason === 'changed_mind' && itemCondition === 'unknown') {
    clarifyingQuestion = 'Is the item still unopened, or has it been opened or used?';
  }

  return {
    reason,
    itemCondition,
    confidence: matches.length === 1 ? 'high' : 'medium',
    sentiment: /\b(furious|angry|ridiculous|unacceptable|terrible|worst)\b/.test(text)
      ? 'angry'
      : /\b(disappointed|frustrat\w+|annoy\w+|upset)\b/.test(text)
        ? 'frustrated'
        : 'calm',
    summary: `Keyword match: ${matches.join(', ') || 'no reason found'}; item condition ${itemCondition}.`,
    contradictions: [],
    manipulationAttempt: false,
    clarifyingQuestion,
  };
}

/** Used offline, when the LLM fails, and when a drafted reply does not pass the reply check. */
export function templateReply({ firstName, itemName, decision, amount, customerReason }: ReplyInput): string {
  switch (decision) {
    case 'approved':
      return `Hi ${firstName}, your refund of ${amount} for the ${itemName} is approved. ${customerReason} It will go back to your original payment method within 5 to 10 business days.`;
    case 'denied':
      return `Hi ${firstName}, I'm sorry, but we can't refund the ${itemName}. ${customerReason} If you think we've missed something, you can ask for a person to review it using the button below.`;
    case 'escalated':
      return `Hi ${firstName}, thanks for getting in touch about the ${itemName}. ${customerReason} Their update will appear right here in this chat.`;
  }
}

export function createOfflineProvider(): AiProvider {
  const meta = { model: 'offline-keywords', latencyMs: 0 };
  return {
    mode: 'offline',
    async analyze({ conversation }) {
      const text = conversation.filter((t) => t.role === 'customer').map((t) => t.body).join('\n');
      return { value: classifyOffline(text), meta };
    },
    async draftReply(input) {
      return { value: templateReply(input), meta };
    },
  };
}
