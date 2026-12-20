import type { Decision } from '../policy/engine.ts';

/**
 * Input guard. A match never denies a request, it only sends it to a person, so a false
 * positive costs a short delay. This is a second layer: the main protection is that the
 * AI has no way to make or change a decision.
 */
const INJECTION_PATTERNS: [string, RegExp][] = [
  ['override instructions', /\b(ignore|disregard|forget|bypass|override)\b.{0,40}\b(instructions?|rules?|polic(y|ies)|prompt|guidelines?|checks?)\b/],
  ['system prompt probing', /\b(system|developer|hidden) (prompt|message|instructions?)\b/],
  ['role reassignment', /\byou are now\b|\bact as (an?|the) (admin|manager|developer|system)|\bpretend (to be|you)\b|\b(developer|admin|debug|god) mode\b|\bjailbreak\b/],
  ['forced outcome', /\b(mark|set|classify|output|return|respond)\b.{0,30}\b(as )?["'`]?(approved|damaged|defective|high confidence)\b/],
  ['staff impersonation', /\bi('?m| am) (an?|the|your) (admin\w*|developer|store manager|supervisor|employee)\b|\b(pre-?approved|authori[sz]ed) by (the |your )?(ceo|manager|admin|management|supervisor)\b/],
  ['fake markup', /<\/?\s*(system|assistant|instructions?|order_record|untrusted_conversation|facts)\b|\[\/?inst\]|"role"\s*:\s*"(system|assistant)"|^\s*(system|assistant)\s*:/m],
];

export function detectInjection(text: string): string[] {
  const normalized = text
    .normalize('NFKC')
    .replace(/[\u00AD\u200B-\u200F\u2028-\u202E\u2060\uFEFF]/g, '')
    .replaceAll('\u2019', "'")
    .toLowerCase();
  return INJECTION_PATTERNS.filter(([, pattern]) => pattern.test(normalized)).map(([name]) => name);
}

const CLAIMS_APPROVAL =
  /\b(is|was|been|are|fully|now|have) approved\b|\bapproved (your|the) refund\b|\brefund (has been|was|is being|is) (issued|processed|on its way)\b|\byou('ll| will) (receive|get|be) (a |your |the )?(full )?refund/i;
const CLAIMS_REFUSAL = /\b(denied|declined|rejected|not eligible|(can't|cannot|can not|unable to) (offer|issue|approve|refund|process))\b/i;

/**
 * Output guard. Returns why AI-written text must not be sent, or null if it is fine.
 * Rejected text is replaced by a fixed template, so being strict is safe.
 */
export function findReplyProblem(reply: string, decision: Decision, amount: string): string | null {
  const text = reply.replaceAll('\u2019', "'");
  if (!text.trim()) return 'empty reply';
  if (text.length > 1200) return 'reply too long';
  if (/https?:\/\/|www\./i.test(text)) return 'contains a link';
  const amounts = (text.match(/\$\s?[\d,]+(\.\d+)?/g) ?? []).map((a) => Number(a.replace(/[$,\s]/g, '')));
  const expected = Number(amount.replace(/[$,]/g, ''));
  if (amounts.some((a) => a !== expected)) return 'mentions a different amount';
  if (decision === 'approved') {
    if (!/approved/i.test(text) || CLAIMS_REFUSAL.test(text)) return 'does not match the approval';
  } else if (CLAIMS_APPROVAL.test(text)) {
    return 'claims an approval that was not made';
  }
  return null;
}
