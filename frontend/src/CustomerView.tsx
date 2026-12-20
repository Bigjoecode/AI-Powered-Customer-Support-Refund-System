import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, RequestError, type CustomerRefund, type DemoCustomer, type Item } from './api';
import { Conversation, errorText, formatDate, formatUsd, StatusBadge, usePolling, useSessionState } from './shared';

interface Session {
  token: string;
  name: string;
}

export function CustomerView() {
  const [session, setSession] = useSessionState<Session>('customer');
  return session ? (
    <Orders key={session.token} session={session} onSignOut={() => setSession(null)} />
  ) : (
    <SignIn onSignIn={setSession} />
  );
}

function SignIn({ onSignIn }: { onSignIn: (session: Session) => void }) {
  const [customers, setCustomers] = useState<DemoCustomer[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.customers().then(setCustomers).catch((e) => setError(errorText(e)));
  }, []);

  return (
    <section className="page">
      <h1>Choose a customer</h1>
      <p className="muted">This demo has no real accounts. Sign in as any sample customer to request a refund.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!customers && !error && <p className="muted">Loading customers...</p>}
      <ul className="customer-grid">
        {customers?.map((c) => (
          <li key={c.id}>
            <button onClick={() => api.signInCustomer(c.id).then(onSignIn).catch((e) => setError(errorText(e)))}>
              <strong>{c.name}</strong>
              <span className="muted">{c.scenario}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Orders({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [refunds, setRefunds] = useState<CustomerRefund[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const handleError = (e: unknown) => {
    if (e instanceof RequestError && e.status === 401) onSignOut();
    else setError(errorText(e));
  };
  const refresh = () =>
    Promise.all([api.items(session.token), api.refunds(session.token)])
      .then(([nextItems, nextRefunds]) => {
        setItems(nextItems);
        setRefunds(nextRefunds);
        setError('');
      })
      .catch(handleError);

  // Picks up decisions made by support staff.
  usePolling(refresh, session.token);

  const selected = items?.find((i) => i.id === selectedId) ?? items?.[0];
  const refundsFor = (itemId: string) => refunds.filter((r) => r.itemId === itemId);

  return (
    <section className="split">
      <aside className="item-list">
        <div className="list-head">
          <h1>{session.name}</h1>
          <button className="link" onClick={onSignOut}>Switch customer</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {!items && !error && <p className="muted">Loading orders...</p>}
        <ul>
          {items?.map((item) => {
            const latest = refundsFor(item.id)[0];
            return (
              <li key={item.id}>
                <button aria-pressed={item.id === selected?.id} onClick={() => setSelectedId(item.id)}>
                  <span className="row">
                    <strong>{item.name}</strong>
                    <span>{formatUsd(item.amountCents)}</span>
                  </span>
                  <span className="row muted">
                    <span>
                      {item.orderId} &middot;{' '}
                      {item.deliveredAt ? `Delivered ${formatDate(item.deliveredAt)}` : item.orderStatus === 'shipped' ? 'On its way' : 'Being prepared'}
                      {item.quantity > 1 && ` · Qty ${item.quantity}`}
                      {item.finalSale && ' · Final sale'}
                    </span>
                    {latest && <StatusBadge status={latest.status} />}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </aside>
      {selected && (
        <Chat key={selected.id} item={selected} refunds={refundsFor(selected.id)} token={session.token} onChange={refresh} onError={handleError} />
      )}
    </section>
  );
}

const SUGGESTIONS = ['It arrived damaged', 'I received the wrong item', 'I changed my mind'];

interface ChatProps {
  item: Item;
  /** Newest first. */
  refunds: CustomerRefund[];
  token: string;
  onChange: () => Promise<void>;
  onError: (error: unknown) => void;
}

function Chat({ item, refunds, token, onChange, onError }: ChatProps) {
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState('');
  const log = useRef<HTMLDivElement>(null);

  const latest = refunds[0];
  const messages = [...refunds].reverse().flatMap((r) => r.messages);
  // While our own request is in flight, polling may already return the message we sent.
  const alreadyListed = messages.at(-1)?.role === 'customer' && messages.at(-1)?.body === pending;
  const busy = pending !== null || latest?.status === 'processing';
  const canWrite = !busy && (!latest || latest.status === 'needs_info' || latest.status === 'denied');

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages.length, busy]);

  async function run(action: () => Promise<unknown>, text = '') {
    setError('');
    setPending(text);
    try {
      await action();
      setDraft('');
      await onChange();
    } catch (e) {
      // The typed message stays in the box so it can be sent again.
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

  return (
    <section className="chat" aria-label={`Refund chat for ${item.name}`}>
      <header>
        <div>
          <h2>{item.name}</h2>
          <span className="muted">{item.orderId} &middot; {formatUsd(item.amountCents)}</span>
        </div>
        {latest && <StatusBadge status={latest.status} />}
      </header>
      <div className="log" ref={log} aria-live="polite">
        {messages.length === 0 && !pending && (
          <div className="empty">
            <h3>Request a refund</h3>
            <p className="muted">Tell us what went wrong. Most requests get an answer right away.</p>
            <div className="chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => setDraft(s)}>{s}</button>
              ))}
            </div>
          </div>
        )}
        <Conversation messages={messages} customerLabel="You" />
        {pending && !alreadyListed && <Conversation messages={[{ id: -1, role: 'customer', body: pending }]} customerLabel="You" />}
        {busy && <p className="muted typing">Checking your request...</p>}
        {latest?.canAppeal && !busy && (
          <button className="appeal" onClick={() => run(() => api.appeal(token, latest.id))}>Ask for a person to review this</button>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {latest?.status === 'approved' || latest?.status === 'escalated' ? (
        <p className="closed muted">
          {latest.status === 'approved' ? 'This request is complete.' : 'A support specialist has this request. Their reply will appear here.'}
        </p>
      ) : (
        <form onSubmit={send}>
          <textarea
            aria-label="Your message"
            placeholder={latest?.status === 'needs_info' ? 'Type your answer...' : latest?.status === 'denied' ? 'Something new to add? Send another request...' : 'Describe the problem...'}
            value={draft}
            maxLength={2000}
            rows={2}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
            }}
          />
          <button className="primary" disabled={!canWrite || !draft.trim()}>Send</button>
        </form>
      )}
    </section>
  );
}
