import { ArrowLeft, ArrowUp, Ban, Check, Clock, LoaderCircle, PackageOpen, PackageX, Shuffle, Undo2, Unplug, UserRound, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, RequestError, shownStatus, type CustomerRefund, type Item } from './api';
import { errorText, formatUsd, usePolling } from './lib';
import { Conversation, ProductTile, Receipt, StatusBadge } from './ui';

type Reason = [icon: LucideIcon, label: string, message: string];
const DELIVERED_REASONS: Reason[] = [
  [PackageX, 'Arrived damaged', 'It arrived damaged'],
  [Unplug, "Doesn't work", "It doesn't work"],
  [Shuffle, 'Wrong item', 'I received the wrong item'],
  [Undo2, 'Changed my mind', 'I changed my mind'],
];
const UNDELIVERED_REASONS: Reason[] = [
  [PackageOpen, "It hasn't arrived", "My order hasn't arrived yet"],
  [Undo2, 'Cancel my order', 'I changed my mind and want to cancel this order'],
];

/** Sets expectations before the customer writes anything. */
function eligibility(item: Item): [tone: 'good' | 'warn', text: string] {
  if (item.finalSale) return ['warn', "Final sale items can't be refunded automatically. You can still ask a person to review your request."];
  if (item.refundDaysLeft === null) return ['warn', "This order hasn't been delivered yet, so a specialist will help with it."];
  if (item.refundDaysLeft < 0) return ['warn', 'The refund window for this order has closed. You can still ask a person to review your request.'];
  if (item.refundDaysLeft === 0) return ['good', 'Today is the last day to request a refund.'];
  return ['good', `You have ${item.refundDaysLeft} ${item.refundDaysLeft === 1 ? 'day' : 'days'} left to request a refund.`];
}

interface ChatProps {
  item: Item;
  /** Newest first. */
  refunds: CustomerRefund[];
  token: string;
  onBack: () => void;
  onChange: () => Promise<void>;
  onError: (error: unknown) => void;
}

