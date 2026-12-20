import { ArrowLeft, Bot, Check, Flag, Inbox, MessageSquareText, Scale, ScanSearch, ShieldAlert, TriangleAlert, UserRound, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { api, type AdminRefund, type AdminRefundDetail, type AuditEvent } from './api';
import { formatTime, formatUsd, useLatest, usePolling } from './lib';
import { Conversation, ProductTile, StatusBadge } from './ui';

/** decisionReason is stored as "Rule title: detail". */
function splitReason(reason: string | null): [title: string, detail: string] {
  if (!reason) return ['Not decided yet', ''];
  const at = reason.indexOf(': ');
  return at < 0 ? [reason, ''] : [reason.slice(0, at), reason.slice(at + 2)];
}

export function shortReason(r: AdminRefund): string {
  if (r.resolvedBy) return 'Decided by support';
  if (r.appealed) return 'Customer appealed';
  return splitReason(r.decisionReason)[0];
}

const REASON_LABEL: Record<string, string> = {
  damaged: 'Damaged',
  defective: 'Defective',
  incorrect_item: 'Wrong item',
  changed_mind: 'Change of mind',
  not_received: 'Not received',
  other: 'Other',
  unclear: 'Unclear',
};
const capitalize = (text = '') => text.charAt(0).toUpperCase() + text.slice(1);

const QUICK_NOTES = ["We've made an exception this time.", "We couldn't confirm the problem you described."];

interface DetailProps {
  id: string;
  token: string;
  onBack: () => void;
  onError: (error: unknown) => void;
  onResolved: (decision: 'approved' | 'denied', customerName: string) => void;
}

export function RequestDetail({ id, token, onBack, onError, onResolved }: DetailProps) {
  const [detail, setDetail] = useState<AdminRefundDetail | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useLatest();
  const refresh = () => load(api.detail(token, id), setDetail).catch(onError);
  usePolling(refresh, id, 4000);

  async function resolve(decision: 'approved' | 'denied') {
    setBusy(true);
    try {
      await api.resolve(token, id, decision, note);
      onResolved(decision, detail!.customerName);
      await refresh();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!detail) return <section className="panel detail"><div className="skeleton row-skeleton" /></section>;

  const [title, reason] = splitReason(detail.decisionReason);
  const found = detail.audit.findLast((e) => e.type === 'ai_analysis')?.detail;
  const rules = detail.audit.findLast((e) => e.detail.rules)?.detail.rules;
  const decidingRule = rules?.find((r) => r.triggered);

  return (
    <section className="panel detail" aria-label={`Request ${detail.id}`}>
      <header className="panel-head">
        <button className="icon-button back" onClick={onBack} aria-label="Back to requests"><ArrowLeft /></button>
        <ProductTile name={detail.itemName} />
        <div className="stack">
          <h2>{detail.itemName}</h2>
          <span className="muted">{detail.customerName}, {detail.orderId}, {detail.id}</span>
        </div>
        <strong className="amount">{formatUsd(detail.amountCents)}</strong>
        <StatusBadge status={detail.status} />
      </header>

      <div className="scroll detail-scroll">
        <section className={`verdict ${detail.status}`}>
          <h3>{detail.resolvedBy ? `${capitalize(detail.status)} by support` : detail.appealed ? 'The customer asked for a second look' : title}</h3>
          <p>{detail.appealed || detail.resolvedBy ? `Original decision: ${title}. ${reason}` : reason}</p>
        </section>

        <div className="columns">
          <section>
            <h3>Conversation</h3>
            <div className="thread"><Conversation messages={detail.messages} /></div>
          </section>

          <div>
            <section>
              <h3>What the AI found</h3>
              {found?.reason ? (
                <>
                  <dl className="facts">
                    <div><dt>Reason</dt><dd>{REASON_LABEL[found.reason] ?? found.reason}</dd></div>
                    <div><dt>Item condition</dt><dd>{capitalize(found.itemCondition)}</dd></div>
                    <div><dt>Confidence</dt><dd>{capitalize(found.confidence)}</dd></div>
                    <div><dt>Customer mood</dt><dd>{capitalize(found.sentiment)}</dd></div>
                  </dl>
                  {found.manipulationAttempt && <p className="alert"><ShieldAlert aria-hidden="true" /> Tries to manipulate the review</p>}
                  {found.contradictions?.map((c) => <p key={c} className="alert"><TriangleAlert aria-hidden="true" /> {c}</p>)}
                  {detail.aiSummary && <p className="muted">{detail.aiSummary}</p>}
                </>
              ) : (
                <p className="muted">{detail.aiMode === 'seed' ? 'This request came with the sample data, so there is no AI analysis.' : 'The AI was not available for this request.'}</p>
              )}
            </section>

            {rules && (
              <section>
                <h3>Policy</h3>
                {decidingRule && <p className="deciding"><span>{decidingRule.ruleId}</span> {decidingRule.title} decided this request.</p>}
                <details>
                  <summary>All policy checks</summary>
                  <ul className="rules">
                    {rules.map((r, i) => (
                      <li key={i} className={r.triggered ? 'hit' : ''}>
                        {r.triggered ? <Flag aria-label="Applies" /> : <Check aria-label="Does not apply" />}
                        <span><strong>{r.ruleId} {r.title}</strong><span className="muted">{r.detail}</span></span>
                      </li>
                    ))}
                  </ul>
                </details>
              </section>
            )}
          </div>
        </div>

        <section>
          <h3>Audit trail</h3>
          <ol className="audit">{detail.audit.map((event) => <AuditEntry key={event.id} event={event} />)}</ol>
        </section>
      </div>

      {detail.status === 'escalated' && (
        <footer className="decide">
          <div className="note-head">
            <label htmlFor="note">Note to customer <span className="muted">(required)</span></label>
            <span className="quick">
              {QUICK_NOTES.map((text) => <button key={text} type="button" onClick={() => setNote(text)}>{text}</button>)}
            </span>
          </div>
          <div className="decide-row">
            <textarea id="note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Explain your decision. The customer will see this." />
            <button className="danger" disabled={busy || !note.trim()} onClick={() => resolve('denied')}>Deny refund</button>
            <button className="primary" disabled={busy || !note.trim()} onClick={() => resolve('approved')}>Approve refund</button>
          </div>
        </footer>
      )}
    </section>
  );
}

const EVENT_ICON: Record<string, LucideIcon> = {
  received: Inbox,
  security_scan: ScanSearch,
  ai_analysis: Bot,
  ai_error: TriangleAlert,
  policy_decision: Scale,
  reply: MessageSquareText,
  appealed: UserRound,
  human_decision: UserRound,
};

function AuditEntry({ event }: { event: AuditEvent }) {
  const { model, latencyMs, inputTokens, outputTokens, rejectedReply, note } = event.detail;
  const Icon = EVENT_ICON[event.type] ?? Check;
  return (
    <li>
      <Icon aria-hidden="true" strokeWidth={1.75} />
      <div>
        <p>{event.summary}</p>
        {model && (
          <p className="muted">
            {model}
            {latencyMs ? `, ${(latencyMs / 1000).toFixed(1)}s` : ''}
            {inputTokens !== undefined && `, ${inputTokens} tokens in, ${outputTokens} out`}
          </p>
        )}
        {note && <p className="muted">Note: {note}</p>}
        {rejectedReply && <p className="muted">Rejected text: {rejectedReply}</p>}
      </div>
      <time className="muted" dateTime={event.createdAt}>{formatTime(event.createdAt)}</time>
    </li>
  );
}
