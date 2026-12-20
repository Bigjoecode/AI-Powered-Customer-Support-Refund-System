import { BookOpen, CircleCheckBig, LogOut, RotateCcw, Search, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, RequestError, type AdminRefund, type Overview, type Status } from './api';
import { errorText, formatUsd, timeAgo, useLatest, usePolling, useSessionState } from './lib';
import { RequestDetail, shortReason } from './RequestDetail';
import { Dialog, ProductTile, StatusBadge } from './ui';

export function SupportView() {
  const [token, setToken] = useSessionState<string>('admin');
  return token ? <Inbox token={token} onSignOut={() => setToken(null)} /> : <SignIn onSignIn={setToken} />;
}

function SignIn({ onSignIn }: { onSignIn: (token: string) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    api.signInAdmin(password).then((r) => onSignIn(r.token)).catch((e) => setError(errorText(e)));
  };
  return (
    <div className="sign-in">
      <form onSubmit={submit}>
        <h1>Support sign-in</h1>
        <p className="muted">Review refund requests and see how each one was decided.</p>
        <label htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={!password}>Sign in</button>
        <p className="muted small">The demo password is in the README.</p>
      </form>
    </div>
  );
}

type Filter = 'all' | Exclude<Status, 'processing'>;
const FILTERS: [Filter, string][] = [
  ['escalated', 'To review'],
  ['all', 'All'],
  ['approved', 'Approved'],
  ['denied', 'Denied'],
  ['needs_info', 'Needs info'],
];

const matches = (r: AdminRefund, query: string) =>
  [r.customerName, r.itemName, r.orderId, r.id].some((text) => text.toLowerCase().includes(query.trim().toLowerCase()));

