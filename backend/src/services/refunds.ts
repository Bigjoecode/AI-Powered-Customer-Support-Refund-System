import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { describeAiError } from '../ai/errors.ts';
import { detectInjection, findReplyProblem } from '../ai/guards.ts';
import { templateReply } from '../ai/offline.ts';
import type { AiProvider, Analysis, ReplyInput } from '../ai/types.ts';
import { transaction } from '../data/database.ts';
import { createRepository, type ItemRow, type RequestRow } from '../data/repository.ts';
import { ApiError } from '../errors.ts';
import { evaluatePolicy, POLICY, type PolicyOutcome } from '../policy/engine.ts';

const DAY_MS = 86_400_000;
const DEFAULT_QUESTION = 'Could you tell me why you would like a refund, and whether the item has been opened or used?';
const formatUsd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/**
 * The refund workflow. Each customer message goes through:
 *   record -> scan -> AI analysis -> policy decision (code) -> AI reply -> reply check
 * and every step is written to the audit trail.
 */
export function createRefundService(db: DatabaseSync, ai: AiProvider) {
  const repo = createRepository(db);

  function getOwnRequest(customerId: string, requestId: string): RequestRow {
    const request = repo.getRequest(requestId);
    // Same answer for "missing" and "someone else's", so IDs cannot be probed.
    if (!request || request.customer_id !== customerId) throw new ApiError(404, 'not_found', 'Refund request not found.');
    return request;
  }

  async function analyze(request: RequestRow, item: ItemRow): Promise<Analysis | null> {
    const conversation = repo.listMessages(request.id).map((m) => ({
      role: m.role === 'customer' ? ('customer' as const) : ('assistant' as const),
      body: m.body,
    }));
    try {
      const { value, meta } = await ai.analyze({
        order: {
          status: item.order_status,
          deliveredDaysAgo: item.delivered_at ? Math.floor((Date.now() - Date.parse(item.delivered_at)) / DAY_MS) : null,
          itemName: item.name,
          itemCategory: item.category,
          quantity: item.quantity,
        },
        conversation,
      });
      repo.addAudit(request.id, 'ai_analysis', `Classified as "${value.reason}" with ${value.confidence} confidence`, { ...value, ...meta });
      return value;
    } catch (error) {
      const message = describeAiError(error);
      console.error(`[ai] analysis failed for ${request.id}: ${message}`);
      repo.addAudit(request.id, 'ai_error', `AI analysis failed: ${message}`);
      return null;
    }
  }

  /** Reads the history and saves the decision in one transaction, so parallel requests can't both slip under a limit. */
  function decide(request: RequestRow, item: ItemRow, analysis: Analysis | null, injectionSignals: string[]): PolicyOutcome {
    return transaction(db, () => {
      const now = new Date();
      const outcome = evaluatePolicy({
        now,
        orderStatus: item.order_status,
        deliveredAt: item.delivered_at ? new Date(item.delivered_at) : null,
        finalSale: item.final_sale === 1,
        amountCents: request.amount_cents,
        approvedOnOrderCents: repo.approvedOnOrder(item.order_id),
        recentApprovedRefunds: repo.countApprovedSince(request.customer_id, new Date(now.getTime() - POLICY.recentRefundDays * DAY_MS)),
        accountFlagged: repo.getCustomer(request.customer_id)!.flagged === 1,
        itemPreviouslyDenied: repo.wasDenied(request.item_id),
        injectionSignals,
        clarificationsAsked: request.clarifications,
        analysis,
      });
      const saved = repo.updateRequest(request.id, 'processing', {
        status: outcome.decision,
        rule_id: outcome.ruleId,
        decision_reason: outcome.internalReason,
        reason: analysis?.reason ?? null,
        ai_summary: analysis?.summary ?? null,
        sentiment: analysis?.sentiment ?? null,
        suspicious: outcome.trace.some((r) => r.ruleId === 'R6' && r.triggered) ? 1 : 0,
        clarifications: request.clarifications + (outcome.decision === 'needs_info' ? 1 : 0),
      });
      if (!saved) throw new ApiError(409, 'request_changed', 'This request changed while it was being processed. Please refresh.');
      repo.addAudit(request.id, 'policy_decision', `Decision: ${outcome.decision} by ${outcome.ruleId}. ${outcome.internalReason}`, { rules: outcome.trace });
      return outcome;
    });
  }

  async function writeReply(request: RequestRow, outcome: PolicyOutcome, analysis: Analysis | null): Promise<string> {
    const amount = formatUsd(request.amount_cents);
    const { decision } = outcome;

    if (decision === 'needs_info') {
      const question = analysis?.clarifyingQuestion ?? '';
      const problem = findReplyProblem(question, decision, amount);
      repo.addAudit(request.id, 'reply', problem ? `Used the standard question (${problem})` : 'Asked the question suggested by the AI');
      return problem ? DEFAULT_QUESTION : question;
    }

    const input: ReplyInput = {
      firstName: request.customer_name.split(' ')[0]!,
      itemName: request.item_name,
      decision,
      amount,
      customerReason: outcome.customerReason,
      sentiment: analysis?.sentiment ?? 'calm',
    };
    // If the AI just failed, don't make the customer wait for a second failure.
    if (!analysis) {
      repo.addAudit(request.id, 'reply', 'Used the standard reply (AI unavailable)');
      return templateReply(input);
    }
    try {
      const { value, meta } = await ai.draftReply(input);
      const problem = findReplyProblem(value, decision, amount);
      if (!problem) {
        repo.addAudit(request.id, 'reply', 'AI reply passed the reply check', meta);
        return value;
      }
      repo.addAudit(request.id, 'reply', `AI reply rejected (${problem}); used the standard reply`, { ...meta, rejectedReply: value });
    } catch (error) {
      const message = describeAiError(error);
      console.error(`[ai] reply failed for ${request.id}: ${message}`);
      repo.addAudit(request.id, 'reply', `Used the standard reply (${message})`);
    }
    return templateReply(input);
  }

  async function process(requestId: string): Promise<RequestRow> {
    const request = repo.getRequest(requestId)!;
    const item = repo.getItem(request.item_id)!;

    const customerText = repo.listMessages(requestId).filter((m) => m.role === 'customer').map((m) => m.body).join('\n');
    const injectionSignals = detectInjection(customerText);
    repo.addAudit(requestId, 'security_scan', injectionSignals.length ? `Suspicious patterns: ${injectionSignals.join(', ')}` : 'No injection patterns found', { signals: injectionSignals });

    const analysis = await analyze(request, item);
    const outcome = decide(request, item, analysis, injectionSignals);
    const reply = await writeReply(request, outcome, analysis);
    repo.addMessage(requestId, 'assistant', reply);
    return repo.getRequest(requestId)!;
  }

  return {
    repo,
    getOwnRequest,

    async submit(customerId: string, itemId: string, message: string): Promise<RequestRow> {
      const item = repo.getItem(itemId);
      if (!item || item.customer_id !== customerId) throw new ApiError(404, 'not_found', 'Order item not found.');
      const id = `RF-${randomBytes(4).toString('hex').toUpperCase()}`;
      transaction(db, () => {
        // Checked inside the transaction; the unique index backs it up.
        if (repo.findActiveRequest(itemId)) {
          throw new ApiError(409, 'already_requested', 'There is already a refund request for this item.');
        }
        const amountCents = item.price_cents * item.quantity;
        repo.insertRequest({ id, customerId, itemId, amountCents, aiMode: ai.mode });
        repo.addMessage(id, 'customer', message);
        repo.addAudit(id, 'received', `Request received for ${item.name} (${formatUsd(amountCents)}) on ${item.order_id}`);
      });
      return process(id);
    },

    async answer(customerId: string, requestId: string, message: string): Promise<RequestRow> {
      getOwnRequest(customerId, requestId);
      transaction(db, () => {
        if (!repo.updateRequest(requestId, 'needs_info', { status: 'processing' })) {
          throw new ApiError(409, 'not_waiting', 'This request is not waiting for a reply.');
        }
        repo.addMessage(requestId, 'customer', message);
        repo.addAudit(requestId, 'received', 'Customer answered the question');
      });
      return process(requestId);
    },

    appeal(customerId: string, requestId: string): RequestRow {
      const request = getOwnRequest(customerId, requestId);
      transaction(db, () => {
        if (request.status !== 'denied' || request.appealed || request.resolved_by) {
          throw new ApiError(409, 'cannot_appeal', 'This decision cannot be sent for another review.');
        }
        if (repo.findActiveRequest(request.item_id)) {
          throw new ApiError(409, 'already_requested', 'There is already an open request for this item.');
        }
        repo.updateRequest(requestId, 'denied', { status: 'escalated', appealed: 1 });
        repo.addMessage(requestId, 'assistant', 'Thanks, I have passed this to a support specialist. Their decision will appear right here in this chat.');
        repo.addAudit(requestId, 'appealed', 'Customer asked for a person to review the denial');
      });
      return repo.getRequest(requestId)!;
    },

    resolve(requestId: string, decision: 'approved' | 'denied', note: string): RequestRow {
      const request = repo.getRequest(requestId);
      if (!request) throw new ApiError(404, 'not_found', 'Refund request not found.');
      transaction(db, () => {
        if (!repo.updateRequest(requestId, 'escalated', { status: decision, resolved_by: 'support' })) {
          throw new ApiError(409, 'not_escalated', 'Only escalated requests can be resolved.');
        }
        const result =
          decision === 'approved'
            ? `A support specialist approved your refund of ${formatUsd(request.amount_cents)}. It will go back to your original payment method within 5 to 10 business days.`
            : 'A support specialist reviewed your request and could not approve this refund.';
        repo.addMessage(requestId, 'agent', `${result}\n\n${note}`);
        repo.addAudit(requestId, 'human_decision', `Support ${decision} the request`, { note });
      });
      return repo.getRequest(requestId)!;
    },

    /** If the server stopped in the middle of a request, finish it safely instead of leaving the customer waiting. */
    recoverInterrupted(): number {
      const stuck = repo.listStuckRequests();
      for (const request of stuck) {
        transaction(db, () => {
          repo.updateRequest(request.id, 'processing', { status: 'escalated', rule_id: 'R8', decision_reason: 'Uncertain assessment: processing was interrupted.' });
          repo.addMessage(request.id, 'assistant', 'A support specialist will review your request. Their update will appear right here in this chat.');
          repo.addAudit(request.id, 'recovered', 'Processing was interrupted by a restart; sent to human review');
        });
      }
      const unanswered = repo.listUnanswered();
      for (const { id, status, customer_name, item_name, amount_cents } of unanswered) {
        const reply =
          status === 'needs_info' || status === 'processing'
            ? DEFAULT_QUESTION
            : templateReply({
                firstName: customer_name.split(' ')[0]!,
                itemName: item_name,
                decision: status,
                amount: formatUsd(amount_cents),
                customerReason: '',
                sentiment: 'calm',
              }).replace(/ {2,}/g, ' ');
        repo.addMessage(id, 'assistant', reply);
        repo.addAudit(id, 'recovered', 'A restart interrupted the reply; sent the standard reply');
      }
      return stuck.length + unanswered.length;
    },
  };
}

export type RefundService = ReturnType<typeof createRefundService>;
