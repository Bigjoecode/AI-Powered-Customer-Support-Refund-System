import { ArrowRight, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, RequestError, shownStatus, type CustomerRefund, type DemoCustomer, type Item } from './api';
import { Chat } from './Chat';
import { errorText, formatDate, formatUsd, useLatest, usePolling, useSessionState } from './lib';
import { Conversation, ProductTile, Receipt, StatusBadge } from './ui';

interface Session {
  token: string;
  name: string;
}

export function CustomerView() {
  const [session, setSession] = useSessionState<Session>('customer');
  return session ? (
    <Orders key={session.token} session={session} onSignOut={() => setSession(null)} />
  ) : (
    <Welcome onSignIn={setSession} />
  );
}

function Welcome({ onSignIn }: { onSignIn: (session: Session) => void }) {
  const [customers, setCustomers] = useState<DemoCustomer[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.customers().then(setCustomers).catch((e) => setError(errorText(e)));
  }, []);

  return (
    <div className="welcome">
      <section className="hero">
        <div>
          <h1>Refund help, in one message</h1>
          <p>Tell us what went wrong with your order. Most requests are decided right away, and a person reviews the rest.</p>
          <a className="primary" href="#/" onClick={(e) => { e.preventDefault(); document.getElementById('customers')?.scrollIntoView({ behavior: 'smooth' }); }}>
            Choose a customer <ArrowRight aria-hidden="true" />
          </a>
        </div>
        <div className="hero-scene" role="img" aria-label="Example: a customer writes that their headphones arrived damaged and gets an approved refund of $129.00">
          <div aria-hidden="true">
            <Conversation messages={[{ id: 1, role: 'customer', body: 'It arrived damaged' }]} customerLabel="Example" />
            <Receipt item="Wireless Headphones" orderId="ORD-1001" amountCents={12900} reference="RF-EXAMPLE" approvedBy="Decided automatically" />
          </div>
        </div>
      </section>

      <section className="picker" id="customers">
        <h2>Choose a customer</h2>
        <p className="muted">This demo has no real accounts. Each sample customer shows a different situation.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <ul>
          {!customers && !error && Array.from({ length: 15 }, (_, i) => <li key={i} className="skeleton" />)}
          {customers?.map((c) => (
            <li key={c.id}>
              <button onClick={() => api.signInCustomer(c.id).then(onSignIn).catch((e) => setError(errorText(e)))}>
                <span className="avatar" aria-hidden="true">{c.name.split(' ').map((part) => part[0]).join('').slice(0, 2)}</span>
                <span className="stack">
                  <strong>{c.name}</strong>
                  <span className="muted">{c.scenario}</span>
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const orderNote = (item: Item) =>
  item.deliveredAt ? `Delivered ${formatDate(item.deliveredAt)}` : item.orderStatus === 'shipped' ? 'On its way' : 'Being prepared';

function Orders({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [refunds, setRefunds] = useState<CustomerRefund[]>([]);
  // On a phone, null means "show the list"; on a wide screen the first item is shown instead.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = useLatest();

  const handleError = (e: unknown) => {
    if (e instanceof RequestError && e.status === 401) onSignOut();
    else setError(errorText(e));
  };
  const refresh = () =>
    load(Promise.all([api.items(session.token), api.refunds(session.token)]), ([nextItems, nextRefunds]) => {
      setItems(nextItems);
      setRefunds(nextRefunds);
      setError('');
    }).catch(handleError);

  // Picks up decisions made by support staff.
  usePolling(refresh, session.token, 4000);

  const selected = items?.find((i) => i.id === selectedId) ?? items?.[0];
  const refundsFor = (itemId: string) => refunds.filter((r) => r.itemId === itemId);
  const orders = [...new Set(items?.map((i) => i.orderId))].map((id) => items!.filter((i) => i.orderId === id));

  return (
    <div className={selectedId ? 'workspace customer has-selection' : 'workspace customer'}>
      <h1 className="sr-only">Your orders and refunds</h1>
      <aside className="panel list-panel">
        <header className="panel-head">
          <div>
            <h2>Your orders</h2>
            <p className="muted">{session.name}</p>
          </div>
          <button className="quiet" onClick={onSignOut}>Switch customer</button>
        </header>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="scroll">
          {!items && !error && <><div className="skeleton row-skeleton" /><div className="skeleton row-skeleton" /></>}
          {orders.map((group) => (
            <section key={group[0].orderId} className="order">
              <h3><span>{group[0].orderId}</span><span>{orderNote(group[0])}</span></h3>
              {group.map((item) => {
                const latest = refundsFor(item.id)[0];
                return (
                  <button key={item.id} className="row" aria-pressed={item.id === selected?.id} onClick={() => setSelectedId(item.id)}>
                    <ProductTile name={item.name} />
                    <span className="stack">
                      <strong>{item.name}</strong>
                      <span className="muted">
                        {formatUsd(item.amountCents)}
                        {item.quantity > 1 && ` for ${item.quantity}`}
                        {item.finalSale && ', final sale'}
                      </span>
                    </span>
                    {latest && <StatusBadge status={shownStatus(latest)} />}
                  </button>
                );
              })}
            </section>
          ))}
        </div>
      </aside>
      {selected && (
        <Chat
          key={selected.id}
          item={selected}
          refunds={refundsFor(selected.id)}
          token={session.token}
          onBack={() => setSelectedId(null)}
          onChange={refresh}
          onError={handleError}
        />
      )}
    </div>
  );
}