export function Chat({ item, refunds, token, onBack, onChange, onError }: ChatProps) {
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<{ text: string; after: number } | null>(null);
  const [error, setError] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const latest = refunds[0];
  const messages = [...refunds].reverse().flatMap((r) => r.messages);
  // Show the sent message right away, until polling returns the saved copy.
  const unsaved = pending?.text && messages.length <= pending.after ? pending.text : null;
  const working = Boolean(pending?.text) || Boolean(latest?.stage);
  const busy = pending !== null || working;
  const settled = latest && !busy ? latest : null;
  const canWrite = !busy && (!latest || latest.status === 'needs_info' || latest.status === 'denied');

  // Follow the request closely while the customer is watching it.
  usePolling(() => void onChange(), item.id, busy ? 700 : null);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages.length, busy, latest?.status]);

  async function run(action: () => Promise<unknown>, text = '') {
    setError('');
    setPending({ text, after: messages.length });
    setDraft('');
    try {
      await action();
      await onChange();
    } catch (e) {
      setDraft(text); // Nothing the customer typed is lost.
      if (e instanceof RequestError && e.status === 401) onError(e);
      else setError(errorText(e));
    } finally {
      setPending(null);
    }
  }

  function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || !canWrite) return;
    void run(() => (latest?.status === 'needs_info' ? api.answer(token, latest.id, text) : api.submit(token, item.id, text)), text);
  }

  const [tone, note] = eligibility(item);
  return (
    <section className="panel chat" aria-label={`Refund chat for ${item.name}`}>
      <header className="panel-head">
        <button className="icon-button back" onClick={onBack} aria-label="Back to orders"><ArrowLeft /></button>
        <ProductTile name={item.name} />
        <div className="stack">
          <h2>{item.name}</h2>
          <span className="muted">{item.orderId}, {formatUsd(item.amountCents)}</span>
        </div>
        {latest && <StatusBadge status={pending ? 'processing' : shownStatus(latest)} />}
      </header>

      <div className="log" ref={log} role="log" aria-label="Conversation" tabIndex={0}>
        {messages.length === 0 && !pending ? (
          <div className="start">
            <ProductTile name={item.name} large />
            <h3>What went wrong?</h3>
            <p className={`note ${tone}`}>{note}</p>
            <div className="reasons">
              {(item.deliveredAt ? DELIVERED_REASONS : UNDELIVERED_REASONS).map(([Icon, label, message]) => (
                <button key={label} onClick={() => { setDraft(message); input.current?.focus(); }}>
                  <Icon aria-hidden="true" strokeWidth={1.5} /> {label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="thread">
            <Conversation messages={messages} customerLabel="You" />
            {unsaved && <Conversation messages={[{ id: -1, role: 'customer', body: unsaved }]} customerLabel="You" />}
            {working && <Progress replying={latest?.stage === 'replying'} />}
            {settled && <Outcome item={item} refund={settled} onAppeal={() => run(() => api.appeal(token, settled.id))} />}
          </div>
        )}
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {(!latest || busy || canWrite) && (
        <form className="composer" onSubmit={send}>
          <textarea
            ref={input}
            aria-label="Your message"
            placeholder={latest?.status === 'needs_info' ? 'Type your answer' : latest?.status === 'denied' ? 'Something new to add? Send another request' : 'Tell us what happened'}
            value={draft}
            maxLength={2000}
            rows={1}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
            }}
          />
          <button className="send" aria-label="Send" disabled={!canWrite || !draft.trim()}><ArrowUp aria-hidden="true" /></button>
        </form>
      )}
    </section>
  );
}

/** Driven by the server's real progress, not a timer. */
function Progress({ replying }: { replying: boolean }) {
  const steps: [label: string, done: boolean][] = [
    ['Reading your message', replying],
    ['Checking the refund policy', replying],
    ['Writing your answer', false],
  ];
  const current = replying ? 2 : 0;
  return (
    <ol className="progress">
      {steps.map(([label, done], i) => (
        <li key={label} className={done ? 'done' : i === current ? 'current' : ''}>
          {done ? <Check aria-hidden="true" /> : i === current ? <LoaderCircle aria-hidden="true" /> : <span className="dot" />}
          {label}
        </li>
      ))}
    </ol>
  );
}

function Outcome({ item, refund, onAppeal }: { item: Item; refund: CustomerRefund; onAppeal: () => void }) {
  const byPerson = refund.messages.at(-1)?.role === 'agent';
  switch (refund.status) {
    case 'approved':
      return (
        <Receipt
          item={item.name}
          orderId={item.orderId}
          amountCents={item.amountCents}
          reference={refund.id}
          approvedBy={byPerson ? 'Approved by a support specialist' : 'Decided automatically'}
        />
      );
    case 'denied':
      return (
        <section className="outcome denied">
          <span className="outcome-icon"><Ban aria-hidden="true" /></span>
          <div>
            <h3>{byPerson ? 'Final decision: not refunded' : 'Not eligible for a refund'}</h3>
            <p>{refund.canAppeal ? 'Think we missed something? A support specialist can take a second look.' : `Reference ${refund.id}`}</p>
            {refund.canAppeal && <button className="secondary" onClick={onAppeal}><UserRound aria-hidden="true" /> Ask for a person to review this</button>}
          </div>
        </section>
      );
    case 'escalated':
      return (
        <section className="outcome escalated">
          <span className="outcome-icon"><Clock aria-hidden="true" /></span>
          <div>
            <h3>A specialist is reviewing this</h3>
            <p>Their decision will appear here. You don't need to do anything.</p>
            <ol className="track">
              <li className="done">Request sent</li>
              <li className="current">In review</li>
              <li>Decision</li>
            </ol>
          </div>
        </section>
      );
    default:
      return null;
  }
}