function Inbox({ token, onSignOut }: { token: string; onSignOut: () => void }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [filter, setFilter] = useState<Filter>('escalated');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'reset' | 'policy' | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const load = useLatest();

  const handleError = (e: unknown) => {
    if (e instanceof RequestError && e.status === 401) onSignOut();
    else setError(errorText(e));
  };
  const refresh = () =>
    load(api.overview(token), (next) => {
      setOverview(next);
      setError('');
    }).catch(handleError);
  usePolling(refresh, token, 4000);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.matches('input, textarea');
      if (e.key === '/' && !typing && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const reset = () =>
    api.reset(token).then(() => {
      setSelectedId(null);
      setDialog(null);
      setNotice('Sample data restored');
      return refresh();
    }).catch(handleError);

  const requests = overview?.requests ?? [];
  // Searching looks through everything, whichever filter is on.
  const rows = requests.filter((r) => (query.trim() ? matches(r, query) : filter === 'all' || r.status === filter));
  const shownId = selectedId ?? rows[0]?.id;
  const total = overview ? Object.values(overview.totals).reduce((sum, n) => sum + n, 0) : 0;

  return (
    <div className={selectedId ? 'workspace support has-selection' : 'workspace support'}>
      <h1 className="sr-only">Support dashboard</h1>
      <aside className="panel list-panel">
        <header className="panel-head">
          <div>
            <h2>Refund requests</h2>
            <p className="muted">{overview ? `${formatUsd(overview.approvedCents)} approved so far` : 'Loading'}</p>
          </div>
          <span className="tools">
            <button className="icon-button" onClick={() => setDialog('policy')} aria-label="Refund policy" title="Refund policy"><BookOpen /></button>
            <button className="icon-button" onClick={() => setDialog('reset')} aria-label="Reset demo data" title="Reset demo data"><RotateCcw /></button>
            <button className="icon-button" onClick={onSignOut} aria-label="Sign out" title="Sign out"><LogOut /></button>
          </span>
        </header>

        <label className="search">
          <Search aria-hidden="true" />
          <input ref={search} type="search" placeholder="Search customer, item or order" aria-label="Search requests" value={query} onChange={(e) => setQuery(e.target.value)} />
          <kbd aria-hidden="true">/</kbd>
        </label>

        <div className="filters" role="group" aria-label="Filter by decision">
          {FILTERS.map(([value, label]) => (
            <button key={value} aria-pressed={!query.trim() && filter === value} onClick={() => { setFilter(value); setQuery(''); setSelectedId(null); }}>
              {label} {overview && <span>{value === 'all' ? total : overview.totals[value]}</span>}
            </button>
          ))}
        </div>

        {error && <p className="error" role="alert">{error}</p>}
        <div className="scroll">
          {!overview && !error && <><div className="skeleton row-skeleton" /><div className="skeleton row-skeleton" /><div className="skeleton row-skeleton" /></>}
          {rows.map((r) => (
            <button key={r.id} className="row" aria-pressed={r.id === shownId} onClick={() => setSelectedId(r.id)}>
              <ProductTile name={r.itemName} />
              <span className="stack">
                <strong>{r.customerName}</strong>
                <span className="muted">{r.itemName}</span>
                <span className="why">
                  {r.suspicious && <ShieldAlert aria-label="Suspicious" />}
                  <span>{shortReason(r)}</span>
                </span>
              </span>
              <span className="row-end">
                <strong>{formatUsd(r.amountCents)}</strong>
                <StatusBadge status={r.status} />
                <span className="muted small">{timeAgo(r.updatedAt)}</span>
              </span>
            </button>
          ))}
          {overview && rows.length === 0 && (
            <div className="blank">
              <CircleCheckBig aria-hidden="true" strokeWidth={1.500} />
              <p>{query.trim() ? `Nothing matches "${query.trim()}".` : filter === 'escalated' ? 'Nothing is waiting for a decision.' : 'No requests here yet.'}</p>
            </div>
          )}
        </div>
      </aside>

      {shownId ? (
        <RequestDetail
          key={shownId}
          id={shownId}
          token={token}
          onBack={() => setSelectedId(null)}
          onError={handleError}
          onResolved={(decision, name) => {
            // Keep the resolved request on screen even though it just left the "To review" list.
            setSelectedId(shownId);
            setNotice(`${decision === 'approved' ? 'Approved' : 'Denied'}. ${name} can see your note now.`);
            void refresh();
          }}
        />
      ) : (
        <section className="panel detail blank"><p>{overview ? 'Select a request to see how it was decided.' : ''}</p></section>
      )}

      {notice && <p className="toast" role="status">{notice}</p>}
      {dialog === 'policy' && <PolicyDialog token={token} onClose={() => setDialog(null)} onError={handleError} />}
      {dialog === 'reset' && (
        <Dialog title="Restore the sample data?" onClose={() => setDialog(null)}>
          <p>This deletes every refund request made so far and brings back the original 15 customers and their history.</p>
          <div className="actions">
            <button className="quiet" onClick={() => setDialog(null)}>Cancel</button>
            <button className="primary" onClick={reset}>Restore sample data</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function PolicyDialog({ token, onClose, onError }: { token: string; onClose: () => void; onError: (e: unknown) => void }) {
  const [markdown, setMarkdown] = useState('');
  useEffect(() => {
    api.policy(token).then((p) => setMarkdown(p.markdown)).catch((e) => { onClose(); onError(e); });
  }, [token]);

  // The document only uses headings, paragraphs and "- **Rule.** text" lines.
  const sections = markdown.split(/^## /m).slice(1).map((s) => s.trim().split('\n'));
  return (
    <Dialog title="Refund policy" onClose={onClose} wide>
      <p className="muted">Rules are checked from top to bottom. The first one that applies decides.</p>
      {sections.map(([heading, ...lines]) => (
        <section key={heading} className="policy">
          <h3>{heading}</h3>
          {lines.filter((l) => l.startsWith('- ')).map((l) => {
            const [, id, name, text] = /^- \*\*(R\d+) - (.+?)\.\*\* (.+)$/.exec(l) ?? [null, '', '', l.slice(2)];
            return <p key={l} className="policy-rule"><span>{id}</span><span><strong>{name}</strong> {text}</span></p>;
          })}
          {lines.some((l) => l && !l.startsWith('- ')) && <p>{lines.filter((l) => l && !l.startsWith('- ')).join(' ')}</p>}
        </section>
      ))}
    </Dialog>
  );
}
